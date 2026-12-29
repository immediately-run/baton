#!/usr/bin/env node
// baton.mjs — `baton admin …` and `baton owner …` (BATON_SPEC §10.6 R-BTN-57/-58, R-BTN-66/-67):
// the one management path. Each command builds one request — `plan`, pure, so it is tested on its
// own — and authenticates it with the selected identity; Baton validates it with the functions of
// src/core/admin.ts on either host. Nothing here holds a rule of its own: a refusal is Baton's,
// printed as it came. `baton run` (§6.13 R-BTN-72) is the runner loop: it lives in src/runner
// (TypeScript, node-only), so scripts/baton-run.mjs bundles it first, the way start-local does.
//
//   baton key create FILE [--comment TEXT]     an API key (R-BTN-159), beside SSH keys: FILE for -i, FILE.pub its public line
//   baton home list | use <name> | add [<name>] --repository <id> [--origin <url>] [--checkout <path>]
//                | remove <name> | show    (B-121: the CLI's homes, ~/.config/baton/homes.json —
//                which home repository a command works when its argument names none; local, no
//                request. The home in force — --home <name|path>, then BATON_HOME, then the
//                file's default — supplies the repository a missing REPO or bare ticket id
//                reads in and the origin a missing --url/BATON_URL calls; the argument named
//                always wins, and a differing origin refuses, both named, R-BTN-56)
//   baton admin -i KEY repo add <forge path> --owner-key PUB[,PUB…] [--id ID (default: the path's last segment)]
//                [--forge github|gitlab|gitea|git] [--remote URL] [--web-base URL] [--default-branch main]
//                [--sync-workflow PATH] [--ci-identity none|github-actions|gitlab:<issuer>]
//                [--sync-key PUB[,…]] [--weight N]
//   baton admin -i KEY repo set ID [--weight N] [--remote URL] [--web-base URL]
//                [--sync-workflow PATH|none] [--ci-identity …]
//                [--add-owner-key PUB[,…]] [--add-sync-key PUB[,…]] [--remove-sync-key FP[,…]]
//   baton admin -i KEY repo retire ID [--yes]
//   baton admin -i KEY repo purge ID [--yes]
//   baton admin -i KEY grant REPO --key PUB [--hostname H] [--label L] [grant options below]
//   baton admin -i KEY probe add --key PUB --label L
//   baton admin -i KEY resource add NAME --scope account|service --schema FILE|JSON    (R-BTN-76)
//   baton admin -i KEY instance add NAME --serves a,b --repositories x,y
//   baton admin -i KEY capacity set <capability> <n>                         (R-BTN-178)
//   baton admin -i KEY capacity set <capability> --clear                     (R-BTN-178)
//   baton admin -i KEY capacity list
//   baton admin -i KEY settings set [--link-hosts a,b|none] [--session-hosts a,b|none]
//   baton admin -i KEY freeze | unfreeze | seal                          (R-BTN-88, §4.8: the move)
//   baton admin -i KEY export [--with-history]                           the owner state, written mode 0600
//   baton admin -i KEY import FILE                                       into an empty Baton, from an export
//                [--recommended-client VER|none] [--recommended-dibber VER]
//                — the instance settings (B-4, R-BTN-113, §13.1): each flag replaces its own
//                whole; none clears one to what stands without it (session_hosts: the deploy's
//                BATON_SESSION_HOSTS, default claude.ai; recommended_client: the code's own,
//                B-254 R-BTN-197 — raiseable, never below the code's)
//   baton admin -i KEY resource set INSTANCE (--available | --unavailable [--until ISO]) [--valid-for-s 1h] [--detail FILE|JSON]
//   baton blocked -i KEY TICKET                           baton blocked -i KEY --repository R --on KIND:REF [--transitive]
//   baton leg why -i KEY TICKET [LEG] [--runner-state FILE]
//                — why a ticket cannot move, or what waits on a ticket, a capability or a
//                decision (R-BTN-75); `--on decision:*` is every decision waiting on a person
//   baton admin -i KEY revoke FINGERPRINT [--yes]                  baton admin -i KEY open
//   baton admin -i KEY state      — what the dashboard draws, as JSON, read with the key (B-118)
//   baton owner -i KEY grant REPO --key PUB [--hostname H] [--label L] [--max-claims N]
//   baton owner -i KEY sync-key add REPO PUB --role sync
//   baton owner -i KEY sync-key revoke REPO FINGERPRINT [--yes]
//     [--capabilities a,b | [--add-capabilities a,b] [--remove-capabilities a,b]]
//     [--deliver-interactions | --no-deliver-interactions]
//   baton owner -i KEY revoke REPO FINGERPRINT [--yes]
//   baton owner -i KEY owners REPO (--add PUB | --remove FINGERPRINT [--yes])
//   baton owner -i KEY sign [--message TEXT] [--repo DIR] -- <paths>…   (B-127: a commit signed
//                the way require_signed_control counts — git's gpg.format ssh, the SSHSIG
//                namespace `git`, the key -i names; plain `git commit -S` with git configured
//                for the key is exactly as good)
//   baton owner -i KEY verify-config REPOSITORY [--checkout DIR]   (B-127: the agent-configuration
//                verifier — refuses (exit 1, naming paths and commits) when the checkout's agent
//                configuration (.claude/**, every CLAUDE.md and AGENTS.md, .mcp.json, plugin
//                manifests) was last changed in a commit no owner key signed; the owner installs
//                it outside the repository, in user-level settings or the environment's setup)
//   baton owner -i KEY policy show REPO                     — the signed read (R-BTN-189), as JSON
//   baton owner -i KEY policy diff REPO FILE                — the knobs FILE's document would change
//   baton owner -i KEY policy log REPO [--after N]          — the append-only change log
//   baton owner -i KEY policy set REPO FILE --base N [--dry-run] — compare-and-set on the version you read
//   baton owner -i KEY policy apply REPO PRESET --base N [--dry-run] — preview policy effects without writing
//   baton owner -i KEY policy floor add|remove REPO GUARANTEE --base N
//   baton owner -i KEY policy floor legacy-remove REPO NAME
//   baton owner -i KEY bar REPO --course C|'*' --tag T [--legs a,b] --applies claim|claim+advance
//                [--starts-at ISO] [--ends-at ISO] [--release-holders] --reason R
//   baton owner -i KEY bar lift REPO ID
//   baton owner -i KEY settings REPO [--required-bar LEG|'*' --course C|'*' [--except a,b] --tag-prefix P]… | --no-required-bars
//                             [--code-repos [<forge>:]<owner>/<name>[@<host>],… | none] [--forge-ids <repo id>,<owner id>]   (B-182, R-BTN-140)
//                             [--pushers (login|id)[@host],… | none] [--yes]                                                         (B-573, R-BTN-139)
//                Pusher lookups use <FORGE>_TOKEN on the public forge only. For a self-hosted forge,
//                set BATON_<FORGE>_PUSHER_ORIGIN (e.g. https://git.example.com:8443, no path or
//                trailing slash) and BATON_<FORGE>_PUSHER_TOKEN. Without a matching credential,
//                use id[@host] to write; owner grants displays the stored ID without a login.
//                [--retry-first-s 3600 --retry-factor 4 --retry-cap-s 14400 --max-failed 3 | --retry default] [--transcript-repos a,b]
//                [--runner-fault-tickets 3 --runner-fault-window-s 15m | --runner-fault-tickets default]
//                [--unblocked-workflow .github/workflows/F.yml | --unblocked-workflow none] [--remind-after-s 24h]
//                [--require-signed-control | --no-require-signed-control]   (B-127: control inputs
//                count only at commits an owner's human-only key signed; on tightens, off needs
//                an approvers.policy approver)
//   baton owner -i KEY courier add REPO --key PUB --asks owner[,…]      (R-BTN-80: a personal courier)
//   baton owner -i KEY courier revoke REPO FINGERPRINT
//   baton ticket resolve -i KEY TICKET RESTART [--condition ID]                (R-BTN-163)
//   baton owner -i KEY resolve REPO TICKET DECISION OPTION   — a sync-posted decision's answer (B-110: review-rounds-3 round)
//   baton owner -i KEY need met REPO TICKET INDEX [--] TEXT   — acknowledge a person need (one-based)
//                Use -- before one quoted TEXT argument to pass flag-shaped text literally.
//   baton repo -i KEY resolve [REPO] retry|park [--station S] [--since ISO-UTC] [--dry-run|--yes]
//   baton admin -i KEY repos                                         (B-90: the registry — one signed request, one JSON answer)
//   baton owner -i KEY grants REPO                    (B-90: the repository's owners, grants and settings, and the bars in force)
//   baton tickets order [REPO | --ready] [-i KEY] [--runner-state FILE]
//   baton board -i KEY REPO [--runner-state FILE]                    (B-90: the dashboard's view of one repository — its courses, head, mode, ready tickets)
//   baton run [--home <checkout|home name>] [--repository ID] [--course ID] [--capabilities a,b] [--beat-every-ms MS]
//             [--harness opencode|claude-code] [--verbose]   (R-BTN-72: the runner loop; a home
//             name resolves to its checkout, B-121)
//   baton archive-refused STATE_VIEW RUN_ID TENANT_HOST TRANSCRIPT_REPO GIT_REMOTE
//                — publish a run's masked refused outputs and queue the transcript pointer (R-BTN-20)
//   baton leg raise <type> --subject TEXT [--body <file>] [--restarts <json>] [--default <id>]
//                [--severity critical|high|normal]   (R-BTN-160, R-BTN-195; B-234)
//                 — raise a condition from the leg this runs in, on its channel: the runner
//                   checks it and answers on the channel; `interact` asks a person into this
//                   leg's agent session and returns at once; the subject and body never leave
//                   the runner's log
//   baton leg replay <repository>:<ticket> <leg> [--run <n> | --run-id <id>] [-i KEY]
//                [--against <sha>] [--accept-moved] [--home DIR] [--env NAME]… [--report FILE]
//                 — re-run one recorded leg run without a claim, writing nothing to Baton
//                (R-BTN-84): the course's scripts at the recorded snapshot, the ticket's code at
//                its recorded head, the inputs checked by digest, a masked local report
//   baton ticket -i KEY history TICKET [--stream overrides] [--before ID] [--limit N] (R-BTN-81)
//   baton landing preview FORGE HTTPS_REPOSITORY BRANCH COVERAGE.json   (read-only)
//   baton ticket -i KEY show TICKET                        — the ticket as Baton holds it (B-126): who
//                last pushed it and its brief's mark (B-127) printed first, then the ticket as JSON
//   baton decision list -i KEY [REPOSITORY] [--watch | --all]
//                — the CLI courier (R-BTN-80): claims the key's notices, prints them as text and
//                marks them sent; --watch asks once a minute; --all lists every open decision it delivers
//   baton decision answer -i KEY <repository>:<id> <option> [--ref REF]
//                — a person's answer to the ticket's queued person leg, a std:decision@1 (R-BTN-116);
//                signed with an owner key of the repository or a human-only key; --ref names the
//                answer for idempotence when it rode a commit (R-BTN-39)
//
//   baton queue add <repository>:<id>[@leg] | list | remove <repository>:<id> [--home DIR]
//                — this host's local work queue for the runners on one home checkout (R-BTN-202):
//                an order goes first through the ordinary claim and waits through outages
//
//   baton repo sync [--root DIR] [--url URL] [--latest BRANCH] [--facts FILE] [--sync-key FILE] [--busy-retry S]
//   baton repo init [--course C] [--source-branch BRANCH] [--agent opencode|claude-code] [--agent-command CMD] [--override LEG]…
//                   [--eject tickets|stations] [--pin owner/name@commit] [--force]
//   baton repo init --check [--course C]   — compare generated leg stubs to their pinned source
//   baton repo init --check --diff BASE HEAD [--course C] — show resolved course changes between commits
//   baton repo migrate-markers [--root DIR]   — the one-time fold of the retired .baton/markers.jsonl into the tickets (B-100)
//                — a repository's own sync and scaffold (§2f R-BTN-74, R-BTN-131)
//   baton tickets new | claim | set | done
//                — retired (B-326): ticket files are Dibber's to write; each names its dibber command
//   baton tickets check <id> --claimable [-i KEY] [--url URL] [--offline]
//                — what a claim must know first, writing nothing (B-129, B-326): Baton's board,
//                history and branch-holder query, read with the key -i names (else
//                BATON_KEY_FILE); past its course's start a false `available` is a takeover (the
//                station, ready leg, PRs and branches printed), while the git lock and a parked or
//                closed status are not claimable; another live claim, an undone dependency or a
//                rule amended since the ticket answered for it (until a rules re-read note) is
//                not claimable either. Exit 0 and `dibber claim <id>`, 1 and why not; an
//                unanswered read exits 2 unless --offline
//   baton tickets check [<id>] [--repo DIR] [--quiet]
//                — check this repository's ticket source without posting it: ids, the board
//                post's validation, depends_on targets and cycles, (with check.depends_line in
//                .baton/baton.json) each **Depends on:** line, (with check.sections_since) the
//                ### Trust and ### Invariants sections (with check.sections_from_id, the _filed
//                line from that id on), and the generated "How tickets work" page;
//                exit 1 naming every finding (B-111, B-112); live tickets citing a rule amended
//                since they were filed are listed, never a finding (R-BTN-74).
//                With <id>, report non-blocking filing warnings for that ticket (B-444).
//   baton tickets --help
//                — the commands, the tags Baton reads and their meanings, the Requires: clause (B-112)
//   baton request "<one sentence>" --course C [--repo DIR] [--branch B] [--remote R]
//                [--forge github|gitlab|gitea|git]
//                — start a course from one sentence, no hand-written ticket (B-98, R-BTN-131):
//                files ONE request ticket (the sentence as title and description, course: C,
//                status available, tags [request], the next free id under the repository's own prefix) as one commit pushed
//                straight to the repository's default branch — --branch, else the checkout's
//                origin/HEAD, else main — retrying on a moved head. It is a REPOSITORY command,
//                not an API call: the push triggers the sync, the board places the ticket, and
//                the next claim starts C. C's .baton/courses/C/course.json must say
//                starts_from: request (create-spec, build-app), and .baton/baton.json must list
//                it; an ordinary course keeps its hand-filed tickets. Where the forge refuses
//                the push as protected (B-174), the same commit lands on baton-request/<ID> and
//                a PR opens from it with the caller's forge credential (GITHUB_TOKEN,
//                GITLAB_TOKEN, GITEA_TOKEN) — the adapter --forge names, else github on
//                github.com; no credential prints the branch and exits non-zero, and any other
//                refusal stays git's own words.
//
//   baton test-course <repository root> <course> [--base REF] [--board FILE]
//                — the course test kit (§2d, R-BTN-64/-65; R3-1248): the working tree's .baton/ is
//                the proposal, REF's the course in force (default: origin/HEAD, else origin/main;
//                none resolving is an error — `--base none` skips the removal rule on purpose),
//                FILE a board payload placing the live tickets. Runs a local Baton; needs no URL or key.
//
// When a command needs a key file, omit -i KEY to use BATON_KEY_FILE (R-BTN-127).
// Owner API commands and reads accept --proxy-bearer in place of a key file (R-BTN-159).
// The URL is `--url`, else BATON_URL, else the home in force's origin (B-121), else
// https://baton.immediately.run.
import { git } from '../src/defaults/git.mjs';
import { forgeConnection, tokenOf } from '../src/defaults/forges/connection.mjs';
import { consentAsk } from '../src/shared/dependencyConsent.mjs';
import { provenanceLabel, PROVENANCE_LIMIT } from '../src/shared/provenanceLabel.mjs';
import { definitionOf } from '../src/shared/publicVocabulary.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, fsyncSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { signMessage, signingKey } from '../src/client/sign.mjs';
import { confirmSigning } from '../src/client/confirmSigning.mjs';
import { PROXY_BEARER, send } from '../src/client/send.mjs';
import { listSecrets, replaceRunnerKey, secretAdmin, updateOwnerSeed } from './secretCommands.mjs';
import { concurrencyCommand, runnerCachePath } from '../src/runner/concurrencySocket.mjs';
/** @typedef {import('../src/client/send.mjs').BatonFetch} BatonFetch */
import { DEFAULT_URL, homesPath, requireIdentityFile } from '../src/client/config.mjs';
export { send, DEFAULT_URL, homesPath };
import { clientVersion, packageVersion, workingTreeOf } from '../src/client/version.mjs';
import { compareVersions, parseVersion } from '../src/shared/versions.mjs';
import { takeRunnerCredentials } from '../src/runner/credentials.mjs';

/** The package the pinned release command names (B-138): `npx --yes @immediately-run/baton@<version>`. */
export const PINNED_PACKAGE = '@immediately-run/baton';
const UNITS = { m: 60_000, h: 3_600_000, d: 86_400_000 };

/** argv after the command: flags (each `--name value`, or a bare boolean) and positionals. The
 *  `--required-bar` groups keep their order, so each takes the flags that follow it. With
 *  `allowed`, a flag the command does not take is refused — never silently dropped (round 3, 3-A-1). */
/** @param {readonly string[]} argv @param {readonly string[]} [booleans] @param {readonly string[] | null} [allowed] */
export function parseArgs(argv, booleans = [], allowed = null, positionals = Infinity) {
  /** @type {Record<string, string | true | undefined>} */
  const flags = {};
  const positional = [];
  /** @type {{leg: string, course?: string, except?: string, 'tag-prefix'?: string}[]} */
  const groups = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--') && a !== '-i') {
      // A command's own flags are refused misspelled with one dash or a typographic dash, and a
      // positional it does not take is refused — never silently dropped (round 3, 3-A-1, adjudicated).
      if (allowed && /^[-\u2010-\u2015\u2212]/.test(a)) throw new Error(`${a}: not a flag of this command (flags are --name)`);
      if (positional.length >= positionals) throw new Error(`${a}: this command takes no further argument`);
      positional.push(a);
      continue;
    }
    const name = a === '-i' ? 'identity' : a.slice(2);
    if (allowed && !allowed.includes(name) && !booleans.includes(name)) throw new Error(`${a}: not a flag of this command`);
    if (booleans.includes(name)) {
      flags[name] = true;
      continue;
    }
    const value = argv[++i];
    if (value === undefined || value.startsWith('--') || value === '-i') throw new Error(`${a} needs a value`);
    if (name === 'required-bar') groups.push({ leg: value });
    else if (groups.length && ['course', 'except', 'tag-prefix'].includes(name) && flags['required-bar-mode']) groups.at(-1)[name] = value;
    else flags[name] = value;
    if (name === 'required-bar') flags['required-bar-mode'] = true;
  }
  delete flags['required-bar-mode'];
  return { flags, positional, groups };
}

const list = (v) => (v == null ? undefined : String(v).split(',').map((x) => x.trim()).filter(Boolean));
const need = (v, what) => {
  if (v == null || v === '') throw new Error(`${what} is required`);
  return v;
};
function requestIdentity(flags, role) {
  if (!flags['proxy-bearer']) return requireIdentityFile(flags.identity, role);
  if (flags.identity !== undefined) throw new Error('choose either -i KEY or --proxy-bearer');
  return PROXY_BEARER;
}
/** B-121: the planning half of the home in force — the repository a missing positional REPO
 *  reads in, and the homes to list when none is in force (never a silent pick). The resolution
 *  itself (flag, BATON_HOME, default; the origin) is `homesContext`'s, below. */
const repoOrHome = (given, home, what = 'the repository id') => {
  if (given != null && given !== '') return given;
  if (home?.repository != null) return home.repository;
  if (home?.names?.length) throw new Error(`no home in force and no repository named — name one, or baton home use one of: ${home.names.join(', ')} (B-121)`);
  throw new Error(`${what} is required`);
};
/** B-121: a ticket argument — `<repository>:<id>`, or a bare local id in the home in force; the
 *  unique-among-the-key's-repositories reading (R-BTN-127, R-BTN-47) applies only when no home
 *  is in force, because "the default" should mean what it says. */
const ticketArg = (t, home) => {
  const s = String(t);
  const i = s.indexOf(':');
  if (i >= 1) return { repository: s.slice(0, i), local: s.slice(i + 1) };
  // A colon at index 0 names no repository: a malformed qualified id keeps its parse refusal
  // also with a home in force (round 1) — never a bogus request for a local id that begins `:`.
  if (i === 0) throw new Error('the ticket is <repository>:<id>');
  if (home?.repository != null) return { repository: home.repository, local: s };
  if (home?.names?.length) throw new Error(`no home in force and no repository named — name one, or baton home use one of: ${home.names.join(', ')} (B-121)`);
  throw new Error('the ticket is <repository>:<id>');
};
const time = (v, what) => {
  if (v == null) return undefined;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) throw new Error(`${what}: not a date (${v})`);
  return t;
};
/** @param {string} v */
export function duration(v) {
  const m = /^(\d+)([mhd])$/.exec(v);
  if (!m) throw new Error(`a duration is like 30m, 1h or 2d, not ${v}`);
  return Number(m[1]) * UNITS[m[2]];
}

/** The version of the package this CLI ships in and the
 *  `Baton-Client` value every request names (R-BTN-197, B-254): `src/client/version.mjs`'s, the leaf
 *  the runner's bundle also takes, re-exported where they have always been imported from. */
export { clientVersion, packageVersion, workingTreeOf } from '../src/client/version.mjs';

/** A word that keeps the shell it is copied into reading one argument (round 1): the refusal's
 *  suggested command must survive a key path with a space in it. */
const sh = (v) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(v) ? v : `'${v.replaceAll("'", `'\\''`)}'`);

/** B-469: only public package metadata goes into the hint. A local tag does not prove
 *  publication, so an unavailable registry leaves the version for the operator to verify. */
async function publishedPin() {
  const checkout = packageVersion();
  if (checkout == null || !parseVersion(checkout)) return null;
  try {
    const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(PINNED_PACKAGE)}`, {
      headers: { Accept: 'application/vnd.npm.install-v1+json' },
      redirect: 'error', signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return null;
    const { versions } = await response.json();
    if (!versions || typeof versions !== 'object' || Array.isArray(versions)) return null;
    let pin = null;
    for (const version of Object.keys(versions)) {
      if (parseVersion(version) && compareVersions(version, checkout) <= 0 && (pin == null || compareVersions(version, pin) > 0)) pin = version;
    }
    return pin;
  } catch {
    return null;
  }
}

/** The B-138 refusal: the pinned command for the same argv. */
async function workingTreeRefusal(argv) {
  const version = await publishedPin();
  const pin = version == null
    ? `Could not confirm a published version at or below this checkout's version. Check npm view ${PINNED_PACKAGE} version and replace <version> with a published version.`
    : `${version} is the newest published version at or below this checkout's version.`;
  return `an owner or administrator key runs a released CLI only — this one runs from the git working tree at ${workingTreeOf()}, whose code a push changes (B-138).
${pin}
Run the pinned command outside the Baton checkout: npx can select the local package here. Adjust any relative paths for the new directory.
  npx --yes ${sh(`${PINNED_PACKAGE}@${version ?? '<version>'}`)} ${argv.map(sh).join(' ')}
Or pass --dev to override, for this checkout's own development.`;
}

/** Where `--dev` sits as this guard's flag, not as a flag *value* (round 1): `--capabilities
 *  --dev` is the capability string "--dev", not the override — stripping it would bypass this
 *  guard and mangle the command. A `--dev` right after a flag that takes a value is that value;
 *  the owner and administrator commands' value-less flags (parseArgs booleans) are named here so
 *  `--yes --dev` still counts. An unknown boolean is read as value-taking, which refuses rather
 *  than bypasses — the safe direction. */
const GRANT_SWITCHES = ['deliver-interactions', 'no-deliver-interactions'];
const NO_VALUE_FLAGS = new Set(['proxy-bearer', 'transitive', 'available', 'unavailable', 'clear', 'yes', 'json', 'release-holders', 'stop-holder', 'no-required-bars', 'require-signed-control', 'no-require-signed-control', 'watch', 'all', 'confirm', 'api-keys', 'no-api-keys', 'dry-run', 'no-hold', ...GRANT_SWITCHES]);
function devFlagPositions(argv) {
  const at = [];
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === '--') break;   // `owner sign … -- <paths>`: everything after is a path
    if (argv[i] !== '--dev') continue;
    const prev = argv[i - 1];
    const name = prev === '-i' ? 'identity' : prev === '-m' ? 'message' : prev.startsWith('--') ? prev.slice(2) : null;
    if (name != null && !NO_VALUE_FLAGS.has(name)) continue;   // the previous flag eats this one
    at.push(i);
  }
  return at;
}

/**
 * The request a command makes: `{method, path, body}`. `readKey(path)` reads a public key file
 * (or returns the argument when it is a key line itself). Pure: no network, no signing.
 * `home` (B-121) is the home in force's planning half — `{repository, names}` from
 * `homesContext` — supplying the repository a missing positional REPO or bare ticket id reads
 * in; a positional REPO or a qualified id always wins over it.
 */
/** @param {string} role
 * @param {string[]} argv
 * @param {(path: string) => string} [readKey]
 * @param {(path: string) => string} [readJson]
 * @param {{repository: string | null, names: string[]} | null} [home]
 * @returns {{method: string, path: string, body?: Record<string, unknown>, file?: string, readFile?: string, confirm?: {question: string, yes: boolean}, stopLookup?: string, resolveCodeRepos?: {repository: string, offline: {repo_id: string, owner_id: string} | null}, resolvePushers?: {repository: string, entries: PusherEntry[], yes: boolean}}}
 */
export function plan(role, argv, readKey = (p) => (/^(ssh|sk|ecdsa)-/.test(p) ? p : readFileSync(p, 'utf8').trim()), readJson = (p) => readFileSync(p, 'utf8'), home = null) {
  const [cmd, ...rest] = argv;
  if (role === 'help') {
    parseArgs(argv, [], [], 0);
    return { method: 'GET', path: '/v1/actions' };
  }
  const enc = encodeURIComponent;
  const owner = (repo) => `/v1/owner/${enc(repo)}`;
  const admin = '/v1/admin';
  const ask = (question, yes) => ({ question, yes: !!yes });
  const numericId = (value, label) => {
    if (!/^[1-9]\d*$/.test(value ?? '') || !Number.isSafeInteger(Number(value))) throw new Error(`${label} must be a positive integer`);
    return Number(value);
  };
  if (role === 'ticket' && cmd === 'resolve') {
    const { flags, positional } = parseArgs(rest, ['json'], ['condition'], 2);
    const { repository, local } = ticketArg(need(positional[0], 'the ticket'), home);
    return { method: 'POST', path: `${owner(repository)}/tickets/${enc(`${repository}:${local}`)}/resolve`, body: {
      restart: need(positional[1], 'the restart'), ...(flags.condition == null ? {} : { condition_id: numericId(flags.condition, '--condition') }),
    } };
  }
  if ((role === 'ticket' && ['hold', 'unhold', 'expedite'].includes(cmd)) || (role === 'leg' && cmd === 'stop')) {
    const stop = role === 'leg';
    const { flags, positional } = parseArgs(rest, ['json', ...(stop ? ['yes'] : cmd === 'hold' ? ['stop-holder', 'yes'] : cmd === 'expedite' ? ['clear'] : [])], [], 1);
    const { repository, local } = ticketArg(need(positional[0], 'the ticket'), home);
    const ticket = `${repository}:${local}`;
    const target = `/v1/repositories/${enc(repository)}/tickets/${enc(local)}`;
    if (stop) return {
      method: 'POST', path: '/v1/runners/{to_runner_id}/messages', body: { kind: 'release', payload: { ticket_id: ticket, reason: 'requested' }, confirm: true },
      stopLookup: target, confirm: ask(`stop the leg on ${ticket}?`, flags.yes),
    };
    return { method: 'POST', path: `${target}/overrides`,
      body: cmd === 'expedite' ? { expedite: !flags.clear } : { hold: cmd === 'hold', ...(flags['stop-holder'] ? { stop_holder: true, confirm: true } : {}) },
      ...(flags['stop-holder'] ? { confirm: ask(`hold ${ticket} and stop its current holder?`, flags.yes) } : {}),
    };
  }
  if (role === 'runner' && (cmd === 'status' || cmd === 'wind-down')) {
    const { positional } = parseArgs(rest, ['json'], [], 1);
    const runner = numericId(positional[0], 'runner id');
    return { method: 'POST', path: `/v1/runners/${runner}/messages`,
      body: { to_runner_id: runner, kind: cmd === 'status' ? 'status_request' : 'wind-down' } };
  }
  const [verb, ...targets] = rest;
  if (role === 'owner' && cmd === 'need' && verb === 'met') {
    const end = targets.indexOf('--');
    const { positional } = parseArgs(end < 0 ? targets : targets.slice(0, end), ['json'], [], end < 0 ? 4 : 3);
    if (end >= 0 && targets.length > end + 2) throw new Error('pass one exact need text argument after --');
    const [repo, ticket, index, plainText] = positional;
    const text = end < 0 ? plainText : targets[end + 1];
    return { method: 'POST', path: `${owner(need(repo, 'the repository'))}/tickets/${enc(need(ticket, 'the ticket'))}/needs/met`,
      body: { index: numericId(index, 'need index'), text: need(text, 'the exact need text') } };
  }
  if (role === 'admin' && cmd === 'claim' && ['reap', 'fence-clear', 'confirm', 'release'].includes(verb)) {
    const { flags, positional } = parseArgs(targets, ['json', 'yes'], [], 1);
    const id = numericId(positional[0], 'claim id');
    return { method: 'POST', path: `${admin}/claims/${id}/${verb}`, body: { confirm: true }, confirm: ask(`${verb} claim ${id}?`, flags.yes) };
  }
  if (role === 'admin' && cmd === 'adoption' && verb === 'confirm') {
    const { flags, positional } = parseArgs(targets, ['json', 'yes'], [], 1);
    const { repository, local } = ticketArg(need(positional[0], 'the ticket'), home);
    const ticket = `${repository}:${local}`;
    return { method: 'POST', path: `${admin}/adoptions/${enc(ticket)}/confirm`, body: { confirm: true }, confirm: ask(`confirm adoption of ${ticket}?`, flags.yes) };
  }
  if (role === 'scope' && cmd === 'resolve') {
    const { positional } = parseArgs(rest, ['json'], [], 1);
    return { method: 'POST', path: `/v1/scope/${numericId(positional[0], 'finding id')}/resolve`, body: {} };
  }
  if (role === 'repo' && cmd === 'resync') {
    const { positional } = parseArgs(rest, ['json'], [], 1);
    const repository = repoOrHome(positional[0], home);
    return { method: 'POST', path: `/v1/repositories/${enc(repository)}/resync`, body: { repository } };
  }
  if (role === 'repo' && cmd === 'resolve') {
    const { flags, positional } = parseArgs(rest, ['dry-run', 'json', 'yes'], ['station', 'since'], 2);
    const [repo, answer] = positional.length === 1 ? [undefined, positional[0]] : positional;
    if (answer !== 'retry' && answer !== 'park') throw new Error('the answer must be retry or park');
    const repository = repoOrHome(repo, home);
    return { method: 'POST', path: `/v1/repositories/${enc(repository)}/resolve`, body: {
      decision: 'baton.retries', answer, ...(flags.station !== undefined ? { station: flags.station } : {}),
      ...(flags.since !== undefined ? { since: flags.since } : {}),
      ...(flags['dry-run'] ? { dry_run: true } : { confirm: true }),
    }, ...(flags['dry-run'] ? {} : { confirm: ask(`${answer} retry decisions in ${repository}?`, flags.yes) }) };
  }
  if (role === 'admin' && cmd === 'repo' && ['accept-post', 'cutover'].includes(verb)) {
    const { flags, positional } = parseArgs(targets, ['json', ...(verb === 'cutover' ? ['yes'] : [])], [], verb === 'accept-post' ? 2 : 1);
    const repository = repoOrHome(positional[0], home);
    if (verb === 'accept-post') return { method: 'POST', path: `${admin}/board/accept`, body: { repository, sha: need(positional[1], 'the held post SHA') } };
    return { method: 'POST', path: `${admin}/cutover`, body: { repository, confirm: true }, confirm: ask(`cut over ${repository}?`, flags.yes) };
  }
  if (role === 'leg' && cmd === 'why') {
    const { flags, positional } = parseArgs(rest, [], ['runner-state'], 2);
    const { repository, local } = ticketArg(need(positional[0], 'the ticket, <repository>:<id>'), home);
    const query = new URLSearchParams({ ...(positional[1] && { leg: positional[1] }), ...(flags['runner-state'] && { runner: 'me' }) });
    return { method: 'GET', path: `/v1/repositories/${encodeURIComponent(repository)}/tickets/${encodeURIComponent(local)}/prerequisites${query.size ? `?${query}` : ''}`,
      ...(flags['runner-state'] && { runnerState: flags['runner-state'] }) };
  }
  if (role === 'blocked') {
    // R-BTN-75: a GET any key granted on the repository, an owner of it or an administrator signs.
    const { flags, positional } = parseArgs(argv, ['transitive'], ['on', 'repository'], 1);
    if (flags.on) {
      if (positional.length) throw new Error('baton blocked --on KIND:REF takes no ticket');
      const q = new URLSearchParams({ on: flags.on, ...(flags.transitive ? { transitive: '1' } : {}) });
      return { method: 'GET', path: `/v1/repositories/${encodeURIComponent(repoOrHome(flags.repository, home, '--repository (with --on)'))}/blocked?${q}` };
    }
    const { repository, local } = ticketArg(need(positional[0], 'the ticket, <repository>:<id>'), home);
    return { method: 'GET', path: `/v1/repositories/${encodeURIComponent(repository)}/tickets/${encodeURIComponent(local)}/blocks` };
  }
  if (role === 'ticket') {
    // R-BTN-81: a ticket's history, newest first — signed by an owner, an administrator or a key
    // granted on its repository, the principals of its blocks. B-126 (R-BTN-194): `show` reads
    // the ticket itself, the same three ways. B-121: a bare local id reads in the home in force.
    const ticket = (t) => ticketArg(t, home);
    if (cmd === 'history') {
      const { flags, positional } = parseArgs(rest, [], ['before', 'limit', 'stream'], 1);
      const t = ticket(need(positional[0], 'the ticket, <repository>:<id>'));
      const q = new URLSearchParams({ ...(flags.before ? { before: flags.before } : {}), ...(flags.limit ? { limit: flags.limit } : {}) });
      if (flags.stream !== undefined) {
        if (flags.stream !== 'overrides') throw new Error('--stream must be overrides');
        q.set('stream', flags.stream);
      }
      return { method: 'GET', path: `/v1/repositories/${encodeURIComponent(t.repository)}/tickets/${encodeURIComponent(t.local)}/history${q.size ? `?${q}` : ''}` };
    }
    if (cmd === 'show') {
      const { positional } = parseArgs(rest, [], [], 1);
      const t = ticket(need(positional[0], 'the ticket, <repository>:<id>'));
      return { method: 'GET', path: `/v1/repositories/${encodeURIComponent(t.repository)}/tickets/${encodeURIComponent(t.local)}` };
    }
    throw new Error('baton ticket history TICKET [--stream overrides] [--before ID] [--limit N] | baton ticket show TICKET');
  }
  if (role === 'tickets' && (cmd === 'order' || cmd === 'list')) {
    const { flags, positional } = parseArgs(rest, ['ready'], ['runner-state'], 1);
    if (flags.ready && positional.length) throw new Error('--ready lists the runner’s offers across all its repositories');
    return { method: 'GET', path: flags.ready ? '/v1/runner/recommendations?all=1'
      : `/v1/repositories/${encodeURIComponent(repoOrHome(positional[0], home))}/tickets`,
      runnerState: flags['runner-state'], ticketOrder: flags.ready ? 'ready' : cmd === 'list' ? 'list' : 'repository' };
  }
  if (role === 'board') {
    // B-90: the board of one repository, as the dashboard reads it — a GET any key granted on the
    // repository, an owner of it or an administrator signs. B-121: the repository may come from
    // the home in force.
    const { flags, positional } = parseArgs(argv, [], ['runner-state'], 1);
    return { method: 'GET', path: `/v1/repositories/${encodeURIComponent(repoOrHome(positional[0], home))}/board`,
      ...(flags['runner-state'] ? { runnerState: flags['runner-state'] } : {}) };
  }
  if (role === 'report' && cmd === 'soak') {
    const { flags, positional } = parseArgs(rest, ['json'], ['from', 'to', 'max-idle-share', 'max-stale-s'], 1);
    const query = new URLSearchParams();
    for (const key of ['from', 'to', 'max-idle-share', 'max-stale-s']) {
      if (typeof flags[key] === 'string') query.set(key, flags[key]);
    }
    return { method: 'GET', path: `/v1/repositories/${enc(repoOrHome(positional[0], home))}/report/soak${query.size ? `?${query}` : ''}` };
  }
  if (role === 'admin') {
    if (cmd === 'repos') {
      // B-90: the registry, read-only.
      parseArgs(rest, [], [], 0);
      return { method: 'GET', path: '/v1/admin/repositories' };
    }
    if (cmd === 'repo') {
      const [sub, target, ...more] = rest;
      if (sub === 'add') {
        const { flags } = parseArgs(more, [], ['id', 'forge', 'remote', 'web-base', 'default-branch', 'sync-workflow', 'ci-identity',
          'sync-key', 'weight', 'owner-key'], 0);
        const path = need(target, 'the repository (its forge path, owner/name)');
        const keys = (list(flags['sync-key']) ?? []).map((k) => ({ public_key: readKey(k), role: 'sync' }));
        return { method: 'POST', path: '/v1/admin/repositories', body: {
          id: flags.id ?? path.split('/').at(-1).toLowerCase(), github: path, default_branch: flags['default-branch'] ?? 'main',
          ...(flags.forge ? { forge: flags.forge } : {}), ...(flags.remote ? { remote: flags.remote } : {}), ...(flags['web-base'] ? { web_base: flags['web-base'] } : {}),
          ...(flags['sync-workflow'] ? { sync_workflow: flags['sync-workflow'] } : {}),
          ...(flags['ci-identity'] ? { ci_identity: ciIdentity(flags['ci-identity']) } : {}), ...(keys.length ? { sync_keys: keys } : {}),
          ...(flags.weight ? { weight: Number(flags.weight) } : {}),
          owner_keys: need(list(flags['owner-key']), '--owner-key').map(readKey),
        } };
      }
      if (sub === 'set') {
        const { flags } = parseArgs(more, [], ['weight', 'remote', 'web-base', 'sync-workflow', 'ci-identity',
          'add-owner-key', 'add-sync-key', 'remove-sync-key'], 0);
        const add = (list(flags['add-sync-key']) ?? []).map((k) => ({ public_key: readKey(k), role: 'sync' }));
        const workflow = (v) => (v === 'none' ? null : v);
        const body = {
          id: need(target, 'the repository id'), ...(flags.weight ? { weight: Number(flags.weight) } : {}),
          ...(flags.remote ? { remote: flags.remote } : {}), ...(flags['web-base'] ? { web_base: flags['web-base'] } : {}),
          ...(flags['sync-workflow'] ? { sync_workflow: workflow(flags['sync-workflow']) } : {}),
          ...(flags['ci-identity'] ? { ci_identity: ciIdentity(flags['ci-identity']) } : {}),
          ...(flags['add-owner-key'] ? { owner_keys_add: list(flags['add-owner-key']).map(readKey) } : {}), ...(add.length ? { sync_keys_add: add } : {}),
          ...(flags['remove-sync-key'] ? { sync_keys_remove: list(flags['remove-sync-key']) } : {}),
        };
        if (Object.keys(body).length === 1) throw new Error('baton admin repo set ID names at least one change');
        const remove = body.sync_keys_remove;
        return { method: 'POST', path: '/v1/admin/repositories', body: remove?.length ? { ...body, confirm: true } : body,
          ...(remove?.length ? { confirm: { question: `revoke sync keys ${remove.join(', ')} on ${body.id}?`, yes: false, terminalOnly: true } } : {}) };
      }
      if (sub === 'retire' || sub === 'purge') {
        const { flags } = parseArgs(more, ['yes'], [], 0);
        // §12.2: the CLI asks or takes --yes, and the body carries confirm: true.
        const id = need(target, 'the repository id');
        return sub === 'purge' ? {
          method: 'POST', path: '/v1/admin/repositories/purge', body: { id, confirm: true },
          confirm: { question: `purge ${id}? this permanently deletes the retired arena's records and frees its id`, yes: !!flags.yes },
        } : {
          method: 'POST', path: '/v1/admin/repositories', body: { id, retire: true, confirm: true },
          confirm: { question: `retire ${id}? everything scoped to it ends — sessions, keys, grants, claims — and its id stays reserved until purged`, yes: !!flags.yes },
        };
      }
      throw new Error('baton admin repos | baton admin repo add|set|retire|purge');
    }
    if (cmd === 'grant') {
      const { flags, positional } = parseArgs(rest, GRANT_SWITCHES, GRANT_FLAGS, 1);
      return { method: 'POST', path: '/v1/admin/grants', body: grantBody(flags, readKey, { repository: repoOrHome(positional[0], home) }) };
    }
    if (cmd === 'probe' && rest[0] === 'add') {
      const { flags } = parseArgs(rest.slice(1), [], ['key', 'label', 'instances'], 0);
      return { method: 'POST', path: '/v1/admin/probes', body: { public_key: readKey(need(flags.key, '--key')), label: need(flags.label, '--label'), instances: list(flags.instances) ?? [] } };
    }
    if (cmd === 'revoke') {
      const { flags, positional } = parseArgs(rest, ['yes'], [], 1);
      const fp = need(positional[0], 'the key fingerprint');
      return {
        method: 'POST', path: `/v1/admin/keys/${encodeURIComponent(fp)}/revoke`, body: { confirm: true },
        confirm: { question: `revoke key ${fp} throughout this Baton?`, yes: !!flags.yes },
      };
    }
    if (cmd === 'open') {
      parseArgs(rest, [], [], 0);
      return { method: 'POST', path: '/v1/admin/login-links', body: {} };
    }
    if (cmd === 'state') {
      // B-118: the dashboard's state, read with the key — no session, no Access login.
      parseArgs(rest, [], [], 0);
      return { method: 'GET', path: '/v1/admin/state' };
    }
    // R-BTN-88 (§4.8, R3-1258): the move — freeze, unfreeze, seal, export, import. Each is one
    // signed request; the export is read (mode 0600 by the writer), the import one file in.
    if (cmd === 'freeze' || cmd === 'unfreeze' || cmd === 'seal') {
      const { flags } = parseArgs(rest, [], [], 0);
      if (Object.keys(flags).length) throw new Error(`baton admin ${cmd} takes no flags`);
      return { method: 'POST', path: `/v1/admin/${cmd}`, body: {} };
    }
    if (cmd === 'export') {
      const { flags } = parseArgs(rest, ['with-history'], [], 0);
      return { method: 'GET', path: `/v1/admin/export${flags['with-history'] ? '?with_history=1' : ''}`, file: `baton-owner-state-${new Date().toISOString().replace(/[:.]/g, '-')}.json` };
    }
    if (cmd === 'import') {
      const { flags, positional } = parseArgs(rest, [], [], 1);
      void flags;
      return { method: 'POST', path: '/v1/admin/import', readFile: need(positional[0], 'the export file') };
    }
    if (cmd === 'resource' && rest[0] === 'add') {
      // R-BTN-76 (B-168): two scopes — `account` and `service`; a runner's instances are its
      // repository's, never one it declares.
      const { flags, positional } = parseArgs(rest.slice(1), [], ['scope', 'schema'], 1);
      if (!flags.scope) throw new Error('baton admin resource add NAME names its --scope (account or service, R-BTN-76)');
      // B-68's window: `worker` stays a retired scope beside `runner` until B-69 takes the old
      // spelling away, so the window's callers still meet the "is retired" message.
      if (flags.scope === 'runner' || flags.scope === 'worker' || flags.scope === 'host') throw new Error(`--scope ${flags.scope} is retired: a resource is account or service, and a runner uses its repository's instances (R-BTN-76, B-168)`);
      if (flags.scope !== 'account' && flags.scope !== 'service') throw new Error('--scope must be account or service (R-BTN-76)');
      return { method: 'POST', path: '/v1/admin/resources', body: { name: need(positional[0], 'the resource name'), scope: flags.scope, detail_schema: jsonArg(need(flags.schema, '--schema'), readJson) } };
    }
    if (cmd === 'resource' && rest[0] === 'set') {
      // R-BTN-76: an administrator's reading by hand — one more instrument's, in force at most 24 hours.
      const { flags, positional } = parseArgs(rest.slice(1), ['available', 'unavailable'], ['until', 'valid-for-s', 'detail'], 1);
      if (!!flags.available === !!flags.unavailable) throw new Error('baton admin resource set INSTANCE names one of --available or --unavailable');
      if (flags.until && !flags.unavailable) throw new Error('--until is for an --unavailable instance');
      return { method: 'POST', path: '/v1/admin/readings', body: { readings: [{
        instance: need(positional[0], 'the instance'), available: !!flags.available,
        ...(flags.until ? { until: time(flags.until, '--until') } : {}), ...(flags['valid-for-s'] ? { valid_for_s: Math.round(duration(flags['valid-for-s']) / 1000) } : {}),
        ...(flags.detail ? { detail: jsonArg(flags.detail, readJson) } : {}),
      }] } };
    }
    if (cmd === 'instance' && rest[0] === 'add') {
      const { flags, positional } = parseArgs(rest.slice(1), [], ['serves', 'repositories'], 1);
      return { method: 'POST', path: '/v1/admin/instances', body: { name: need(positional[0], 'the instance name'), serves: need(list(flags.serves), '--serves'), repositories: list(flags.repositories) ?? [] } };
    }
    if (cmd === 'capacity' && rest[0] === 'set') {
      const { flags, positional } = parseArgs(rest.slice(1), ['clear', 'yes'], [], 2);
      const capability = need(positional[0], 'the capability');
      let capacity = null;
      if (!flags.clear) {
        capacity = Number(need(positional[1], 'the capacity (1-64), or --clear'));
        if (!Number.isInteger(capacity) || capacity < 1 || capacity > 64) throw new Error(`the capacity is an integer 1 to 64, not ${positional[1]}`);
      } else if (positional[1] != null) {
        throw new Error('baton admin capacity set <capability> <n> | baton admin capacity set <capability> --clear');
      }
      return { method: 'PUT', path: '/v1/admin/capacities', body: { capability, capacity } };
    }
    if (cmd === 'capacity' && rest[0] === 'list') {
      parseArgs(rest.slice(1), [], [], 0);
      return { method: 'GET', path: '/v1/admin/capacities' };
    }
    // B-4 (R-BTN-113, §13.1): the instance settings, each flag replacing its own whole — `none`
    // clears one back to what stands without it (the deploy's own default). B-254
    // (R-BTN-197): `--recommended-client` raises the recommendation this instance serves, at or
    // above the code's own; `none` clears it back to the code's.
    if (cmd === 'settings' && rest[0] === 'set') {
      // Keep --check-app-id for older servers until the CLI surface changes in a new version.
      const { flags } = parseArgs(rest.slice(1), [], ['link-hosts', 'session-hosts', 'check-app-id', 'recommended-client', 'recommended-dibber'], 0);
      const hosts = (v) => (v === 'none' ? null : list(v));
      const body = {
        ...(flags['link-hosts'] !== undefined ? { link_hosts: hosts(flags['link-hosts']) } : {}),
        ...(flags['session-hosts'] !== undefined ? { session_hosts: hosts(flags['session-hosts']) } : {}),
        ...(flags['check-app-id'] !== undefined ? { check_app_id: flags['check-app-id'] === 'none' ? null : flags['check-app-id'] } : {}),
        ...(flags['recommended-client'] !== undefined ? { recommended_client: flags['recommended-client'] === 'none' ? null : flags['recommended-client'] } : {}),
        ...(flags['recommended-dibber'] !== undefined ? { recommended_dibber: flags['recommended-dibber'] } : {}),
      };
      if (!Object.keys(body).length) {
        throw new Error('baton admin settings set names at least one setting (--link-hosts, --session-hosts, --recommended-client, --recommended-dibber)');
      }
      return { method: 'PUT', path: '/v1/admin/settings', body };
    }
    throw new Error('baton admin repos|repo|grant|probe|resource|instance|capacity|settings|revoke|open');
  }
  if (role === 'owner') {
    if (cmd === 'sync-key') {
      const [action, ...args] = rest;
      if (action !== 'add' && action !== 'revoke') throw new Error('baton owner sync-key add|revoke');
      const { flags, positional } = parseArgs(args, action === 'revoke' ? ['yes'] : [], action === 'add' ? ['role'] : [], 2);
      const repo = repoOrHome(positional.length === 2 ? positional[0] : undefined, home);
      const key = need(positional.at(-1), action === 'add' ? 'the public key' : 'the key fingerprint');
      const path = `/v1/owner/${encodeURIComponent(repo)}/sync-keys`;
      if (action === 'add') {
        if (flags.role !== 'sync') throw new Error('--role must be sync');
        return { method: 'POST', path, body: { public_key: readKey(key), role: flags.role } };
      }
      return { method: 'POST', path: `${path}/${encodeURIComponent(key)}/revoke`, body: { confirm: true },
        confirm: { question: `revoke sync key ${key} on ${repo}?`, yes: !!flags.yes } };
    }
    if (cmd === 'token' && rest[0] === 'create') {
      const { flags, positional } = parseArgs(rest.slice(1), [], ['repo', 'role', 'capabilities', 'ttl-s', 'uses', 'grant-ttl-s'], 1);
      if (flags.repo && positional.length) throw new Error('name the repository once');
      const repo = repoOrHome(flags.repo ?? positional[0], home);
      if (flags.role !== 'runner') throw new Error('--role must be runner');
      return { method: 'POST', path: `/v1/owner/${encodeURIComponent(repo)}/tokens`, body: {
        role: flags.role, capabilities: list(flags.capabilities) ?? [],
        ...(flags['ttl-s'] ? { ttl_s: duration(flags['ttl-s']) / 1000 } : {}),
        ...(flags.uses ? { uses: Number(flags.uses) } : {}),
        ...(flags['grant-ttl-s'] ? { grant_ttl_s: duration(flags['grant-ttl-s']) / 1000 } : {}),
      } };
    }
    if (cmd === 'token' && rest[0] === 'revoke') {
      const { flags, positional } = parseArgs(rest.slice(1), ['confirm'], ['repo'], 2);
      if (!flags.confirm) throw new Error('pass --confirm to revoke the token and all credentials it registered');
      const repo = repoOrHome(flags.repo ?? (positional.length === 2 ? positional[0] : undefined), home);
      const id = need(positional.at(-1), 'the token id');
      return { method: 'POST', path: `/v1/owner/${encodeURIComponent(repo)}/tokens/${encodeURIComponent(id)}/revoke`, body: { confirm: true } };
    }
    if (cmd === 'grants') {
      // B-90: the repository's owners, grants, settings and bars in force, read-only.
      const { positional } = parseArgs(rest, [], [], 1);
      return { method: 'GET', path: `/v1/owner/${encodeURIComponent(repoOrHome(positional[0], home))}/grants` };
    }
    if (cmd === 'grant') {
      const { flags, positional } = parseArgs(rest, GRANT_SWITCHES, [...GRANT_FLAGS, 'replace', 'runner-key-file', 'new-runner-key'], 1);
      const current = flags['runner-key-file'];
      const next = flags['new-runner-key'];
      if ((current || next) && (!current || !next || !flags.replace)) throw new Error('--runner-key-file and --new-runner-key must be used together with --replace');
      return { method: 'POST', path: `/v1/owner/${repoOrHome(positional[0], home)}/grants`,
        body: grantBody(flags, readKey, flags.replace ? { replace: flags.replace } : {}),
        ...(current && next ? { runnerKey: { current, next } } : {}) };
    }
    if (cmd === 'revoke') {
      // B-121: with a home in force the repository position may be omitted, the fingerprint
      // alone remaining.
      const { flags, positional } = parseArgs(rest, ['yes'], [], 2);
      const fpOnly = home?.repository != null && positional.length === 1;
      const repo = repoOrHome(fpOnly ? undefined : positional[0], home);
      const fp = need(fpOnly ? positional[0] : positional[1], 'the key fingerprint');
      return {
        method: 'POST', path: `/v1/owner/${encodeURIComponent(repo)}/grants/${encodeURIComponent(fp)}/revoke`, body: { confirm: true },
        confirm: { question: `revoke the grant of ${fp} on ${repo}?`, yes: !!flags.yes },
      };
    }
    if (cmd === 'owners') {
      const { flags, positional } = parseArgs(rest, ['yes'], ['add', 'remove', 'seed-file'], 1);
      const repo = repoOrHome(positional[0], home);
      if (flags.add && flags.remove) throw new Error('choose --add or --remove');
      const seed = flags['seed-file'] ? { seedFile: flags['seed-file'], seedRepository: repo } : {};
      const withSeed = flags['seed-file'] ? { seed: true } : {};
      if (flags.add) return { method: 'POST', path: `/v1/owner/${repo}/owners`, body: { public_key: readKey(flags.add), ...withSeed }, ...seed };
      if (flags.remove) return {
        method: 'POST', path: `/v1/owner/${repo}/owners`, body: { fingerprint: flags.remove, remove: true, confirm: true, ...withSeed },
        ...seed,
        confirm: { question: `remove owner ${flags.remove} from ${repo}?`, yes: !!flags.yes },
      };
      throw new Error('baton owner owners REPO --add PUB | --remove FINGERPRINT');
    }
    if (cmd === 'bar' && rest[0] === 'lift') {
      // B-121: with a home in force the repository position may be omitted. The shapes are told
      // apart by their length after `bar`: `lift REPO ID` is three words, `lift ID` two — a
      // named REPO (the full shape) always wins over the home, never the other way round.
      const idOnly = home?.repository != null && rest.length === 2;
      const repo = repoOrHome(idOnly ? undefined : rest[1], home);
      const barId = need(idOnly ? rest[1] : rest[2], 'the bar id');
      parseArgs(rest.slice(idOnly ? 2 : 3), [], [], 0);
      return { method: 'POST', path: `/v1/owner/${encodeURIComponent(repo)}/bars/${encodeURIComponent(barId)}/lift`, body: {} };
    }
    if (cmd === 'bar') {
      const { flags, positional } = parseArgs(rest, ['release-holders'], ['course', 'tag', 'legs', 'applies', 'starts-at', 'ends-at', 'reason'], 1);
      return { method: 'POST', path: `/v1/owner/${repoOrHome(positional[0], home)}/bars`, body: {
        course: need(flags.course, '--course'), tag: need(flags.tag, '--tag'), ...(flags.legs ? { legs: list(flags.legs) } : {}),
        applies: need(flags.applies, '--applies'), ...(flags['starts-at'] ? { starts_at: time(flags['starts-at'], '--starts-at') } : {}),
        ...(flags['ends-at'] ? { ends_at: time(flags['ends-at'], '--ends-at') } : {}), ...(flags['release-holders'] ? { release_holders: true } : {}),
        reason: need(flags.reason, '--reason'),
      } };
    }
    if (cmd === 'settings') {
      const { flags, positional, groups } = parseArgs(rest, ['no-required-bars', 'require-signed-control', 'no-require-signed-control', 'api-keys', 'no-api-keys', 'yes'], ['required-bar', 'course', 'except', 'tag-prefix', 'retry', 'retry-first-s', 'retry-factor', 'retry-cap-s', 'runner-fault-tickets', 'runner-fault-window-s', 'max-failed', 'exhausted-retry-s', 'transcript-repos', 'unblocked-workflow', 'remind-after-s', 'code-repos', 'forge-ids', 'pushers'], 1);
      const repository = repoOrHome(positional[0], home);
      const body = {};
      if (flags['api-keys'] && flags['no-api-keys']) throw new Error('choose --api-keys or --no-api-keys');
      if (flags['api-keys'] || flags['no-api-keys']) body.api_keys = !!flags['api-keys'];
      if (flags['no-required-bars']) {
        if (groups.length) throw new Error('--no-required-bars clears them: name no --required-bar beside it');
        body.required_bars = [];
      }
      if (groups.length) {
        body.required_bars = groups.map((g) => ({ course: need(g.course, '--course (after --required-bar)'), leg: g.leg, ...(g.except ? { except: list(g.except) } : {}), tag_prefix: need(g['tag-prefix'], '--tag-prefix (after --required-bar)') }));
      }
      // `--retry default` returns to Baton's default policy (R-BTN-23).
      const retryOptions = ['retry-first-s', 'retry-factor', 'retry-cap-s', 'max-failed'].some((key) => flags[key] !== undefined);
      if (flags.retry === 'default') {
        if (retryOptions) throw new Error('--retry default cannot be combined with an explicit retry policy');
        body.retry = null;
      }
      else if (flags.retry !== undefined) throw new Error('--retry only accepts default; use --retry-first-s, --retry-factor and --retry-cap-s for a policy');
      else if (retryOptions) {
        body.retry = { backoff: { first_s: Number(need(flags['retry-first-s'], '--retry-first-s')),
          factor: Number(need(flags['retry-factor'], '--retry-factor')), cap_s: Number(need(flags['retry-cap-s'], '--retry-cap-s')) },
        max_failed: Number(need(flags['max-failed'], '--max-failed')) };
      }
      if (flags['runner-fault-tickets'] === 'default') {
        if (flags['runner-fault-window-s'] !== undefined) throw new Error('--runner-fault-tickets default cannot be combined with --runner-fault-window-s');
        body.runner_faults = null;
      }
      else if (flags['runner-fault-tickets'] !== undefined || flags['runner-fault-window-s'] !== undefined) {
        body.runner_faults = { tickets: Number(need(flags['runner-fault-tickets'], '--runner-fault-tickets')),
          window_s: duration(need(flags['runner-fault-window-s'], '--runner-fault-window-s')) / 1000 };
      }
      if (flags['transcript-repos']) body.transcript_repos = list(flags['transcript-repos']);
      // R-BTN-77's trigger: a workflow path on GitHub, or `none` to clear it.
      if (flags['unblocked-workflow'] === 'none') body.unblocked_trigger = null;
      else if (flags['unblocked-workflow']) body.unblocked_trigger = { kind: 'github-app', workflow: flags['unblocked-workflow'] };
      // R-BTN-80: how long a sent notice waits for its decision before it is queued again, in seconds.
      if (flags['remind-after-s']) body.remind_after_s = Math.round(duration(flags['remind-after-s']) / 1000);
      if (flags['exhausted-retry-s']) body.exhausted_retry_s = duration(flags['exhausted-retry-s']) / 1000;
      // B-127 (R-BTN-66 as amended): control inputs count only at owner-signed commits. On
      // tightens — any owner may; off is a loosening an `approvers.policy` approver signs for.
      if (flags['require-signed-control'] && flags['no-require-signed-control']) throw new Error('--require-signed-control and --no-require-signed-control name one state, not both');
      if (flags['require-signed-control']) body.require_signed_control = true;
      if (flags['no-require-signed-control']) body.require_signed_control = false;
      // B-182 (R-BTN-140): the home's code repositories — each `[<forge>:]<path>[@<host>]`, or
      // `none` to clear the list. The ids are read from each entry's forge with the operator's
      // token (GITHUB_TOKEN, GITLAB_TOKEN, GITEA_TOKEN) or taken from --forge-ids, and posted;
      // `main` resolves them before the PUT goes out.
      let resolveCodeRepos = null;
      if (flags['code-repos'] !== undefined) {
        if (flags['code-repos'] === 'none') body.code_repos = [];
        else {
          const { entries, offline } = codeReposSpec(flags['code-repos'], flags['forge-ids']);
          body.code_repos = entries;
          // B-121: the repository the resolver reads is the PUT's own — the positional, or the
          // home in force's when the position is omitted.
          if (entries.some((e) => e.repo_id == null)) resolveCodeRepos = { repository, offline };
        }
      }
      let resolvePushers = null;
      if (flags.pushers === 'none') body.pushers = null;
      else if (flags.pushers !== undefined) {
        const entries = pushersSpec(flags.pushers);
        if (entries.some((e) => 'login' in e)) resolvePushers = { repository, entries, yes: !!flags.yes };
        else body.pushers = entries;
      }
      if (!resolvePushers && !Object.keys(body).length) throw new Error('baton owner settings REPO names at least one setting');
      return { method: 'PUT', path: `/v1/owner/${repository}/settings`, body, ...(resolveCodeRepos ? { resolveCodeRepos } : {}), ...(resolvePushers ? { resolvePushers } : {}) };
    }
    if (cmd === 'courier' && rest[0] === 'add') {
      const { flags, positional } = parseArgs(rest.slice(1), [], ['key', 'asks'], 1);
      return { method: 'POST', path: `/v1/owner/${repoOrHome(positional[0], home)}/couriers`, body: { public_key: readKey(need(flags.key, '--key')), asks: need(list(flags.asks), '--asks') } };
    }
    if (cmd === 'courier' && rest[0] === 'revoke') {
      // B-121: with a home in force the repository position may be omitted. The shapes are told
      // apart by their length after `courier`: `revoke REPO FP` is three words, `revoke FP` two
      // — a named REPO (the full shape) always wins over the home, never the other way round.
      const fpOnly = home?.repository != null && rest.length === 2;
      const repo = repoOrHome(fpOnly ? undefined : rest[1], home);
      const fp = need(fpOnly ? rest[1] : rest[2], 'the key fingerprint');
      parseArgs(rest.slice(fpOnly ? 2 : 3), [], [], 0);
      return { method: 'POST', path: `/v1/owner/${encodeURIComponent(repo)}/couriers`, body: { fingerprint: fp, revoke: true } };
    }
    if (cmd === 'resolve') {
      // R-BTN-78: an owner's answer to one of Baton's own decisions on a ticket. B-121: with a
      // home in force the repository position may be omitted, three positionals remaining.
      const { positional } = parseArgs(rest, ['json'], [], 4);
      const fromHome = home?.repository != null && positional.length === 3;
      const [repo, ticket, decision, answer] = fromHome ? [home.repository, ...positional] : positional;
      const local = need(ticket, 'the ticket');
      const repository = repoOrHome(repo, home);
      return { method: 'POST', path: `/v1/owner/${encodeURIComponent(repository)}/tickets/${encodeURIComponent(local.includes(':') ? local : `${repository}:${local}`)}/resolve`,
        body: { decision: need(decision, 'the decision id'), answer: need(answer, "one of the decision's options") } };
    }
    throw new Error('baton owner grants|grant|revoke|owners|sync-key|bar|settings|courier|resolve|need met');
  }
  throw new Error('baton admin … | baton owner … | baton board REPO | baton report soak REPO');
}

const GRANT_FLAGS = ['key', 'hostname', 'label', 'capabilities', 'add-capabilities', 'remove-capabilities', 'max-claims'];

/** §12.2's ask under a destructive action: `--yes` answers the prompt beforehand; without a
 *  TTY the command refuses rather than prompt a pipe. `out` and `in` are injected for the test. */
/** @typedef {{write(text: string): unknown}} PromptOutput */
/** @typedef {{isTTY?: boolean, once(event: 'data', listener: (data: unknown) => void): unknown}} PromptInput */
/** @param {string} question @param {boolean} yes @param {PromptOutput} out @param {PromptInput} input @param {boolean} [terminalOnly] */
export async function confirmAsk(question, yes, out, input, terminalOnly = false) {
  if (yes) return true;
  if (!input.isTTY) {
    out.write(`baton: not confirmed — answer the prompt on a terminal${terminalOnly ? '' : ', or pass --yes'}\n`);
    return false;
  }
  out.write(`${question} [y/N] `);
  const line = await new Promise((resolve) => {
    input.once('data', (d) => resolve(String(d).trim().toLowerCase()));
  });
  return line === 'y' || line === 'yes';
}

/** A JSON argument: inline (`{…}`), else a file holding it. */
function jsonArg(v, readJson) {
  const text = v.trim().startsWith('{') ? v : readJson(v);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${v.slice(0, 40)}: not JSON`);
  }
}

const publicForges = { 'github.com': 'github', 'gitlab.com': 'gitlab', 'gitea.com': 'gitea' };
const publicForge = (host) => Object.hasOwn(publicForges, host) ? publicForges[host] : undefined;

/** B-182 (R-BTN-140): one `--code-repos` entry as the operator writes it —
 *  `[<forge>:]<path>[@<host>]`, a comma list. Omitted forge and host are the home's (the
 *  resolver fills them from the home's registration); a well-known host implies its forge.
 *  `--forge-ids <repo>,<owner>` supplies the ids offline for one entry; otherwise `main`
 *  reads them from the entry's forge before the PUT goes out. Pure, beside `plan`. */
/** @param {string} value @param {string | null} [forgeIds] */
export function codeReposSpec(value, forgeIds = null) {
  let offline = null;
  if (forgeIds != null) {
    const [repo, owner, ...extra] = String(forgeIds).split(',');
    if (!/^\d+$/.test(repo ?? '') || !/^\d+$/.test(owner ?? '') || extra.length) {
      throw new Error(`--forge-ids takes <repo id>,<owner id> as decimal numbers, not ${forgeIds}`);
    }
    offline = { repo_id: repo, owner_id: owner };
  }
  const entries = list(value).map((raw) => {
    const m = /^(?:([a-z]+):)?([^@]+)(?:@([^@]+))?$/.exec(raw);
    if (!m) throw new Error(`--code-repos takes [<forge>:]<owner>/<name>[@<host>] entries, not ${raw}`);
    const [, forge, path, host] = m;
    const byHost = host != null && forge == null ? publicForge(host.toLowerCase()) : undefined;
    return {
      path,
      ...(forge != null || byHost != null ? { forge: forge ?? byHost } : {}),
      ...(host != null ? { host: host.toLowerCase() } : {}),
      ...(offline ?? {}),
    };
  });
  if (offline != null && entries.length !== 1) throw new Error('--forge-ids supplies the ids of one --code-repos entry');
  return { entries, offline };
}

/** @typedef {{host?: string, id: string} | {host?: string, login: string, raw: string}} PusherEntry */
const pusherLogin = /^[a-z0-9_][a-z0-9_.-]*(?:\[bot\])?$/i;
const pusherId = /^[1-9][0-9]{0,19}$/;
const pusherHost = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:[1-9][0-9]{0,4})?$/i;

/** B-573 (R-BTN-139): a comma list of `(login|id)[@host]`; a host-less entry is the home's. */
/** @param {string} value */
export function pushersSpec(value) {
  return String(value).split(',').map((part) => {
    const raw = part.trim();
    const [name, host, extra] = raw.split('@');
    const numeric = /^\d+$/.test(name);
    if (extra != null || (numeric ? !pusherId.test(name) : !pusherLogin.test(name)) ||
        (host != null && (!pusherHost.test(host) || Number(host.split(':')[1]) > 65535))) {
      throw new Error(`--pushers takes login[@host] or id[@host], not ${JSON.stringify(raw)}`);
    }
    const target = host == null ? {} : { host: host.toLowerCase() };
    return numeric ? { ...target, id: name } : { ...target, login: name, raw };
  });
}

/** Use the arena registration to identify a custom host's forge, not to authorize a token. */
function pusherTarget(host, settings) {
  const known = publicForge(host);
  if (known) return { forge: known, host };
  const home = homeOf(settings);
  host ??= home?.host;
  if (typeof host !== 'string' || !pusherHost.test(host) || Number(host.split(':')[1]) > 65535) return null;
  const forge = host === home?.host ? home.forge : settings?.code_repos?.find((repo) => repo.host === host)?.forge;
  return ['github', 'gitlab', 'gitea'].includes(forge) ? { forge, host } : null;
}

/** Read in either direction. A name match is exact (ignoring case), and a reverse lookup
 *  must return the very id requested. Reject unsafe JSON numbers rather than round an id. */
async function forgeUser({ forge, host }, { login, id }, fetchImpl, env) {
  const connection = forgeConnection(forge, host, env, () => {
    const prefix = forge.toUpperCase();
    const isPublic = publicForge(host) === forge;
    const tokenName = isPublic ? tokenOf(forge) : `BATON_${prefix}_PUSHER_TOKEN`;
    if (!isPublic) {
      const originName = `BATON_${prefix}_PUSHER_ORIGIN`;
      const { origin } = new URL(base);
      if (env[originName] !== origin) throw new Error(`set ${originName}=${origin} and ${tokenName} to look up users on ${host}`);
    }
    const token = env[tokenName];
    if (!token) throw new Error(`no ${tokenName} to look up users on ${host}`);
    return token;
  });
  const base = connection.api();
  const path = login != null
    ? (forge === 'gitlab' ? `/users?username=${encodeURIComponent(login)}` : `/users/${encodeURIComponent(login)}`)
    : (forge === 'gitea' ? `/users/search?uid=${id}` : `${forge === 'github' ? '/user' : '/users'}/${id}`);
  const res = await fetchImpl(`${base}${path}`, {
    headers: { Authorization: `Bearer ${connection.token()}`, Accept: 'application/json', 'User-Agent': 'baton-cli' },
    redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`${host} answered HTTP ${res.status}`);
  const body = await res.json();
  const users = login != null && forge === 'gitlab' ? body : id != null && forge === 'gitea' ? body?.data : [body];
  const matches = (Array.isArray(users) ? users : []).flatMap((user) => {
    const name = forge === 'github' ? user?.login : user?.username ?? user?.login;
    const uid = typeof user?.id === 'string' || Number.isSafeInteger(user?.id) ? String(user.id) : '';
    return typeof name === 'string' && pusherLogin.test(name) && pusherId.test(uid) &&
      (login != null ? name.toLowerCase() === login.toLowerCase() : uid === id) ? [{ login: name, id: uid }] : [];
  });
  if (matches.length !== 1) throw new Error(`${host} returned no unique matching user`);
  return matches[0];
}

/** @param {PusherEntry[]} entries
 * @param {{readSettings: () => Promise<unknown>, fetchImpl?: BatonFetch, env?: NodeJS.ProcessEnv}} options */
export async function resolvePushers(entries, { readSettings, fetchImpl = fetch, env = process.env }) {
  const pushers = [], previews = [];
  let settings;
  for (const entry of entries) {
    if ('id' in entry) {
      pushers.push(entry);
      continue;
    }
    try {
      if (!publicForge(entry.host) && settings === undefined) settings = await readSettings();
      const target = pusherTarget(entry.host, settings);
      if (!target) throw new Error('no forge registered for that host (or no home forge)');
      const { id } = await forgeUser(target, entry, fetchImpl, env);
      pushers.push(entry.host == null ? { id } : { host: entry.host, id });
      previews.push(`${entry.login} → ${id} on ${target.host}`);
    } catch (e) {
      throw new Error(`--pushers ${entry.raw}: ${e.message} — use id[@host] instead`);
    }
  }
  return { pushers, previews };
}

/** The owner grants read stays JSON on stdout; these human-readable annotations go to stderr. */
async function showPushers(settings, out, fetchImpl = fetch, env = process.env) {
  let entries = settings?.pushers;
  if (typeof entries === 'string') {
    try { entries = JSON.parse(entries); } catch { return; }
  }
  if (!Array.isArray(entries)) return;
  const lines = await Promise.all(entries.map(async (entry) => {
    const { id, host } = entry ?? {};
    if (typeof id !== 'string' || !pusherId.test(id)) return null;
    let suffix = typeof host === 'string' && pusherHost.test(host) ? host : null;
    try {
      const target = pusherTarget(host, settings);
      if (target) {
        suffix = target.host;
        const user = await forgeUser(target, { id }, fetchImpl, env);
        return `${id} (${user.login}) on ${target.host}`;
      }
    } catch { /* The immutable id is still useful if the forge cannot answer. */ }
    return suffix ? `${id} on ${suffix}` : id;
  }));
  for (const line of lines) if (line != null) out.write(`pusher: ${line}\n`);
}

async function readOwnerSettings(url, keyFile, repository, fetchImpl = fetch) {
  const read = await send(url, { method: 'GET', path: `/v1/owner/${encodeURIComponent(repository)}/grants` }, keyFile, fetchImpl);
  if (!(read.status >= 200 && read.status < 300) || !read.json?.settings) {
    throw new Error(`reading ${repository}'s registration: ${read.json?.code ?? read.status}: ${read.json?.message ?? 'no settings returned'}`);
  }
  return read.json.settings;
}

/** Fill the ids and defaults a `--code-repos` list still lacks, before the settings PUT goes out
 *  (R-BTN-138's way: the CLI reads the forge, Baton never fetches). Host-less entries take the
 *  home's forge and host — read from its registration, one signed GET — and each entry's ids are
 *  read from its forge with the operator's token for that host (GITHUB_TOKEN, GITLAB_TOKEN,
 *  GITEA_TOKEN), or taken from the `--forge-ids` the spec already folded in. */
/** @param {string} url
 * @param {import('../src/client/send.mjs').RequestIdentity} keyFile
 * @param {{path: string, forge?: string | null, host?: string | null, repo_id?: number | string | null, owner_id?: number | string | null}[]} entries
 * @param {{repository?: string, fetchImpl?: BatonFetch, env?: NodeJS.ProcessEnv}} [options]
 * @returns {Promise<{path: string, forge: string, host: string, repo_id: string | number, owner_id: string | number}[]>}
 */
export async function resolveCodeRepos(url, keyFile, entries, { repository, fetchImpl = fetch, env = process.env } = {}) {
  let home = null;
  if (entries.some((e) => e.forge == null || e.host == null)) {
    home = homeOf(await readOwnerSettings(url, keyFile, repository, fetchImpl));
  }
  const out = [];
  for (const e of entries) {
    const forge = e.forge ?? home?.forge;
    const host = e.host ?? home?.host;
    if (forge == null || host == null) {
      throw new Error(`${e.path}: its forge and host cannot be defaulted (the home is a plain git repository) — write --code-repos ${e.path}@<host> with the forge named, e.g. github:${e.path}@github.com`);
    }
    if (e.repo_id != null && e.owner_id != null) {
      out.push({ path: e.path, forge, host, repo_id: e.repo_id, owner_id: e.owner_id });
      continue;
    }
    const connection = forgeConnection(forge, host, env, () => {
      const token = env[tokenOf(forge)];
      if (!token) throw new Error(`${e.path}: no ${tokenOf(forge)} to read its ids from ${host} — set it, or pass --forge-ids <repo id>,<owner id>`);
      return token;
    });
    const res = await fetchImpl(`${connection.api()}${repoPath(forge, e.path)}`, { headers: { Authorization: `Bearer ${connection.token()}`, Accept: 'application/json', 'User-Agent': 'baton-cli' }, redirect: 'error' });
    if (!res.ok) throw new Error(`${forge} (${host}) answered ${res.status} for ${e.path}: the token cannot read it, or it does not exist`);
    const ids = forgeIdsOf(forge, await res.json());
    if (ids == null) throw new Error(`${forge} (${host}) answered no repository and owner ids for ${e.path}`);
    out.push({ path: e.path, forge, host, repo_id: ids.repo_id, owner_id: ids.owner_id });
  }
  return out;
}

/** The REST path that reads a repository's ids on each forge. */
function repoPath(forge, path) {
  if (forge === 'github') return `/repos/${path}`;
  if (forge === 'gitlab') return `/projects/${encodeURIComponent(path)}`;
  return `/repos/${path}`;
}

/** The ids each forge's repository answer carries: GitHub and Gitea `{id, owner: {id}}`, GitLab
 *  `{id, namespace: {id}}`. */
function forgeIdsOf(forge, body) {
  const repo = body?.id, owner = forge === 'gitlab' ? body?.namespace?.id : body?.owner?.id;
  return repo != null && owner != null ? { repo_id: String(repo), owner_id: String(owner) } : null;
}

/** The home's forge and host from an owner settings row (B-182): its forge, and its `web_base`'s
 *  authority — null on a plain git home, which names neither. */
function homeOf(settings) {
  if (!settings) return null;
  const host = settings.web_base != null ? new URL(settings.web_base).host.toLowerCase() : null;
  return { forge: settings.forge ?? 'github', host };
}

/** `--ci-identity` (R-BTN-93): none, github-actions, or a GitLab issuer. */
function ciIdentity(v) {
  if (v === 'none') return null;
  if (v === 'github-actions') return { kind: 'github-actions' };
  const m = /^gitlab:(https:\/\/.+)$/.exec(v);
  if (m) return { kind: 'gitlab-ci', issuer: m[1] };
  throw new Error(`--ci-identity: none, github-actions, gitlab:<issuer>, not ${v}`);
}

function grantBody(flags, readKey, extra) {
  if (flags['deliver-interactions'] && flags['no-deliver-interactions']) throw new Error('choose --deliver-interactions or --no-deliver-interactions');
  if (flags.capabilities !== undefined && (flags['add-capabilities'] !== undefined || flags['remove-capabilities'] !== undefined)) {
    throw new Error('choose --capabilities or --add-capabilities/--remove-capabilities');
  }
  return {
    ...extra, public_key: readKey(need(flags.key, '--key')), ...(flags.hostname ? { hostname: flags.hostname } : {}), ...(flags.label !== undefined ? { label: flags.label } : {}),
    ...(flags.capabilities !== undefined ? { capabilities: list(flags.capabilities) } : {}),
    ...(flags['add-capabilities'] !== undefined ? { add_capabilities: list(flags['add-capabilities']) } : {}),
    ...(flags['remove-capabilities'] !== undefined ? { remove_capabilities: list(flags['remove-capabilities']) } : {}),
    // R-BTN-4 (B-188): how many claims the key's runner may hold at once while claiming here.
    ...(flags['max-claims'] ? { max_claims: Number(flags['max-claims']) } : {}),
    ...(flags['deliver-interactions'] || flags['no-deliver-interactions'] ? { deliver_interactions: !!flags['deliver-interactions'] } : {}),
  };
}

/** `baton key create FILE [--comment TEXT]` (R-BTN-159): an API key, made here and never sent
 *  anywhere. FILE (mode 0600) holds the key, for `-i FILE` or BATON_KEY_FILE;
 *  FILE.pub holds its public line — what BATON_ADMIN_KEYS lists, `--owner-key FILE.pub` or
 *  `--key FILE.pub` registers. */
/** @param {string} file */
export function createApiKey(file, comment = '') {
  if (existsSync(file) || existsSync(`${file}.pub`)) throw new Error(`${file} or ${file}.pub already exists`);
  const { key, line } = newApiKey(comment);
  writeFileSync(file, `${key}\n`, { mode: 0o600 });
  writeFileSync(`${file}.pub`, `${line}\n`);
  return line;
}

function newApiKey(comment = '') {
  const key = `bak_${randomBytes(8).toString('hex')}_${randomBytes(32).toString('hex')}`;
  const line = `${key.slice(0, 20)} sha256:${createHash('sha256').update(key).digest('hex')}${comment ? ` ${comment}` : ''}`;
  return { key, line };
}

async function registerRunner(args) {
  const { flags } = parseArgs(args, [], ['token', 'name', 'key', 'out', 'url', 'home', 'identity'], 0);
  const token = need(flags.token, '--token');
  if (!/^brt_[0-9a-f]{16}_[0-9a-f]{64}$/.test(token)) throw new Error('--token must be a registration token');
  const name = need(flags.name, '--name');
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(name)) throw new Error('--name must be a hostname');
  const key = flags.key ?? 'ssh';
  if (key !== 'ssh' && key !== 'api') throw new Error('--key must be ssh or api');
  const homes = await homesContext(flags.home, flags.url ?? process.env.BATON_URL ?? null);
  const url = registrationUrl(flags.url ?? process.env.BATON_URL ?? homes.inForce?.home.origin ?? DEFAULT_URL);
  const out = resolve(flags.out ?? `baton-${name}`);
  const dir = mkdtempSync(join(tmpdir(), 'baton-register-'));
  const file = join(dir, 'key');
  let output;
  let publicOutput;
  let keep = false;
  try {
    if (key === 'ssh') execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', file]);
    const api = key === 'api' ? newApiKey() : null;
    const publicKey = api?.line ?? readFileSync(`${file}.pub`, 'utf8').trim();
    output = openSync(out, 'wx', 0o600);
    writeFileSync(output, api?.key ?? readFileSync(file));
    fsyncSync(output);
    if (!api) {
      publicOutput = openSync(`${out}.pub`, 'wx', 0o644);
      writeFileSync(publicOutput, `${publicKey}\n`);
      fsyncSync(publicOutput);
    }
    // Make the directory entry durable too, before a successful re-key can retire the old key.
    const parent = openSync(dirname(out), 'r');
    try { fsyncSync(parent); } finally { closeSync(parent); }
    // If delivery of the reply is uncertain, keep the key that may already be registered.
    keep = true;
    const headers = flags.identity ? { 'Baton-Registration-Token': token } : { Authorization: `Baton-Token ${token}` };
    const res = await send(url, { method: 'POST', path: '/v1/register', headers,
      body: { name, public_key: publicKey } }, flags.identity);
    if (res.status !== 200 || !res.json?.credential_id) {
      if (res.status >= 400 && res.status < 500) keep = false;
      throw new Error(`registration refused (HTTP ${res.status}${res.json?.code ? `, ${res.json.code}` : ''})`);
    }
    process.stdout.write(`${res.json.credential_id} ${out}\n`);
    return 0;
  } finally {
    if (output !== undefined) {
      closeSync(output);
      if (!keep) rmSync(out, { force: true });
    }
    if (publicOutput !== undefined) {
      closeSync(publicOutput);
      if (!keep) rmSync(`${out}.pub`, { force: true });
    }
    rmSync(dir, { recursive: true });
  }
}

function registrationUrl(value) {
  const url = new URL(value);
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error('registration tokens require HTTPS or a loopback HTTP server');
  }
  return url;
}

/** The base a course change is judged against: `--base`, else the remote's default branch. */
/** @param {string} root */
export function defaultBase(root) {
  for (const ref of ['origin/HEAD', 'origin/main']) {
    try {
      git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { stdio: 'ignore' });
      return ref;
    } catch {
      // not there: the next one
    }
  }
  return null;
}

/** `baton test-course` (R3-1248): exit 0 when the kit finds nothing, 1 naming each violation. */
async function testCourse(argv) {
  const { flags, positional } = parseArgs(argv, [], ['base', 'board'], 2);
  if (positional.length !== 2) throw new Error('usage: baton test-course <repository root> <course> [--base REF] [--board FILE]');
  const root = resolve(positional[0]);
  // A base that does not resolve fails the run, never skips a rule unseen (round 1, 1-A-3).
  const base = flags.base === 'none' ? null : flags.base ?? defaultBase(root);
  if (base === null && flags.base !== 'none') throw new Error(`no origin/HEAD or origin/main in ${root}: pass --base REF (fetch the base first), or --base none to skip the removal rule`);
  const { bundleLocal } = await import('../scripts/bundle.mjs');
  const kit = await bundleLocal('src/local/testCourse.ts', 'test-course.mjs');
  const { input, violations } = await kit.checkCheckout(root, positional[1], { base, board: flags.board ?? null });
  const said = [
    `course ${positional[1]} in ${root}`,
    base ? `against ${base}${input.base ? '' : ' (no such course there: a new course)'}` : 'with --base none (the removal rule is not checked)',
    input.live ? `${input.live.length} live ticket(s) replayed` : 'no --board (live tickets not replayed)',
    input.legScripts ? `${input.legScripts.length} leg script(s)` : 'no legs/',
  ];
  process.stdout.write(`baton test-course: ${said.join('; ')}\n`);
  // R-BTN-111 (B-234, B-52): the signature — the course's input (its start station's entry), its
  // output (each end station's) and the conditions its legs may raise, each course its legs'
  // spawns name printed beside it; `baton course test` prints it.
  for (const line of kit.signatureLines(input)) process.stdout.write(`${line}\n`);
  for (const warning of kit.protocolWarnings(input)) process.stdout.write(`warning: protocol unchecked: ${warning}\n`);
  for (const v of violations) process.stdout.write(`✗ ${v.rule}: ${v.message}\n`);
  process.stdout.write(violations.length ? `${violations.length} violation(s)\n` : '✓ no violations\n');
  return violations.length ? 1 : 0;
}

/** `baton decision list` (R-BTN-163): the person floor, using the same identity for each request. */
async function decisionList(argv) {
  const { flags, positional } = parseArgs(argv, ['watch', 'all', 'proxy-bearer'], ['identity', 'url', 'home'], 1);
  // B-121: the home in force supplies the origin a missing --url/BATON_URL calls.
  const homes = await homesContext(flags.home, flags.url ?? process.env.BATON_URL ?? null);
  const url = flags.url ?? process.env.BATON_URL ?? homes.inForce?.home.origin ?? DEFAULT_URL;
  const repository = need(positional[0] ?? homes.inForce?.home.repository, 'the repository or a home in force');
  const keyFile = requestIdentity(flags, 'a key with read access to the repository');
  const request = (path) => send(url, { method: 'GET', path }, keyFile);
  const write = (text) => process.stdout.write(`${text}\n`);
  const { listFloor, watch } = await import('./decisions.mjs');
  const pass = () => listFloor(request, write, repository);
  if (flags.watch) await watch(null, write, { pass, warn: (text) => process.stderr.write(`${text}\n`) });
  else await pass();
  return 0;
}

/**
 * `baton decision answer TICKET OPTION` (R-BTN-127, R-BTN-116): a person's answer to the ticket's
 * queued person leg, a `std:decision@1` through `POST /v1/repositories/{repository}/attestations`,
 * signed with an owner key of the repository or a human-only key. Pure planning beside `plan`, so
 * the tests check the request without a Baton. `homeRepository` (B-121) is the home in force's
 * repository, which a bare local id reads in; a qualified id wins over it.
 */
/** @param {string} ticket @param {string} option @param {string | null} [ref] @param {string | null} [homeRepository] */
export function answerPlan(ticket, option, ref, homeRepository = null) {
  const s = String(ticket);
  const i = s.indexOf(':');
  const t = i >= 1 ? { repository: s.slice(0, i), local: s.slice(i + 1) } : ticketArg(s, { repository: homeRepository });
  return {
    method: 'POST',
    path: `/v1/repositories/${encodeURIComponent(t.repository)}/attestations`,
    body: { type: 'std:decision@1', subject: { ticket: t.local }, value: { option, ...(ref ? { ref } : {}) } },
  };
}

/** The command: one request, the answer's arrival printed as one line (R-BTN-39) — deferred
 *  when a claim holds the ticket, which the alarm applies when the hold ends. */
async function decisionAnswer(argv) {
  const { flags, positional } = parseArgs(argv, ['proxy-bearer'], ['identity', 'url', 'ref', 'home'], 2);
  // B-121: the home in force supplies the origin and the repository a bare ticket id reads in.
  const homes = await homesContext(flags.home, flags.url ?? process.env.BATON_URL ?? null);
  const p = answerPlan(need(positional[0], 'the ticket, <repository>:<id>'), need(positional[1], 'the option the person chose'), flags.ref, homes.inForce?.home.repository ?? null);
  const url = flags.url ?? process.env.BATON_URL ?? homes.inForce?.home.origin ?? DEFAULT_URL;
  const keyFile = requestIdentity(flags, 'an owner key of the repository, or a break-glass key; policy may require human-only proof');
  const { status, json } = await send(url, p, keyFile);
  if (!(status >= 200 && status < 300)) throw new Error(`${json?.code ?? status}: ${json?.message ?? 'refused'}`);
  process.stdout.write(`${json.ticket ?? positional[0]}: ${p.body.value.option} → ${json.reached}${json.deferred ? ' (a claim holds the ticket; applied when it ends)' : ''}\n`);
  return 0;
}

async function humanKeyMain(argv) {
  const [verb, ...args] = argv;
  if (verb !== 'add') throw new Error('baton human-key add PUBLIC_KEY --attestation FILE --challenge FILE --new-key KEY -i ENROLLER');
  const { flags, positional } = parseArgs(args, [], ['identity', 'url', 'home', 'attestation', 'challenge', 'new-key'], 1);
  const enroller = requireIdentityFile(flags.identity, 'the enrolling human key');
  const urlOption = flags.url ?? process.env.BATON_URL ?? null;
  const homes = await homesContext(flags.home, urlOption);
  const url = urlOption ?? homes.inForce?.home.origin ?? DEFAULT_URL;
  const publicKey = readFileSync(need(positional[0], 'PUBLIC_KEY'), 'utf8').trim();
  const { opensshAttestation } = await import('./fidoEnrollment.mjs');
  const attestation = opensshAttestation(readFileSync(need(flags.attestation, '--attestation FILE')), readFileSync(need(flags.challenge, '--challenge FILE')));
  const newKey = need(flags['new-key'], '--new-key KEY');
  await confirmSigning('Proof of possession: baton-hardware-enrollment@1', JSON.stringify(publicKey), true);
  const proof = signMessage(newKey, 'baton-hardware-enrollment@1', publicKey);
  await confirmSigning('Enrollment approval: baton-human-keys@1', JSON.stringify(publicKey), signingKey(enroller).securityKey);
  const signature = signMessage(enroller, 'baton-human-keys@1', publicKey);
  const out = await send(url, { method: 'POST', path: '/v1/human-keys', body: { public_key: publicKey, signature, attestation, proof } }, enroller);
  if (out.status !== 200) throw new Error(`${out.json?.code ?? out.status}: ${out.json?.message ?? 'enrollment refused'}`);
  process.stdout.write('Human key enrolled; grant repository ownership separately.\n');
  return 0;
}

// ── `baton owner policy …` (§12.8 R-BTN-188/R-BTN-189, B-145) ────────────────────────────

/** The policy's knobs, dotted, in the spec table's order — the CLI's own copy of
 *  src/core/policy.ts's KNOBS, which the bundled core cannot share with this file. */
const POLICY_KNOBS = [
  'approvers.members', 'approvers.policy', 'human_key',
  'paths.protected', 'paths.control', 'paths.tickets',
  'merge.trusted', 'merge.reviews', 'merge.checks', 'tickets.created',
  'repos.unlisted', 'outbox.source', 'attestations', 'readings', 'floors',
];

/** One knob's value, read out of a document by its dotted path. */
const knobOf = (doc, knob) => knob.split('.').reduce((v, seg) => (v && typeof v === 'object' ? v[seg] : undefined), doc);

/** A value as the canonical JSON the core hashes and diffs over: objects with sorted keys, so a
 *  stored document and a rebuilt one differ in key order alone, which is no change. */
const canonical = (v) => Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}` : (JSON.stringify(v) ?? 'null');

/** The knobs a change from `oldDoc` to `newDoc` touches — `baton owner policy diff` (pure, so
 *  the tests check it alone). */
/** @param {unknown} oldDoc @param {unknown} newDoc */
export function policyDiff(oldDoc, newDoc) {
  return POLICY_KNOBS.filter((k) => canonical(knobOf(oldDoc, k)) !== canonical(knobOf(newDoc, k)));
}

/** `baton owner policy …`: show and diff read the policy, set and apply compare-and-set
 *  on the `--base` version the operator READ (never a version the CLI fetches itself: a fresh
 *  fetch would overwrite a concurrent change sight unseen — round 1, finding 9; `show` names the
 *  version), and the floor commands register and remove a deployment's floors. */
async function policyMain(argv) {
  // `-i KEY` and `--url URL` may sit before the subcommand — `baton owner -i KEY policy show
  // REPO` is the documented form — or after it, as every other command takes them. B-121:
  // `--home` rides along the same way, and the home in force supplies the repository the
  // missing positional names and the origin a missing --url/BATON_URL calls.
  // Validate adjacency before separating global options from command options.
  parseArgs(argv, ['dry-run', 'yes', 'proxy-bearer']);
  const { flags: globalFlags, args } = connectionArgs(argv);
  const homes = await homesContext(globalFlags.home, globalFlags.url ?? process.env.BATON_URL ?? null);
  const url = globalFlags.url ?? process.env.BATON_URL ?? homes.inForce?.home.origin ?? DEFAULT_URL;
  const keyFile = requestIdentity(globalFlags, 'an owner key file');
  const request = (method, path, body) => send(url, { method, path, body }, keyFile);
  const write = (text) => process.stdout.write(`${text}\n`);
  const home = { repository: homes.inForce?.home.repository ?? null, names: homes.names };
  const [sub, ...rest] = args;
  if (sub === 'show') {
    const { positional } = parseArgs(rest, [], ['identity', 'url'], 1);
    const repo = repoOrHome(positional[0], home);
    const out = await request('GET', `/v1/repositories/${encodeURIComponent(repo)}/policy`);
    if (out.status !== 200) return write(arrived(out.text)), 1;
    write(JSON.stringify(out.json));
    return 0;
  }
  if (sub === 'diff') {
    const { positional } = parseArgs(rest, [], ['identity', 'url'], 2);
    // B-121: with a home in force the repository may be omitted — one positional is the file.
    const fromHome = home?.repository != null && positional.length === 1;
    const [repo, file] = fromHome ? [home.repository, positional[0]] : positional;
    const out = await request('GET', `/v1/repositories/${encodeURIComponent(repoOrHome(repo, home))}/policy`);
    if (out.status !== 200) return write(arrived(out.text)), 1;
    let next;
    try {
      next = JSON.parse(readFileSync(need(file, 'the policy file'), 'utf8'));
    } catch (e) {
      throw new Error(`${file}: not JSON (${e.message})`);
    }
    const changed = policyDiff(out.json.policy, next);
    write(changed.length ? changed.join('\n') : '(no knob changes)');
    return 0;
  }
  if (sub === 'log') {
    const { flags, positional } = parseArgs(rest, [], ['after', 'identity', 'url'], 1);
    const q = new URLSearchParams(flags.after ? { after: flags.after } : {});
    const out = await request('GET', `/v1/owner/${encodeURIComponent(repoOrHome(positional[0], home))}/policy/log${q.size ? `?${q}` : ''}`);
    if (out.status !== 200) return write(arrived(out.text)), 1;
    write(JSON.stringify(out.json));
    return 0;
  }
  if (sub === 'set' || sub === 'apply') {
    const { flags, positional } = parseArgs(rest, ['dry-run'], ['base', 'identity', 'url'], 2);
    // B-121: with a home in force the repository may be omitted — one positional is the file or
    // preset, the named repository (two positionals) always winning over the home.
    const fromHome = home?.repository != null && positional.length === 1;
    const [repoArg, whatArg] = fromHome ? [home.repository, positional[0]] : positional;
    const what = need(whatArg, sub === 'set' ? 'the policy file' : 'the preset name');
    if (sub === 'apply' && what === 'protected-signed') throw new Error('protected-signed is retired; use protected-hardware');
    const repo = repoOrHome(repoArg, home);
    // R-BTN-188: the change builds on the version the OPERATOR read — the one `show` printed —
    // so a concurrent change is a `conflict` the operator sees, never one this overwrites.
    const base = need(baseOf(flags.base), '--base N (the version your change builds on — `baton owner policy show` names it; a stale one answers conflict)');
    const body = sub === 'apply' ? { base_version: base, preset: what } : { base_version: base, policy: JSON.parse(readFileSync(what, 'utf8')) };
    if (flags['dry-run']) body.dry_run = true;
    const out = await request('PUT', `/v1/owner/${encodeURIComponent(repo)}/policy`, body);
    write(JSON.stringify(out.json));
    return out.status >= 200 && out.status < 300 ? 0 : 1;
  }
  if (sub === 'floor' && (rest[0] === 'add' || rest[0] === 'remove')) {
    const removing = rest[0] === 'remove';
    const { flags, positional } = parseArgs(rest.slice(1), removing ? ['yes'] : [], ['base'], 2);
    const fromHome = home?.repository != null && positional.length === 1;
    const [repoArg, nameArg] = fromHome ? [home.repository, positional[0]] : positional;
    const repo = repoOrHome(repoArg, home);
    const name = need(nameArg, 'the guarantee name');
    const base = need(baseOf(flags.base), '--base N (the version shown by policy show)');
    const current = await request('GET', `/v1/repositories/${encodeURIComponent(repo)}/policy`);
    if (current.status !== 200) return write(arrived(current.text)), 1;
    if (current.json.version !== base) throw new Error(`base_version ${base} is stale: the policy is at version ${current.json.version}`);
    const policy = current.json.policy;
    const floors = policy.floors ?? [];
    if (removing && !floors.includes(name)) throw new Error(`${name} is not in policy.floors; use legacy-remove for a named legacy floor`);
    if (removing && !(await confirmAsk(`remove policy floor ${name} from ${repo}?`, flags.yes, process.stdout, process.stdin))) return 1;
    policy.floors = removing ? floors.filter((g) => g !== name) : [...new Set([...floors, name])];
    const out = await request('PUT', `/v1/owner/${encodeURIComponent(repo)}/policy`, { base_version: base, policy });
    write(JSON.stringify(out.json));
    return out.status >= 200 && out.status < 300 ? 0 : 1;
  }
  if (sub === 'floor' && rest[0] === 'legacy-remove') {
    const { flags, positional } = parseArgs(rest.slice(1), ['yes'], ['identity', 'url'], 2);
    // B-121: with a home in force the repository may be omitted — one positional is the floor.
    const fromHome = home?.repository != null && positional.length === 1;
    const [repoArg, nameArg] = fromHome ? [home.repository, positional[0]] : positional;
    const repo = repoOrHome(repoArg, home);
    const name = need(nameArg, 'the floor name');
    if (!(await confirmAsk(`remove policy floor ${name} from ${repo}?`, flags.yes, process.stdout, process.stdin))) return 1;
    const out = await request('POST', `/v1/owner/${encodeURIComponent(repo)}/policy/floors`,
      { name, remove: true, confirm: true });
    write(JSON.stringify(out.json));
    return out.status >= 200 && out.status < 300 ? 0 : 1;
  }
  throw new Error('baton owner policy show|diff|log|set|apply|floor add|floor remove|floor legacy-remove');
}

/** `--base` as the version number the PUT carries. */
function baseOf(v) {
  if (v == null || v === '') return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error('--base must be the version number you read (as `baton owner policy show` printed it)');
  return n;
}


/** What arrived instead of Baton's JSON: its first 300 characters, an empty body named (B-80). */
const arrived = (text) => (text.length > 300 ? `${text.slice(0, 300)}…` : text) || '(an empty body)';

/** B-121: the homes a command meets, resolved by src/defaults/homes.ts (bundled beside the
 *  ticket commands): `{inForce, names}` — the home in force (null when none is) and every home's
 *  name, for the listing a command that needs a repository prints when none is. `--home` rides
 *  the API commands as `-i` and `--url` do; the origin check compares the home in force's origin
 *  with `explicitUrl` — the `--url` flag or `BATON_URL`, never a default. The bundle is loaded
 *  whenever a home could be in force — the flag or env names one, or homes.json exists (its
 *  default, and the origin it names, are read even by a command that names its repository
 *  itself); the fast path reads homesPath, spelled once above. */
async function homesContext(flag, explicitUrl = null) {
  if (flag === undefined && process.env.BATON_HOME == null && !existsSync(homesPath())) return { inForce: null, names: [] };
  const { resolveHomes } = (await import('../scripts/baton-cli.mjs')).default;
  return resolveHomes({ flag, env: process.env, explicitUrl });
}

// Local fallback for the current CLI. The generated command tree is B-157's.
export const HELP_TOPICS = {
  vocabulary: 'show TERM',
  admin: 'repos | repo | grant | probe | resource | instance | capacity | settings | revoke | open | state | freeze | unfreeze | seal | export | import | claim',
  session: 'claim | status | release',
  request: 'TEXT --course COURSE',
  owner: 'grants | grant | revoke | owners | bar | settings | courier | resolve | policy | sign | verify-config',
  ticket: 'history TICKET | show TICKET | hold | unhold | expedite | resolve',
  landing: 'preview FORGE HTTPS_REPOSITORY BRANCH COVERAGE.json',
  tickets: 'new | claim | set | done | check | next',
  leg: 'raise | replay | why | stop | status | output | done | suspend | release',
  course: 'show COURSE [LEG] | test ROOT COURSE',
  runner: 'status ID | wind-down ID | start | register | concurrency | upgrade | supervise',
  decision: 'list | answer',
  repo: 'sync | init | migrate-markers | resync | resolve',
  home: 'list | use | add | remove | show',
  queue: 'add | list | remove',
  key: 'create FILE',
  board: 'REPO',
  blocked: 'TICKET | --repository REPO --on KIND:REF',
  run: '[--home HOME]',
  'test-course': 'ROOT COURSE [--board FILE] [--base REF]',
};

async function helpMain(argv) {
  const { flags, positional: [noun, verb] } = parseArgs(argv, ['json', 'proxy-bearer'], ['identity', 'url', 'home'], 2);
  if (noun || (flags.identity === undefined && !flags['proxy-bearer'])) {
    if (noun && !Object.hasOwn(HELP_TOPICS, noun)) throw new Error(`unknown help topic ${noun}; try baton help`);
    const usage = verb && HELP_TOPICS[noun].split(' | ').find((line) => line.split(' ')[0] === verb);
    if (verb && !usage) throw new Error(`unknown help topic ${noun} ${verb}; try baton help ${noun}`);
    const topics = noun ? { [noun]: usage || HELP_TOPICS[noun] } : HELP_TOPICS;
    if (flags.json) process.stdout.write(`${JSON.stringify({ topics })}\n`);
    else {
      if (!noun) process.stdout.write('Usage: baton help [NOUN] | baton help (-i KEY | --proxy-bearer) [--json]\n');
      if (!noun || noun === 'owner') process.stdout.write('  --proxy-bearer  Use the BATON_OWNER_KEY HTTP secret placeholder for owner API requests and reads (HTTPS port 443).\n');
      for (const [name, usage] of Object.entries(topics)) process.stdout.write(`  baton ${name} ${usage}\n`);
    }
    return 0;
  }
  const homes = await homesContext(flags.home, flags.url ?? process.env.BATON_URL ?? null);
  const url = flags.url ?? process.env.BATON_URL ?? homes.inForce?.home.origin ?? DEFAULT_URL;
  const { status, json, text } = await send(url, plan('help', []), requestIdentity(flags, 'a key with read access'));
  if (status < 200 || status >= 300) {
    process.stdout.write(`${json === null ? arrived(text) : JSON.stringify(json)}\n`);
    return 1;
  }
  if (!Array.isArray(json?.actions)) throw new Error('Baton did not return an action list');
  if (flags.json) process.stdout.write(`${JSON.stringify(json)}\n`);
  else for (const { id, summary } of json.actions) process.stdout.write(`${id} — ${summary}\n`);
  return 0;
}
const connectionOptions = ['-i', '--url', '--home'];
const isConnectionArg = (arg, i, args) => arg === '--proxy-bearer' || connectionOptions.includes(arg) || connectionOptions.includes(args[i - 1]);

// Keep literal arguments (including filenames and need text) out of identity selection.
function connectionArgs(argv) {
  const end = argv.indexOf('--');
  const options = end < 0 ? argv : argv.slice(0, end);
  const { flags } = parseArgs(options.filter(isConnectionArg), ['proxy-bearer'], ['identity', 'url', 'home'], 0);
  const args = options.filter((x, i, a) => !isConnectionArg(x, i, a));
  if (end >= 0) args.push(...argv.slice(end));
  return { flags, args };
}

/** The one management path's exit: 0 when Baton answered its JSON, 1 when the answer was not
 *  Baton's — a refusal, or a 2xx body that is not JSON (B-80) — and any error thrown up to the
 *  caller (the CLI prints `baton: …` and exits 2). Exported for the tests of that contract. */
/** @param {string[]} argv @returns {Promise<number>} */
export async function main(argv) {
  // Public terms map to implementation names for local explanation only. Neither
  // aliases nor permission checks belong here; keyed help still reads /v1/actions.
  if (argv[0] === 'vocabulary') {
    if (argv.length !== 3 || argv[1] !== 'show') throw new Error(`usage: baton vocabulary ${HELP_TOPICS.vocabulary}`);
    const row = definitionOf(argv[2]);
    if (!row) throw new Error('unknown vocabulary term; use a displayed term or its implementation name');
    const lines = [`${row.term}: ${row.meaning}`, `Implementation: ${row.core.join(', ')}`];
    if (row.displayOnly) lines.push(row.displayOnly);
    else lines.push('Syntax (permissions still apply):', ...row.syntax.map(s => `  baton ${s}`));
    process.stdout.write(`${lines.join('\n')}\n`);
    return 0;
  }
  if (argv[0] === 'doctor') {
    const { doctorMain } = (await import('../scripts/baton-run.mjs')).default;
    return doctorMain(argv.slice(1));
  }
  if (argv[0] === 'archive-refused') {
    const { bundleLocal } = await import('../scripts/bundle.mjs');
    const { archiveRefusedMain } = await bundleLocal('src/runner/archiveRefused.ts', 'archive-refused.mjs');
    return archiveRefusedMain(argv.slice(1));
  }
  if (argv[0] === 'runner' && argv[1] === 'register') return registerRunner(argv.slice(2));
  if (argv[0] === 'runner' && argv[1] === 'concurrency') {
    const { flags, positional } = parseArgs(argv.slice(2), ['help'], ['session'], 1);
    if (flags.help) {
      process.stdout.write('Usage: baton runner concurrency [<n>] [--session <name>]\nRead or set local runner concurrency (0 to 32) until the runner exits.\n');
      return 0;
    }
    return concurrencyCommand(runnerCachePath(), flags.session, positional[0],
      (line) => process.stdout.write(`${line}\n`), (line) => process.stderr.write(`${line}\n`));
  }
  // Help recognizes connection options without resolving a home or opening a key.
  let start = 0;
  while (start < argv.length) {
    if (argv[start] === '--dev' || argv[start] === '--proxy-bearer') start++;
    else if (connectionOptions.includes(argv[start]) && argv[start + 1] && !argv[start + 1].startsWith('-')) start += 2;
    else break;
  }
  const delimiter = argv.indexOf('--', start);
  const helpArgs = argv.slice(start, delimiter === -1 ? undefined : delimiter).filter((x, i, args) => !isConnectionArg(x, i, args));
  const [first, second, third] = helpArgs;
  const wantsSoakHelp = () => {
    for (let i = 2; i < helpArgs.length; i++) {
      if (helpArgs[i] === '--help') return true;
      if (['--from', '--to', '--max-idle-share', '--max-stale-s'].includes(helpArgs[i])) i++;
    }
    return false;
  };
  if ((first === 'help' && second === 'report' && third === 'soak') ||
      (first === 'report' && second === 'soak' && wantsSoakHelp())) {
    process.stdout.write(`Usage: baton report soak [<repository>] [--from T] [--to T] [--max-idle-share PERCENT] [--max-stale-s SECONDS] [--json]
Measure interventions, claim order, course deviations and capacity for one repository (defaults to the home in force).
  --from T                Inclusive ISO 8601 time with offset (default: three days before --to)
  --to T                  Exclusive ISO 8601 time with offset (default: server time)
  --max-idle-share PERCENT  Maximum idle capacity percentage (default: 5)
  --max-stale-s SECONDS    Maximum time without a course arrival (default: 86400)
  --json                  Print the report as versioned JSON
Example: baton report soak docs --max-idle-share 10 --json
`);
    return 0;
  }
  // B-138: an owner or administrator key signs with the code that reads it, so the CLI that
  // takes one is a pinned release — never a git working tree, whose code a push (a branch a leg
  // checks out) changes. `--dev` is the override for this repository's own development; the
  // other roles (the reads, the runner, the repository commands) run from a checkout still.
  // Keyed help cannot know a key's role before reading it. Apply the release guard to any
  // explicit identity, rather than inspecting an owner or administrator secret first.
  const writeVerbs = {
    ticket: ['hold', 'unhold', 'expedite'], leg: ['stop'], runner: ['status', 'wind-down'],
    repo: ['resync', 'resolve'], scope: ['resolve'],
  };
  const verb = argv.slice(1).find((arg, i) => !['-i', '--url', '--home'].includes(argv[i]) && !arg.startsWith('-'));
  // R-BTN-372 (B-328): a session claim signs with the person's own key — an owner's — so it is
  // a pinned release's too, and the hook and holder it starts run as it was run.
  let devOverride = false;
  const proxy = argv.slice(0, delimiter === -1 ? undefined : delimiter).includes('--proxy-bearer');
  if (proxy || argv[0] === 'admin' || argv[0] === 'owner' || argv[0] === 'human-key' || argv[0] === 'session' || (argv[0] === 'help' && argv.some((a) => a === '-i' || a === '--identity')) || (Object.hasOwn(writeVerbs, argv[0]) && writeVerbs[argv[0]].includes(verb))) {
    const dev = devFlagPositions(argv);
    const end = argv.indexOf('--') === -1 ? argv.length : argv.indexOf('--');
    if (dev.length > 0 && dev.length === argv.slice(0, end).reduce((n, a) => n + (a === '--dev' ? 1 : 0), 0)) {
      devOverride = true;
      argv = argv.filter((_, i) => !dev.includes(i));   // every --dev sits in flag position: the override
    } else if (workingTreeOf() != null) {
      throw new Error(await workingTreeRefusal(argv));
    }
  }
  if (argv[0] === 'help') return helpMain(argv.slice(1));
  if (argv[0] === 'test-course') return testCourse(argv.slice(1));
  if (argv[0] === 'secrets' && argv[1] === 'list') return listSecrets(argv.slice(2), parseArgs);
  if (argv[0] === 'course' && argv[1] === 'show' && !argv.slice(2).some((a) => a.startsWith('-'))) {
    const { showCourseMain } = (await import('../scripts/baton-cli.mjs')).default;
    return showCourseMain(argv.slice(2));
  }
  if (argv[0] === 'course' && argv[1] === 'test') return testCourse(argv.slice(2));
  if (argv[0] === 'key') {
    if (argv[1] !== 'create' || !argv[2]) throw new Error('baton key create FILE [--comment TEXT]');
    const { flags } = parseArgs(argv.slice(3), [], ['comment'], 0);
    process.stdout.write(`${createApiKey(argv[2], flags.comment ?? '')}\n`);
    process.stderr.write(`baton: the key is in ${argv[2]} (keep it secret; -i ${argv[2]}), its public line above and in ${argv[2]}.pub\n`);
    return 0;
  }
  if (argv[0] === 'human-key') return humanKeyMain(argv.slice(1));
  if (argv[0] === 'decision') {
    // R-BTN-116, R-BTN-127: a person's answer to a queued person leg, or the courier's list.
    if (argv[1] === 'answer') return decisionAnswer(argv.slice(2));
    if (argv[1] !== 'list') throw new Error('baton decision list [-i KEY] [REPOSITORY] [--watch | --all] | baton decision answer [-i KEY] <repository>:<id> <option>');
    return decisionList(argv.slice(2));
  }
  if (argv[0] === 'owner') {
    // `-i KEY` (and `--url URL`) may sit between `owner` and its subcommand: `baton owner -i KEY
    // policy show REPO` is the documented form (round 1, finding 10). The flags stay in what
    // policyMain receives; only the `policy` word is taken out.
    const rest = argv.slice(1);
    // B-127 round 1: a `-m`/`--repo` value that is itself the `-i`/`--url`/`--home` flag shape
    // is refused by name, BEFORE the token filter below eats it and the command misparses
    // (`owner sign -m --url -- p` used to lose the value token and end in a confusing refusal).
    for (let i = 0; i < rest.length; i++) {
      if ((rest[i] === '-m' || rest[i] === '--message' || rest[i] === '--repo') && (connectionOptions.includes(rest[i + 1]) || rest[i + 1] === '--proxy-bearer')) {
        throw new Error(`${rest[i]} needs a plain value — ${rest[i + 1]} is a flag of its own (quote a value that starts with a dash)`);
      }
    }
    // B-121 round 1: the strip knows `--home` as it knows `-i`/`--url`, so `baton owner --home
    // fieldhouse sign …` and `… verify-config …` dispatch on their own word (the flag's value
    // would otherwise sit where the subcommand is looked for).
    const { flags, args: clean } = connectionArgs(rest);
    // B-127 item 6: `baton owner -i KEY sign` — a commit signed the way `require_signed_control`
    // counts (git's `gpg.format ssh`, the SSHSIG namespace `git`), made with the selected SSH key.
    // Plain `git commit -S` with the same configuration is exactly as good (the runbook says so);
    // this wraps it so the ceremony is one command. It is a local git command, never a request.
    if (clean[0] === 'sign') {
      if (flags['proxy-bearer']) throw new Error('owner sign requires an SSH key file; --proxy-bearer cannot sign commits');
      const keyFile = requireIdentityFile(flags.identity, 'the owner SSH key that signs the commit');
      signingKey(keyFile); // refuses a file ssh-keygen cannot sign with, before git is run
      const args = clean.slice(1);
      let message = 'owner-signed control change';
      const paths = [];
      let repo = '.';
      // A flag-shaped token is never a value: `-m --url -- p` would otherwise lose `--url`'s
      // place to the `-i`/`--url` filter above and misparse into a confusing refusal (round 1).
      const flagShaped = (v) => v === '-i' || v === '--url' || v === '--home' || v === '-m' || v === '--message' || v === '--repo' || v === '--';
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '-m' || args[i] === '--message') {
          const v = args[++i];
          if (v === undefined) throw new Error(`${args[i - 1]} needs a value`);
          if (flagShaped(v)) throw new Error(`${args[i - 1]} needs a plain value (quote a message that starts with a dash)`);
          message = v;
        } else if (args[i] === '--repo') {
          const v = args[++i];
          if (v === undefined) throw new Error('--repo needs a value');
          if (flagShaped(v)) throw new Error(`--repo needs a plain value, not ${v}`);
          repo = v;
        } else if (args[i] === '--') { paths.push(...args.slice(i + 1)); break; }
        else throw new Error(`${args[i]}: not a flag of \`baton owner sign\` (-m TEXT, --repo DIR, -- <paths>)`);
      }
      if (!paths.length) throw new Error('baton owner sign names no path: commit paths explicitly (`-- .baton/baton.json`), the way a leg does — never the whole tree');
      const out = git(repo, ['-c', 'gpg.format=ssh', '-c', `user.signingkey=${realpathSync(keyFile)}`, 'commit', '-S', '--no-verify', '-m', message, '--', ...paths]);
      process.stdout.write(out);
      process.stderr.write(`baton: signed with ${keyFile} — a commit \`require_signed_control\` counts (B-127)\n`);
      return 0;
    }
    // B-127 item 1's verifier: the agent-configuration check a privileged session's opener runs.
    // The keys come from Baton with the owner's key; the walk runs in the checkout.
    if (clean[0] === 'verify-config') {
      // B-121: the home in force — resolved as every API command resolves it — supplies the
      // repository the omitted REPOSITORY reads in and the origin a missing --url/BATON_URL
      // calls, a named REPOSITORY still winning over it.
      const homes = await homesContext(flags.home, flags.url ?? process.env.BATON_URL ?? null);
      const home = homes.inForce ? { repository: homes.inForce.home.repository, names: homes.names } : (homes.names.length ? { repository: null, names: homes.names } : null);
      const url = flags.url ?? process.env.BATON_URL ?? homes.inForce?.home.origin ?? DEFAULT_URL;
      const keyFile = requestIdentity(flags, 'an owner key of the repository');
      const args = clean.slice(1);
      const checkoutAt = args.indexOf('--checkout');
      // `--checkout DIR` takes DIR with it (round 1: the old filter also dropped index 0 when
      // there was no --checkout, eating the REPOSITORY positional of the documented
      // no---checkout form, which then always hit the usage error).
      const positional = args.filter((_, i) => i !== checkoutAt && (checkoutAt < 0 || i !== checkoutAt + 1));
      if (positional.length > 1) throw new Error('baton owner [-i KEY] verify-config REPOSITORY [--checkout DIR]');
      const repository = repoOrHome(positional[0], home);
      const read = await send(url, { method: 'GET', path: `/v1/owner/${encodeURIComponent(repository)}/signing-keys` }, keyFile);
      if (!(read.status >= 200 && read.status < 300)) {
        process.stdout.write(`${JSON.stringify(read.json)}\n`);
        return 1;
      }
      const { verifyConfigMain } = (await import('../scripts/baton-cli.mjs')).default;
      // B-121: the resolved repository is passed with the keys, so the omitted-REPOSITORY form
      // names the repository in its own refusal too (verifyConfigMain's word for it).
      return await verifyConfigMain(args, { keys: read.json?.keys ?? [], ...(positional.length ? {} : { repository }) });
    }
    let cut = -1;
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '--proxy-bearer') continue;
      if (connectionOptions.includes(rest[i])) { i += 1; continue; }
      if (rest[i] === 'policy') cut = i;
      break;
    }
    if (cut >= 0) return policyMain(rest.filter((_, i) => i !== cut));
  }
  if (argv[0] === 'home') {
    // B-121: the CLI's homes — local configuration, no request (R-BTN-129's actions are not
    // theirs). The command lives in src/defaults/homes.ts, bundled beside the ticket commands.
    const { homeMain } = (await import('../scripts/baton-cli.mjs')).default;
    return homeMain(argv.slice(1));
  }
  if (argv[0] === 'runner' && argv[1] === 'supervise') {
    const credentials = takeRunnerCredentials();
    const { superviseMain } = (await import('../scripts/baton-run.mjs')).default;
    return superviseMain(argv.slice(2), credentials);
  }
  if (argv[0] === 'runner' && argv[1] === 'upgrade') {
    const { upgradeCommand } = await import('../src/runner/upgrade.mjs');
    const outcome = await upgradeCommand(argv.slice(2));
    console.log(`baton: ${outcome}`);
    return outcome.startsWith('activated ') ? 0 : 1;
  }
  if (argv[0] === 'runner' && argv[1] === 'controller' && process.connected) {
    const { controllerMain } = (await import('../scripts/baton-run.mjs')).default;
    return controllerMain();
  }
  if (argv[0] === 'run' || (argv[0] === 'runner' && argv[1] === 'start')) {
    // §6.13: the runner is TypeScript under src/runner; bundle it (a checkout runs the CLI with
    // its devDependencies), then run it in this process's stead.
    // R-BTN-144: even the esbuild child started by this import must not inherit runner auth.
    const credentials = takeRunnerCredentials();
    const { runMain } = (await import('../scripts/baton-run.mjs')).default;
    return runMain(argv.slice(argv[0] === 'run' ? 1 : 2), { credentials });
  }
  if (argv[0] === 'queue') {
    // R-BTN-202 (B-248): this host's local work queue for the runners on one home — local
    // files only, never a request to Baton.
    const { queueCommand } = (await import('../scripts/baton-run.mjs')).default;
    return queueCommand(argv.slice(1));
  }
  if (argv[0] === 'leg' && argv[1] === 'replay') {
    // §9.8 R-BTN-84: re-run one recorded leg run without a claim — the replay half of the
    // runner-side bundle, read with the owner's or administrator's key the flags name.
    const { replayMain } = (await import('../scripts/baton-run.mjs')).default;
    return replayMain(argv.slice(2));
  }
  if (argv[0] === 'leg' && ['raise', 'status', 'output', 'done', 'suspend', 'release'].includes(argv[1])) {
    // R-BTN-106, R-BTN-160, R-BTN-195 (B-234, B-47): a leg's moves and raises on its channel —
    // the runner checks each and answers it, and reports what passes.
    const { legMain } = (await import('../scripts/baton-leg.mjs')).default;
    return legMain(argv.slice(1));
  }
  if (argv[0] === 'session') {
    // R-BTN-372, R-BTN-26 (B-328): a person's session claim — claim, status, release; `hold` and
    // `fence` are the holder's and the pre-push hook's own, started by `claim`.
    const { sessionMain } = (await import('../scripts/baton-session.mjs')).default;
    return sessionMain(argv.slice(1), { cli: fileURLToPath(import.meta.url), dev: devOverride });
  }
  if (argv[0] === 'repo' && (argv[1] === 'sync' || argv[1] === 'init' || argv[1] === 'migrate-markers')) {
    // §2f, R-BTN-127's names: the defaults are TypeScript under src/defaults, bundled the same way.
    const { parseSyncArgs, syncMain, initMain, migrateMarkersMain } = (await import('../scripts/baton-cli.mjs')).default;
    if (argv[1] === 'sync') return syncMain(parseSyncArgs(argv.slice(2)));
    if (argv[1] === 'migrate-markers') return migrateMarkersMain(argv.slice(2));
    return initMain(argv.slice(2));
  }
  if (argv[0] === 'tickets' && argv[1] !== 'order' && argv[1] !== 'list') {
    // B-111's check, and B-112's ticket commands: repository commands in the defaults beside
    // `repo sync` (src/defaults/tickets.ts), each writing one commit pushed to the default branch.
    const { ticketsMain } = (await import('../scripts/baton-cli.mjs')).default;
    return ticketsMain(argv.slice(1));
  }
  if (argv[0] === 'request') {
    // B-98: a course started from one sentence. A repository command — it commits the request
    // ticket and pushes it — so it lives in the defaults beside `tickets check` (src/defaults/request.ts).
    const { requestMain } = (await import('../scripts/baton-cli.mjs')).default;
    return requestMain(argv.slice(1));
  }
  const [role, ...rest] = argv;
  // B-121: `--home <name|path>` rides the API commands as `-i` and `--url` do, and the home in
  // force supplies what the command's own arguments do not — the repository a missing positional
  // REPO or bare ticket id reads in, and the origin a missing --url/BATON_URL calls. A
  // positional REPO or a qualified ticket id always wins over all three sources; --url and
  // BATON_URL win for the origin, and a home whose origin differs from the one they name
  // refuses, both named (R-BTN-56: never guess across origins).
  const { flags, args } = connectionArgs(rest);
  if (flags['proxy-bearer'] && role === 'admin') throw new Error('--proxy-bearer is for owner API requests and reads');
  const homes = await homesContext(flags.home, flags.url ?? process.env.BATON_URL ?? null);
  const home = homes.inForce ? { repository: homes.inForce.home.repository, names: homes.names } : (homes.names.length ? { repository: null, names: homes.names } : null);
  const url = flags.url ?? process.env.BATON_URL ?? homes.inForce?.home.origin ?? DEFAULT_URL;
  if (role === 'admin' && ['keys', 'forge-secrets', 'github-app', 'webhook-secret'].includes(args[0])) {
    return secretAdmin(args, { url, key: requireIdentityFile(flags.identity, 'an administrator key file') }, parseArgs);
  }
  if (role === 'landing') {
    if (args.length !== 5 || args[0] !== 'preview') throw new Error(`usage: baton landing ${HELP_TOPICS.landing}`);
    const [, forge, repository, branch, path] = args;
    const { landingTarget, readLandingCoverage, landingForgeReads, landingPreview } = (await import('../scripts/baton-cli.mjs')).default;
    const { repo, target } = landingTarget(forge, repository, branch);
    const coverage = readLandingCoverage(readFileSync(path, 'utf8'));
    const key = requestIdentity(flags, 'a key with ticket history read access');
    const history = async (ticket) => {
      const rows = [];
      let before;
      do {
        const request = plan('ticket', ['history', ticket, '--limit', '200', ...(before ? ['--before', String(before)] : [])], undefined, undefined, home);
        const { status, json } = await send(url, request, key);
        if (status !== 200 || !Array.isArray(json?.rows) || (json.next_before !== undefined &&
          (!Number.isSafeInteger(json.next_before) || json.next_before <= 0 || (before && json.next_before >= before)))) throw new Error('history unavailable');
        rows.push(...json.rows);
        before = json.next_before;
      } while (before);
      return rows;
    };
    const preview = await landingPreview(coverage, target, { ...landingForgeReads(repo, target.ref), history });
    process.stdout.write(JSON.stringify(preview, null, 2) + '\n');
    return 0;
  }
  const p = plan(role, args, undefined, undefined, home);
  const keyFile = requestIdentity(flags, role === 'owner' ? 'an owner key file'
    : role === 'admin' ? 'an administrator key file' : 'an administrator, owner or runner key file');
  if (role === 'owner' && args[0] === 'token') registrationUrl(url);
  if (p.resolvePushers) {
    const { entries, repository, yes } = p.resolvePushers;
    const { pushers, previews } = await resolvePushers(entries, { readSettings: () => readOwnerSettings(url, keyFile, repository) });
    for (const preview of previews) process.stderr.write(`${preview}\n`);
    if (!(await confirmAsk('Write these pusher IDs?', yes, process.stderr, process.stdin))) return 1;
    p.body.pushers = pushers;
  }
  // B-182 (R-BTN-140): `--code-repos` entries whose ids the operator did not supply offline are
  // read from their forge here, before the settings PUT goes out — Baton never fetches.
  if (p.resolveCodeRepos) {
    p.body.code_repos = await resolveCodeRepos(url, keyFile, p.body.code_repos, p.resolveCodeRepos);
    delete p.resolveCodeRepos;
  }
  // §12.2: a destructive action with no preflight read — retiring a repository — asks the same
  // way: --yes answers beforehand, a terminal decides, a pipe refuses.
  if (p.confirm && !(await confirmAsk(p.confirm.question, p.confirm.yes, args.includes('--json') ? process.stderr : process.stdout, process.stdin, p.confirm.terminalOnly))) return 1;
  if (p.stopLookup) {
    const read = await send(url, { method: 'GET', path: p.stopLookup }, keyFile);
    if (!(read.status >= 200 && read.status < 300)) {
      process.stdout.write(`${JSON.stringify(read.json)}\n`);
      return 1;
    }
    const runner = read.json?.claim?.runner_id;
    if (!Number.isSafeInteger(runner) || runner <= 0) {
      process.stdout.write(`${JSON.stringify({ ok: false, code: 'not-found', message: 'the ticket has no running claim' })}\n`);
      return 1;
    }
    p.body.to_runner_id = runner;
    p.path = p.path.replace('{to_runner_id}', String(runner));
  }
  // R-BTN-88 (§4.8, R3-1258): `admin import FILE` — the export file is the request's body, read
  // and parsed here (a file that is not JSON is the caller's error, in the CLI's words).
  if (p.readFile) {
    const raw = readFileSync(p.readFile, 'utf8');
    try {
      p.body = JSON.parse(raw);
    } catch {
      throw new Error(`${p.readFile} is not JSON: the import posts a baton.owner-state/v1 export`);
    }
  }
  if (p.runnerState || p.ticketOrder === 'ready') {
    if (!p.runnerState) throw new Error('tickets order --ready requires --runner-state FILE (the runner’s private state file)');
    if (keyFile === PROXY_BEARER) throw new Error('--runner-state requires the runner’s key file (-i KEY); it cannot be used with --proxy-bearer');
    const { readRunnerSecret } = (await import('../scripts/baton-run.mjs')).default;
    p.runnerSecret = readRunnerSecret(p.runnerState, url, keyFile);
  }
  if (p.ticketOrder) return printTicketOrder(p, (request) => send(url, request, keyFile));
  const request = () => send(url, p, keyFile);
  const { status, json, text } = await (p.seedFile ? updateOwnerSeed(p.seedFile, p.seedRepository, request)
    : p.runnerKey ? replaceRunnerKey(p.runnerKey, p.body, request) : request());
  // A 2xx whose body is not JSON — an intermediary's login page, an HTML error, an empty body —
  // is a refusal, never success (B-80): the command fails, showing what arrived.
  if (status >= 200 && status < 300 && json === null) {
    process.stderr.write(`baton: ${status} answered no JSON — the request never reached Baton. It answered:\n${arrived(text)}\n`);
    return 1;
  }
  // R-BTN-88: `admin export [--with-history]` — the owner state lands in its file, mode 0600
  // (§4.8: it names every key, grant and secret hash), and the terminal sees where.
  if (status >= 200 && status < 300 && p.file) {
    writeFileSync(p.file, `${JSON.stringify(json, null, 2)}\n`, { mode: 0o600 });
    process.stdout.write(`baton: owner state written to ${p.file} (mode 0600) — events_seq ${json.events_seq}, ${Object.keys(json.sections).length} sections\n`);
    return 0;
  }
  if (role === 'report' && args[0] === 'soak' && status >= 200 && status < 300) {
    return printSoak(json, args.includes('--json'));
  }
  if (role === 'owner' && args[0] === 'grants' && status >= 200 && status < 300) {
    await showPushers(json?.settings, process.stderr);
  }
  if (status >= 200 && status < 300 && Array.isArray(json?.unconsented)) {
    for (const { target, dependent, tickets } of json.unconsented) {
      process.stderr.write(`baton: ${tickets.count} dependent ticket(s): ${consentAsk(target, dependent)}\n`);
    }
  }
  if (role === 'admin' && args[0] === 'open' && json?.url) process.stdout.write(`${json.url}\n`);
  else if (role === 'ticket' && args[0] === 'show' && json && status >= 200 && status < 300) {
    // R-BTN-194: the landing provenance and the advisory brief mark, not proof of authorship.
    const lw = json.last_written_by ?? null;
    const label = provenanceLabel(lw);
    const brief = json.brief ?? null;
    process.stdout.write(`last written by ${lw ? `${lw.pusher}${lw.commit ? ` at ${String(lw.commit).slice(0, 8)}` : ''}${lw.at ? ` (${new Date(lw.at).toISOString()})` : ''}` : 'no one Baton could name'}`
      + `${label ? ` — ${label}. ${PROVENANCE_LIMIT}` : ''}`
      + `${brief ? ` — advisory brief mark: ${brief.signed ? `signed${brief.signer ? ` by ${brief.signer}` : ''}` : 'unsigned'} (not independently verified)` : ''}\n`);
    if (Array.isArray(json.waits_for) && json.waits_for.length) process.stdout.write(`waits for ${json.waits_for.join(', ')} to be done before any leg can start\n`);
    for (const need of json.outside_needs ?? []) {
      process.stdout.write(`need ${need.index}: ${need.kind}:${need.text} (${need.met ? 'met' : 'unmet'}${need.posted_by ? `; posted by ${need.posted_by.leg}` : ''})\n`);
    }
    process.stdout.write(`${JSON.stringify(json)}\n`);
  }
  else process.stdout.write(`${JSON.stringify(json)}\n`);
  return status >= 200 && status < 300 ? 0 : 1;
}

/** @param {import('../src/core/soak').SoakReport} report @param {boolean} json @param {(line: string) => void} write */
export function printSoak(report, json, write = (line) => process.stdout.write(`${line}\n`)) {
  if (json) write(JSON.stringify(report));
  else {
    const time = (at) => new Date(at).toISOString();
    write(`${report.repository}: ${time(report.from)} to ${time(report.to)}`);
    write(report.capacity_source);
    for (const [label, bucket] of [...report.days.map((day) => [day.date, day]), ['Total', report.total]]) {
      write(`${label}: ${bucket.interventions.length} intervention(s), ${bucket.order.inversions} inversion(s), ${bucket.course.deviations.length} deviation(s), ${bucket.course.stale.length} stale ticket(s)${bucket.course.stale_measured ? '' : ' (incomplete observations)'}`);
      for (const r of bucket.capacity) write(`  runner ${r.runner_id}: ${r.idle_slot_minutes.toFixed(2)} idle slot-minutes (${(100 * r.idle_share).toFixed(2)}%); ${r.live_minutes.toFixed(2)} observed, ${r.unknown_minutes.toFixed(2)} unknown minutes; refusals: ${Object.entries(r.refusals).map(([code, n]) => `${code}=${n}`).join(', ') || 'none'}`);
    }
    for (const r of report.total.interventions) write(`  ${time(r.at)} ${r.act} ${r.key ?? 'key not recorded'} ${r.ticket_id ?? '-'}`);
    for (const r of report.total.order.claims) write(`  ${time(r.at)} ${r.ticket_id} position ${r.position ?? '-'}${r.overridden ? ' (advice overridden)' : ''}${r.skipped.length ? `; skipped ${r.skipped.join(', ')}` : ''}${r.skipped_outside ? `; ${r.skipped_outside} skipped outside this repository` : ''}`);
    for (const r of [...report.total.course.deviations, ...report.total.course.stale]) write(`  ${time(r.at)} ${r.ticket_id} ${r.code}${r.leg ? ` ${r.leg}` : ''}`);
    write(`${report.verdict}${report.failing.length ? ` ${report.failing.join(', ')}` : ''}`);
  }
  return report.verdict === 'PASS' ? 0 : 1;
}

/** Print Baton's order as rows, not a second ranking algorithm. */
export async function printTicketOrder(p, request, write = (line) => process.stdout.write(`${line}\n`), warn = (line) => process.stderr.write(`${line}\n`)) {
  const listing = p.ticketOrder === 'list';
  const show = (id, o, course, state, detail = null) => write([id, o.position, o.expedite, o.to_end, o.rank, o.ready_since, course, o.weight, o.group_position, state,
    ...(listing ? [state === 'suspended' ? detail?.reason : undefined, detail?.restarts ? Object.keys(detail.restarts).join(', ') : undefined] : [])]
    .map((v) => v ?? '-').join('\t'));
  let cursor;
  let header = false;
  do {
    const result = await request({ ...p, path: cursor ? `${p.path}?cursor=${encodeURIComponent(cursor)}` : p.path });
    if (result.status < 200 || result.status >= 300 || !result.json) {
      warn(JSON.stringify(result.json ?? { status: result.status, message: 'Baton answered no JSON' }));
      return 1;
    }
    const body = result.json;
    if (!header) {
      write(`ticket\tposition\texpedite\tto_end\trank\tready_since\tcourse\tweight\tgroup_position\tstate${listing ? '\treason\trestarts' : ''}`);
      header = true;
    }
    if (p.ticketOrder === 'ready') {
      if (!Array.isArray(body.recommendations) || body.recommendations.some((r) => r.order == null)) {
        warn('Baton did not return offer-order keys; update the server');
        return 1;
      }
      for (const r of body.recommendations) show(r.ticket_id, r.order, r.course.id, 'ready');
      if (body.truncated) warn('Baton returned only its first 500 offers');
      return 0;
    }
    if (!Array.isArray(body.tickets)) {
      warn('Baton did not return a ticket list');
      return 1;
    }
    for (const r of body.tickets) show(r.ticket_id, r.offer_order ?? { ...r, position: r.ready_position }, r.course, r.state, r.detail);
    cursor = body.next_cursor;
  } while (cursor);
  return 0;
}

// A pipe's write is asynchronous and `process.exit()` flushes nothing, so the command's final
// line could be dropped with its exit already decided — under a loaded consumer (vitest's
// parallel runners) `baton tickets check`'s count line, an answer protocol's last line (B-84's
// class). Wait for stdout and stderr to accept everything, then exit: an empty-string write's
// callback fires once the writes before it are through; the bound keeps a consumer that stopped
// reading from hanging the exit, and stdout's own EPIPE handling keeps a vanished one quiet.
function exitDrained(code) {
  const streams = [process.stdout, process.stderr].filter((s) => !s.destroyed);
  const finish = () => process.exit(code);
  if (!streams.length) return finish();
  let left = streams.length;
  const done = () => { if (--left === 0) finish(); };
  for (const s of streams) {
    try { s.write('', done); } catch { done(); }
  }
  setTimeout(finish, 10_000).unref?.();
}

// argv[1] may be npx's link to this file: compare real paths.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  main(process.argv.slice(2)).then(exitDrained, (e) => {
    process.stderr.write(`baton: ${e.message}\n`);
    exitDrained(2);
  });
}
