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
var gitText = (root, ...args) => git(root, args).trim();

// src/runner/legClient.mjs
var typed = /* @__PURE__ */ Symbol.for("@immediately-run/baton.LegError");
var LegError = class extends Error {
  constructor(type, message) {
    super(message);
    this.name = "LegError";
    this.type = type;
    this[typed] = true;
  }
};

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
var displayLine = (limit) => new RegExp(`^[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]{1,${limit}}$`, "u");
var DEPENDENCY_EVIDENCE = displayLine(200);
var DECISION_OPTION_LABEL = displayLine(100);
var CAPABILITY_NAME = new RegExp(`^(?:${NAME.source}|${HOLDING.source.slice(1, -1)})$`);
var DECISION_QUESTION = displayLine(300);
var VALID_FOR = { default_s: 3600, state_s: 24 * 3600, measure_s: 31 * 24 * 3600 };

// src/defaults/course-pr.ts
var CREATE_PR_ASK_DEADLINE_S = 3 * 60 * 60;

// src/defaults/forges/rest.ts
var sha = (v) => typeof v === "string" && /^[a-f0-9]{40}$/.test(v);
var prNumber = (v) => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 999999999;
var immutableId = (id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0;
var sameRepository = (head, base) => immutableId(head) && head === base;
function field(v, ...keys) {
  let at = v;
  for (const key of keys) {
    if (typeof at !== "object" || at === null) return void 0;
    at = at[key];
  }
  return at;
}
function openRef(number2, branch, oid) {
  if (!prNumber(number2) || typeof branch !== "string" || !branch || branch.length > 1024 || !sha(oid)) throw new Error("malformed PR head");
  return { number: number2, headRefName: branch, headRefOid: oid };
}

// src/defaults/forges/index.ts
function githubEvidence(url) {
  const m = /^\/([^/]+)\/([^/]+)\/(pull|issues|commit)\/([^/]+)\/?$/.exec(url.pathname);
  if (!m) return null;
  const [, owner, name, kind, id] = m;
  const at = (api) => ({ repo: `${owner}/${name}`, api: `/repos/${owner}/${name}${api}` });
  const hash = url.hash.slice(1);
  if (kind === "commit") return /^[0-9a-f]{7,40}$/.test(id) ? at(`/commits/${id}`) : null;
  if (!/^\d+$/.test(id)) return null;
  let f;
  if (f = /^issuecomment-(\d+)$/.exec(hash)) return at(`/issues/comments/${f[1]}`);
  if (kind === "issues") return hash === "" ? at(`/issues/${id}`) : null;
  if (f = /^pullrequestreview-(\d+)$/.exec(hash)) return at(`/pulls/${id}/reviews/${f[1]}`);
  if (f = /^discussion_r(\d+)$/.exec(hash)) return at(`/pulls/comments/${f[1]}`);
  return hash === "" ? at(`/pulls/${id}`) : null;
}
var pulls = (path) => `/repos/${path}/pulls`;
var issues = (path, n) => `/repos/${path}/issues/${n}/comments`;
var pullHead = (p, branch = field(p, "head", "ref")) => ({ ...openRef(field(p, "number"), branch, field(p, "head", "sha")), sameRepository: sameRepository(field(p, "head", "repo", "id"), field(p, "base", "repo", "id")) });
var pullBody = ({ title, head, base, body }) => ({ title, head, base, body });
var project = (path) => `/projects/${encodeURIComponent(path)}`;
var mergeRequests = (path) => `${project(path)}/merge_requests`;
var publicOrigin = FORGE_SHAPES[DEFAULT_FORGE].defaultOrigin;
var publicApi = FORGE_SHAPES[DEFAULT_FORGE].dispatchOrigin;
var ADAPTERS = {
  github: {
    publicHost: new URL(publicOrigin).host,
    api: (origin) => origin === publicOrigin ? publicApi : `${origin}/api/v3`,
    prs: pulls,
    comments: issues,
    openBody: pullBody,
    url: "html_url",
    head: (p) => pullHead(p),
    openQuery: "state=open",
    cli: true,
    attest: { commit: (path, sha2) => `/repos/${path}/commits/${sha2}`, evidence: githubEvidence, witness: (path, sha2) => `/repos/${path}/commits/${sha2}/comments` },
    protectedRefusal: (s) => /GH006/i.test(s) || /GH013/i.test(s) && !/secret|push protection/i.test(s) && /pull request|update rule|required status check/i.test(s)
  },
  gitlab: {
    publicHost: "gitlab.com",
    api: (origin) => `${origin}/api/v4`,
    prs: mergeRequests,
    comments: (path, n) => `${mergeRequests(path)}/${n}/notes`,
    openBody: ({ title, head, base, body }) => ({ title, source_branch: head, target_branch: base, description: body }),
    url: "web_url",
    head: (p) => ({ ...openRef(field(p, "iid"), field(p, "source_branch"), field(p, "sha")), sameRepository: sameRepository(field(p, "source_project_id"), field(p, "target_project_id")) }),
    openQuery: "state=opened",
    protectedRefusal: (s) => /not allowed to push code to protected branches/i.test(s),
    restFacts: {
      state: (p) => {
        const s = field(p, "state");
        return s === "merged" ? "merged" : s === "opened" ? "open" : s === "closed" ? "closed" : null;
      },
      identity: (path) => project(path),
      ownerId: (p) => field(p, "namespace", "id"),
      commits: (path, n) => `${mergeRequests(path)}/${n}/commits`,
      commit: (c) => ({ oid: field(c, "id"), date: field(c, "committed_date"), message: field(c, "message"), parent: field(c, "parent_ids", 0) }),
      checks: (path, oid) => `${project(path)}/repository/commits/${oid}/statuses`,
      conclusion: (c) => status(field(c, "status")),
      user: (note) => field(note, "system") === true ? null : field(note, "author"),
      author: (u) => field(u, "username"),
      reviewDate: (n) => field(n, "created_at"),
      permission: (path, id) => `${project(path)}/members/all/${id}`,
      canPush: (p, id) => {
        const level = field(p, "access_level");
        return field(p, "id") === id && typeof level === "number" && Number.isSafeInteger(level) && level >= 30;
      },
      scopeRefusal: (msg) => /insufficient_scope/i.test(msg),
      gitTrees: true
    }
  },
  gitea: {
    publicHost: "gitea.com",
    api: (origin) => `${origin}/api/v1`,
    prs: pulls,
    comments: issues,
    openBody: pullBody,
    url: "html_url",
    // `label` is the source branch; `ref` may become the synthetic PR ref after deletion.
    head: (p) => ({ ...openRef(field(p, "number"), field(p, "head", "label") || field(p, "head", "ref"), field(p, "head", "sha")), sameRepository: sameRepository(field(p, "head", "repo_id"), field(p, "base", "repo_id")) }),
    openQuery: "state=open",
    allQuery: "state=all",
    auth: "token",
    pageSizeKey: "limit",
    protectedRefusal: (s) => /not allowed to push to protected branch/i.test(s),
    restFacts: {
      listQuery: "state=all",
      state: (p) => {
        const s = field(p, "state");
        return field(p, "merged") === true || field(p, "merged_at") ? "merged" : s === "open" || s === "closed" ? s : null;
      },
      identity: (path) => `/repos/${path}`,
      ownerId: (p) => field(p, "owner", "id"),
      commits: (path, n) => `${pulls(path)}/${n}/commits`,
      commit: (c) => ({ oid: field(c, "sha"), date: field(c, "commit", "committer", "date"), message: field(c, "commit", "message"), parent: field(c, "parents", 0, "sha"), tree: field(c, "commit", "tree", "sha") }),
      newestCommitFirst: true,
      treeOf: (path, oid) => `/repos/${path}/git/commits/${oid}`,
      checks: (path, oid) => `/repos/${path}/commits/${oid}/status`,
      checkItems: (p) => field(p, "statuses") ?? (p && (field(p, "total_count") === 0 || Object.keys(p).length === 0) ? [] : void 0),
      conclusion: (c) => status(field(c, "status")),
      user: (c) => field(c, "user"),
      author: (u) => field(u, "login"),
      reviewDate: (c) => field(c, "submitted_at") ?? field(c, "created_at"),
      reviews: (path, n) => `${pulls(path)}/${n}/reviews`,
      unpagedComments: true,
      permission: (path, _id, login) => `/repos/${path}/collaborators/${encodeURIComponent(login)}/permission`,
      canPush: (p, id) => {
        const permission = field(p, "permission");
        return field(p, "user", "id") === id && typeof permission === "string" && ["write", "admin", "owner"].includes(permission);
      },
      scopeRefusal: (msg) => /token.*scope|Only admins can query all permissions/i.test(msg)
    }
  }
};
function status(v) {
  if (v === "success" || v === "skipped" || v === "neutral") return v;
  if (v === "failed" || v === "failure" || v === "error" || v === "canceled" || v === "cancelled") return "failure";
  return null;
}

// src/defaults/pr-verify.ts
var ancestor = (a, b, run2, checkout) => {
  try {
    run2("git", ["merge-base", "--is-ancestor", a, b], checkout);
    return true;
  } catch {
    return false;
  }
};
function resolveDelivered(shas, ref, checkout, run2) {
  return shas.map((sha2) => {
    if (!/^[0-9a-f]{7,40}$/.test(sha2)) throw new LegError("error.contract-output", "invalid delivered commit id");
    let full;
    try {
      full = run2("git", ["rev-parse", "--verify", "--quiet", `${sha2}^{commit}`], checkout).trim();
    } catch {
      throw new LegError("error.contract-output", `the implement agent answered delivered at ${sha2}, which names no commit this checkout knows \u2014 refused`);
    }
    if (!/^[0-9a-f]{40}$/.test(full) || !full.startsWith(sha2)) throw new LegError("error.contract-output", `the implement agent answered delivered at ${sha2}, which names no commit this checkout knows \u2014 refused`);
    if (!ancestor(full, ref, run2, checkout)) {
      const branch = ref.replace(/^refs\/remotes\/origin\//, "");
      throw new LegError("error.contract-output", `the implement agent answered delivered at ${sha2}, which is not on ${branch} \u2014 refused: the commit a delivered answer names is on the default branch`);
    }
    return full;
  });
}

// src/defaults/output-evidence.ts
var MAX = 256 * 1024;

// src/defaults/ticket-state.ts
import { execFileSync as execFileSync2 } from "node:child_process";
var CLOSE_TIMEOUT_MS = 12e4;
var exec = (cmd, args, cwd, opts = {}) => execRaw(cmd, args, cwd, opts).trim();
var execRaw = (cmd, args, cwd, opts = {}) => cmd === "git" ? git(null, args, { ...opts, cwd, timeoutMs: opts.timeoutMs ?? CLOSE_TIMEOUT_MS }) : execFileSync2(cmd, args, {
  cwd,
  encoding: "utf8",
  timeout: opts.timeoutMs ?? CLOSE_TIMEOUT_MS,
  killSignal: "SIGKILL",
  ...opts.maxBuffer != null ? { maxBuffer: opts.maxBuffer } : {},
  ...opts.input != null ? { input: opts.input } : { stdio: ["ignore", "pipe", "pipe"] },
  env: { ...process.env, ...GIT_NONINTERACTIVE_ENV, ...opts.env }
});
var DEFAULT_TICKETS_BRANCH = "main";
function ticketsBranch(checkout, named, run2 = exec) {
  const plain = (b) => typeof b === "string" && /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(b) && !b.includes("..") && !b.endsWith("/") ? b : null;
  const given = plain(named);
  if (given) return given;
  try {
    const head = run2("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], checkout).trim().replace(/^origin\//, "");
    return plain(head) ?? DEFAULT_TICKETS_BRANCH;
  } catch {
    return DEFAULT_TICKETS_BRANCH;
  }
}

// src/defaults/pr-archive.ts
function archiveClose(ctx, result) {
  const answer = ctx.person_answer;
  if (ctx.leg !== "archive" || ctx.claim?.station !== "confirmed" || result?.reached !== "archived" || answer?.leg !== "confirm" || answer.option !== "confirmed" || !/^(owner|human):/.test(answer.answered_by)) {
    throw new LegError("error.spec", "archive requires the owner's applied confirmed answer");
  }
  const end = ctx.previous_attempts?.find((p) => p.end_reason === "suspended:delivered" && p.legs.some((l) => l.reached === "delivered" && l.outcome === "finished"));
  const first = end?.ended_at_sha;
  const detail = end?.detail ?? "";
  const legacy = /^delivered at ((?:[0-9a-f]{10}, ){14}[0-9a-f]{10}), [0-9a-f]{6}…$/.exec(detail);
  const commits = (legacy?.[1] ?? /^delivered at ([0-9a-f]{10}(?:, [0-9a-f]{10})*)(?:: |$)/.exec(detail)?.[1])?.split(", ");
  if (!end || end.ended_at == null || end.ended_at > answer.answered_at || !first || !/^[0-9a-f]{40}$/.test(first) || commits?.[0] !== first.slice(0, 10)) {
    throw new LegError("error.spec", "archive requires the confirmed delivery's end evidence");
  }
  const branch = ticketsBranch(ctx.checkout, ctx.default_branch);
  gitText(ctx.checkout, "fetch", "-q", "origin", branch);
  const head = gitText(ctx.checkout, "rev-parse", "--verify", "FETCH_HEAD^{commit}");
  resolveDelivered([first, ...commits.slice(1)], head, ctx.checkout, (_cmd, args, cwd) => gitText(cwd, ...args));
  return head;
}

// baton-default-entry.ts
var readsOnly = false;
var run = () => ({ "reached": "archived", "next": null });
var standard = async () => run();
async function handoff() {
  return null;
}
export {
  archiveClose as close,
  handoff,
  readsOnly,
  run,
  standard
};
