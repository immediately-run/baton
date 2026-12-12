import type { PostedStation } from '../../src/core/board';

/** Inspect the station function's proposals separately from what Baton persists. */
export function boardCapture(transport: (req: Request) => Promise<Response>) {
  let stations: Record<string, PostedStation> = {};
  return {
    transport: async (req: Request) => {
      if (req.method === 'POST' && new URL(req.url).pathname.endsWith('/board')) {
        ({ stations } = await req.clone().json() as { stations: typeof stations });
      }
      return transport(req);
    },
    station(id: string) {
      const { station, next_leg, next_source, path } = stations[id];
      return { station, next_leg, next_source, path_len: path.length };
    },
    next(id: string) {
      return stations[id].next.map((n) => ({ ...n, waiting_on: n.waiting_on ?? null }));
    },
  };
}
