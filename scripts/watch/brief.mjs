// S-BTN-289. The supervising session gets measured values and fixed checks.
// Free-form case text and source references stay in the operator-only report.
export function brief({ scope, at, feeds, alerts }) {
  const { course, host } = feeds;
  const lines = [`Tenant ${scope.tenant} · instance ${scope.instance} · host ${scope.host}`,
    `${scope.repository} / ${scope.course} v${scope.version} / ${scope.leg} · ${new Date(at).toISOString()}`];
  if (course.status === 'fresh') {
    const { admission, depth, limit, ready, held, running, fleet: f, courseStalls, hours, retry, time } = course.last;
    lines.push(`Queue at ${new Date(time).toISOString()} · ${depth} waiting${limit === null ? '' : ' (limit ' + limit + ')'} · ${ready} ready · ${held} held · ${running} running`);
    if (admission) {
      lines.push(`Course intake ${admission.intake} · ${admission.stations
        ? 'station watermarks govern admission, queue limits only warn' :
          admission.intake === 'closed' ? 'automatic recommendations pause for new tickets. Named claims and expedited work can continue.'
            : 'queue limits guide recommendations for new tickets'}`);
    }
    if (limit !== null && depth > limit) {
      lines.push(`${depth - limit} net departure${depth - limit === 1 ? '' : 's'} needed to reach this queue limit.`);
    }
    if (f.checked) {
      lines.push(`Offer checks · ${f.checked} of ${ready} ready tickets · ${f.sampled} of ${f.live} visible live sessions`);
      lines.push(`${f.withoutOffer} without an offer in that sample. Of these, ${f.busy} had a compatible session at capacity and ${f.protocol} had a protocol refusal. Counts may overlap.`);
    } else if (ready) lines.push('No offer checks available for this leg.');
    lines.push(`Course-wide · ${courseStalls} stalled claims`);
    if (retry) lines.push(`Latest course retry · ${retry.tickets} ticket${retry.tickets === 1 ? '' : 's'} · ${retry.started} started since · ${retry.before} finishes before and ${retry.after} after in equal ${Math.floor(retry.duration / 60000)} min windows`);
    lines.push('Last two complete UTC hours, oldest first');
    for (const h of hours) lines.push(h
      ? `  ${h.arrivals} arrivals including ${h.returns} returns · ${h.departures} departures · ${h.finished} finishes`
      : '  Incomplete history');
  } else lines.push(`Course feed ${course.status}. Current queue conditions unknown.`);
  const percent = n => n === null ? 'unknown' : n.toFixed(1) + '%';
  lines.push(host.status === 'fresh'
    ? `Local host ${scope.host} · memory available ${percent(host.last.memoryAvailable)} · journal disk available ${percent(host.last.diskAvailable)}`
    : `Local host feed ${host.status}. Current resources unknown.`);
  for (const item of alerts) {
    if (!item.occurrence && item.status === 'unknown') continue;
    lines.push(`${item.signal} · ${item.status}${item.occurrence ? ' #' + item.occurrence : ''}`);
    if (!item.precedents) continue;
    lines.push('  ' + item.next + ' ' + item.uncertainty);
    const { state, cases } = item.precedents;
    const history = cases.map(c => c.verdict).join(', ');
    lines.push(`  Prior cases · ${state}${history ? ' (' + history + ')' : ''}`);
  }
  lines.push('History is precedent only. No action taken.');
  return lines.join('\n');
}
