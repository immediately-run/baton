#!/usr/bin/env node
// The committed, fetchable counterparts of the packaged standard courses.
import { resolve } from 'node:path';
import { checkBundles, withBundleBuilds } from './lib/standardSourceHistory.mjs';
import { refreshBundles } from './lib/standardSourceRefresh.mjs';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
try {
  if (!args.length) {
    const { default: defaults } = await import('./baton-cli.mjs');
    await defaults.writeStandardSources(undefined, { homeProtocolNeeds: true });
  } else if (args.join(' ') === '--refresh-pr') {
    await withBundleBuilds(root, (builds) => refreshBundles(root, builds));
  } else if (['--check', '--check --strict', '--strict --check'].includes(args.join(' '))) {
    const findings = await withBundleBuilds(root, (builds) => checkBundles(root, builds));
    for (const { path, kind } of findings) console.log(`${kind}: ${path}`);
    const edited = findings.some(({ kind }) => kind === 'edited');
    if (edited) console.error("Ticket branches must take the default branch's bytes for generated course files. New bundles belong in the separate refresh PR (node scripts/write-standard-sources.mjs --refresh-pr).");
    if (edited || (args.includes('--strict') && findings.length)) {
      process.exitCode = 1;
    }
  } else {
    throw new Error('usage: node scripts/write-standard-sources.mjs [--check [--strict] | --refresh-pr]');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
