import { ESLint } from 'eslint';
import { vi } from 'vitest';
import { PROTOCOL, protocolCapability, protocolStamp, readProtocolStamp, runnerProtocolCapabilities, unsupportedProtocol } from '../../src/shared/protocol.mjs';
import { STD } from '../../src/shared/std.mjs';
import { checkHeartbeat, isProtocolEntry } from '../../src/core/validate';
import { legProtocolIds, protocolNeeds } from '../../src/defaults/protocol-needs';
import { protocolCtx, protocolOutput } from '../../src/defaults/protocol-access';
import { readScriptStamp } from '../../src/runner/protocolStamp.mjs';
import { splitCourseFile } from '../../src/defaults/repo-source';
// standard-courses.test.ts — B-28 (BATON_SPEC R-BTN-131): the registry of standard courses. Every
// course file passes R-BTN-69's acceptance; every leg has a stub and shipped instructions; every
// stub's position is an edge of its course for every answer its agent may give; the instructions
// carry none of the docs repository's own machinery; `pr` names `create-pr`.
//
// B-96's kit (this ticket's Tests): create-spec's shortest route runs green through the real
// claim, advance and end, and a `changes` verdict routes to `address` — three rounds of it, then
// `adjudicate`, which the kit's shortest route never reaches: only a fourth `review` after three
// `address` rounds does (B-96 review round 1, 1-A-1: `review` at 3 refused that fourth
// `max-runs` and left `adjudicate` unreachable).
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { validateCourse } from '../../src/core/course';
import { graphOf, onGraph, type Step } from '../../src/core/graph';
import { checkCourse, shortestRoute, type KitInput } from '../../src/local/testCourse';
import { APPROVAL_STAGES, BUILT_INS, DEFAULT_COURSE, SPEC_TO_TICKETS_COURSE, buildAppWaits, builtIn, scaffoldable } from '../../src/defaults/courses';
import { CREATE_PR_COURSE, CREATE_SPEC_COURSE, stationsSpec, type PrFact, type PrGraph } from '../../src/defaults/course-pr';
import { positionOf } from '../../src/defaults/stub-config';
import { OWN_CREATE_PR_INSTRUCTIONS, stubBytes, stubSource, writeStandardSources } from '../../src/defaults/stubs';
import { ticketsMarkdown, type SourceTicket } from '../../src/defaults/tickets-markdown';
import { GitRepo } from '../lib/gitRepo';
import { REFUSAL_CLASSES } from '../../src/shared/refusals';

it('S-BTN-44: the wire catalog matches the refusal table in BATON_SPEC section 6.6', () => {
  const spec = readFileSync(new URL('../../spec/BATON_SPEC/06-prerequisites-blocks-advice.md', import.meta.url), 'utf8');
  const [, table] = spec.split('| Class | Reasons |');
  const rows = table.split('\n\n')[0].split('\n').slice(2).filter(Boolean);
  const classes = Object.fromEntries(rows.map((row) => {
    const [kind, ...reasons] = [...row.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
    return [kind, reasons];
  }));
  expect(REFUSAL_CLASSES).toEqual(classes);
  const reasons = Object.values(REFUSAL_CLASSES).flat();
  expect(new Set(reasons).size).toBe(reasons.length);
});

const instructionsDir = (id: string) => join(__dirname, '..', '..', 'src', 'defaults', 'courses', id);
const tosOf = (to: string | string[]): string[] => (Array.isArray(to) ? to : [to]);

function legPaths(dir: string): string[] {
  const legs = join(dir, 'legs');
  try {
    return readdirSync(legs, { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.isDirectory())
      .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'));
  } catch (error) {
    const { code, path } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' && path === legs) return [];
    throw error;
  }
}

function createPrLegDifferences(own: string, standard: string): string[] {
  const differences: string[] = [];
  for (const path of [...new Set([...legPaths(own), ...legPaths(standard)])].sort()) {
    if (OWN_CREATE_PR_INSTRUCTIONS.has(path)) continue;
    const local = join(own, path);
    const source = join(standard, path);
    if (!lstatSync(local, { throwIfNoEntry: false })?.isFile()) differences.push(`${path}: missing or not a regular file in create-pr`);
    else if (!lstatSync(source, { throwIfNoEntry: false })?.isFile()) differences.push(`${path}: missing or not a regular file in standard-create-pr`);
    else if (!readFileSync(local).equals(readFileSync(source))) differences.push(`${path}: differs from standard-create-pr`);
  }
  return differences;
}

describe('the standard courses (R-BTN-131)', () => {
  it('are create-pr, review-pr, bug-report, draft-ticket, decision, build-app, create-spec and spec-to-tickets; create-pr is the default', () => {
    expect(BUILT_INS.map((b) => b.id)).toEqual(['create-pr', 'review-pr', 'bug-report', 'draft-ticket', 'decision', 'build-app', 'create-spec', 'spec-to-tickets']);
    expect(DEFAULT_COURSE).toBe('create-pr');
  });

  for (const b of BUILT_INS) {
    describe(b.id, () => {
      it('its course file passes R-BTN-69: one start, terminal ends, every station reachable and reaching an end', () => {
        expect(validateCourse(b.course)).toEqual([]);
      });

      it('every leg has a stub and shipped instructions, and nothing else is shipped', () => {
        // A person's leg (R-BTN-116; create-pr's `confirm`, B-257) is answered, never run: no
        // stub, no instructions.
        const legs = Object.entries(b.course.legs as Record<string, { kind?: string; arrives?: object }>).filter(([, l]) => l.kind !== 'person' && !l.arrives).map(([l]) => l).sort();
        expect(Object.keys(b.legs).sort()).toEqual(legs);
        expect(readdirSync(instructionsDir(b.id)).sort()).toEqual(legs.map((l) => `${l}.md`).sort());
        for (const l of legs) expect(readFileSync(join(instructionsDir(b.id), `${l}.md`), 'utf8')).toMatch(new RegExp(`^# ${b.id} · ${l} — `));
      });

      it('every stub returns an edge for every answer: reached is one of the leg\'s outcomes, next leaves it, null only at an end', () => {
        for (const [leg, stub] of Object.entries(b.legs)) {
          if (leg === 'reconcile') continue; // S-BTN-309 exercises its evidence-dependent results.
          // B-110's test gate is not a static expression over an answer: the stub reads the
          // claim's station and the script's exit at run time (no agent), so the kit checks its
          // two outcomes at every station it may run from — each an edge of the course.
          if (stub.tests) {
            for (const station of tosOf(b.course.legs[leg].from.flat())) {
              for (const answer of ['green', 'red'] as const) {
                const afterReview = station === 'reviewed' || station === 'adjudicated';
                const pos = { reached: station, next: answer === 'red' ? 'fix' : afterReview ? 'merge' : 'review', tests: answer };
                expect(tosOf(b.course.legs[leg].to), `${leg} → ${pos.reached}`).toContain(pos.reached);
                expect(b.course.legs[pos.next].from, `${leg} queues ${pos.next}`).toContain(pos.reached);
              }
            }
            continue;
          }
          const answers = stub.ask?.values ?? [undefined];
          // B-110 round 1: a position may depend on the run number — create-pr's review
          // queues the owner's adjudicate on its last round — so each is checked at a first run
          // and at the file's last.
          for (const answer of answers) for (const run of [1, 3]) {
            const pos = positionOf(stub, answer, run, 3);
            // A suspension may rest where the leg started (R-BTN-71: a give-up), which the file's
            // `to` does not list; every other reached station is an outcome. S-BTN-174 drives
            // create-spec's such stubs end to end.
            expect([...tosOf(b.course.legs[leg].to), ...(pos.suspend === true ? tosOf(b.course.legs[leg].from) : [])], `${leg} → ${pos.reached}`).toContain(pos.reached);
            if (b.course.end.includes(pos.reached)) expect(pos.next, `${leg} at an end`).toBeNull();
            else expect(b.course.legs[pos.next as string]?.from, `${leg} queues ${pos.next}`).toContain(pos.reached);
            // The answer reaches close under the name close reads.
            if (stub.ask) expect(stub.ask.name === 'outcome' ? pos.reached : pos[stub.ask.name]).toBe(answer);
          }
        }
      });

      it('merge courses do not instruct agents to write done (R-BTN-74)', () => {
        if (b.id !== 'create-pr' && b.id !== 'create-spec') return;
        for (const [leg, stub] of Object.entries(b.legs)) {
          if (leg === 'reconcile') continue; // S-BTN-309 exercises its evidence-dependent results.
          if (stub.tests) continue; // B-110: no agent runs the gate, and it reaches no end
          const ends = (stub.ask?.values ?? [undefined]).some((answer) => {
            const pos = positionOf(stub, answer, 1);
            return b.course.end.includes(pos.reached);
          });
          if (ends) expect(readFileSync(join(instructionsDir(b.id), `${leg}.md`), 'utf8'), `${b.id}/${leg}`).not.toMatch(/`?status:`? to `?done`?/);
        }
      });

      it('its instructions carry none of the docs repository\'s machinery (§2a, R-BTN-50)', () => {
        for (const f of readdirSync(instructionsDir(b.id))) {
          const text = readFileSync(join(instructionsDir(b.id), f), 'utf8');
          for (const word of ['claim.sh', 'docs/main', 'content/roadmap', 'pr-findings', 'R3-', 'immediately.run', 'next-roadmap-item']) {
            expect(text.includes(word), `${b.id}/${f} names ${word}`).toBe(false);
          }
        }
      });
    });
  }

  it('a leg whose next waits on someone outside the claim suspends it; every other leg goes on', () => {
    const waits = new Set([
      'create-pr fix', // B-427, S-BTN-439: sync must check CI before the next review.
      'create-pr review owner', // B-437, S-BTN-309: fix waits for the owner's answer.
      'create-pr review-resolution changes', // B-463: the ordinary review budget is already spent.
      'create-pr adjudicate owner', 'review-pr review changes', 'decision prepare',
      'build-app define', 'build-app design', 'build-app architect', 'build-app plan', 'build-app file', 'build-app verify building',
      // create-spec's two interactive legs: the owner's session is run by the owner, so the claim
      // ends where the leg starts and the ticket waits for the work it produces.
      'create-spec converse', 'create-spec address', 'create-spec adjudicate owner',
    ]);
    for (const b of BUILT_INS) {
      for (const [leg, stub] of Object.entries(b.legs)) {
          if (leg === 'reconcile') continue; // S-BTN-309 exercises its evidence-dependent results.
        if (stub.tests) continue; // B-110: the gate suspends nothing — it advances green or red
        for (const answer of stub.ask?.values ?? [undefined]) {
          // A first run's position. For `changes`, create-pr's review suspends only on the
          // last round, queuing the owner's adjudicate (covered in defaults-cli.test.ts).
          const pos = positionOf(stub, answer, 1);
          const key = [b.id, leg, answer].filter(Boolean).join(' ');
          expect(pos.suspend === true, key).toBe(waits.has(key));
        }
      }
    }
  });

  it("create-pr's implement may answer delivered: confirm closes it or sends it back (S-BTN-232)", () => {
    const b = builtIn('create-pr')!;
    const g = graphOf(b.course);
    expect(b.legs.implement.delivered).toBe(true);
    expect(g.legs.get('implement')!.to).toEqual(['pr-open', 'delivered']);
    // The stub's delivered position, as cli.ts writes it: `delivered` reached, `confirm` queued.
    expect(g.legs.get('confirm')).toMatchObject({ person: true, from: ['delivered'], to: ['confirmed', 'filed'] });
    expect(g.ends.has('confirmed')).toBe(true);
    expect(g.legs.has('archive')).toBe(false);
    expect([...g.ends]).toEqual(['merged', 'confirmed']);
    expect(onGraph(g, [{ leg: 'implement', reached: 'delivered' }, { leg: 'confirm', reached: 'filed' }, { leg: 'implement', reached: 'delivered' }, { leg: 'confirm', reached: 'confirmed' }])).toBe(true);
    const text = readFileSync(join(instructionsDir('create-pr'), 'implement.md'), 'utf8');
    expect(text).toContain('delivered <sha> <what you ran and what it showed>');
    expect(text).toContain('Your word alone never closes the ticket');
  });

  it("create-pr's shipped and home reviews may chain from implement and fix, and ask for a different model when available (B-30, lifted 2026-11-25)", () => {
    const home = join(__dirname, '..', '..', '.baton', 'courses', 'create-pr');
    const owned = JSON.parse(readFileSync(join(home, 'course.json'), 'utf8'));
    // The owner, 2026-11-25: with sandboxed, isolated legs a credential rule adds no independence,
    // and one runner must be able to review its own course's work.
    expect(owned.legs.review.no_chain_from).toBeUndefined();
    expect(builtIn('create-pr')!.course.legs.review.no_chain_from).toBeUndefined();
    for (const dir of [instructionsDir('create-pr'), join(home, 'legs')]) {
      const text = readFileSync(join(dir, 'review.md'), 'utf8');
      expect(text, dir).toMatch(/Before launching the reviewer, the runner's\s+command, wrapper or override must select a model different from those used for `implement`\s+and `fix` on this ticket whenever it can/);
      expect(text, dir).toMatch(/If the authoring models are unknown or a different model is unavailable, say so\s+in your review/);
    }
  });

  it('only implement and fix may ask in-session in either create-pr course (B-325, S-BTN-222)', () => {
    const home = join(__dirname, '..', '..', '.baton', 'courses', 'create-pr');
    for (const course of [builtIn('create-pr')!.course, JSON.parse(readFileSync(join(home, 'course.json'), 'utf8'))]) {
      expect(validateCourse(splitCourseFile(course).graph)).toEqual([]);
      for (const leg of ['implement', 'fix']) {
        expect(course.legs[leg].max_duration).toBe(10_800);
        expect(course.legs[leg].autonomous).not.toBe(true);
      }
      for (const leg of ['review', 'run-tests', 'adjudicate', 'merge']) {
        expect(course.legs[leg].autonomous).toBe(true);
      }
      expect(course.legs.confirm).not.toHaveProperty('autonomous');
    }
  });

  it('implement and fix explain how to ask the owner, and distinguish dismissal from no answer (B-325, S-BTN-222)', () => {
    for (const [leg, path] of [
      ['implement', join(instructionsDir('create-pr'), 'implement.md')],
      ['fix', join(instructionsDir('create-pr'), 'fix.md')],
      ['fix', join(__dirname, '../../.baton/courses/create-pr/legs/fix.md')],
    ]) {
      const text = readFileSync(path, 'utf8');
      expect(text).toContain('Ask the owner only when blocked');
      expect(text).toMatch(/decision only the owner can make,[\s\S]*the spec, `docs\/context\/` and the PR thread/);
      expect(text).toMatch(/question tool\. Ask one question at a time,[\s\S]*recommend one\. Wait for the answer in the foreground/);
      expect(text).toContain('do not raise it yourself');
      expect(text).toContain('**Owner answers**');
      if (leg === 'fix') {
        expect(text).toMatch(/unavailable or denied, or the question is cancelled or dismissed[\s\S]*or proceed on a guess\. Push any finished work, then exit 0 with\s+`needs-person <question>` as the last line/);
        expect(text).not.toContain('reading the spec supports best');
      } else expect(text).toMatch(/cancelled or dismissed[\s\S]*reading the spec supports best/);
      expect(text).toMatch(/nobody answers[\s\S]*`deadline_s`[\s\S]*offers the ticket again if retries remain/);
    }
  });

  it("Baton's create-pr legs match the standard source except for its own instructions (S-BTN-105, B-526)", () => {
    const courses = join(__dirname, '..', '..', '.baton', 'courses');
    const own = join(courses, 'create-pr');
    const standard = join(courses, 'standard-create-pr');
    expect(createPrLegDifferences(own, standard), 'Run node scripts/write-standard-sources.mjs to refresh copied leg files').toEqual([]);
  });

  it('S-BTN-105: committed course bundles may be stale but not hand-edited', () => {
    const root = join(__dirname, '../..');
    const report = execFileSync(process.execPath, ['scripts/write-standard-sources.mjs', '--check'], { cwd: root, encoding: 'utf8' });
    if (report) console.log(report.trimEnd());
  }, 180_000);

  it('S-BTN-105: ticket instructions leave regeneration and rollout to the refresh PR', () => {
    for (const leg of ['implement', 'fix']) {
      const text = readFileSync(join(instructionsDir('create-pr'), `${leg}.md`), 'utf8');
      expect(text).toContain('do not run `node scripts/write-standard-sources.mjs` to regenerate bundles');
      expect(text).toContain('or commit regenerated `.baton/courses/**` files');
      expect(text).toMatch(/taking\s+the default branch's bytes/);
      expect(text).toContain('runner behavior carried by the bundles changes when that refresh lands');
    }
  });

  it('S-BTN-105: ticket instructions put a new scenario in its own file, never a table row (B-608)', () => {
    for (const leg of ['implement', 'fix']) {
      const text = readFileSync(join(instructionsDir('create-pr'), `${leg}.md`), 'utf8');
      expect(text).toMatch(/a scenario is its own file,\s+`spec\/scenarios\/S-BTN-<n>\.md`/);
      expect(text).toContain('`baton tickets next scenario`');
      expect(text).toMatch(/take the default branch's copy and write each scenario row this\s+branch added or changed as its own file/);
    }
  });

  it("Baton's create-pr graph matches the copied stubs' question contracts (S-BTN-389)", () => {
    const graph = (course: string) => JSON.parse(readFileSync(join(__dirname, '..', '..', '.baton', 'courses', course, 'course.json'), 'utf8'));
    const own = graph('create-pr');
    const standard = graph('standard-create-pr');
    for (const leg of ['run-tests', 'review', 'merge']) {
      expect(own.legs[leg].outputs, leg).toEqual(standard.legs[leg].outputs);
    }
    for (const course of [own, standard, CREATE_PR_COURSE]) {
      const { legs } = graphOf(course);
      expect(legs.get('run-tests')).toMatchObject({ version: 1, outputs: {
        'gate-question': { schema: 'std:head-question@1', required: false },
        'gate-unavailable': { schema: 'std:owner-question@1', required: false },
      } });
      expect(legs.get('merge')).toMatchObject({ version: 1, outputs: { 'merge-question': { schema: 'std:owner-question@1', required: false } } });
      expect(legs.get('merge')?.outputs).not.toHaveProperty('gate-question');
    }
    expect(own.legs.decide.question_from).toEqual(standard.legs.decide.question_from);
    expect(own.legs.decide.options).toEqual(standard.legs.decide.options);
  });

  it("regeneration refreshes stale and missing create-pr legs without replacing Baton's graph or instructions (S-BTN-105, B-526)", async () => {
    const root = mkdtempSync(join(tmpdir(), 'baton-standard-sources-'));
    try {
      const courses = join(root, '.baton', 'courses');
      const own = join(courses, 'create-pr');
      const standard = join(courses, 'standard-create-pr');
      mkdirSync(join(own, 'legs'), { recursive: true });
      const preserved = new Map([...OWN_CREATE_PR_INSTRUCTIONS, 'course.json'].map((path) => [path, `Own ${path}\n`]));
      for (const [path, text] of preserved) writeFileSync(join(own, path), text);
      writeFileSync(join(own, 'legs/fix.mjs'), 'stale');

      await writeStandardSources(root);

      expect(readFileSync(join(own, 'legs/fix.mjs'))).toEqual(readFileSync(join(standard, 'legs/fix.mjs')));
      expect(createPrLegDifferences(own, standard)).toEqual([]);
      for (const [path, text] of preserved) expect(readFileSync(join(own, path), 'utf8'), path).toBe(text);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('names each non-exempt file when either create-pr leg directory is missing (S-BTN-105, B-526)', () => {
    const root = mkdtempSync(join(tmpdir(), 'baton-create-pr-parity-'));
    try {
      const present = join(root, 'present');
      const missing = join(root, 'missing');
      mkdirSync(join(present, 'legs'), { recursive: true });
      const files = ['legs/fix.md', 'legs/fix.mjs'];
      for (const path of [...files, ...OWN_CREATE_PR_INSTRUCTIONS]) writeFileSync(join(present, path), path);
      expect(createPrLegDifferences(missing, present)).toEqual(files.map((path) => `${path}: missing or not a regular file in create-pr`));
      expect(createPrLegDifferences(present, missing)).toEqual(files.map((path) => `${path}: missing or not a regular file in standard-create-pr`));

      mkdirSync(missing);
      writeFileSync(join(missing, 'legs'), 'not a directory');
      expect(() => createPrLegDifferences(missing, present)).toThrow(/ENOTDIR/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("create-pr's implement and fix instructions carry the shared-file rule, and this repository's own .baton copies with them (B-102)", () => {
    const rule = "never edits a file another ticket's leg may edit";
    for (const leg of ['implement', 'fix']) {
      expect(readFileSync(join(instructionsDir('create-pr'), `${leg}.md`), 'utf8'), `${leg}.md`).toContain(rule);
      expect(readFileSync(join(__dirname, '..', '..', '.baton', 'courses', 'create-pr', 'legs', `${leg}.md`), 'utf8'), `.baton ${leg}.md`).toContain(rule);
    }
  });

  it("create-pr's implement and fix instructions allow the shared-file edits the repository's checks require, in both copies (B-411)", () => {
    for (const leg of ['implement', 'fix']) {
      for (const dir of [instructionsDir('create-pr'), join(__dirname, '..', '..', '.baton', 'courses', 'create-pr', 'legs')]) {
        const text = readFileSync(join(dir, `${leg}.md`), 'utf8').replace(/\s+/g, ' ');
        expect(text, `${dir}/${leg}.md`).toContain('regenerate a generated file by running the repository\'s command for it');
        expect(text, `${dir}/${leg}.md`).toContain('remove from a list the entries this PR\'s own tests or code retire, changing nothing else in it');
        expect(text, `${dir}/${leg}.md`).toContain('Do not stop or hand off because the file is shared.');
      }
    }
  });

  // B-132 (dependency hygiene, OWASP ASI04): the instruction, not a scanner, is the instrument —
  // the words are where the agents read them, and this repository's own legs run its own copies.
  it("create-pr's implement and fix instructions carry the dependency-hygiene rules, and this repository's own .baton copies with them (B-132)", () => {
    for (const leg of ['implement', 'fix']) {
      for (const dir of [instructionsDir('create-pr'), join(__dirname, '..', '..', '.baton', 'courses', 'create-pr', 'legs')]) {
        const text = readFileSync(join(dir, `${leg}.md`), 'utf8');
        expect(text, `${dir} ${leg}.md installs from the lockfile only`).toContain('`npm ci`');
        expect(text, `${dir} ${leg}.md installs with lifecycle scripts off`).toContain('ignore-scripts');
        expect(text, `${dir} ${leg}.md names the allow list`).toContain('allow_install_scripts');
      }
    }
  });

  it("create-pr's implement and fix instructions keep pre-existing failures out of ticket fixes in both copies (B-317, S-BTN-230 for external CI)", () => {
    const home = join(__dirname, '..', '..', '.baton', 'courses', 'create-pr', 'legs');
    const implement = readFileSync(join(instructionsDir('create-pr'), 'implement.md'), 'utf8');
    const fix = readFileSync(join(instructionsDir('create-pr'), 'fix.md'), 'utf8');
    expect(readFileSync(join(home, 'implement.md'), 'utf8')).toContain('Never fix an unrelated failure');
    expect(readFileSync(join(home, 'fix.md'), 'utf8')).toContain('Fix a failure that also fails on the base inside this PR');
    expect(implement).toMatch(/clean checkout of the base[\s\S]*push and open the PR anyway/);
    expect(implement).toMatch(/\*\*Pre-existing failures\*\*:[\s\S]*first failing line[\s\S]*base commit/);
    expect(implement).toMatch(/base commit you reproduced it on\. When you confirm such a failure, say in your last lines that\s+the default branch is red/);
    expect(implement).toMatch(/Try to fix failures your change causes, even if the same check reports a pre-existing\s+failure/);
    expect(implement).toContain('Never fix an unrelated failure');
    expect(implement).toContain('the run-tests leg is the gate');
    expect(implement).not.toContain('Push only once they pass');
    expect(fix).toContain('clean checkout of the current base');
    expect(fix).toMatch(/If the base reports A and the PR\s+reports A and B, leave A alone and fix B before ending/);
    expect(fix).toMatch(/failure that still occurs on the current base, change nothing for it\. Comment on the\s+PR/);
    expect(fix).toMatch(/same head, base commit and failure already\s+have that hand-off, link the existing comment in your output instead of posting it again/);
    expect(fix).toMatch(/base has moved and already fixes a failure[^]*?merge the default branch into the PR branch and push the merge\s+with any other fixes for that repository\. Add commits; never rebase\./);
    expect(fix).toContain('same rule applies to a red CI check in another repository');
    expect(fix).toContain('Fix a failure that also fails on the base inside this PR');
  });

  it('S-BTN-377 tells implement to push and open a draft if its focused checks stay red', () => {
    const text = readFileSync(join(instructionsDir('create-pr'), 'implement.md'), 'utf8');
    expect(text).toMatch(/Run the tests and checks your change touches\. Run the full suite only if the repository asks\s+for it/);
    expect(text).toMatch(/If your change still fails, commit and push it and open a \*\*draft\*\* PR/);
    expect(text).toContain('Under **Known failures**, name the failing tests');
  });

  it('B-421 tells implement to check implicit prerequisites before branching and embeds its instructions in the stub', () => {
    const text = readFileSync(join(instructionsDir('create-pr'), 'implement.md'), 'utf8');
    const course = builtIn('create-pr');
    if (!course) throw new Error('create-pr is not registered');
    expect(stubSource(course, 'implement')).toContain(JSON.stringify(text));
    const preflight = text.slice(text.indexOf('### Check that the exit criteria can be built'), text.indexOf('### Declare an outside prerequisite'));
    expect(preflight).toContain('List the tickets the plan needs before making any change');
    expect(preflight).toContain('`specified`\n  or `partly` rule');
    expect(preflight).toContain('say whether the plan can be\n  met without it');
    expect(preflight).toContain('dependency <local-ticket-id> <one line of evidence>');
    expect(preflight).toContain("change only this ticket's `depends_on:` and matching **Depends on:** entry");
    expect(preflight).toMatch(/Do not merge it, add it to\s+`prs:`/);
    expect(preflight).toContain('instead of proposing a whole-ticket edge');
  });

  it('S-BTN-309 / B-421: a second dependency proposal pushes after a squash merge retains the first ref', () => {
    const text = readFileSync(join(instructionsDir('create-pr'), 'implement.md'), 'utf8');
    const template = text.match(/`(HEAD:refs\/heads\/baton-ticket\/depends-[^`]+)` without force/)?.[1];
    if (!template) throw new Error('implement must specify a non-forced proposal refspec');
    const refspec = (uuid: string) => template.replace('<ticket-id>', 'B-166').replace('<uuid>', uuid);
    const repo = new GitRepo('baton-dependency-proposal-', { origin: true });
    try {
      const ticket = 'tickets/B-166.mdx';
      const declare = (ids: string[]) => repo.write(ticket, `---\ndepends_on: [${ids.join(', ')}]\n---\n\n**Depends on:** ${ids.join(', ')}\n`);
      declare([]);
      const base = repo.commit('File ticket');
      const first = refspec('10000000-0000-4000-8000-000000000001');
      const second = refspec('10000000-0000-4000-8000-000000000002');
      repo.git('switch', '--detach', base);
      declare(['B-167']);
      const proposed = repo.commit('Declare first prerequisite');
      repo.git('push', 'origin', first);

      repo.git('switch', 'main');
      repo.git('merge', '--squash', proposed);
      const landed = repo.commit('Squash merge first proposal');
      repo.git('push', 'origin', 'main');

      repo.git('switch', '--detach', landed);
      declare(['B-167', 'B-168']);
      const next = repo.commit('Declare second prerequisite');
      repo.git('push', 'origin', second);
      expect(repo.git('ls-remote', '--heads', 'origin', first.slice(5))).toBe(`${proposed}\t${first.slice(5)}`);
      expect(repo.git('ls-remote', '--heads', 'origin', second.slice(5))).toBe(`${next}\t${second.slice(5)}`);
    } finally {
      repo.dispose();
    }
  });

  it("the review legs' instructions name every added or upgraded dependency with its publisher and age (B-132)", () => {
    for (const file of [
      join(instructionsDir('create-pr'), 'review.md'),
      join(instructionsDir('review-pr'), 'review.md'),
      join(__dirname, '..', '..', '.baton', 'courses', 'create-pr', 'legs', 'review.md'),
    ]) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).toMatch(/dependency the diff adds or upgrades/);
      expect(text, file).toContain('publisher');
      expect(text, file).toContain('age');
    }
  });

  it('the instruction directories hold exactly the registered courses', () => {
    const root = join(__dirname, '..', '..', 'src', 'defaults', 'courses');
    expect(readdirSync(root).filter((d) => existsSync(join(root, d, '.'))).sort()).toEqual(BUILT_INS.map((b) => b.id).sort());
  });

  it('create-spec, build-app and spec-to-tickets carry starts_from: request, and no other course does (B-98, B-99)', () => {
    expect(BUILT_INS.filter((b) => b.course.starts_from !== undefined).map((b) => [b.id, b.course.starts_from])).toEqual([['build-app', 'request'], ['create-spec', 'request'], ['spec-to-tickets', 'request']]);
    for (const b of BUILT_INS) if (b.id !== 'build-app' && b.id !== 'create-spec' && b.id !== 'spec-to-tickets') expect(b.course).not.toHaveProperty('starts_from');
    // The course file a repository scaffolds is the built-in's own JSON, so the key is in the file
    // `baton request` reads from the checkout.
    expect(JSON.parse(JSON.stringify(CREATE_SPEC_COURSE))).toMatchObject({ starts_from: 'request', start: 'requested', start_leg: 'converse' });
    expect(JSON.parse(JSON.stringify(SPEC_TO_TICKETS_COURSE))).toMatchObject({ starts_from: 'request', start: 'reading', start_leg: 'decompose' });
  });

  it('the core accepts starts_from: request and refuses any other value (B-98, R-BTN-131)', () => {
    const base = { start: 'a', start_leg: 'b', end: ['z'], stations: { a: { label: 'A' }, z: { label: 'Z' } }, legs: { b: { from: ['a'], to: 'z', label: 'B' } } };
    expect(validateCourse(base)).toEqual([]);
    expect(validateCourse({ ...base, starts_from: 'request' })).toEqual([]);
    for (const bad of ['hand', 'Request', '', 1, null, ['request'], { request: true }]) {
      expect(validateCourse({ ...base, starts_from: bad }), JSON.stringify(bad)).toEqual([{ rule: 'starts-from', path: 'starts_from', message: 'starts_from, when given, is one of request' }]);
    }
  });

  it('pr names create-pr for a repository scaffolded before, and is no longer scaffolded', () => {
    expect(builtIn('pr')?.id).toBe('create-pr');
    expect(() => scaffoldable('pr')).toThrow('--workflow pr: renamed create-pr');
    expect(() => scaffoldable('epic')).toThrow('the CLI scaffolds create-pr, review-pr, bug-report, draft-ticket, decision, build-app, create-spec, spec-to-tickets');
    expect(builtIn('epic')).toBeUndefined();
  });

  it('create-pr\'s implement stub verifies its PR open and its merge stub every PR merged on the forge before claiming either, and no other leg or course does (B-81, R-BTN-131)', () => {
    const want: Record<string, string> = { 'create-pr/implement': 'pr', 'create-pr/merge': 'merged' };
    for (const b of BUILT_INS) {
      for (const [leg, stub] of Object.entries(b.legs)) {
        if (leg === 'reconcile') continue; // S-BTN-309 exercises its evidence-dependent results.
        expect(stub.verify, `${b.id}/${leg}`).toBe(want[`${b.id}/${leg}`]);
      }
    }
  });

  describe('build-app waits (B-40)', () => {
    const ticket = (answer?: string, blocked_by: string[] = []): SourceTicket =>
      ({ id: 'A-1', course_id: 'build-app', blocked_by, depends_on: [], course: answer == null ? {} : { answer } }) as unknown as SourceTicket;

    it('each drafting leg after define waits on the owner until answer: approves the document it builds on', () => {
      const gates: [string, string][] = [['design', 'define'], ['architect', 'design'], ['plan', 'architect'], ['file', 'plan']];
      for (const [leg, gate] of gates) {
        expect(buildAppWaits(ticket(), leg), `${leg} unanswered`).toBe('owner');
        expect(buildAppWaits(ticket('open'), leg), `${leg} open`).toBe('owner');
        for (const a of APPROVAL_STAGES) {
          const ready = APPROVAL_STAGES.indexOf(a) >= APPROVAL_STAGES.indexOf(gate);
          expect(buildAppWaits(ticket(a), leg), `${leg} at answer ${a}`).toBe(ready ? null : 'owner');
        }
      }
      expect(buildAppWaits(ticket(' Design '), 'architect')).toBeNull();
    });

    it('define waits on nothing of its own; verify waits on open children, and on nothing else', () => {
      expect(buildAppWaits(ticket(), 'define')).toBeNull();
      expect(buildAppWaits(ticket(), 'verify')).toBeNull();
      expect(buildAppWaits(ticket('plan', ['A-1-1']), 'verify')).toBe('children');
    });
  });

  describe('create-spec’s kit (B-96)', () => {
    const KIT: KitInput = {
      course: 'create-spec', proposed: CREATE_SPEC_COURSE, base: null,
      proposedVersions: { version: 1, min_runner_version: 1 }, baseVersions: null,
      legScripts: null, live: null,
    };
    /** Where the course's own station function puts a ticket, from the facts and the closes its
     *  own history holds (the same call the sync and an ejected `sync.mjs` make — B-100: the
     *  closes ride the ticket's opaque `course` blob, no second input). */
    const placed = (fact: PrFact | null, closes: { leg: string; reached: string }[], id = 'A-1') =>
      stationsSpec({
        tickets: [{ ...ticketOf(id), course: { closes } }], facts: fact ? [fact] : [], closed: new Set(), done: new Set(), branchPatterns: ['claude/{ticket}-*'],
        repository: null, graph: CREATE_SPEC_COURSE as unknown as PrGraph,
      }).stations[id];

    it('its shortest route is converse → review → merge, and the route runs green through the core’s claim, advance and end', async () => {
      expect(shortestRoute(graphOf(CREATE_SPEC_COURSE))!.map((s) => `${s.leg}→${s.reached}`)).toEqual(['converse→spec-open', 'review→reviewed', 'merge→merged']);
      // The kit's whole run: the file accepted by the core, the route claimed leg by leg, ended
      // done and confirmed by the next post — no violation.
      expect(await checkCourse(KIT)).toEqual([]);
    }, 60_000);

    it('a changes verdict routes to address — three rounds of it, then adjudicate, each an edge the core accepts', () => {
      // The longest path the course allows before adjudicating: the design conversation, then an
      // address round after each of four changes verdicts — the fourth review is the one that finds
      // the rounds spent. Every step is an edge, and neither cap is exceeded: the arithmetic that
      // makes `adjudicate` reachable (B-96 review round 1, 1-A-1).
      const steps: Step[] = ['converse→spec-open', 'review→reviewed',
        'address→spec-open', 'review→reviewed', 'address→spec-open', 'review→reviewed',
        'address→spec-open', 'review→reviewed', 'adjudicate→adjudicated', 'merge→merged']
        .map((s) => { const [leg, reached] = s.split('→'); return { leg, reached }; });
      expect(onGraph(graphOf(CREATE_SPEC_COURSE), steps)).toBe(true);
      const runs = (leg: string) => steps.filter((s) => s.leg === leg).length;
      expect(runs('review')).toBe(CREATE_SPEC_COURSE.legs.review.max_runs);
      expect(runs('address')).toBe(CREATE_SPEC_COURSE.legs.address.max_runs);
      // And the board, given the same rounds as PR facts (four verdicts, a push after each of the
      // first three, three address markers), places the ticket where the fourth verdict leaves it:
      // `adjudicate` ready, never a fourth `address`.
      const reviews = [verdict('changes', 100), verdict('changes', 200), verdict('changes', 300), verdict('changes', 400)];
      const addressCloses = ['address', 'address', 'address'].map(() => ({ leg: 'address', reached: 'reviewed' }));
      expect(placed(factOf(reviews, [150, 250, 350]), addressCloses)).toMatchObject({
        station: 'reviewed', path: steps.slice(0, 8), next_leg: 'adjudicate', next: [{ leg: 'adjudicate', state: 'ready', waiting_on: null }],
      });
    });

    it('a suspended address round is not re-offered: the board holds it waiting on the owner until its push lands', () => {
      // One changes verdict, one address round claimed and suspended: the leg's close wrote its
      // marker and no push has landed, so `address` waits on the owner rather than being ready.
      const changes = factOf([verdict('changes', 100)], []);
      const marker = [{ leg: 'address', reached: 'reviewed' }];
      expect(placed(changes, marker)).toMatchObject({ station: 'reviewed', next: [{ leg: 'address', state: 'waiting', waiting_on: 'owner' }] });
      // A round whose push landed but whose next verdict has not been posted yet: the ticket is
      // at `spec-open`, `review` ready — the round is not offered again, and no marker is needed,
      // because the push itself is the signal the timeline reads.
      expect(placed(factOf([verdict('changes', 100)], [150]), marker)).toMatchObject({ next: [{ leg: 'review', state: 'ready', waiting_on: null }] });
    });

    it('the design conversation’s marker is no step: the posted path stays empty, and the ticket waits on the owner', () => {
      // `converse`'s only outcome is `spec-open`; a marker at `requested` is a signal, so the path
      // posted with it must be one the graph accepts (`[]`), or every sync logs `off-graph` (B-96
      // review round 1, 1-A-3).
      const placedAtRequest = placed(null, [{ leg: 'converse', reached: 'requested' }]);
      expect(placedAtRequest).toMatchObject({ station: 'requested', path: [], next_leg: 'converse', next: [{ leg: 'converse', state: 'waiting', waiting_on: 'owner' }] });
      expect(onGraph(graphOf(CREATE_SPEC_COURSE), placedAtRequest.path)).toBe(true);
      // No marker: ready for the first claim.
      expect(placed(null, [])).toMatchObject({ path: [], next: [{ leg: 'converse', state: 'ready', waiting_on: null }] });
      // The conversation's PR landing moves it, the marker still standing.
      expect(placed(factOf([], []), [{ leg: 'converse', reached: 'requested' }])).toMatchObject({ station: 'spec-open', path: [{ leg: 'converse', reached: 'spec-open' }] });
    });
  });

  describe('spec-to-tickets’ kit (B-99)', () => {
    const KIT: KitInput = {
      course: 'spec-to-tickets', proposed: SPEC_TO_TICKETS_COURSE, base: null,
      proposedVersions: { version: 1, min_runner_version: 1 }, baseVersions: null,
      legScripts: null, live: null,
    };

    it('its shortest route is decompose → check → file, and the route runs green through the core’s claim, advance and end', async () => {
      expect(shortestRoute(graphOf(SPEC_TO_TICKETS_COURSE))!.map((s) => `${s.leg}→${s.reached}`)).toEqual(['decompose→drafted', 'check→checked', 'file→filed']);
      // The kit's whole run: the file accepted by the core, the route claimed leg by leg from
      // `reading`, ended done at `filed` and confirmed by the next post — no violation.
      expect(await checkCourse(KIT)).toEqual([]);
    }, 60_000);

    it('check fails rather than covering a gap: its instructions refuse a section with no ticket draft, and no leg files a ticket before file', () => {
      const check = readFileSync(join(instructionsDir('spec-to-tickets'), 'check.md'), 'utf8');
      // A gap is returned to decompose, never patched by check — the two sentences together say
      // so, and the unit test holds both so neither can quietly go (round 1, finding 3).
      expect(check).toMatch(/A requirement no draft covers is \*\*not yours to add\*\*/);
      expect(check).toMatch(/A requirement no draft covers — a section with no ticket draft at all, or one a draft misses —/);
      expect(check).toMatch(/exit\s+non-zero naming the section and the/);
      // `file` files the children — parent-ed to the request, the request closed done — and the
      // earlier legs write no ticket file.
      const file = readFileSync(join(instructionsDir('spec-to-tickets'), 'file.md'), 'utf8');
      expect(file).toMatch(/\*\*parent\*\* this ticket's id/);
      expect(readFileSync(join(instructionsDir('spec-to-tickets'), 'decompose.md'), 'utf8')).toMatch(/not as ticket files yet/);
    });
  });
});

const ticketOf = (id: string): SourceTicket => ticketsMarkdown([{ path: `tickets/${id.toLowerCase()}.md`, text: `---\nid: ${id}\ntitle: A\ncourse: create-spec\n---\n` }]).tickets[0];

const verdict = (v: 'approve' | 'changes', at: number): PrFact['reviews'][number] => ({ author: 'r1', state: 'COMMENTED', submittedAt: at, body: `<!-- baton:verdict ${v} -->` });

/** One open PR on the course's branch pattern, its checks green, `pushes` its commits' dates. */
const factOf = (reviews: PrFact['reviews'], pushes: number[]): PrFact => ({
  number: 7, head: 'claude/A-1-spec', state: 'open', pushedAt: pushes.at(-1) ?? reviews.at(-1)?.submittedAt ?? 0,
  ...(pushes.length ? { pushes } : {}), checks: ['success'], reviews,
});


describe('S-BTN-383: standard protocol', () => {
  it('lets create-pr fix start on replay and offline without a claim offer', () => {
    const ids = legProtocolIds('create-pr', 'fix');
    expect(unsupportedProtocol(ids, 'replay')).toBeUndefined();
    expect(unsupportedProtocol(ids, 'offline')).toBeUndefined();
  });

  it('stamps create-pr fix with an optional offer but keeps the runner capability', async () => {
    const bytes = await stubBytes(builtIn('create-pr')!, 'fix');
    const stamp = readProtocolStamp(bytes.toString('utf8', 0, bytes.indexOf(10)));
    expect(stamp).toContain('?ctx:claim.offered_leg@1');
    expect(stamp).not.toContain('ctx:claim.offered_leg@1');
    expect(CREATE_PR_COURSE.legs.fix.requires.capabilities).toContain('runner:ctx:claim-offered-leg.1');
  });

  it('enumerates the std registry, with unique legal capability names for both readers', () => {
    const entries = Object.values(PROTOCOL);
    expect(entries.filter((e) => e.kind === 'std').map((e) => e.id).sort()).toEqual(Object.keys(STD).sort());
    const capabilities = entries.map(protocolCapability);
    expect(new Set(capabilities).size).toBe(entries.length);
    expect(entries.every((e) => e.schema && isProtocolEntry(e.id))).toBe(true);
    expect(checkHeartbeat({ hostname: 'host', session_name: 'session', kind: 'local', harness: 'test', capabilities }, []).capabilities).toEqual(capabilities);
    for (const capability of capabilities) {
      const graph = { start: 'a', start_leg: 'go', stations: { a: {}, z: {} }, end: ['z'],
        legs: { go: { from: ['a'], to: 'z', requires: { capabilities: [capability] } } } };
      expect(validateCourse(graph), capability).toEqual([]);
    }
    expect(runnerProtocolCapabilities()).toContain('runner:std:review-question.1');
    expect(() => runnerProtocolCapabilities(Array.from({ length: 33 }, (_, i) => ({ ...PROTOCOL['std:review-question@1'], name: `entry-${i}` })))).toThrow('more than 32');
  });

  it('throws on unlisted use under test and continues with a diagnostic in production', () => {
    // This test manufactures a violation; do not feed it into the suite's real-use audit.
    vi.stubEnv('BATON_TEST_PROTOCOL_LOG', undefined);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const wire = { checkout: '/test', ticket: { id: 'B-1' }, leg: 'review', claim: { offered_leg: 'review' } };
      expect(() => protocolCtx('create-pr/review', 'claim.offered_leg', wire)).toThrow('uses undeclared protocol entry');
      vi.stubEnv('VITEST', undefined);
      expect(protocolOutput('create-pr/implement', 'std:review-question@1', 'question', {
        finding: 'F1', question: 'Continue?', options: ['Yes', 'No'], recommended: 0,
      })).toMatchObject({ schema: 'std:review-question@1' });
      expect(stderr).toHaveBeenCalledWith(expect.stringContaining('create-pr/implement uses undeclared protocol entry std:review-question@1'));
    } finally { stderr.mockRestore(); vi.unstubAllEnvs(); }
  });

  it('S-BTN-452: the standard runtime checks fixtures for every standard output it produces', () => {
    const outputs = {
      'std:review-question@1': 'create-pr/review', 'std:ticket-dependency@1': 'create-pr/implement',
      'std:git.commit@1': 'create-pr/fix', 'std:host-flaky@1': 'create-pr/run-tests',
      'std:owner-question@1': 'create-pr/run-tests', 'std:head-question@1': 'create-pr/run-tests',
    } satisfies Record<Parameters<typeof protocolOutput>[1], string>;
    for (const id of Object.keys(outputs) as (keyof typeof outputs)[]) {
      const { valid, invalid } = protocolExamples[id];
      const emit = (value: unknown) => protocolOutput(outputs[id], id, 'fixture', value);
      for (const value of valid) expect(emit(value), id).toEqual({ name: 'fixture', schema: id, value });
      for (const value of invalid) expect(() => emit(value), id).toThrow(`fails ${id}`);
    }
  });

  it('lints direct, aliased, and helper wire reads and std ids outside the accessor', async () => {
    const lint = new ESLint();
    const [result] = await lint.lintText(`
      import * as checks from '../core/validate';
      const x = ctx.claim?.offered_leg;
      const y = (wire as { passes: number })['passes'];
      const z = 'std:review-question@1';
      const raw = input as LegWireCtx;
      const alias = raw;
      const directAlias = alias.claim?.offered_leg;
      function forward(arg) { return read(arg); }
      function read(arg) { const { can_interact } = arg; return can_interact; }
      forward(alias);
      const schema = checks.REVIEW_QUESTION_SCHEMA;
      const { REVIEW_QUESTION_SCHEMA: otherSchema } = checks;
      function safe(raw: StandardCtx) { return raw.item; }
      import type { LegWireCtx as Wire, StandardCtx as Safe } from './protocol-access';
      const imported = input as Wire;
      const importedRead = imported.claim?.offered_leg;
      function typed(arg: Wire) { return arg.can_interact; }
      function typedSafe(arg: Safe) { return arg.item; }
      import type * as Protocol from './protocol-access';
      function qualified(arg: Protocol.LegWireCtx) { return arg.claim?.offered_leg; }
      const asserted = (input as Protocol.CloseCtx).passes;
      function qualifiedSafe(arg: Protocol.StandardCtx) { return arg.item; }
      import { HOST_FLAKY_SCHEMA as flakySchema } from './host-flaky';
      const flakyOutput = { schema: flakySchema };
    `, { filePath: 'src/defaults/stub-runtime.ts' });
    expect(result.messages.filter((m) => m.ruleId === 'baton/protocol-access').map((m) => m.line)).toEqual([3, 4, 5, 8, 10, 12, 13, 17, 18, 21, 22, 24]);
  });

  it('ships the computed needs and stamps in the built-ins and both kinds of rendered trees', async () => {
    // The generated bundles are rendered here, not read from .baton/courses/: a ticket PR leaves
    // the committed ones alone and the refresh PR lands them (B-598). Baton's own create-pr
    // course file is hand-kept, so it is read where it is committed.
    const root = mkdtempSync(join(tmpdir(), 'baton-protocol-stamps-'));
    try {
      await writeStandardSources(root);
      for (const b of BUILT_INS) {
        for (const dir of [`standard-${b.id}`, ...(b.id === 'create-pr' ? [b.id] : [])]) {
          const path = join(root, '.baton/courses', dir);
          const committed = join(import.meta.dirname, '../../.baton/courses', dir);
          const courseFile = join(dir === b.id ? committed : path, 'course.json');
          const graph = graphOf(JSON.parse(readFileSync(courseFile, 'utf8')));
          for (const leg of graph.legs.keys()) {
            if (!b.legs[leg]) continue;
            const ids = legProtocolIds(b.id, leg);
            expect(readScriptStamp(join(path, 'legs', `${leg}.mjs`))).toEqual([...new Set(ids)].sort());
            expect(protocolStamp(ids).startsWith('// baton-protocol:')).toBe(true);
            const { capabilities, unknown } = protocolNeeds(ids);
            expect(unknown).toEqual([]);
            for (const def of [graph.legs.get(leg), graphOf(b.course).legs.get(leg)]) {
              expect(def?.requires.filter((cap) => /^runner:(std|result|channel|ctx):/.test(cap))).toEqual(capabilities);
            }
          }
        }
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 120_000);
});
import protocolExamples from '../fixtures/protocol/messages.json';
