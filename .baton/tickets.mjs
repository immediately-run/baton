// src/defaults/read-items.ts
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
function readItems(root, items = "tickets") {
  const dir = join(root, items);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join("/")).sort().map((path) => ({ path, text: readFileSync(join(dir, path), "utf8") }));
}

// src/core/forges.ts
var FORGE_SHAPES = {
  github: { depth: [2, 2], pr: "/pull/", blob: "/blob/", commit: "/commit/", dispatch: "github-app", dispatchOrigin: "https://api.github.com", dispatchInput: "workflow-path", defaultOrigin: "https://github.com", ci: "github-actions" },
  gitlab: { depth: [2, 4], pr: "/-/merge_requests/", blob: "/-/blob/", commit: "/-/commit/", dispatch: "gitlab-trigger", dispatchInput: "project-ref", defaultOrigin: null, ci: "gitlab-ci" },
  gitea: { depth: [2, 2], pr: "/pulls/", blob: "/src/branch/", commit: "/commit/", dispatch: "gitea", dispatchInput: "workflow-ref", defaultOrigin: null, ci: null },
  git: { depth: [2, 2], pr: null, blob: null, commit: null, dispatch: null, dispatchInput: null, defaultOrigin: null, ci: null }
};
var FORGES = Object.keys(FORGE_SHAPES);
var DEFAULT_FORGE = FORGES.find((f) => FORGE_SHAPES[f].defaultOrigin !== null);
var PR_FORGES = FORGES.filter((f) => FORGE_SHAPES[f].pr !== null);
var number = "(\\d{1,9})";
var suffix = (forge) => `${FORGE_SHAPES[forge].pr}${number}`;
var PR_URL = new RegExp(`^https?://[^/\\s?#]+(?:${PR_FORGES.map((forge) => {
  const [min, max] = FORGE_SHAPES[forge].depth;
  return `((?:/[A-Za-z0-9_.-]{1,100}){${min},${max}})${suffix(forge)}`;
}).join("|")})$`);

// src/core/links.ts
var SEGMENT = /^[A-Za-z0-9_.-]{1,100}$/;
function isForgePath(forge, path) {
  const segs = path.split("/");
  const [min, max] = FORGE_SHAPES[forge].depth;
  if (segs.length < min || segs.length > max) return false;
  return segs.every((s) => SEGMENT.test(s) && s !== "." && s !== ".." && !s.toLowerCase().endsWith(".git"));
}

// src/core/text.ts
var FREE_TEXT_MAX = 500;
function isFreeText(v, max = FREE_TEXT_MAX) {
  return typeof v === "string" && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f-\u009f<>{}]/.test(v);
}

// src/shared/schema.mjs
var SCHEMA_MAX_BYTES = 32 * 1024;

// src/shared/vocabulary.mjs
var CAPABILITIES = [
  "authentication",
  // a signed-in product session (the OAuth round-trip is done)
  "llm-call",
  // a working provider round (key + transport, relayed or browser-direct)
  "create-pr",
  // a GitHub write identity (fork/branch/PR)
  "drivable-browser"
  // an agent-driven Chromium with network/console observation
];
var ROLES = {
  "agent-venue": ["authentication", "llm-call", "create-pr", "drivable-browser"]
};
var RESOURCES = [
  "none",
  "terraform",
  "npm-publish",
  // A NEW package's first publish: the trusted-publisher binding on npmjs.com is set by a
  // scope admin by hand. A version bump of an existing package is `npm-publish`, which the
  // agent line holds (bump + merge; CI publishes through OIDC after the release approval).
  "npm-scope-admin",
  "mcp-chrome",
  "local-host",
  "real-iphone",
  "gcloud-admin",
  "github-admin",
  // BATON_SPEC (2026-10-13): authority on the Cloudflare account behind
  // baton.immediately.run — Workers, Durable Objects, DNS routes, Access, the plan.
  "cloudflare-admin",
  // BATON_SPEC: a session registered with Baton — a runner token for its host and a
  // running sidecar. Agent-held once the fleet is provisioned (AGENT_HOLDS).
  "baton-worker",
  "human-operator",
  // R3-671/672: the standing venue — a ROLE per the 2026-09-22 model; clause-valid
  // during the sweep (items still naming it translate to capabilities).
  "agent-venue"
];
var CLAUSE_NAMES = [.../* @__PURE__ */ new Set([...CAPABILITIES, ...Object.keys(ROLES), ...RESOURCES])];
var AGENT_HOLDS = /* @__PURE__ */ new Set([...CAPABILITIES, "agent-venue", "mcp-chrome", "local-host", "npm-publish", "baton-worker", "none"]);

// src/core/course.ts
var VOCABULARY = /* @__PURE__ */ new Set([...Object.keys(ROLES), ...Object.values(ROLES).flat(), "human-operator", "none"]);
var EXPIRES_AFTER_MAX = 30 * 86400;

// src/core/validate.ts
var REPOSITORY_SRC = "[a-z][a-z0-9-]{0,39}";
var LOCAL_SRC = "[A-Za-z0-9][A-Za-z0-9._-]{0,63}";
var REPOSITORY_ID = new RegExp(`^${REPOSITORY_SRC}$`);
var LOCAL_ID = new RegExp(`^${LOCAL_SRC}$`);
var TICKET_ID = new RegExp(`^(${REPOSITORY_SRC}):(${LOCAL_SRC})$`);
var DEPENDENCY_ID = new RegExp(`^(?:${REPOSITORY_SRC}:${LOCAL_SRC}|${LOCAL_SRC})$`);
var NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
var HOLDING_TYPE = "[a-z][a-z0-9-]{0,31}";
var HOLDING_VALUE = "[A-Za-z0-9:._/@-]{1,128}";
var HOLDING = new RegExp(`^${HOLDING_TYPE}:${HOLDING_VALUE}$`);
var OUTSIDE_NEEDS_MAX = 32;
var NPM_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
var RELEASE_VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?(?:\+[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?$/;
var GO_DOMAIN = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
var GO_SEGMENT = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]*$/;
var RELEASE_TAG = /^[A-Za-z0-9_+.-]+(?:\/[A-Za-z0-9_+.-]+)*$/;
function releaseSpec(text) {
  if (!isFreeText(text, 128)) return null;
  const colon = text.indexOf(":");
  const source = colon < 0 ? "npm" : text.slice(0, colon);
  const value = text.slice(colon + 1);
  const at = value.lastIndexOf("@");
  if (at <= 0) return null;
  const name = value.slice(0, at);
  const version = value.slice(at + 1);
  if (source === "npm" && NPM_NAME.test(name) && RELEASE_VERSION.test(version)) return { source, name, version };
  if (source === "go") {
    const [domain, ...path] = name.split("/");
    if (GO_DOMAIN.test(domain) && path.every((s) => GO_SEGMENT.test(s) && !s.endsWith(".")) && version.startsWith("v") && RELEASE_VERSION.test(version.slice(1))) return { source, name, version };
  }
  if (source === "repo" && REPOSITORY_ID.test(name) && RELEASE_TAG.test(version) && !version.includes("..") && version.split("/").every((s) => !s.startsWith(".") && !s.endsWith(".lock")) && !version.endsWith(".")) return { source, name, version };
  return null;
}
function checkOutsideNeed(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const n = v;
  if (!isFreeText(n.text, 128) || !n.text.trim()) return false;
  if (n.kind === "person") return Object.keys(n).every((k) => k === "kind" || k === "text");
  return n.kind === "release" && typeof n.met === "boolean" && releaseSpec(n.text) !== null && Object.keys(n).every((k) => k === "kind" || k === "text" || k === "met");
}
var REPORT_HORIZON_MS = 6 * 36e5;
var NUM = "number";
var BOOL = "boolean";
var PR = "pr";
var TEXT = "text";
var COMMON = { pr: PR, exit_code: NUM, note: TEXT };
var DETAIL_SCHEMAS = {
  orient: { ...COMMON },
  implement: { ...COMMON },
  "local-verify": { ...COMMON, passed: BOOL },
  "open-pr": { ...COMMON },
  push: { ...COMMON, branch: TEXT, sha: TEXT },
  "ci-wait": { ...COMMON, conclusion: TEXT },
  "review-round": { ...COMMON, findings: NUM, blocking: NUM, should_fix: NUM, nit: NUM },
  reviewer: { ...COMMON, agent: TEXT, model: TEXT, substituted_for: TEXT, findings: NUM, blocking: NUM },
  "fix-findings": { ...COMMON, fixed: NUM, argued: NUM },
  adjudicate: { ...COMMON, reproduced: BOOL },
  merge: { ...COMMON, sha: TEXT },
  reconcile: { ...COMMON, archived: NUM },
  "status-write": { ...COMMON, status: TEXT, item: TEXT },
  "decision-packet": { ...COMMON, item: TEXT },
  other: { ...COMMON }
};
var CAPABILITY_NAME = new RegExp(`^(?:${NAME.source}|${HOLDING.source.slice(1, -1)})$`);
var VALID_FOR = { default_s: 3600, state_s: 24 * 3600, measure_s: 31 * 24 * 3600 };

// src/defaults/tickets-markdown.ts
function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const out = {};
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const kv = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const [, key, raw] = kv;
    const rest = key === "needs" ? stripNeedComment(raw, raw.startsWith("[")) : raw;
    if (rest.trim() === "") {
      const items = [];
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        const item = /^\s*-\s+(.*)$/.exec(next);
        if (item) items.push(unquote(key === "needs" ? stripNeedComment(item[1]) : item[1]));
        else if (!/^\s*(?:#.*)?$/.test(next)) break;
        i++;
      }
      out[key] = items;
    } else if (/^\[.*\]$/.test(rest.trim())) {
      out[key] = inlineList(rest.trim().slice(1, -1));
    } else {
      out[key] = unquote(rest);
    }
  }
  return out;
}
function stripNeedComment(text, inline = false) {
  let quote = "";
  let atEntryStart = true;
  for (let i = inline ? 1 : 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (quote === '"' && ch === "\\") i++;
      else if (quote === "'" && ch === "'" && text[i + 1] === "'") i++;
      else if (ch === quote) quote = "";
    } else if (ch === "#" && (i === 0 || /\s/.test(text[i - 1]))) {
      return text.slice(0, i);
    } else if (inline && ch === ",") {
      atEntryStart = true;
    } else if (!/\s/.test(ch)) {
      if (atEntryStart && (ch === '"' || ch === "'")) quote = ch;
      atEntryStart = false;
    }
  }
  return text;
}
var unquote = (v) => {
  const t = v.trim();
  return /^(["']).*\1$/.test(t) && t.length >= 2 ? t.slice(1, -1) : t;
};
function inlineList(text) {
  const items = [];
  let start = 0;
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i++;
      else if (ch === quote) quote = "";
    } else if (ch === ",") {
      items.push(unquote(text.slice(start, i)));
      start = i + 1;
    } else if ((ch === '"' || ch === "'") && !text.slice(start, i).trim()) {
      quote = ch;
    }
  }
  items.push(unquote(text.slice(start)));
  return items.filter(Boolean);
}
var str = (v) => typeof v === "string" && v !== "" ? v : null;
var strList = (v) => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]).map(str).filter((x) => x != null);
function resolveTicketRepo(name, aliases) {
  const valid = (path2) => FORGES.some((f) => isForgePath(f, path2));
  const path = valid(name) ? name : aliases && Object.hasOwn(aliases, name) ? aliases[name] : void 0;
  return typeof path === "string" && valid(path) ? path : null;
}
var CLOSED = { done: "done", withdrawn: "withdrawn", superseded: "withdrawn", deferred: "withdrawn" };
function* markdownEntries(files) {
  for (const f of files) {
    if (!/\.mdx?$/i.test(f.path)) continue;
    const fm = parseFrontmatter(f.text);
    const id = str(fm?.id);
    if (fm == null || id == null || fm.page !== void 0 || fm.kind !== void 0 && fm.kind !== "ticket") continue;
    const order = fm.order == null || fm.order === "" ? null : typeof fm.order === "string" && /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(fm.order) ? Number(fm.order) : Number.NaN;
    if (order != null && !Number.isFinite(order)) throw new Error(`${f.path}: order ${JSON.stringify(fm.order)} is not a number`);
    const status = str(fm.status) ?? "";
    yield { f, fm, id, order, as: Object.hasOwn(CLOSED, status) ? CLOSED[status] : void 0 };
  }
}
function ticketsMarkdown(files, settings = {}) {
  const itemsDir = settings.items ?? "tickets";
  const defaultCourse = settings.default_course ?? "create-pr";
  const tickets = [];
  const closed = [];
  const byId = /* @__PURE__ */ new Map();
  const openChildren = /* @__PURE__ */ new Map();
  for (const { f, fm, id, order, as } of markdownEntries(files)) {
    const previous = byId.get(id);
    if (previous !== void 0) throw new Error(`${f.path}: id ${id} already appears in ${previous}`, {
      cause: { code: "markdown-duplicate-id", id, files: [previous, f.path] }
    });
    byId.set(id, f.path);
    if (as && !(settings.batonClosure && as === "done" && !f.path.startsWith("archive/"))) {
      closed.push({ id, as });
      continue;
    }
    const tags = strList(fm.tags);
    const names = strList(fm.repos);
    const resolved = names.map((r) => resolveTicketRepo(r, settings.repos));
    const unknown = names[resolved.indexOf(null)];
    if (unknown != null || resolved.some((r) => r == null)) {
      throw new Error(`${f.path}: repos names ${unknown}, which the baton.json repos map does not resolve`);
    }
    const dep = strList(fm.depends_on);
    const waits = [...new Set(strList(fm.waits_for))];
    const rawNeeds = fm.needs ?? [];
    if (!Array.isArray(rawNeeds) || rawNeeds.length > OUTSIDE_NEEDS_MAX) {
      throw new Error(`${f.path}: needs must be a list of at most ${OUTSIDE_NEEDS_MAX}`);
    }
    const needs = rawNeeds.map((raw, i) => {
      const colon = raw.indexOf(":");
      const kind = colon < 0 ? "" : raw.slice(0, colon);
      const text = raw.slice(colon + 1).trim();
      const need = kind === "release" ? { kind, text, met: false } : { kind, text };
      if (!checkOutsideNeed(need)) throw new Error(`${f.path}: needs entry ${i + 1} must be release:[npm:|go:|repo:]name@version or person:text (at most 128 characters of plain text)`);
      return need;
    });
    const parent = fm.parent != null ? String(fm.parent) : null;
    if (parent != null) openChildren.set(parent, [...openChildren.get(parent) ?? [], id]);
    tickets.push({
      id,
      course_id: str(fm.course) ?? defaultCourse,
      path: `${itemsDir.replace(/\/$/, "")}/${f.path}`,
      title: str(fm.title) ?? id,
      requires: strList(fm.requires),
      operator_only: tags.includes("OP"),
      expedite: tags.includes("EXPEDITE"),
      depends_on: dep,
      ...waits.length ? { depends_at: waits.map((ticket) => ({ ticket, done: true })) } : {},
      ...needs.length ? { outside_needs: needs } : {},
      blocked_by: [],
      repos: resolved,
      rank: order != null ? Math.max(0, Math.round(order)) : null,
      // Opaque to Baton, read by the course's own code (§2b): the PR list the PR courses read,
      // the ticket's project (`dibber new --project` writes it, and the generated page groups by
      // it), and the owner's `answer:` the decision course waits on (R-BTN-131).
      course: { ...strList(fm.prs).length ? { prs: strList(fm.prs) } : {}, ...str(fm.project) != null ? { project: str(fm.project) } : {}, ...str(fm.answer) != null ? { answer: str(fm.answer) } : {} },
      ...parent != null ? { parent } : {},
      ...fm.not_before != null ? { not_before: fm.not_before } : {},
      ...str(fm.status) != null ? { display: { status: str(fm.status) } } : {}
    });
  }
  for (const t of tickets) t.blocked_by = (openChildren.get(t.id) ?? []).slice().sort();
  tickets.sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { tickets, closed };
}

// src/defaults/release-needs.ts
async function observeMarkdownNeeds(result) {
  const closed = new Set(result.closed.map((t) => t.id));
  await observeReleaseNeeds(result.tickets.filter((t) => !closed.has(t.id)).flatMap((t) => t.outside_needs ?? []));
  return result;
}
async function available(text, read) {
  const spec = releaseSpec(text);
  if (!spec || spec.source === "repo") return false;
  const { source, name, version } = spec;
  const url = source === "npm" ? `https://registry.npmjs.org/${encodeURIComponent(name)}/${encodeURIComponent(version)}` : `https://proxy.golang.org/${name.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`)}/@v/${encodeURIComponent(version)}.info`;
  try {
    const options = { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(5e3) };
    const response = await read(url, options);
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    const metadata = await response.json();
    return source === "go" ? metadata?.Version === version : metadata?.name === name && metadata.version === version;
  } catch {
    return false;
  }
}
async function observeReleaseNeeds(needs, read = fetch) {
  const releases = /* @__PURE__ */ new Map();
  for (const need of needs) {
    if (need.kind !== "release") continue;
    const others = releases.get(need.text);
    if (others) others.push(need);
    else releases.set(need.text, [need]);
  }
  const pending = releases.entries();
  await Promise.all(Array.from({ length: Math.min(8, releases.size) }, async () => {
    for (const [text, occurrences] of pending) {
      const met = await available(text, read);
      for (const need of occurrences) need.met = met;
    }
  }));
}

// src/defaults/git.mjs
import { execFile, execFileSync } from "node:child_process";

// src/client/git-env.mjs
var GIT_NONINTERACTIVE_ENV = {
  GIT_TERMINAL_PROMPT: "0",
  GIT_ASKPASS: "",
  SSH_ASKPASS: "",
  GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o ConnectTimeout=20"
};

// src/defaults/git.mjs
var GIT_TIMEOUT_MS = 3e4;
var argv = (root, args) => root == null ? args : ["-C", root, ...args];
var { GIT_SSH_COMMAND: defaultSsh, ...noPrompts } = GIT_NONINTERACTIVE_ENV;
var limits = ({ timeoutMs = GIT_TIMEOUT_MS, cwd, env, maxBuffer = 16 << 20 }) => ({
  cwd,
  timeout: timeoutMs,
  killSignal: "SIGKILL",
  maxBuffer,
  env: { ...process.env, LC_ALL: "C", ...noPrompts, ...env }
});
function sshProbe(root, args) {
  let i = 0;
  while (args[i] === "-c" || args[i] === "--config-env" || args[i] === "-C" || args[i]?.startsWith("--config-env=")) {
    i += args[i].startsWith("--config-env=") ? 1 : 2;
  }
  return argv(root, [...args.slice(0, i), "config", "--get", "core.sshCommand"]);
}
function gitSync(root, args, limitsOpts, output) {
  const opts = limits(limitsOpts);
  const start = performance.now();
  if (opts.env.GIT_SSH_COMMAND == null && opts.env.GIT_SSH == null) {
    try {
      execFileSync("git", sshProbe(root, args), { ...opts, stdio: ["ignore", "ignore", "pipe"] });
    } catch (e) {
      if (e.status !== 1) throw e;
      opts.env.GIT_SSH_COMMAND = defaultSsh;
    }
  }
  opts.timeout -= Math.ceil(performance.now() - start);
  if (opts.timeout <= 0) throw Object.assign(new Error("git timed out before dispatch"), { code: "ETIMEDOUT" });
  return execFileSync("git", argv(root, args), { ...opts, ...output });
}
function git(root, args, options = {}) {
  const { input, stdio = [input == null ? "ignore" : "pipe", "pipe", "pipe"] } = options;
  return gitSync(root, args, options, { encoding: "utf8", stdio, input });
}

// src/defaults/ticket-versions.ts
function blobIds(root, dir, rev = "HEAD", run = git) {
  let out;
  try {
    out = run(root, ["ls-tree", "-r", rev, "--", dir]);
  } catch {
    return /* @__PURE__ */ new Map();
  }
  const ids = /* @__PURE__ */ new Map();
  for (const line of out.split("\n")) {
    const m = /^\d+ blob ([0-9a-f]{40})\t(.+)$/.exec(line);
    if (m) ids.set(m[2], m[1]);
  }
  return ids;
}
function stampMarkdownVersions(root, result, itemsDir, rev = "HEAD", run = git) {
  const dir = (itemsDir ?? "tickets").replace(/\/$/, "");
  const blobs = blobIds(root, dir, rev, run);
  for (const t of result.tickets) {
    const blob = t.path != null ? blobs.get(t.path) : void 0;
    if (blob != null) t.version = blob;
  }
  return result;
}
function readTicketBlob(checkout, version, run = git) {
  if (typeof version !== "string" || !/^[0-9a-f]{40}$/.test(version)) return null;
  try {
    return run(checkout, ["cat-file", "blob", version]);
  } catch {
    return null;
  }
}

// baton-default-entry.ts
var entry_default = {
  // The same signature the sync calls a repository's own source with: edit freely.
  // This repository's tickets wiki holds more than tickets: `projects/` (Grove project
  // pages) and `home.mdx` are pages, not work items — every file under them with an
  // `id` would otherwise board as a claimable ticket. Tickets are the `*.mdx` files at
  // the top of `tickets/` plus `tickets/archive/` (closed, kept for history).
  //
  // `repos:` stops naming docs. The tickets that moved here from the docs roadmap keep
  // it as heritage of where they came from, but their PRs live in this repository now —
  // and the sync reads every repository a live ticket names, while this repository's
  // CI token cannot read the private docs repository (R-BTN-74 fails the whole board
  // for exactly that). A ticket that genuinely needs a docs PR names it again the day
  // the sync's token can read it; the sync will say so loudly.
  //
  // B-183 (R-BTN-74): pinned — a ticket is read at its version — and each ticket's
  // version is its file's blob id at the commit the sync posts, so an unrelated commit
  // changes no ticket's version and stales no claim. A ticket whose file is not at the
  // commit is posted with no version at all (never a present-but-empty string, which
  // §12.3's grammar refuses).
  versions: "pinned",
  reportUnranked: true,
  markdownWaits: true,
  dibberStore: true,
  async tickets(ctx) {
    const files = readItems(ctx.root, ctx.settings.items).filter((f) => /^(\w[\w-]*\.mdx|archive\/\w[\w-]*\.mdx)$/.test(f.path));
    const result = stampMarkdownVersions(ctx.root, ticketsMarkdown(files, ctx.settings), ctx.settings.items);
    for (const t of result.tickets) t.repos = (t.repos ?? []).filter((r) => !/^immediately-run\/docs$/i.test(r));
    return observeMarkdownNeeds(result);
  },
  // The ticket's blob at its version (§4.5): what the runner reads, exactly as it reads
  // the file at the claim's snapshot today. `checkout` is the runner's home checkout.
  async read(id, { version, checkout } = {}) {
    return { version, ticket: readTicketBlob(checkout ?? process.cwd(), version) };
  }
};
export {
  entry_default as default
};
