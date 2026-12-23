import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { extractHistory, previousRunner } from './lib/previousRunner.mjs';

const root = resolve(import.meta.dirname, '..');
const { commit, reason } = previousRunner(root);
if (!commit) {
  console.log(`check:skew: skipped: ${reason}`);
} else {
  const dir = mkdtempSync(join(tmpdir(), 'baton-check-skew-'));
  try {
    extractHistory(root, commit, dir, ['src/shared']);
    const old = join(dir, 'src/shared/protocol.mjs');
    const prior = existsSync(old) ? (await import(pathToFileURL(old).href)).PROTOCOL : {};
    const outfile = join(dir, 'current.mjs');
    await build({ stdin: { resolveDir: root, contents: `
      export { PROTOCOL, protocolCapability } from './src/shared/protocol.mjs';
      export { BUILT_INS } from './src/defaults/courses.ts';
      export { withProtocolNeeds } from './src/defaults/protocol-needs.ts';
      export { courseFileText } from './src/defaults/repo-source.ts';
    ` }, bundle: true, platform: 'node', format: 'esm', outfile });
    const { PROTOCOL, protocolCapability, BUILT_INS, withProtocolNeeds, courseFileText } = await import(pathToFileURL(outfile).href);
    const graphs = BUILT_INS.map((b) => [`standard-${b.id}`, JSON.parse(courseFileText(b))]);
    const home = JSON.parse(readFileSync(join(root, '.baton/courses/create-pr/course.json'), 'utf8'));
    graphs.push(['create-pr', home], ['create-pr (generated)', withProtocolNeeds('create-pr', home)]);
    console.log(`check:skew: comparing with ${commit}`);
    let upgrade = false;
    for (const id of Object.keys(PROTOCOL).sort()) {
      if (Object.hasOwn(prior, id)) continue;
      const entry = PROTOCOL[id];
      const cap = protocolCapability(entry);
      const legs = entry.since === 'baseline' ? [] : graphs.flatMap(([course, graph]) =>
        Object.entries(graph.legs).filter(([, leg]) => leg.requires?.capabilities?.includes(cap)).map(([leg]) => `${course}/${leg}`));
      if (legs.length) upgrade = true;
      console.log(`  + ${id}${legs.length ? `: ${legs.sort().join(', ')}` : ': no new leg needs'}`);
    }
    if (upgrade) console.warn('warning: upgrade runners before these legs run');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
