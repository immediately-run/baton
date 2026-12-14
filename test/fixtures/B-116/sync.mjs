export function stations({ tickets }) {
  return { stations: Object.fromEntries(tickets.map(({ id }) => [id, {
    station: 'draft', path: [], next_leg: 'decide', next_source: 'course',
    next: [{ leg: 'decide', state: 'ready' }], bars: {},
  }])) };
}
