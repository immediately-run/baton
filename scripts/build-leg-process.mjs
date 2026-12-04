// build-leg-process.mjs — the leg wrapper as one file (R-BTN-133): an executor makes that file
// available where its sessions run, and nothing beside it. src/runner/legClient.mjs is bundled in,
// and carried as text for the scripts that import `@immediately-run/baton/leg` through the wrapper.
import { build } from 'esbuild';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');

export async function buildLegProcess(dir, sshAsset = './baton-transport/ssh') {
  const client = readFileSync(join(ROOT, 'src/runner/legClient.mjs'), 'utf8');
  const { outputFiles } = await build({
    entryPoints: [join(ROOT, 'src/runner/legProcess.mjs')],
    write: false,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    define: { __LEG_CLIENT__: JSON.stringify(client), __BATON_LEG_SSH_ASSET__: JSON.stringify(sshAsset) },
    logLevel: 'warning',
  });
  // Whole or not at all: a runner may be reading the file another invocation rewrites.
  const file = join(dir, 'legProcess.mjs');
  const part = join(dirname(file), `.legProcess-${process.pid}.mjs`);
  writeFileSync(part, outputFiles[0].contents);
  renameSync(part, file);
}
