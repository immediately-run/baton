// R-BTN-20 / S-BTN-378: host-side publisher; only the resulting pointer goes to Baton.
import { execFileSync } from 'node:child_process';
import { appendFileSync, closeSync, constants, fstatSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LEG_MASK_ENV, legMaskEnv, maskLegOutput, readMaskEnv, runnerConfigPath, secretValues, underBatonDirectory } from './mask';

const usage = 'baton archive-refused STATE_VIEW RUN_ID TENANT_HOST TRANSCRIPT_REPO GIT_REMOTE';

export function archiveRefusedMain(args: string[]) {
  if (args.length === 1 && args[0] === '--help') {
    process.stdout.write(`Usage: ${usage}\nPublish a masked refused-output spool to the transcript repository and queue its Baton pointer.\n`);
    return 0;
  }
  const [view, run, tenant, repo, remote] = args;
  if (args.length !== 5 || !view.endsWith('.view') || !/^r_[0-9A-HJKMNP-TV-Z]{26}$/.test(run)
    || !/^[a-z0-9](?:[a-z0-9.-]{0,126}[a-z0-9])?$/.test(tenant) || !repo || !remote) throw new Error(usage);

  const fd = openSync(`${view}.${run}.refused.jsonl`, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let text;
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error('invalid refused-output spool file');
    text = readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
  const record = JSON.parse(text);
  const claim = record?.claim_id;
  if (record?.refused_run !== run || !Number.isSafeInteger(claim) || claim < 1 || typeof record.outputs_json !== 'string'
    || Object.keys(record).length !== 3) {
    throw new Error('invalid refused-output spool record');
  }
  let names = legMaskEnv(process.env);
  if (names === null) throw new Error(`invalid ${LEG_MASK_ENV} (R-BTN-144)`);
  if (process.env[LEG_MASK_ENV] === undefined) {
    const config = runnerConfigPath(process.env);
    if (underBatonDirectory(config)) throw new Error('runner.json must be host configuration (R-BTN-144)');
    names = readMaskEnv(config) ?? [];
  }
  // The runner already masked its own environment. Match this process's values as they are
  // encoded inside the payload, then re-encode the envelope to keep the JSONL framing intact.
  const secrets = secretValues(process.env, names).map((value) => JSON.stringify(value).slice(1, -1));
  const payload = maskLegOutput(record.outputs_json, secrets);
  const archived = `${JSON.stringify({ claim_id: claim, refused_run: run, outputs_json: payload })}\n`;
  const path = `refused/${tenant}/${run}.jsonl`;
  // Use a private clone without a checkout: nothing in the archive tree can redirect a file write.
  const dir = mkdtempSync(join(tmpdir(), 'baton-refused-archive-'));
  const git = (argv: string[], input?: string) => execFileSync('git', argv, { cwd: dir, input, encoding: 'utf8', timeout: 60_000 }).trim();
  try {
    git(['clone', '--no-checkout', '--depth=1', '--', remote, '.']);
    const ref = git(['symbolic-ref', 'HEAD']);
    const blob = git(['hash-object', '-w', '--stdin'], archived);
    const entry = git(['ls-tree', 'HEAD', '--', path]);
    if (entry && entry !== `100644 blob ${blob}\t${path}`) throw new Error('the run already has a different archive entry');
    if (!entry) {
      git(['read-tree', 'HEAD']);
      git(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`]);
      const commit = git(['commit-tree', git(['write-tree']), '-p', 'HEAD', '-m', `Archive refused outputs for ${run}`]);
      git(['push', 'origin', `${commit}:${ref}`]);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const pointer = { repo, path, claim_id: claim, refused_run: run, pushed_at: new Date().getTime() };
  const spool = openSync(`${view}.spool.jsonl`,
    constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try { appendFileSync(spool, `${JSON.stringify(pointer)}\n`); }
  finally { closeSync(spool); }
  return 0;
}
