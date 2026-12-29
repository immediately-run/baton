/// <reference path="./provided.d.ts" />
import { tmpdir } from 'node:os';
import { legProtocolIds } from '../src/defaults/protocol-needs';
// Build the fixture git history in Node before the Workers and local tests (R-BTN-29).
import type { TestProject } from 'vitest/node';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildFixtureRepo } from './lib/fixtureRepo.mjs';
import { serveLandingGateFixture } from './lib/landingGateFixture';

const ROOT = resolve(import.meta.dirname, '..');

export default async function setup(project: TestProject) {
  const committed = JSON.parse(readFileSync(join(ROOT, 'test/fixtures/boards.json'), 'utf8'));
  const repo = buildFixtureRepo();
  try {
    if (JSON.stringify(repo.shas) !== JSON.stringify(committed.shas)) {
      throw new Error('the fixture repository differs from the history recorded in test/fixtures/boards.json');
    }
    const ancestry: Record<string, boolean> = {};
    for (const [x, a] of Object.entries(repo.shas)) {
      for (const [y, b] of Object.entries(repo.shas)) ancestry[`${x}<${y}`] = repo.isAncestor(a, b);
    }
    // B-322: tiers are retired; the recorded snapshots keep theirs, the wire carries none.
    for (const snapshot of Object.values(committed.states) as { state: { items: { tier?: unknown }[] } }[]) {
      for (const item of snapshot.state.items) delete item.tier;
    }
    project.provide('board', { shas: repo.shas, states: committed.states, ancestry });
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
  project.provide('wranglerToml', readFileSync(join(ROOT, 'wrangler.toml'), 'utf8'));
  const landingGate = await serveLandingGateFixture();
  project.provide('landingGateUrl', landingGate.url);
  // Node runner tests also collect subprocess protocol uses; the slot fixture only exports observations.
  if (project.name !== 'local') { project.provide('protocolLog', ''); return landingGate.close; }
  const dir = mkdtempSync(join(tmpdir(), 'baton-protocol-'));
  const log = join(dir, 'uses.jsonl');
  writeFileSync(log, '');
  project.provide('protocolLog', log);
  return async () => {
    try {
      await landingGate.close();
      const missing = new Set<string>();
      for (const line of readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)) {
        const [leg, id] = JSON.parse(line) as [string, string];
        const [course, name] = leg.split('/');
        if (!legProtocolIds(course, name).includes(id)) missing.add(`${leg}: ${id}`);
      }
      if (missing.size) throw new Error(`Undeclared protocol uses:\n${[...missing].join('\n')}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}
