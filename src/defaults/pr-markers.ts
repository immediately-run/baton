// pr-markers.ts — the run-tests gate's marker commits on a PR's branch (B-110): the gate's
// green/red, the close's own record of a leg no agent ran. A marker is a RECORD, never the
// authority (the owner, 2026-11-03, "Through Baton, not git"): it counts only as an empty-tree
// commit — its tree its parent's, the tested head — carrying `Baton-Tests`, `Baton-Tested: <the
// head the script ran on>` and `Baton-Claim: <nonce>`, whose sha is the evidence Baton recorded
// for that claim's run-tests leg (`Claims.syncRecord`, read by the sync with its observation).
// A pusher can write any trailer; it cannot write Baton's record, so a forged marker is content
// — a push that re-opens the gate. The owner's adjudication answer is no trailer at all: it is
// given through Baton (`baton owner resolve`). Shared by the GitHub fact adapter (which reads the
// commits from the forge) and the plain-git reading of a checkout's own git (`commitsOf`, no
// forge, `gh` nowhere in sight); pure but for the injected git, so both hosts type-check it.

/** The trailer keys the gate's marker carries (B-110) — the `branch` course's `Baton-Verdict`
 *  family (R-BTN-96) is its own. */
export const MARKER_KEYS = ['Baton-Tests', 'Baton-Tested', 'Baton-Tested-Base', 'Baton-Claim'] as const;
export const DEFAULT_CI = 'default-ci';

/** One commit of a PR's branch as a fact adapter reads it, oldest first: its sha, its date, its
 *  first parent, whether it changes no tree (its tree is its first parent's — `empty`), and its
 *  message. */
export interface BranchCommit {
  sha: string;
  /** The commit's date, epoch ms (its committer date). */
  at: number;
  /** Its first parent's sha; null for a root, or a parent the adapter did not read. */
  parent: string | null;
  tree?: string;
  /** Its tree is its first parent's: it changes nothing — a marker's shape. */
  empty: boolean;
  message: string;
}

/** One commit's gate marker claim, read from its trailers — not yet verified (`verifiedMarkers`). */
export interface GateMarker {
  sha: string;
  at: number;
  reached?: string;
  tests: 'green' | 'red';
  /** The head the script ran on (`Baton-Tested`). */
  tested: string;
  /** The default-branch commit merged into the scratch tree (B-364). */
  base?: string;
  tree?: string;
  /** The claim whose close wrote it (`Baton-Claim`). */
  claim: string;
  /** A merge preflight can record a conflict, never a green test. */
  leg?: 'merge';
  /** A verified conflict on the path from approval or adjudication to merge. */
  mergeConflict?: true;
  defaultRed?: true;
}

/** A commit message's trailer block, as `git interpret-trailers --parse` reads it: the last
 * paragraph, each line `Key: value` (a folded continuation line is not a trailer of its own),
 * the last occurrence per key. A message whose last paragraph is prose has no trailers. */
export function trailersOf(message: string): Record<string, string> {
  const paragraphs = message.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter((p) => p !== '');
  const block = paragraphs.at(-1) ?? '';
  const out: Record<string, string> = {};
  for (const line of block.split(/\r?\n/)) {
    // A continuation line (indented, or a folded trailer's tail) extends nothing we read: every
    // value these markers carry is one line.
    const m = /^([A-Za-z][A-Za-z0-9-]*):\s*(\S.*)$/.exec(line);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

const SHA = /^[0-9a-f]{40}$/;

/** A commit's gate-marker claim: an empty-tree commit whose trailers name the outcome, the
 *  tested head — its own first parent — and the claim. Anything else is content (a push),
 *  whatever its message says: a content commit carrying a trailer is still a push (B-110 round
 *  1, finding 18). */
export function markerOf(c: BranchCommit): GateMarker | null {
  if (typeof c.message !== 'string' || !c.empty) return null;
  const t = trailersOf(c.message);
  const tests = t['Baton-Tests'];
  const tested = t['Baton-Tested'];
  const claim = t['Baton-Claim'];
  if ((tests !== 'green' && tests !== 'red') || tested == null || !SHA.test(tested) || claim == null || claim === '') return null;
  // The marker sits on the head it tested: its first parent IS the tested head.
  if (c.parent !== tested) return null;
  const base = t['Baton-Tested-Base'];
  const tree = t['Baton-Tested-Tree'];
  return { sha: c.sha, at: c.at, tests, tested, claim, ...(SHA.test(base ?? '') ? { base } : {}), ...(SHA.test(tree ?? '') ? { tree } : {}),
    ...(tests === 'red' && SHA.test(base ?? '') && SHA.test(tree ?? '') && t['Baton-Default-Red'] === 'yes' ? { defaultRed: true } : {}) };
}

/** Baton's record a marker is judged against (B-110): the legs claims finished with an evidence
 *  pointer, each with its claim's nonce — `Claims.syncRecord`'s `legs`, read with the sync's
 *  observation. */
export interface RecordedLeg {
  ticket: string;
  leg: string;
  claim_nonce: string;
  evidence: string;
  /** B-257: the station the leg reached — Baton's record of the holder's report, so a station
   *  function can tell `create-pr`'s `implement` that opened a PR from one that answered
   *  `delivered`. Absent from an older Baton's record. */
  reached?: string;
  from?: string;
  finished_at?: number;
  outputs?: import('../core/validate').Output[];
}

/** The markers that count on one branch: each one's sha is the evidence Baton recorded for a
 *  `leg` (`run-tests`) of `ticket` finished by the claim the marker names — a nonce copied onto a
 *  forged commit names a record whose evidence is another sha. */
export function verifiedMarkers(commits: BranchCommit[], ticket: string, record: RecordedLeg[]): GateMarker[] {
  const ok = new Map(record.filter((r) => r.ticket === ticket && (r.leg === 'run-tests' || r.leg === 'merge'))
    .map((r) => [`${r.claim_nonce}\u0000${r.evidence}`, r] as const));
  return commits.flatMap((commit) => {
    const m = markerOf(commit);
    const r = m && ok.get(`${m.claim}\u0000${m.sha}`);
    if (!m || !r) return [];
    const mergeConflict = (r.reached === 'reviewed' || r.reached === 'adjudicated') && m.tests === 'red'
      && trailersOf(commit.message)['Baton-Tested-Tree'] === 'conflict';
    if (r.leg === 'merge') {
      if (m.defaultRed) return [{ ...m, at: r.finished_at ?? m.at, reached: r.reached, leg: 'merge' as const }];
      if (!mergeConflict) return [];
      return [{ ...m, at: r.finished_at ?? m.at, reached: r.reached, leg: 'merge' as const, mergeConflict: true }];
    }
    return [{ ...m, ...(r.reached ? { reached: r.reached } : {}),
      ...(mergeConflict ? { at: r.finished_at ?? m.at, mergeConflict: true as const } : {}) }];
  });
}

/** The gate's state on a branch (B-110), read by commit ORDER, never dates (finding 17): the
 *  branch's content head is its newest commit that is not a counted marker; the gate is the
 *  newest counted marker that tested that content and the observed default branch, and open when none did
 *  (no marker yet, or a push after the last one, a forged marker included). */
export function gateOfBranch(commits: BranchCommit[], counted: GateMarker[], base?: string, preparations = unchangedPreparations(commits, counted),
  usable: (m: GateMarker) => boolean = () => true): 'open' | 'green' | 'red' {
  const markers = new Map(counted.map((m) => [m.sha, m.tested]));
  const content = [...commits].reverse().find((c) => !markers.has(c.sha));
  if (!content) return 'open';
  // A base-only advance permits another marker on top of the old one, with no content push.
  const contentOf = contentHeads(commits, counted);
  const last = [...counted].reverse().find((m) => contentOf(m.tested) === content.sha && (base === undefined || m.base === base));
  const result = last ?? preparations.get(content.sha);
  return result && usable(result) && (base === undefined || result.base === base) ? result.tests : 'open';
}

/** B-364: materializing the same red candidate is not a fix, even across successive merges.
 * A changed tree or a fix that Baton recorded at this commit ends the chain: a real conflict
 * resolution can keep the old tree while bringing a conflicting base into the PR's history. */
export function unchangedPreparations(commits: BranchCommit[], markers: GateMarker[], fixed?: ReadonlySet<string>): Map<string, GateMarker> {
  const bySha = new Map(markers.map((m) => [m.sha, m]));
  const preparations = new Map<string, GateMarker>();
  for (const commit of commits) {
    if (!commit.parent || bySha.has(commit.sha) || fixed?.has(commit.sha)) continue;
    const failed = bySha.get(commit.parent) ?? preparations.get(commit.parent);
    if (failed?.tests === 'red' && failed.tree && commit.tree === failed.tree) preparations.set(commit.sha, failed);
  }
  return preparations;
}

/** S-BTN-385: a fix can move a sibling PR without changing the tested home tree.
 * Look past only those fixes whose recorded home heads still belong to the shared-red
 * marker's unchanged chain. A newer gate, review, or actual home fix supersedes the wait. */
export function defaultRedWait(commits: BranchCommit[], counted: GateMarker[], journal: RecordedLeg[]):
  { marker: GateMarker; unchanged: boolean } | undefined {
  const gateIndex = journal.findIndex((r) => r.leg !== 'fix' || r.reached !== 'fixed');
  const gate = journal[gateIndex];
  if (!gate || (gate.leg !== 'run-tests' && gate.leg !== 'merge')) return;
  const marker = counted.find((m) => m.defaultRed && m.sha === gate.evidence && m.claim === gate.claim_nonce);
  const tip = commits.at(-1)?.sha;
  if (!marker || !tip) return;
  const preparations = unchangedPreparations(commits, counted);
  const sameCandidate = (sha: string) => sha === marker.sha || preparations.get(sha)?.sha === marker.sha;
  const unchanged = sameCandidate(tip);
  if (gateIndex > 0 && (!unchanged || !journal.slice(0, gateIndex).every((r) => sameCandidate(r.evidence)))) return;
  return { marker, unchanged };
}

/** Follow only counted markers and clean merges the fix stub verified on the remote. */
export function contentHeads(commits: BranchCommit[], markers: GateMarker[], preparations?: ReadonlyMap<string, string>) {
  const unchanged = new Map<string, string>();
  if (preparations?.size) {
    for (const { sha, parent } of commits) if (parent && preparations.get(sha) === parent) unchanged.set(sha, parent);
  }
  for (const m of markers) unchanged.set(m.sha, m.tested);
  return (head: string): string => {
    for (let i = 0; i < unchanged.size; i++) {
      const parent = unchanged.get(head);
      if (!parent) break;
      head = parent;
    }
    return head;
  };
}

/** A branch's commits from a checkout's own git — the plain-git half of the fact reading
 *  (B-110): no forge, no `gh`, the commits read where they sit, oldest first. `run` executes git
 *  (bounded and non-interactive as B-94 asks); `range` is what `git log` lists (`<branch>`, or
 *  `<branch> --not <base>` for a PR's own commits). The NUL-separated format carries the whole
 *  message, so a trailer block with blank lines survives intact; a first parent outside the
 *  range has its tree read on its own. */
export function commitsOf(run: (args: string[]) => string, range: string[] = ['HEAD']): BranchCommit[] {
  const log = run(['log', '--topo-order', '--format=%H%x1f%P%x1f%T%x1f%ct%x1f%B%x1e', ...range]);
  const rows = log.split('\x1e').map((entry) => entry.replace(/^\s+/, '').trimEnd()).filter((entry) => entry !== '').reverse().map((entry) => {
    const [sha, parents, tree, at, ...message] = entry.split('\x1f');
    return { sha: sha.trim(), parent: parents.trim().split(/\s+/)[0] || null, tree: tree.trim(), at: Number(at) * 1000, message: message.join('\x1f') };
  });
  const trees = new Map(rows.map((r) => [r.sha, r.tree]));
  const treeOf = (sha: string): string | null => {
    if (trees.has(sha)) return trees.get(sha)!;
    try {
      const t = run(['rev-parse', `${sha}^{tree}`]).trim();
      trees.set(sha, t);
      return t;
    } catch {
      return null;
    }
  };
  return rows.map((r) => ({ sha: r.sha, at: r.at, parent: r.parent, tree: r.tree, empty: r.parent != null && treeOf(r.parent) === r.tree, message: r.message }));
}

/** GitLab lists commit messages and parents, but not tree IDs. Read the home branch from git
 *  and use it only if it is still the head the forge reported. */
export function readHomePrCommits(run: (args: string[]) => string, branch: string, headOid?: string): BranchCommit[] {
  run(['fetch', '-q', '--no-tags', 'origin', `refs/heads/${branch}`]);
  const fetched = run(['rev-parse', 'FETCH_HEAD']).trim();
  if (headOid != null && fetched !== headOid) throw new Error('the branch moved during the forge read');
  return commitsOf(run, [fetched, '--not', 'HEAD']);
}
