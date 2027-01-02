import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const { BATON_LEG: leg, BATON_TICKET_FILE: ticket, TEST_PR_URL: pr, TEST_VERDICT: verdict, TEST_MERGE_BASE: base } = process.env;
const ref = 'origin/claude/T-1-fixture';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
if (leg === 'implement') {
  if (process.env.TEST_IMPLEMENT_BRANCH) {
    git('switch', '-c', process.env.TEST_IMPLEMENT_BRANCH);
    writeFileSync('package.json', '{"scripts":{"test":"exit 1"}}');
    git('commit', '-m', 'Fail the test script', '--', 'package.json');
    console.log('The test script still fails');
    if (process.env.TEST_IMPLEMENT_DEPENDENCY) console.log('dependency T-2 Required by the test script');
    if (process.env.TEST_IMPLEMENT_FAIL) process.exitCode = 1;
  } else {
    // The fake forge already has the agent's open PR; the shipped stub verifies it.
    console.log(pr);
  }
} else if (leg === 'review' || leg === 'review-resolution') {
  if (process.env.TEST_REVIEW_SCOPE) {
    const { BATON_REVIEW_DELTA: delta, BATON_REVIEW_OPEN: open } = process.env;
    const since = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('BATON_REVIEW_SINCE')));
    const findings = open ? JSON.parse(readFileSync(open, 'utf8')) : null;
    const patches = delta ? findings.filter((item) => !item.merged).length === 1 ? readFileSync(delta, 'utf8')
      : JSON.parse(readFileSync(delta, 'utf8')).map((item) => ({ ...item, delta: item.delta && readFileSync(item.delta, 'utf8') })) : null;
    writeFileSync(process.env.TEST_REVIEW_SCOPE, JSON.stringify({ since, findings, patches, files: [open, delta].filter(Boolean) }));
  }
  if (process.env.TEST_REVIEW_INSTRUCTIONS) writeFileSync(process.env.TEST_REVIEW_INSTRUCTIONS, readFileSync(process.env.BATON_INSTRUCTIONS));
  // B-433: record each start, then a blind pass writes its findings; the merge pass answers.
  const { BATON_PASS: pass, BATON_REVIEW_MODE: mode, BATON_PASS_OUTPUT: output, BATON_PASS_OUTPUTS: outputs } = process.env;
  if (process.env.TEST_PASS_LOG) appendFileSync(process.env.TEST_PASS_LOG, `${JSON.stringify({ pass: pass ?? null, mode: mode ?? null, outputs: outputs ? outputs.split(':').map((f) => JSON.parse(readFileSync(f, 'utf8'))) : null })}\n`);
  if (mode === 'pass') {
    if (process.env.TEST_PASS_SILENT === pass) process.exit(0);
    writeFileSync(output, JSON.stringify([{ severity: 'nit', title: `finding of pass ${pass}` }]));
    process.exit(0);
  }
  console.log(`${verdict} ${pr}`);
} else if (leg === 'fix') {
  // B-495: a fix that should have retested without an agent fails if its agent starts.
  if (process.env.TEST_FIX_NOT_RUN) { console.error('the fix agent ran'); process.exit(3); }
  if (process.env.TEST_FIX_NOOP) process.exit(0);
  if (process.env.TEST_FIX_SIBLING_CHECKOUT) {
    const cwd = process.env.TEST_FIX_SIBLING_CHECKOUT;
    writeFileSync(`${cwd}/fixed.txt`, 'Sibling correction\n');
    execFileSync('git', ['add', 'fixed.txt'], { cwd });
    execFileSync('git', ['commit', '-m', 'Fix sibling CI'], { cwd });
    execFileSync('git', ['push', 'origin', 'HEAD'], { cwd });
    process.exit(0);
  }
  const branch = process.env.TEST_FIX_BRANCH ?? 'claude/T-1-fixture';
  if (git('branch', '--show-current').trim() !== branch) throw new Error('fix did not start on the PR branch');
  if (process.env.TEST_FIX_BASE) {
    const pushed = git('ls-remote', 'origin', `refs/heads/${branch}`).split('\t')[0];
    if (pushed !== git('rev-parse', 'HEAD').trim() || git('rev-parse', 'HEAD^2').trim() !== process.env.TEST_FIX_BASE) {
      throw new Error('the default branch was not merged and pushed before the agent ran');
    }
  }
  if (process.env.TEST_FIX_CONFLICT) {
    if (!git('ls-files', '--unmerged').trim() || !readFileSync(process.env.BATON_INSTRUCTIONS, 'utf8').includes('resolve its conflicts first')) {
      throw new Error('fix did not get the in-progress merge and conflict instructions');
    }
    if (process.env.TEST_FIX_CONFLICT === 'ours') git('restore', '--ours', '--', 'change.txt');
    else writeFileSync('change.txt', 'Resolved change\n');
    git('add', 'change.txt');
  }
  if (process.env.TEST_FIX_TEST_SCRIPT) {
    writeFileSync('package.json', '{"scripts":{"test":"exit 0"}}');
    git('add', 'package.json');
  }
  git('commit', '--allow-empty', '-m', 'Address review');
  git('push', 'origin', 'HEAD');
  if (process.env.TEST_FIX_SWITCH_BACK) git('switch', 'main');
} else if (leg === 'reconcile') {
  console.log(`delivered ${process.env.TEST_DELIVERED_SHA} fixture change verified`);
} else if (leg === 'merge') {
  if (process.env.TEST_MERGE_NOT_RUN) { console.error('the merge agent ran'); process.exit(3); }
  if (readFileSync(process.env.BATON_INSTRUCTIONS, 'utf8').includes('The stub owns the home write')) {
    if (process.env.TEST_REPLACE_ORIGIN) git('remote', 'set-url', 'origin', process.env.TEST_REPLACE_ORIGIN);
    const lines = [];
    if (process.env.TEST_READ_FINDINGS) {
      const findings = JSON.parse(execFileSync('gh', ['api', `repos/${process.env.TEST_FORGE_REPO}/pulls/7/comments`], { encoding: 'utf8' }));
      const closed = new Set(findings.filter(c => c.in_reply_to_id && c.body.startsWith('Resolved:')).map(c => c.in_reply_to_id));
      const open = findings.filter(c => !c.in_reply_to_id && c.body.startsWith('Should-fix: ') && !closed.has(c.id));
      if (open.length) {
        const { html_url } = JSON.parse(execFileSync('gh', ['api', `repos/${process.env.TEST_FORGE_REPO}/issues/7/comments`, '-X', 'POST', '-f',
          `body=Follow-up to T-1: preserve the pending item\n\ndepends_on: []\n\n${open.map(c => `${c.html_url}: ${c.body.slice('Should-fix: '.length)}`).join('\n')}`], { encoding: 'utf8' }));
        lines.push(`follow-up proposed: ${html_url}`);
      }
    }
    lines.push(process.env.TEST_HOME_LANDING_REFUSAL ?? 'ready-to-land');
    const output = lines.join('\n');
    if (process.env.TEST_MERGE_STDOUT) writeFileSync(process.env.TEST_MERGE_STDOUT, output);
    console.log(output);
    if (process.env.TEST_MERGE_EXIT_NONZERO) {
      console.error('delivery uncertain');
      process.exit(3);
    }
    process.exit(0);
  }
  const attempt = spawnSync('gh', ['pr', 'merge', pr], { encoding: 'utf8' });
  if (attempt.error) throw attempt.error;
  // An agent that reports a refusal exits normally. It is the shipped leg that must fail.
  if (attempt.status !== 0) {
    console.log(attempt.stderr.trim());
  } else if (process.env.TEST_MERGE_CODE_ONLY) {
    console.log('Merged the code repository PR');
  } else if (base === 'main') {
    git('merge', '--no-edit', ref);
    writeFileSync(ticket, readFileSync(ticket, 'utf8').replace('status: available', 'status: done'));
    git('commit', '-m', 'Close the merged ticket', '--', ticket);
    git('push', 'origin', 'HEAD:main');
  } else if (base === 'staging') {
    git('push', 'origin', `${ref}:refs/heads/staging`);
  } else {
    throw new Error(`unexpected merge base: ${base}`);
  }
} else {
  throw new Error(`unexpected agent leg: ${leg}`);
}
