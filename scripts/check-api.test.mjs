import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { comparisonProblems, migratedTables, openApiTickets, registeredReadRoutes, registeredWriteRoutes, specifiedRoutes, specifiedTables } from './check-api.mjs';
import { openTickets } from './lib/check-exceptions.mjs';
import { legacyRoutes, readMethods, writeDispatches } from './lib/core-routes.mjs';
import { ledgerProblems } from './spec-ledger.mjs';

const routeTable = (row) => `| Route | Caller |\n|---|---|\n${row}`;

// B-277 exercises the repository verification under R-BTN-31, not a runtime API change.
describe('check:api', () => {
  it.each(['', '  '])('accepts padded and unpadded Markdown cells (%j)', (pad) => {
    const table = `|${pad}Table${pad}| Key |\n|---|---|\n|${pad}\`widgets\`${pad}| id |`;
    expect([...specifiedTables(table)]).toEqual(['widgets']);
    expect([...specifiedRoutes(routeTable(`|${pad}\`GET/HEAD /v1/widgets\`${pad}| reader |`))]).toEqual([
      'GET /v1/widgets', 'HEAD /v1/widgets',
    ]);
  });

  it('reads tables without leading pipes and ignores fenced table examples', () => {
    const example = '\n\n```md\n| Route | Caller |\n|---|---|\n| `GET /v1/example` | reader |\n\n| Table | Key |\n|---|---|\n| `example` | id |\n```';
    expect([...specifiedRoutes('Route | Caller\n---|---\n`GET /v1/widgets` | reader' + example)]).toEqual(['GET /v1/widgets']);
    expect([...specifiedTables('Table | Key\n---|---\n`widgets` | id' + example)]).toEqual(['widgets']);
  });

  it('recognizes inventory headers with Markdown formatting', () => {
    expect([...specifiedRoutes('**Route** | Caller\n---|---\n`GET /v1/widgets` | reader')]).toEqual(['GET /v1/widgets']);
    expect([...specifiedTables('_**Table**_ | Key\n---|---\n`widgets` | id')]).toEqual(['widgets']);
  });

  it('checks path prefixes before inventorying routes in the same scope', () => {
    const router = (prefix) => `function widgetRoute(req, url) {
      if (req.method !== 'POST' || !url.pathname.startsWith('${prefix}')) return null;
      if (url.pathname === '/v1/widgets') return json({});
    }`;
    expect([...legacyRoutes(router('/v1/widget'))]).toEqual(['POST /v1/widgets']);
    expect(() => legacyRoutes(router('/v1/other/'))).toThrow(/\/v1\/widgets.*\/v1\/other\//);
  });

  it('keeps a standalone prefix guard local to its block', () => {
    const router = (prefix) => `function widgetRoute(req, url) {
      if (req.method === 'POST') {
        if (!url.pathname.startsWith('${prefix}')) return null;
        const hit = /^\\/v1\\/widgets\\/([^/]+)$/.exec(url.pathname);
        if (hit) return json({});
      }
      if (req.method === 'GET' && url.pathname === '/v1/items') return json({});
    }`;
    expect([...legacyRoutes(router('/v1/widgets/'))]).toEqual(['POST /v1/widgets/{}', 'GET /v1/items']);
    expect(() => legacyRoutes(router('/v1/widgets/specific'))).toThrow(/cannot inventory/);
  });

  it('rejects a later route that overlaps a positive block with a null guard', () => {
    const router = (scope, method, path) => `function widgetRoute(req, url) {
      if (${scope}) {
        if (!url.pathname.startsWith('/v1/other/')) return null;
      }
      if (req.method === '${method}' && url.pathname === '${path}') return json({});
    }`;
    expect(() => legacyRoutes(router("req.method === 'POST'", 'POST', '/v1/widgets')))
      .toThrow(/unsupported route guard fallthrough.*POST \/v1\/widgets/);
    const pathScope = "url.pathname.startsWith('/v1/widgets/')";
    expect(() => legacyRoutes(router(pathScope, 'POST', '/v1/widgets/new')))
      .toThrow(/unsupported route guard fallthrough.*POST \/v1\/widgets\/new/);
    expect([...legacyRoutes(router(pathScope, 'POST', '/v1/items'))]).toEqual(['POST /v1/items']);
    expect([...legacyRoutes(router(pathScope, 'POST', '/v1/widgets'))]).toEqual(['POST /v1/widgets']);
  });

  it('rejects null exits in an else arm rather than discarding their fallthrough constraints', () => {
    const router = (body) => `function widgetRoute(req, url) {
      if (req.method === 'GET') {
        log();
      } else ${body}
      if (req.method === 'POST' && url.pathname === '/v1/widgets') return json({});
    }`;
    const guard = "if (!url.pathname.startsWith('/v1/other/')) return null;";
    expect(() => legacyRoutes(router(`{ ${guard} }`))).toThrow(/unsupported route guard fallthrough in else arm/);
    expect(() => legacyRoutes(router(guard))).toThrow(/unsupported route guard fallthrough in else arm/);
    expect([...legacyRoutes(router('{ log(() => { return null; }); }'))]).toEqual(['POST /v1/widgets']);
  });

  it('rejects a route guard block with statements before its null return', () => {
    const router = (body, extra = '') => `function widgetRoute(req, url) {
      if ((!url.pathname.startsWith('/v1/widgets') || req.method !== 'POST')${extra}) ${body}
      if (req.method === 'POST' && url.pathname === '/v1/widgets') return json({});
    }`;
    expect([...legacyRoutes(router('{ return null; }'))]).toEqual(['POST /v1/widgets']);
    expect(() => legacyRoutes(router('{ log(); return null; }'))).toThrow(/unsupported route guard body/);
    expect(() => legacyRoutes(router('{ log(); return null; }', " || ['POST'].includes(req.method)")))
      .toThrow(/unsupported route guard body/);
  });

  it('rejects null exits nested in other statements, but not inside callbacks', () => {
    const router = (body) => `function widgetRoute(req, url) {
      if ((!url.pathname.startsWith('/v1/widgets') || req.method !== 'POST') || ['POST'].includes(req.method)) ${body}
      if (req.method === 'POST' && url.pathname === '/v1/widgets') return json({});
    }`;
    expect(() => legacyRoutes(router('{ try { return null; } finally { log(); } }')))
      .toThrow(/unsupported route guard body/);
    expect([...legacyRoutes(router('{ log(() => { return null; }); }'))]).toEqual(['POST /v1/widgets']);
  });

  it('rejects chained null guards instead of discarding the surviving prefix', () => {
    const router = (guards) => `function widgetRoute(req, url) {
      ${guards}
      if (url.pathname === '/v1/widgets') return json({});
    }`;
    const method = "if (req.method !== 'POST') return null;";
    const prefix = "if (!url.pathname.startsWith('/v1/other/')) return null;";
    expect(() => legacyRoutes(router(`${method} else ${prefix}`))).toThrow(/unsupported route guard chain/);
    expect(() => legacyRoutes(router(`${method} else { ${prefix} }`))).toThrow(/unsupported route guard chain/);
    expect(() => legacyRoutes(router(`${method} ${prefix}`))).toThrow(/cannot inventory/);
  });

  it('requires the complete early-return method guard to match', () => {
    const router = (guard) => `function widgetRoute(req, url) {
      const hit = /^\\/v1\\/widgets$/.exec(url.pathname);
      if (${guard}) return null;
      if (url.pathname === '/v1/widgets') return json({});
    }`;
    for (const guard of ["!hit || req.method !== 'POST'", "req.method !== 'POST' || (!hit)",
      "!url.pathname.startsWith('/v1/') || req.method !== 'POST'", "req.method !== 'POST' || url.pathname !== '/v1/widgets'"]) {
      expect([...legacyRoutes(router(guard))]).toEqual(['POST /v1/widgets']);
    }
    for (const guard of ["(!hit || req.method === 'HEAD') || req.method !== 'POST'",
      "(!url.pathname.startsWith('/v1/') || req.method === 'HEAD') || req.method !== 'POST'",
      "!hit || (req.method !== 'POST' && req.method === 'GET')", "!hit || !allowed || req.method !== 'POST'"]) {
      expect(() => legacyRoutes(router(guard))).toThrow(/unsupported route method guard/);
    }
  });

  it('expands the methods admitted by the registered read dispatcher', () => {
    const guard = (predicate) => `export function dispatchRead(cx, req, url) { if (${predicate}) return null; }`;
    const actions = [
      { id: 'widget.read', http: { method: 'GET', path: '/v1/widgets/{widget}' } },
      { id: 'unserved.read', http: { method: 'GET', path: '/v1/unserved' } },
    ];
    const reads = [{ action: 'widget.read' }];
    expect(registeredReadRoutes(actions, reads, readMethods(guard("req.method !== 'GET' && req.method !== 'HEAD'"))))
      .toEqual(['GET /v1/widgets/{}', 'HEAD /v1/widgets/{}']);
    expect(registeredReadRoutes(actions, reads, readMethods(guard("req.method !== 'GET'"))))
      .toEqual(['GET /v1/widgets/{}']);
    expect(() => readMethods(guard("req.method !== 'GET' || req.method !== 'HEAD'"))).toThrow(/unsupported/);
  });

  it('keeps both legacy method alternatives and rejects correlated path/method branches', () => {
    const router = (guard) => `class Fixture { route(req, url) { if (${guard}) return json({}); } }`;
    expect([...legacyRoutes(router("(req.method === 'PUT' || req.method === 'POST') && url.pathname === '/v1/widgets'"))])
      .toEqual(['PUT /v1/widgets', 'POST /v1/widgets']);
    expect(() => legacyRoutes(router("(req.method === 'PUT' && url.pathname === '/v1/widgets') || (req.method === 'POST' && url.pathname === '/v1/items')")))
      .toThrow(/unsupported route method alternatives/);
  });

  it('counts registry writes only when dispatched and rejects missing registrations', () => {
    const core = `
      function dashboardWriteRoute() {
        switch (hit.action.id) {
          case 'ticket.hold':
          case 'ticket.unhold': return setOverride();
          default: throw notFound();
        }
      }
      function adminRoute() { if (action?.id === 'admin.freeze') return freeze(); }
      function operatorRoute() { if (['runner.wind-down'].includes(action.id)) return windDown(); }
    `;
    const entries = [
      { id: 'ticket.hold', http: { method: 'POST', path: '/v1/ui/overrides/{ticket}' } },
      { id: 'ticket.unhold', http: { method: 'POST', path: '/v1/ui/overrides/{ticket}' } },
      { id: 'admin.freeze', http: { method: 'POST', path: '/v1/admin/freeze' } },
      { id: 'runner.wind-down', http: { method: 'POST', path: '/v1/admin/messages' },
        ui: { route: { method: 'POST', path: '/v1/ui/messages' } }, legacyHttp: [{ method: 'POST', path: '/v1/owner/{repository}/messages' }] },
      { id: 'ticket.cancel', http: { method: 'POST', path: '/v1/ui/cancel/{ticket}' } },
    ];
    const ids = writeDispatches(core);
    expect(new Set(registeredWriteRoutes(entries, ids))).toEqual(new Set([
      'POST /v1/ui/overrides/{}', 'POST /v1/admin/freeze', 'POST /v1/admin/messages', 'POST /v1/ui/messages', 'POST /v1/owner/{}/messages',
    ]));
    expect(() => registeredWriteRoutes(entries.slice(0, 2), ids)).toThrow(/admin\.freeze/);
  });

  it('does not inventory retry-batch aliases when the dispatch branch is removed', () => {
    const source = readFileSync(new URL('../src/core/routes/operator.ts', import.meta.url), 'utf8');
    const withoutDispatch = source.replace(/^  if \(action\.id === 'owner\.resolve-all'\) \{\n.*resolveRetryDecisions.*\n  \}\n/m, '');
    expect(withoutDispatch).not.toBe(source);
    const entries = [{ id: 'owner.resolve-all', http: { method: 'POST', path: '/v1/admin/repositories/{repository}/resolve' },
      legacyHttp: [{ method: 'POST', path: '/v1/owner/{repository}/resolve' }], ui: { route: { method: 'POST', path: '/v1/ui/repositories/{repository}/resolve' } } }];
    const routes = (code) => registeredWriteRoutes(entries, writeDispatches(code).filter(({ id }) => id === 'owner.resolve-all'));
    expect(routes(source)).toEqual(expect.arrayContaining([
      'POST /v1/admin/repositories/{}/resolve', 'POST /v1/owner/{}/resolve', 'POST /v1/ui/repositories/{}/resolve',
    ]));
    expect(withoutDispatch).toContain("const retryBatch = action.id === 'owner.resolve-all'");
    expect(routes(withoutDispatch)).toEqual([]);
  });

  it('B-25: a dashboard resolve branch does not inventory the signed owner resolve route', () => {
    const read = (f) => readFileSync(new URL(`../src/core/routes/${f}`, import.meta.url), 'utf8');
    const entries = [{ id: 'ticket.resolve', http: { method: 'POST', path: '/v1/owner/{repository}/tickets/{ticket}/resolve' },
      ui: { route: { method: 'POST', path: '/v1/ui/conditions/{condition}/resolve' } } }];
    const owner = read('owner.ts');
    const withoutOwner = owner.replace(/^ {2}if \(action\?\.id === 'ticket\.resolve'\) \{\n(?:.*\n)*? {2}\}\n/m, '');
    expect(withoutOwner).not.toBe(owner);
    const routes = (sources) => new Set([
      ...sources.flatMap((code) => [...legacyRoutes(code)]),
      ...registeredWriteRoutes(entries, sources.flatMap(writeDispatches).filter(({ id }) => id === 'ticket.resolve')),
    ]);
    const signed = 'POST /v1/owner/{}/tickets/{}/resolve', dashboard = 'POST /v1/ui/conditions/{}/resolve';
    expect([...routes([owner, read('operator.ts')])]).toEqual(expect.arrayContaining([signed, dashboard]));
    expect(routes([withoutOwner, read('operator.ts')]).has(signed)).toBe(false);
    expect(routes([withoutOwner, read('operator.ts')]).has(dashboard)).toBe(true);
  });

  it('rejects matching new exceptions in both directions and validates ticket ids', () => {
    expect(comparisonProblems('route', new Set(['GET /v1/spec']), new Set(['GET /v1/core']), {
      specifiedOnly: { 'GET /v1/spec': 'B-277' }, builtOnly: { 'GET /v1/core': null },
    }, { specifiedOnly: {}, builtOnly: {} })).toEqual([
      'route specified but not built: exception GET /v1/spec; B-277 is not an open ticket in tickets/',
      'route built but not specified: invalid ticket for exception GET /v1/core',
    ]);
  });

  it('admits a new exception only when it names an open ticket (owner ruling 2026-11-26)', () => {
    const open = new Set(['B-338']);
    const prior = { specifiedOnly: {}, builtOnly: {} };
    const check = (ticket) => comparisonProblems('route', new Set(['GET /v1/spec']), new Set(), {
      specifiedOnly: { 'GET /v1/spec': ticket }, builtOnly: {},
    }, prior, open);
    expect(check('B-338')).toEqual([]);
    expect(check('B-1')).toEqual(['route specified but not built: exception GET /v1/spec; B-1 is not an open ticket in tickets/']);
    expect(check(null)).toEqual([
      'route specified but not built: invalid ticket for exception GET /v1/spec',
    ]);
  });

  it('rejects inherited exceptions owned by closed, deferred or archived tickets', () => {
    const root = mkdtempSync(join(tmpdir(), 'baton-open-tickets-'));
    try {
      mkdirSync(join(root, 'tickets/archive'), { recursive: true });
      const ticket = (path, status) => writeFileSync(join(root, path), `---\ntitle: "x"\nstatus: ${status}\n---\nBody status: done\n`);
      ticket('tickets/B-1.mdx', 'available');
      ticket('tickets/B-2.mdx', 'in-review');
      ticket('tickets/B-3.mdx', 'done');
      ticket('tickets/B-4.mdx', 'superseded');
      ticket('tickets/B-5.mdx', 'withdrawn');
      ticket('tickets/archive/B-6.mdx', 'available');
      ticket('tickets/B-7.mdx', '"deferred"');
      const open = openApiTickets(root);
      expect(open).toEqual(new Set(['B-1', 'B-2']));
      const exception = (id) => ({ specifiedOnly: { planned: id }, builtOnly: { undocumented: id } });
      for (const id of ['B-3', 'B-4', 'B-5', 'B-6', 'B-7']) {
        expect(comparisonProblems('table', new Set(['planned']), new Set(['undocumented']), exception(id), exception(id), open)).toEqual([
          `table specified but not built: exception planned; ${id} is not an open ticket in tickets/`,
          `table built but not specified: exception undocumented; ${id} is not an open ticket in tickets/`,
        ]);
      }
      // The same deferred ticket can still own a new pending scenario under R-BTN-30.
      const scenario = 'S-BTN-908';
      const ledger = { rules: new Map(), scenarios: new Map([[scenario, new Set(['R-BTN-30'])]]), covered: new Set(), problems: [] };
      expect(ledgerProblems(ledger, new Set(), new Map([[scenario, 'B-7']]), new Set(), openTickets(root))).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('allows replacing a closed exception owner, but not an open one', () => {
    const exception = (id) => ({ specifiedOnly: {}, builtOnly: { 'GET /v1/core': id } });
    const check = (was, now) => comparisonProblems('route', new Set(), new Set(['GET /v1/core']),
      exception(now), exception(was), new Set(['B-338', 'B-565']));
    expect(check('B-277', 'B-565')).toEqual([]);
    expect(check('B-338', 'B-565')).toEqual(['route built but not specified: changed ticket for exception GET /v1/core']);
  });

  it('compares methods and path shapes, including abbreviated routes and regex alternatives', () => {
    const spec = routeTable('| `POST /v1/ui/claims/{id}/confirm`, `…/release` | session |');
    const core = `class Fixture {
      runnerRoute(req, url) {
        const p = url.pathname, m = req.method;
        // if (m === 'POST' && p === '/v1/ui/in-a-comment') return json({});
        if (p.startsWith('/v1/ui/') && m === 'POST') {
          const hit = /^\\/v1\\/ui\\/claims\\/(\\d+)\\/(confirm|release)$/.exec(p);
          if (hit) return json({});
        }
      }
    }`;
    const built = legacyRoutes(core);
    expect([...built]).toEqual(['POST /v1/ui/claims/{}/confirm', 'POST /v1/ui/claims/{}/release']);
    expect(specifiedRoutes(spec)).toEqual(built);
    expect(comparisonProblems('route', specifiedRoutes(spec), legacyRoutes(core.replace("&& m === 'POST'", "&& m === 'PUT'")), {
      specifiedOnly: {}, builtOnly: {},
    })).toEqual([
      'route specified but not built: POST /v1/ui/claims/{}/confirm',
      'route specified but not built: POST /v1/ui/claims/{}/release',
      'route built but not specified: PUT /v1/ui/claims/{}/confirm',
      'route built but not specified: PUT /v1/ui/claims/{}/release',
    ]);
  });

  it('checks the final migrated table names and rejects stale exceptions', () => {
    const spec = '| Table | Key |\n|---|---|\n| `renamed` | id |\n\n| Setting | Default |\n| `not_a_table` | null |';
    const built = migratedTables([
      { sql: 'CREATE TABLE old (id INTEGER PRIMARY KEY AUTOINCREMENT); CREATE TABLE dropped (id INTEGER)' },
      { sql: 'DROP TABLE dropped; ALTER TABLE old RENAME TO renamed' },
    ]);
    expect([...built]).toEqual(['renamed']);
    expect(comparisonProblems('table', specifiedTables(spec), built, { specifiedOnly: { renamed: 'B-338' }, builtOnly: {} }, undefined, new Set(['B-338'])))
      .toEqual(['table specified but not built: remove stale exception renamed']);
  });

  it('requires an exception for an undocumented table and removes it once documented', () => {
    const built = migratedTables([
      { sql: 'CREATE TABLE documented (id INTEGER); CREATE TABLE dropped (id INTEGER)' },
      { sql: 'DROP TABLE dropped; CREATE TABLE undocumented (id INTEGER)' },
    ]);
    const spec = '| Table | Key |\n|---|---|\n| `documented` | id |';
    const check = (text, builtOnly) => comparisonProblems('table', specifiedTables(text), built,
      { specifiedOnly: {}, builtOnly }, undefined, new Set(['B-338']));
    expect(check(spec, {})).toEqual(['table built but not specified: undocumented']);
    expect(check(spec, { undocumented: 'B-338' })).toEqual([]);
    const complete = `${spec}\n| \`undocumented\` | id |`;
    expect(check(complete, { undocumented: 'B-338' })).toEqual(['table built but not specified: remove stale exception undocumented']);
    expect(check(complete, {})).toEqual([]);
  });
});
