// The factory's numbers, from Baton's histories. No I/O here, so the test needs no Baton and no git.

/** The median of a list of numbers; null when it is empty. */
export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const SHA = /\b[0-9a-f]{40}\b/;
const add = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + n; };

/** One ticket's history, oldest first, into the windows. `windows` is [{name, from, to}], half open.
 *  `classify(before, after)` says what a fix pushed between two commits. A leg counts in the window it
 *  finished in; a run whose start was not read counts, with no duration. */
export function tally(histories, windows, classify) {
  const out = Object.fromEntries(windows.map((w) => [w.name, {
    legs: {}, minutes: {}, fixes: {}, reviewNext: {}, ended: {}, mergedByLeg: [], mergedOtherwise: [], noStart: 0,
  }]));
  for (const { ticket, rows } of histories) {
    const started = new Map();
    let tested = null;
    // The push that shows a merge often arrives before the merge leg's own finish: look at both.
    const byLeg = rows.some((e) => e.kind === 'leg-finished' && e.leg === 'merge' && e.reached === 'merged');
    for (const e of [...rows].sort((a, b) => a.id - b.id)) {
      if (e.kind === 'leg-started' && e.run_id) started.set(e.run_id, e.at);
      const w = windows.find((x) => e.at >= x.from && e.at < x.to);
      const o = w && out[w.name];
      if (e.kind === 'leg-finished') {
        const sha = SHA.exec(String(e.detail?.evidence ?? ''))?.[0] ?? null;
        if (o) {
          add(o.legs, e.leg);
          const s = started.get(e.run_id);
          if (s === undefined) o.noStart++; else (o.minutes[e.leg] ??= []).push((e.at - s) / 60_000);
          if (e.leg === 'review') add(o.reviewNext, e.next_leg ?? 'unknown');
          if (e.leg === 'fix') add(o.fixes, !sha || !tested ? 'unreadable' : sha === tested ? 'nothing' : classify(tested, sha));
        }
        // A fix is compared with the last commit a leg left on the branch.
        if (sha && (e.leg === 'run-tests' || e.leg === 'implement' || e.leg === 'fix')) tested = sha;
      }
      if (o && e.kind === 'leg-abandoned') add(o.ended, `${e.leg}: ${e.detail?.end_reason ?? 'unknown'}`);
      const at = (e.kind === 'git-moved' && e.detail?.to === 'merged') || (e.kind === 'leg-finished' && e.leg === 'merge' && e.reached === 'merged');
      if (o && at && !o.mergedByLeg.includes(ticket) && !o.mergedOtherwise.includes(ticket)) {
        (byLeg ? o.mergedByLeg : o.mergedOtherwise).push(ticket);
      }
    }
  }
  return out;
}

/** `git log --first-parent --format=%x00%P%x00%s --name-only A..B` output as the kind of fix it was. */
export function fixKind(commits) {
  const own = commits.filter((c) => c.parents < 2 && !c.subject.startsWith('baton: tests '));
  if (own.some((c) => c.files > 0)) return 'changed';
  return commits.some((c) => c.parents > 1) ? 'merge only' : 'nothing';
}

/** One HQ filename per event. Include date-only records when the whole UTC day fits. */
export function countInterventions(listing, { from, to }) {
  if (listing === null) return null;
  let count = 0;
  for (const file of listing.split('\n')) {
    const match = /^(\d{4}-\d\d-\d\d)-(?:([01]\d|2[0-3])([0-5]\d)-)?.+\.mdx$/.exec(file);
    if (!match) continue;
    const [, day, hour, minute] = match;
    const start = Date.parse(hour ? `${day}T${hour}:${minute}Z` : day);
    if (start >= from && (hour ? start < to : start + 86_400_000 <= to)) count++;
  }
  return count;
}
