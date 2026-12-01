// GitHub REST fixtures. Keys omit the host and per_page; [body, next] supplies a Link.
type Routes = Record<string, unknown>;

const page = (r: unknown): [unknown, string | null] =>
  (Array.isArray(r) && r.length === 2 && typeof r[1] === 'string' && r[1].startsWith('/') ? (r as [unknown, string]) : [r, null]);

export function githubFake(routes: Routes, calls: string[] = [], { checksForbidden = [] as string[] } = {}) {
  return async (url: string, init?: { method?: string; body?: string }): Promise<Response> => {
    const u = new URL(url);
    const prefix = u.pathname.startsWith('/api/v3/') ? '/api/v3' : '';
    u.searchParams.delete('per_page');
    if (u.searchParams.get('page') === '1') u.searchParams.delete('page');
    const key = `${u.pathname.slice(prefix.length)}${u.search}`;
    calls.push(key);
    if (init?.method && init.method !== 'GET') return new Response('{}', { status: 405 });
    const check = /^\/repos\/([^/]+\/[^/]+)\/commits\/([^/]+)\/check-runs$/.exec(key);
    if (check && checksForbidden.some((r) => r.toLowerCase() === check[1].toLowerCase())) return Response.json({}, { status: 403 });
    if (!(key in routes)) {
      const detail = /^\/repos\/([^/]+\/[^/]+)\/(?:pulls\/(\d+)\/(?:commits|reviews)|issues\/(\d+)\/comments)$/.exec(key);
      const repo = (check ?? detail)?.[1];
      // Older fixtures omit empty detail lists. Only supply those for a PR in the fixture.
      const listed = Object.entries(routes).filter(([p]) => p.startsWith(`/repos/${repo}/pulls?state=`))
        .flatMap(([, route]) => { const [items] = page(route); return Array.isArray(items) ? items : []; });
      if (check && listed.some((p) => p.head?.sha === check[2])) return Response.json({ check_runs: [] });
      if (detail && listed.some((p) => p.number === Number(detail[2] ?? detail[3]))) return Response.json([]);
      return Response.json({}, { status: 404 });
    }
    const [body, next] = page(routes[key]);
    return new Response(JSON.stringify(body), { headers: next ? { link: `<${u.origin}${prefix}${next}>; rel="next"` } : {} });
  };
}
