// S-BTN-289. The authorized reader projects a course before the supervisor sees it.
// Nothing here reads a credential, fetches a ticket or decides runner eligibility.
const id = /^[a-z][a-z0-9-]{0,39}$/;
const count = n => Number.isSafeInteger(n) && n >= 0;
const hour = 3600000;
export function check(ok) {
  if (!ok) throw new Error('Invalid watch scope or evidence');
}

export function exact(value, names) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === names.length && names.every(k => Object.hasOwn(value, k)));
}

// Canonical order for equality at the file and process boundaries.
export function scopeKey(scope) {
  const keys = ['tenant', 'instance', 'repository', 'course', 'version', 'leg', 'host'];
  exact(scope, keys);
  check(keys.every(k => k === 'version' ? count(scope[k]) && scope[k] > 0
    : typeof scope[k] === 'string' && id.test(scope[k])));
  return JSON.stringify(keys.map(k => scope[k]));
}

function capacity(fleet, leg) {
  const { live, sampled } = fleet;
  const seen = new Set();
  let withoutOffer = 0, busy = 0, protocol = 0;
  for (const group of fleet.groups.filter(g => g.leg === leg)) {
    check(group.sessions.length === sampled && new Set(group.sessions.map(s => s.runner_id)).size === sampled);
    check(group.sessions.every(s => count(s.runner_id) && typeof s.code === 'string' && s.code.length > 0));
    for (const ticket of group.tickets) {
      check(typeof ticket === 'string' && !seen.has(ticket));
      seen.add(ticket);
    }
    if (group.sessions.some(s => s.code === 'available')) continue;
    withoutOffer += group.tickets.length;
    if (group.sessions.some(s => s.code === 'max-claims')) busy += group.tickets.length;
    if (group.sessions.some(s => s.code === 'missing-protocol' || s.code === 'runner-protocol' ||
      (s.code === 'missing-multiple' && s.gaps?.includes('protocol')))) protocol += group.tickets.length;
  }
  return { live, sampled, checked: seen.size, withoutOffer, busy, protocol };
}

// The trusted collector binds the response to its tenant, instance and arena.
// The body alone does not establish those facts.
export function project(scope, envelope) {
  const { tenant, instance, repository, body } = envelope;
  check(tenant === scope.tenant && instance === scope.instance && repository === scope.repository &&
    body.course.id === scope.course && body.course.version === scope.version && !body.summary);
  const legs = body.legs.filter(l => l.leg === scope.leg);
  check(legs.length === 1);
  const [{ state, queue }] = legs;
  const { capacity: fleet, flows, interventions, truncated, stalled } = body.metrics;
  const time = body.server_time;
  const start = Math.floor(time / hour) * hour;
  const points = flows.find(f => f.leg === scope.leg)?.points ?? [];
  const hours = [start - 2 * hour, start - hour].map(at => {
    const p = points.find(p => p.hour === at);
    return p && p.arrivals !== null && p.departures !== null && p.returns !== null
      ? { arrivals: p.arrivals, departures: p.departures, returns: p.returns, finished: p.finished } : null;
  });
  const latest = interventions[0];
  const retry = truncated === false && latest?.answer === 'retry' && latest.comparison ? {
    at: latest.at, tickets: latest.tickets.length, started: latest.tickets.filter(t => t.started).length,
    before: latest.comparison.before, after: latest.comparison.after, duration: latest.comparison.duration,
  } : null;
  if (retry) check(latest.tickets.every(t => typeof t.started === 'boolean'));
  const sample = { scope, time, depth: queue.depth, limit: queue.max_queue, held: state.held === undefined ? 0 : state.held,
    ready: state.ready, running: state.running, courseStalls: stalled, fleet: capacity(fleet, scope.leg), hours, retry };
  if (body.intake !== undefined && body.intake !== null) {
    check(body.entries === undefined || Array.isArray(body.entries));
    sample.admission = { intake: body.intake, stations: Array.isArray(body.entries) };
  }
  validateCourse(scope, sample);
  return sample;
}

export function validateCourse(scope, s) {
  const fields = ['scope', 'time', 'depth', 'limit', 'held', 'ready', 'running', 'courseStalls', 'fleet', 'hours', 'retry'];
  if (Object.hasOwn(s, 'admission')) {
    fields.push('admission');
    exact(s.admission, ['intake', 'stations']);
    check(['open', 'closed'].includes(s.admission.intake) && typeof s.admission.stations === 'boolean');
  }
  exact(s, fields);
  check(scopeKey(s.scope) === scopeKey(scope) && [s.time, s.depth, s.held, s.ready, s.running, s.courseStalls].every(count) &&
    (s.limit === null || count(s.limit)) && s.held + s.ready <= s.depth);
  const f = s.fleet;
  exact(f, ['live', 'sampled', 'checked', 'withoutOffer', 'busy', 'protocol']);
  check(Object.values(f).every(count) && f.sampled <= f.live && f.sampled <= 64 && f.checked <= Math.min(50, s.ready) &&
    f.busy <= f.withoutOffer && f.protocol <= f.withoutOffer && f.withoutOffer <= f.checked &&
    (f.sampled > 0 || (!f.busy && !f.protocol && f.withoutOffer === f.checked)) &&
    f.checked * f.sampled <= 256);
  check(Array.isArray(s.hours) && s.hours.length === 2);
  for (const h of s.hours) {
    if (h === null) continue;
    exact(h, ['arrivals', 'departures', 'returns', 'finished']);
    check(Object.values(h).every(count) && h.returns <= h.arrivals);
  }
  const r = s.retry;
  if (r !== null) {
    exact(r, ['at', 'tickets', 'started', 'before', 'after', 'duration']);
    check(Object.values(r).every(count) && r.at <= s.time && r.tickets > 0 && r.started <= r.tickets &&
      r.duration <= Math.min(hour, s.time - r.at));
  }
}

// signal -> [source, consecutive readings, suggested check, limitation]
export const rules = {
  holds: ['course', 1, 'Review holds before investigating capacity. Held work alone exceeds the queue limit.', 'Lifting a hold leaves the ticket queued. Check for actual departures.'],
  congestion: ['course', 3, 'Compare arrivals with departures and check held work.', 'A warning alone does not prove intake is closed.'],
  capacity: ['course', 2, 'Inspect offer checks for the sampled ready tickets.', 'A refusal may be ticket-specific. Full sessions only explain the tickets they fit.'],
  rework: ['course', 1, 'Compare repeated runs and their recorded destinations.', 'A return can follow an abandoned run or an expected cycle.'],
  deterioration: ['course', 1, 'Compare the last two complete hours of work.', 'Fewer finishes and a growing queue do not establish a cause.'],
  retry: ['course', 1, 'Inspect the latest course retry cohort and subsequent starts.', 'Course-wide comparison. Lifting a hold alone does not reduce queue depth.'],
  stalls: ['course', 1, 'Inspect stalled claims across the course.', 'Silence can reflect an external wait.'],
  memory: ['host', 3, 'Check memory pressure and limits on the observed host.', 'Host totals do not identify a process or claim.'],
  disk: ['host', 3, 'Inspect free space on the journal filesystem.', 'Other volumes and runner sandboxes can have different limits.'],
};

export function signals(source, s) {
  if (source === 'host') {
    exact(s, ['time', 'memoryAvailable', 'diskAvailable']);
    const low = (n, threshold) => {
      if (n === null) return null;
      check(Number.isFinite(n) && n >= 0 && n <= 100);
      return n < threshold;
    };
    return { memory: low(s.memoryAvailable, 10), disk: low(s.diskAvailable, 5) };
  }
  const [a, b] = s.hours;
  const { fleet: f, retry: r } = s;
  return {
    holds: s.limit !== null && s.held > s.limit,
    congestion: s.limit !== null && s.depth > s.limit,
    capacity: !s.ready ? false : f.live !== f.sampled || !f.checked ? null
      : f.withoutOffer > 0 ? true : f.checked === s.ready ? false : null,
    rework: a && b ? a.returns >= 2 && b.returns >= 2 : null,
    deterioration: a && b ? b.finished < a.finished && b.arrivals > b.departures : null,
    retry: r && r.duration >= 900000 ? r.started === 0 && r.after === 0 : null,
    stalls: s.courseStalls > 0,
  };
}
