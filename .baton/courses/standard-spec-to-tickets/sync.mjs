// src/shared/std.mjs
var str = (extra = {}) => ({ type: "string", minLength: 1, maxLength: 256, ...extra });
var sha = str({ pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$" });
var repository = str({ description: "the repository as the course names it" });
var closed = (properties, required) => ({ type: "object", additionalProperties: false, properties, required });
var STD = Object.freeze({
  "std:git.commit@1": {
    ...closed({ repository, sha }, ["repository", "sha"]),
    "x-baton-view": { title: "a commit in {/repository}", summary: "{/sha}", fields: [{ label: "sha", pointer: "/sha", as: "text" }] }
  },
  "std:git.file@1": {
    ...closed({ repository, commit: sha, path: str(), blob: sha }, ["repository", "commit", "path"]),
    "x-baton-view": { title: "{/path}", summary: "at {/commit} in {/repository}", fields: [{ label: "path", pointer: "/path", as: "text" }] }
  },
  "std:forge.change@1": {
    ...closed({
      repository,
      number: { type: "integer", minimum: 1 },
      url: str({ format: "uri" }),
      head_sha: sha,
      state: { type: "string", enum: ["open", "closed", "merged", "draft"] }
    }, ["repository", "number", "url", "head_sha", "state"]),
    "x-baton-view": {
      title: "change #{/number} in {/repository}",
      fields: [
        { label: "state", pointer: "/state", as: "status", tones: { open: "info", merged: "ok", closed: "warn", draft: "info" } },
        { label: "url", pointer: "/url", as: "link" },
        { label: "head", pointer: "/head_sha", as: "text" }
      ]
    }
  },
  "std:forge.comment@1": {
    ...closed({ url: str({ format: "uri" }), change: str({ format: "uri" }), author: str() }, ["url"]),
    "x-baton-view": { title: "a comment", fields: [{ label: "url", pointer: "/url", as: "link" }, { label: "author", pointer: "/author", as: "text" }] }
  },
  "std:forge.check@1": {
    ...closed({
      repository,
      sha,
      name: str(),
      conclusion: { type: "string", enum: ["success", "failure", "neutral", "cancelled", "skipped", "timed_out", "action_required"] },
      check_id: str()
    }, ["repository", "sha", "name", "conclusion"]),
    "x-baton-view": {
      title: "{/name}",
      summary: "a check in {/repository} at {/sha}",
      fields: [{ label: "conclusion", pointer: "/conclusion", as: "status", tones: {
        success: "ok",
        failure: "bad",
        timed_out: "bad",
        action_required: "warn",
        cancelled: "warn",
        skipped: "info",
        neutral: "info"
      } }]
    }
  },
  "std:object@1": {
    ...closed({
      uri: str({ format: "uri" }),
      digest: str({ pattern: "^sha256:[0-9a-f]{64}$" }),
      media_type: str(),
      size: { type: "integer", minimum: 0 }
    }, ["uri", "digest", "media_type", "size"]),
    "x-baton-view": {
      title: "{/media_type}",
      summary: "{/digest}",
      fields: [{ label: "size", pointer: "/size", as: "number", unit: "bytes" }, { label: "uri", pointer: "/uri", as: "link" }]
    }
  },
  "std:url@1": {
    ...closed({ url: str({ format: "uri" }) }, ["url"]),
    "x-baton-view": { title: "a url", fields: [{ label: "url", pointer: "/url", as: "link" }] }
  },
  "std:effect@1": {
    ...closed({ kind: str(), ref: str(), at: str({ format: "date-time" }) }, ["kind", "at"]),
    "x-baton-view": { title: "{/kind}", fields: [{ label: "at", pointer: "/at", as: "time" }, { label: "ref", pointer: "/ref", as: "text" }] }
  },
  // R-BTN-116: a person's answer to a person leg — `{id, leg, option, reached, ref?, answered_by?,
  // commit?}`. `ref` names the answer for R-BTN-39's idempotence and is required of a sync
  // attestation (the commit that wrote it), optional of a person's own; the fields are checked
  // against the leg's question and options when the answer is applied, not by this shape.
  "std:decision@1": {
    ...closed({
      id: str(),
      leg: str(),
      option: str(),
      reached: str(),
      ref: str(),
      answered_by: str(),
      commit: sha
    }, ["id", "leg", "option", "reached"]),
    "x-baton-view": { title: "{/option}", summary: "decision {/id}", fields: [{ label: "answered by", pointer: "/answered_by", as: "text" }, { label: "reached", pointer: "/reached", as: "text" }, { label: "leg", pointer: "/leg", as: "text" }] }
  },
  "std:review-question@1": {
    ...closed({
      finding: str({ maxLength: 300 }),
      question: str({ maxLength: 300 }),
      options: { type: "array", minItems: 2, maxItems: 4, items: str({ maxLength: 100 }) },
      recommended: { type: "integer", minimum: 0, maximum: 3 }
    }, ["finding", "question", "options", "recommended"]),
    "x-baton-view": { title: "{/question}", fields: [{ label: "finding", pointer: "/finding", as: "text" }] }
  },
  "std:ticket-dependency@1": {
    ...closed({ ticket: str({ maxLength: 64 }), evidence: str({ maxLength: 200 }) }, ["ticket", "evidence"]),
    "x-baton-view": { title: "Missing prerequisite {/ticket}", fields: [{ label: "evidence", pointer: "/evidence", as: "text" }] }
  },
  "std:host-flaky@1": {
    ...closed({ host: str(), files: {
      type: "array",
      minItems: 1,
      maxItems: 5,
      items: closed({ file: str(), seconds: { type: "number", minimum: 0, maximum: 18e3 } }, ["file", "seconds"])
    } }, ["host", "files"]),
    "x-baton-view": { title: "Passed on isolated reruns", summary: "on {/host}", fields: [{ label: "first file", pointer: "/files/0/file", as: "text" }] }
  },
  // B-105: the base an API-capacity resource's schema refines. Not an output schema: a DETAIL
  // schema in R-BTN-76's subset, which an external resource's readings carry — so it uses only
  // that subset's keywords (no `pattern`, no `format`) and a fraction in fixed point
  // (`remaining_permille`). The library's one OPEN schema: a provider's resource schema refines
  // it by adding fields, so `additionalProperties` is not false and a refinement must restate
  // the base's own bounds (R-BTN-108).
  "std:api-capacity@1": {
    type: "object",
    properties: {
      window_s: { type: "integer", minimum: 1 },
      remaining_permille: { type: "integer", minimum: 0, maximum: 1e3 },
      resets_at_min: { type: "integer", minimum: 0 }
    },
    required: ["window_s", "remaining_permille"],
    "x-baton-view": {
      title: "API capacity",
      fields: [
        { label: "remaining", pointer: "/remaining_permille", as: "gauge", max: 1e3, unit: "\u2030" },
        { label: "window", pointer: "/window_s", as: "number", unit: "s" },
        { label: "resets at", pointer: "/resets_at_min", as: "number", unit: "min" }
      ]
    }
  }
});
var stdSchema = (id) => Object.prototype.hasOwnProperty.call(STD, id) ? STD[id] : null;

// src/shared/contractPointerShapes.mjs
var POINTER_MAX_LENGTH = 1024;
var HTTPS_POINTER_MAX_LENGTH = 1e3;
var POINTER_DIGEST = /^sha256:[0-9a-f]{64}$/;
var HTTPS_POINTER = /^https:\/\/[^\s\u0000-\u001f\u007f]*$/;
var S3_POINTER = /^s3:\/\/([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])\/[^\s?#]+\?versionId=[^\s&#]+$/;
var gitPathSegment = String.raw`(?:\.*[A-Za-z0-9_-][A-Za-z0-9._-]*|\.\.\.\.*)`;
var gitPathPattern = String.raw`(?=[A-Za-z0-9._/-]{1,512}$)((?:${gitPathSegment}\/)*${gitPathSegment})`;
var GIT_POINTER = new RegExp(String.raw`^git:([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)(?:@([0-9a-f]{40}):${gitPathPattern}|#blob=([0-9a-f]{40}))$`);

// src/shared/protocol.mjs
var string = { type: "string" };
var number = { type: "number" };
var integer = { type: "integer" };
var boolean = { type: "boolean" };
var nullable = (schema) => ({ ...schema, type: [schema.type, "null"] });
var array = (items) => ({ type: "array", items });
var object = (properties, required = [], additionalProperties = false) => ({ type: "object", properties, required, additionalProperties });
var textMap = { type: "object", additionalProperties: string };
var literal = (value) => ({ const: value });
var output = object({ name: string, schema: string, value: {}, uri: string, digest: string }, ["name", "schema"]);
var result = {
  reached: string,
  next: nullable(string),
  bars: array(string),
  session: string,
  not_before: number,
  outputs: array(output),
  suspend: literal(true),
  end: literal("done"),
  detail: string,
  release: string,
  conclusion: { oneOf: [
    object({ cause: literal("agent_concluded_idle"), idle_ms: number, quiet_signals: array(string) }, ["cause", "idle_ms", "quiet_signals"]),
    object({ cause: literal("agent_concluded_absolute"), ceiling_ms: number }, ["cause", "ceiling_ms"])
  ] },
  finished_self_loop: boolean
};
var request = (op, properties = {}, required = []) => object({ op: literal(op), ...properties }, ["op", ...required]);
var channelResult = { reached: result.reached, next: result.next, outputs: result.outputs, detail: result.detail };
var doneResults = [null, "end", "suspend", "release"].map((ending) => object(
  { ...channelResult, ...ending ? { [ending]: result[ending] } : {} },
  ["reached", ...ending ? [ending] : []]
));
var pointerDigest = { type: "string", pattern: POINTER_DIGEST.source };
var pointerUri = (regex, maxLength, allowAstral = false) => {
  const length = String.raw`(?=[\s\S]{0,${maxLength}}$)`;
  let astralLength = "";
  if (allowAstral) {
    const astral = String.raw`[\u0000-\uFFFF]*[^\u0000-\uFFFF]`;
    const half = Math.floor(maxLength / 2);
    const overflow = Array.from(
      { length: half + 1 },
      (_, i) => String.raw`(?=[\s\S]{${maxLength - i}})(?:${astral}){${i + 1}}`
    ).join("|");
    astralLength = String.raw`(?!(?=[\s\S]{${half + 1}})(?=${astral})(?:${overflow}))`;
  }
  return { type: "string", maxLength, pattern: `^${length}${astralLength}${regex.source}` };
};
var channel = {
  raise: request("raise", { type: string, subject: string, body: string, severity: nullable(string), restarts: {}, default: string }, ["type", "subject"]),
  status: request("status"),
  output: { oneOf: [
    request("output", { name: string, value: {} }, ["name", "value"]),
    request("output", { name: string, uri: pointerUri(GIT_POINTER, POINTER_MAX_LENGTH), digest: pointerDigest }, ["name", "uri"]),
    request("output", { name: string, uri: pointerUri(HTTPS_POINTER, HTTPS_POINTER_MAX_LENGTH, true), digest: pointerDigest }, ["name", "uri", "digest"]),
    request("output", { name: string, uri: pointerUri(S3_POINTER, POINTER_MAX_LENGTH, true), digest: pointerDigest }, ["name", "uri", "digest"])
  ] },
  done: { oneOf: [
    request("done", { reached: string, next: result.next }, ["reached"]),
    ...doneResults.map((schema) => request("done", { result: schema }, ["result"]))
  ] },
  release: request("release", { reason: string }, ["reason"]),
  suspend: request("suspend", { reached: string, next: result.next }, ["reached"])
};
var all = ["claim", "offline", "replay"];
var live = ["claim", "offline"];
var claim = ["claim"];
var ctx = {
  inputs: [array({}), ["claim", "replay"]],
  ticket: [object({ id: string, home: string, path: nullable(string), version: string, file: string }, ["id", "home"]), all],
  "claim.id": [nullable(integer), all],
  "claim.nonce": [nullable(string), all],
  "claim.station": [nullable(string), all],
  "claim.offered_leg": [string, claim],
  deadline_at: [number, claim, true],
  runner_host: [string, claim, true],
  leg: [string, all],
  run: [integer, all],
  run_id: [string, ["claim", "replay"], true],
  passes: [integer, claim, true],
  snapshot: [object({ sha: string, path: array(object({ leg: string, reached: string }, ["leg", "reached"])), next: array({}) }, ["sha", "path", "next"]), all],
  sourced_course: [literal(true), all, true],
  sourced_course_id: [string, all, true],
  fetched_course: [object({ id: string, blobs: textMap }, ["id", "blobs"]), all, true],
  signed_control: [textMap, claim, true],
  checkout: [string, all],
  session: [nullable(string), all],
  state: [string, live],
  runner: [nullable(integer), live],
  local_order: [object({ by: string, ran_at: string }, ["by", "ran_at"]), ["offline"]],
  replay: [object({ recorded: { type: "object" }, against: string }, ["recorded"]), ["replay"]],
  reads_only: [literal(true), live, true],
  review_store: [string, live, true],
  // Supplied by a snapshot override, not by any runner start path (R-BTN-183).
  review_head: [string, [], true],
  agent_activity: [object({ command: string, paths: array(string) }), live, true],
  can_interact: [boolean, live],
  instructions: [string, all, true],
  // In-process values, added by the wrapper; their JS interfaces are not JSON-serialized.
  signal: [{}, all],
  raise: [{}, all]
};
var baselineStd = ["git.commit", "git.file", "forge.change", "forge.comment", "forge.check", "object", "url", "effect", "decision", "api-capacity"];
var entry = (kind, name, schema, since = "baseline", paths, conditional = false) => ({
  id: `${kind}:${name}@1`,
  kind,
  name,
  version: 1,
  schema,
  since,
  ...paths ? { paths, conditional } : {}
});
var PROTOCOL = Object.freeze(Object.fromEntries([
  ...baselineStd.map((name) => entry("std", name, STD[`std:${name}@1`])),
  ...["review-question", "ticket-dependency", "host-flaky"].map((name) => entry("std", name, STD[`std:${name}@1`], 1)),
  ...Object.entries(result).map(([name, schema]) => entry("result", name, schema, name === "finished_self_loop" ? 1 : "baseline")),
  ...Object.entries(channel).map(([name, schema]) => entry("channel", name, schema)),
  ...Object.entries(ctx).map(([name, [schema, paths, conditional]]) => entry(
    "ctx",
    name,
    schema,
    ["claim.offered_leg", "deadline_at", "runner_host"].includes(name) ? 1 : "baseline",
    paths,
    conditional
  ))
].map((e) => [e.id, e])));
var protocolEntry = (id) => Object.hasOwn(PROTOCOL, id) ? PROTOCOL[id] : void 0;
var stampedProtocolEntry = (id) => {
  const optional2 = id.startsWith("?");
  const entry2 = protocolEntry(optional2 ? id.slice(1) : id);
  return !optional2 || entry2?.kind === "ctx" ? entry2 : void 0;
};
var protocolCapability = ({ kind, name, version }) => `runner:${kind}:${name.replace(/[_.]/g, "-")}.${version}`;
var protocolCapabilities = (entries = Object.values(PROTOCOL)) => entries.filter((e) => e.since !== "baseline").map(protocolCapability);

// src/shared/schema.mjs
var SCHEMA_MAX_BYTES = 32 * 1024;
function baseChain(id, resolve) {
  const out = [];
  for (let cur = id; cur && !out.includes(cur) && out.length <= 64; ) {
    out.push(cur);
    const s = resolve(cur);
    cur = s && typeof s["x-baton-base"] === "string" ? s["x-baton-base"] : null;
  }
  return out;
}

// src/defaults/protocol-needs.ts
var IDs = (kind, names) => names.map((name) => `${kind}:${name}@1`);
var optional = (names) => IDs("?ctx", names);
var common = [...IDs("ctx", ["checkout", "ticket", "leg", "claim.station", "claim.nonce", "snapshot", "sourced_course"]), ...optional(["run_id", "signed_control"])];
var agent = [...IDs("ctx", ["run", "instructions", "signal"]), ...optional(["reads_only", "review_store", "review_head", "agent_activity", "passes"]), "result:conclusion@1"];
var rows = {
  "create-pr/implement": ["?ctx:can_interact@1", "std:ticket-dependency@1"],
  "create-pr/review": ["?ctx:replay@1", "std:review-question@1"],
  "create-pr/fix": ["?ctx:can_interact@1", "ctx:claim.offered_leg@1", "std:git.commit@1"],
  "create-pr/merge": ["result:finished_self_loop@1"],
  "create-pr/run-tests": ["result:finished_self_loop@1", "ctx:signal@1", ...optional(["deadline_at", "runner_host"]), "std:host-flaky@1"]
};
function legProtocolIds(course, leg) {
  const key = `${course}/${leg}`;
  if (key === "create-pr/archive") return [...common, "result:reached@1", "result:next@1"];
  return [
    ...common,
    ...IDs("result", ["reached", "next", "suspend", "end", "detail", "release", "outputs"]),
    ...key === "create-pr/run-tests" ? [] : agent,
    ...rows[key] ?? []
  ];
}
function protocolNeeds(stamp, schemas = [], resolve = stdSchema) {
  const ids = /* @__PURE__ */ new Set([...stamp, ...schemas.flatMap((id) => baseChain(id, resolve)).filter((id) => id.startsWith("std:"))]);
  const entries = [];
  const unknown = [];
  for (const id of ids) {
    const entry2 = stampedProtocolEntry(id);
    if (entry2) entries.push(entry2);
    else unknown.push(id);
  }
  return { capabilities: [...new Set(protocolCapabilities(entries))], unknown };
}
function graphProtocolNeeds(file, id, stamp, resolve = stdSchema) {
  const leg = file.legs[id];
  const schemas = Object.values(leg.outputs ?? {}).map(({ schema }) => schema);
  if (leg.suspend_output) schemas.push(leg.suspend_output.schema);
  for (const input of Object.values(leg.inputs ?? {})) {
    const [producer, output2] = input.from.split(".");
    const schema = file.legs[producer]?.outputs?.[output2]?.schema;
    if (schema) schemas.push(schema);
  }
  return protocolNeeds(stamp, schemas, resolve);
}
function withProtocolNeeds(course, file, resolve = stdSchema) {
  const legs = { ...file.legs };
  for (const id of Object.keys(legs)) {
    const raw = legs[id];
    if (raw.kind === "person" || raw.arrives) continue;
    const { capabilities, unknown } = graphProtocolNeeds(file, id, legProtocolIds(course, id), resolve);
    if (unknown.length) throw new Error(`${course}/${id} lists unknown protocol entries: ${unknown.join(", ")}`);
    const old = raw.requires?.capabilities ?? [];
    const needs = [...old.filter((cap) => !/^runner:(?:std|ctx|result|channel):/.test(cap)), ...capabilities];
    if (needs.length || old.length) legs[id] = { ...raw, requires: { ...raw.requires, capabilities: needs } };
  }
  return { ...file, legs };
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
var number2 = "(\\d{1,9})";
var suffix = (forge) => `${FORGE_SHAPES[forge].pr}${number2}`;
var PR_URL = new RegExp(`^https?://[^/\\s?#]+(?:${PR_FORGES.map((forge) => {
  const [min, max] = FORGE_SHAPES[forge].depth;
  return `((?:/[A-Za-z0-9_.-]{1,100}){${min},${max}})${suffix(forge)}`;
}).join("|")})$`);
function parsePrUrl(url) {
  const groups = PR_URL.exec(url)?.slice(1).filter((v) => v !== void 0);
  return groups ? { path: groups[0].slice(1), number: groups[1] } : null;
}

// src/defaults/pr-markers.ts
function trailersOf(message) {
  const paragraphs = message.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter((p) => p !== "");
  const block = paragraphs.at(-1) ?? "";
  const out = {};
  for (const line of block.split(/\r?\n/)) {
    const m = /^([A-Za-z][A-Za-z0-9-]*):\s*(\S.*)$/.exec(line);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}
var SHA = /^[0-9a-f]{40}$/;
function markerOf(c) {
  if (typeof c.message !== "string" || !c.empty) return null;
  const t = trailersOf(c.message);
  const tests = t["Baton-Tests"];
  const tested = t["Baton-Tested"];
  const claim2 = t["Baton-Claim"];
  if (tests !== "green" && tests !== "red" || tested == null || !SHA.test(tested) || claim2 == null || claim2 === "") return null;
  if (c.parent !== tested) return null;
  const base = t["Baton-Tested-Base"];
  const tree = t["Baton-Tested-Tree"];
  return { sha: c.sha, at: c.at, tests, tested, claim: claim2, ...SHA.test(base ?? "") ? { base } : {}, ...SHA.test(tree ?? "") ? { tree } : {} };
}
function verifiedMarkers(commits, ticket, record) {
  const ok = new Map(record.filter((r) => r.ticket === ticket && (r.leg === "run-tests" || r.leg === "merge")).map((r) => [`${r.claim_nonce}\0${r.evidence}`, r]));
  return commits.flatMap((commit) => {
    const m = markerOf(commit);
    const r = m && ok.get(`${m.claim}\0${m.sha}`);
    if (!m || !r) return [];
    const mergeConflict = (r.reached === "reviewed" || r.reached === "adjudicated") && m.tests === "red" && trailersOf(commit.message)["Baton-Tested-Tree"] === "conflict";
    if (r.leg === "merge") {
      if (!mergeConflict) return [];
      return [{ ...m, at: r.finished_at ?? m.at, reached: r.reached, leg: "merge", mergeConflict: true }];
    }
    return [{
      ...m,
      ...r.reached ? { reached: r.reached } : {},
      ...mergeConflict ? { at: r.finished_at ?? m.at, mergeConflict: true } : {}
    }];
  });
}
function gateOfBranch(commits, counted, base, preparations = unchangedPreparations(commits, counted), usable = () => true) {
  const markers = new Map(counted.map((m) => [m.sha, m.tested]));
  const content = [...commits].reverse().find((c) => !markers.has(c.sha));
  if (!content) return "open";
  const contentOf = contentHeads(commits, counted);
  const last = [...counted].reverse().find((m) => contentOf(m.tested) === content.sha && (base === void 0 || m.base === base));
  const result2 = last ?? preparations.get(content.sha);
  return result2 && usable(result2) && (base === void 0 || result2.base === base) ? result2.tests : "open";
}
function unchangedPreparations(commits, markers, fixed) {
  const bySha = new Map(markers.map((m) => [m.sha, m]));
  const preparations = /* @__PURE__ */ new Map();
  for (const commit of commits) {
    if (!commit.parent || bySha.has(commit.sha) || fixed?.has(commit.sha)) continue;
    const failed = bySha.get(commit.parent) ?? preparations.get(commit.parent);
    if (failed?.tests === "red" && failed.tree && commit.tree === failed.tree) preparations.set(commit.sha, failed);
  }
  return preparations;
}
function contentHeads(commits, markers, preparations) {
  const unchanged = /* @__PURE__ */ new Map();
  if (preparations?.size) {
    for (const { sha: sha3, parent } of commits) if (parent && preparations.get(sha3) === parent) unchanged.set(sha3, parent);
  }
  for (const m of markers) unchanged.set(m.sha, m.tested);
  return (head) => {
    for (let i = 0; i < unchanged.size; i++) {
      const parent = unchanged.get(head);
      if (!parent) break;
      head = parent;
    }
    return head;
  };
}

// src/core/http.ts
var BatonError = class extends Error {
  /** `extra` rides in the error body beside `code` and `message` — `not-eligible` names its `rule` (§11). */
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    this.extra = extra;
  }
  code;
  extra;
};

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

// src/core/decisionTypes.ts
var TICKET_DEPENDENCY_SCHEMA = "std:ticket-dependency@1";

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
var bad = (field2, why) => {
  throw new BatonError("invalid-params", `${field2}: ${why}`);
};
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
var REVIEW_QUESTION_SCHEMA = "std:review-question@1";
var displayLine = (limit) => new RegExp(`^[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]{1,${limit}}$`, "u");
var DEPENDENCY_EVIDENCE = displayLine(200);
var DECISION_OPTION_LABEL = displayLine(100);
function checkReviewQuestion(raw) {
  const b = registrationObject(raw, ["finding", "question", "options", "recommended"]);
  const { finding, question, options, recommended } = b;
  const line = (v, re) => typeof v === "string" && v.trim() === v && re.test(v);
  if (!line(finding, DECISION_QUESTION)) return bad("finding", "must be one line of at most 300 characters");
  if (!line(question, DECISION_QUESTION)) return bad("question", "must be one line of at most 300 characters");
  if (!Array.isArray(options) || options.length < 2 || options.length > 4 || !options.every((o) => line(o, DECISION_OPTION_LABEL)) || new Set(options).size !== options.length) return bad("options", "must be two to four distinct lines of at most 100 characters each");
  if (typeof recommended !== "number" || !Number.isInteger(recommended) || recommended < 0 || recommended >= options.length) {
    return bad("recommended", "must be the zero-based index of one option");
  }
  return { finding, question, options, recommended };
}
var CAPABILITY_NAME = new RegExp(`^(?:${NAME.source}|${HOLDING.source.slice(1, -1)})$`);
var DECISION_QUESTION = displayLine(300);
var VALID_FOR = { default_s: 3600, state_s: 24 * 3600, measure_s: 31 * 24 * 3600 };
function registrationObject(value, fields) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return bad("body", "must be a JSON object");
  const b = value;
  for (const field2 of Object.keys(b)) if (!fields.includes(field2)) bad(field2, "unknown field");
  return b;
}

// src/defaults/protocol-access.ts
var FIX_START_SCHEMA = "std:git.commit@1";
var matchesReviewQuestion = (output2) => output2.schema === REVIEW_QUESTION_SCHEMA;

// src/defaults/review-question.ts
import { createHash } from "node:crypto";
var NAME2 = "review-question";
var FIX_START = "fix-start";
var blockingCount = (text) => {
  const lines = text.split("\n").flatMap((line) => /^Blocking findings: ([1-9]\d{0,8})\r?$/.exec(line)?.[1] ?? []);
  return lines.length === 1 ? Number(lines[0]) : void 0;
};
var reviewQuestionId = (round) => `${NAME2}-${round}`;
var keyOf = ({ finding, question }) => createHash("sha256").update(JSON.stringify([finding, question])).digest("hex").slice(0, 22);
function recordedQuestion(outputs) {
  const found = outputs?.find((o) => o.name === NAME2 && matchesReviewQuestion(o) && Object.hasOwn(o, "value"));
  return found ? checkReviewQuestion(found.value) : null;
}
function reviewQuestionDecision(round, question, url) {
  const key = keyOf(question);
  return {
    id: reviewQuestionId(round),
    leg: "fix",
    asks: "owner",
    question: question.question,
    ...url ? { url } : {},
    options: question.options.map((label, n) => ({ id: `option-${n + 1}-${key}`, label, ...n === question.recommended ? { recommended: true } : {} }))
  };
}
function fixQuestionDecision(round, blockers, url, spent) {
  return {
    id: `fix-question-${round}`,
    leg: "fix",
    asks: "owner",
    ...url ? { url } : {},
    question: blockers == null ? "The fix changed nothing. Blocking finding count unavailable; see the PR." : `The fix changed nothing. ${blockers} blocking ${blockers === 1 ? "finding remains" : "findings remain"} open.`,
    options: [
      { id: "fix", label: "fix", recommended: true },
      { id: "review", label: "review", ...spent ? { grants: { leg: "review", runs: 1 } } : {} },
      { id: "park", label: "park", hold: "parked" }
    ]
  };
}

// src/defaults/course-pr.ts
var DEFAULT_BRANCH_PATTERN = "claude/{ticket}-*";
var DEFAULT_CREATE_PR_REVIEW_ROUNDS = 3;
var CREATE_PR_ASK_DEADLINE_S = 3 * 60 * 60;
var CREATE_PR_COURSE = /* @__PURE__ */ withProtocolNeeds("create-pr", {
  start: "filed",
  start_leg: "implement",
  end: ["merged", "archived"],
  short_waits: ["ci"],
  // B-429 (R-BTN-121): a leg needs a class of model; the runner's executor resolves it.
  capability_types: {
    inference: { description: "a class of model a leg's agent needs; the runner's executor resolves it to a model", values: "^[a-z][a-z0-9-]{0,31}$", from: "executor" }
  },
  // B-110: the deterministic gate's script — `npm run <test_script>` in the checkout.
  test_script: "test",
  stations: {
    filed: { label: "Filed, no PR yet" },
    "pr-open": { label: "PR open" },
    reviewed: { label: "Reviewed" },
    fixed: { label: "Findings addressed" },
    adjudicated: { label: "Open findings adjudicated" },
    merged: { label: "Merged" },
    delivered: { label: "Found already delivered" },
    confirmed: { label: "Already delivered, confirmed by a person" },
    archived: { label: "Confirmed ticket archived" }
  },
  legs: {
    implement: { from: ["filed"], to: ["pr-open", "delivered"], max_duration: CREATE_PR_ASK_DEADLINE_S, requires: { capabilities: ["inference:codegen-implement"] }, label: "Implement it and open the PR, or find it delivered", suspend_output: { name: "implement-dependency", schema: TICKET_DEPENDENCY_SCHEMA } },
    "run-tests": { requires: { capabilities: [] }, from: ["pr-open", "fixed", "reviewed", "adjudicated"], to: ["pr-open", "fixed", "reviewed", "adjudicated", "merged"], max_runs: 30, autonomous: true, label: "Run the deterministic tests" },
    // B-419: review can leave `reviewed` when no fix is needed. A granted round with open
    // findings goes through fix and the gate first; the answer itself grants its one review.
    // B-30's `no_chain_from: [implement, fix]` was lifted on 2026-11-25 (the owner: it does not
    // make sense now that legs are sandboxed and isolated); a deployment with one runner could
    // review nothing. The review instructions still ask for a different model when one is offered.
    review: { from: ["pr-open", "fixed", "reviewed"], to: "reviewed", max_runs: DEFAULT_CREATE_PR_REVIEW_ROUNDS, autonomous: true, requires: { capabilities: ["inference:review"] }, passes: { count: 2, on: "first-run" }, label: "Review round" },
    "review-resolution": { from: ["fixed"], to: "reviewed", max_runs: 30, autonomous: true, requires: { capabilities: ["inference:review"] }, label: "Review the merge conflict resolution" },
    fix: { from: ["reviewed", "pr-open", "fixed", "adjudicated"], to: ["fixed", "merged"], max_runs: 30, max_duration: CREATE_PR_ASK_DEADLINE_S, requires: { capabilities: ["inference:codegen-implement"] }, label: "Fix or answer the findings" },
    adjudicate: { from: ["reviewed", "fixed"], to: "adjudicated", autonomous: true, label: "The owner answers the last round" },
    merge: { from: ["reviewed", "adjudicated"], to: ["reviewed", "adjudicated", "merged"], max_runs: 30, autonomous: true, requires: { capabilities: ["inference:codegen-implement"] }, label: "Merge and close the ticket" },
    // B-257: the person's confirmation — no runner is offered it (R-BTN-116); its options are
    // its outcomes, `confirmed` and `filed`.
    confirm: { from: ["delivered"], to: ["confirmed", "filed"], kind: "person", asks: "owner", answer_source: "person", max_runs: 3, label: "A person confirms it was already delivered" },
    archive: { from: ["confirmed"], to: "archived", requires: { capabilities: ["runner:claim-evidence"] }, label: "Archive the confirmed ticket" },
    "opened-by-hand": { from: ["filed"], to: "pr-open", arrives: { fact: "pr-opened", next: "run-tests" } },
    "reviewed-by-hand": { from: ["pr-open", "fixed", "reviewed"], to: "reviewed", max_runs: 3, arrives: { fact: "pr-verdict", next: { approve: "merge", changes: "fix" } } },
    "fixed-by-hand": { from: ["pr-open", "reviewed", "fixed"], to: "fixed", max_runs: 3, arrives: { fact: "pr-pushed", next: "run-tests" } },
    "merged-by-hand": { from: ["filed", "pr-open", "fixed", "reviewed", "adjudicated"], to: "merged", arrives: { fact: "pr-merged" } },
    reconcile: { from: ["filed", "pr-open", "fixed", "reviewed", "adjudicated"], max_runs: 3, reconciles: { to: { "pr-open": "run-tests", fixed: "run-tests", reviewed: "merge", merged: null, delivered: "confirm" } } }
  }
});
var CREATE_SPEC_COURSE = {
  start: "requested",
  start_leg: "converse",
  end: ["merged"],
  // B-98: a specification is requested, not found — `baton request "<one sentence>" --course
  // create-spec` files the ticket that starts it.
  starts_from: "request",
  short_waits: ["ci"],
  stations: {
    requested: { label: "Requested, no PR yet" },
    "spec-open": { label: "Spec PR open" },
    reviewed: { label: "Reviewed" },
    adjudicated: { label: "Open findings adjudicated" },
    merged: { label: "Merged" }
  },
  legs: {
    converse: { from: ["requested"], to: "spec-open", label: "Design the specification with the owner" },
    review: { from: ["spec-open"], to: "reviewed", max_runs: 4, label: "Adversarial review round" },
    address: { from: ["reviewed"], to: "spec-open", max_runs: 3, label: "Address the blocking findings with the owner" },
    adjudicate: { from: ["reviewed"], to: "adjudicated", label: "Reproduce the findings left open" },
    merge: { from: ["reviewed", "adjudicated"], to: "merged", label: "Merge and close the ticket" },
    "opened-by-hand": { from: ["requested"], to: "spec-open", arrives: { fact: "pr-opened", next: "review" } },
    "pushed-by-hand": { from: ["reviewed"], to: "spec-open", max_runs: 3, arrives: { fact: "pr-pushed", next: "review" } },
    "merged-by-hand": { from: ["requested", "spec-open", "reviewed", "adjudicated"], to: "merged", arrives: { fact: "pr-merged" } },
    reconcile: { from: ["requested", "spec-open", "reviewed", "adjudicated"], max_runs: 3, reconciles: { to: { "spec-open": "review", reviewed: "merge", merged: null } } }
  }
};
var REVIEW_PR_COURSE = {
  start: "requested",
  start_leg: "review",
  end: ["approved", "concluded"],
  short_waits: ["ci"],
  stations: {
    requested: { label: "Review requested" },
    "changes-requested": { label: "Changes requested" },
    approved: { label: "Approved" },
    concluded: { label: "Review concluded" }
  },
  legs: {
    review: { from: ["requested", "changes-requested"], to: ["approved", "changes-requested"], max_runs: 3, label: "Review round" },
    conclude: { from: ["requested", "changes-requested"], to: "concluded", label: "Summarise and stop" },
    "approved-by-hand": { from: ["requested", "changes-requested"], to: "approved", arrives: { fact: "pr-verdict", verdict: "approve" } },
    reconcile: { from: ["requested", "changes-requested"], max_runs: 3, reconciles: { to: { "changes-requested": "review", approved: null, concluded: null } } }
  }
};
var VERDICT = /^<!--\s*baton:verdict\s+(approve|changes)\s*-->/;
var ADJUDICATED = /^<!--\s*baton:adjudicated\s+(merge|owner)\s*-->/;
var CONCLUDED = /^<!--\s*baton:concluded\s*-->/;
var markerOf2 = (r, re) => r.state === "COMMENTED" ? re.exec((r.body ?? "").trim()) : null;
function verdictOf(r) {
  if (r.state === "APPROVED") return "approve";
  if (r.state === "CHANGES_REQUESTED") return "changes";
  if (r.state === "COMMENTED") {
    const m = VERDICT.exec((r.body ?? "").trim());
    if (m) return m[1] === "approve" ? "approve" : "changes";
  }
  return null;
}
var checksDone = (f) => f.checks.every((c) => c != null);
var CI_GREEN = /* @__PURE__ */ new Set(["success", "neutral", "skipped"]);
function siblingCiOf(facts) {
  if (facts.some((f) => f.checks.some((c) => c != null && !CI_GREEN.has(c.toLowerCase())))) return "red";
  if (facts.some((f) => f.checks.length === 0 || f.checks.some((c) => c == null))) return "running";
  return "green";
}
var verdictsOf = (f) => [...f.reviews].filter((r) => verdictOf(r) != null).sort((a, b) => a.submittedAt - b.submittedAt);
var isReviewRound = (leg) => leg === "review" || leg === "review-resolution";
function recordedReviews(record, ticket, home, verdicts, active) {
  const seen = /* @__PURE__ */ new Set();
  const current = [];
  const legs = /* @__PURE__ */ new Map();
  const historicalLegs = [];
  const questions = /* @__PURE__ */ new Map();
  for (const r of record) {
    if (r.ticket !== ticket.id || !isReviewRound(r.leg) || seen.has(r.evidence)) continue;
    const question = r.reached === "reviewed" && r.finished_at != null ? recordedQuestion(r.outputs) : null;
    if (question) questions.set(r.evidence, question);
    const observed = verdicts.get(r.evidence);
    const verdict = question ? { url: r.evidence, author: "baton", state: "CHANGES_REQUESTED", submittedAt: observed?.submittedAt ?? r.finished_at } : observed;
    if (verdict && (question || active.has(r.evidence)) && historicalLegs.length === 0) current.push(verdict);
    else {
      if (!verdict) {
        const [page, fragment, extra] = r.evidence.split("#");
        const old = page.startsWith("https://") ? parsePrUrl(page) : null;
        if (!(r.reached === "reviewed" && r.finished_at != null && extra === void 0 && /^(?:issuecomment-|note_)\d+$/.test(fragment ?? "") && old && home && !sameRepo(old.path, home) && !ticket.repos?.some((repo) => sameRepo(old.path, repo)))) continue;
      }
      historicalLegs.push(r.leg);
    }
    seen.add(r.evidence);
    legs.set(r.evidence, r.leg);
  }
  return { historical: historicalLegs.reverse(), current: current.reverse().sort((a, b) => a.submittedAt - b.submittedAt), legs, questions };
}
var CREATE_PR_LEGS = { open: "implement", opened: "pr-open", back: "fix", backTo: "fixed" };
function markerTime(m, answers) {
  if (m.reached !== "adjudicated") return m.at;
  return Math.max(m.at, ...answers.filter((a) => a.answer !== "round" && a.at - m.at < 1e3).map((a) => a.at));
}
function commitEvents(f, counted, answers, preparations) {
  if (!f.commits?.length) return (f.pushes?.length ? f.pushes : [f.pushedAt]).map((t) => ({ t, kind: "push" }));
  const markers = new Map(counted.map((m) => [m.sha, m]));
  const times = /* @__PURE__ */ new Map();
  const events = [];
  for (const c of f.commits) {
    const m = markers.get(c.sha);
    const t = Math.max(m ? markerTime(m, answers) : c.at, times.get(c.parent ?? "") ?? -Infinity);
    times.set(c.sha, t);
    if (m) events.push({ t, kind: "tests", m });
    else if (!preparations.has(c.sha)) events.push({ t, kind: "push" });
  }
  return events;
}
function timelineOf(f, legs = CREATE_PR_LEGS, input) {
  const path = [{ leg: legs.open, reached: legs.opened }];
  const pushes = f.pushes?.length ? f.pushes : [f.pushedAt];
  if (!input) {
    const verdicts = verdictsOf(f);
    verdicts.forEach((v, i) => {
      if (path.at(-1).reached !== "reviewed") path.push({ leg: "review", reached: "reviewed" });
      const until = verdicts[i + 1]?.submittedAt ?? Number.POSITIVE_INFINITY;
      if (pushes.some((p) => p > v.submittedAt && p < until)) path.push({ leg: legs.back, reached: legs.backTo });
    });
    return path;
  }
  for (const leg of input.reviews.historical) path.push({ leg, reached: "reviewed" });
  const events = [
    ...input.reviews.current.map((v) => ({ t: v.submittedAt, kind: v.url && input.reviews.questions.has(v.url) ? "owner" : "verdict", leg: input.reviews.legs.get(v.url ?? "") ?? "review" })),
    ...input.roundAnswers.map((a) => ({ t: a.at, kind: "answer", a })),
    ...input.reviewFixes.map((t) => ({ t, kind: "fixed" })),
    ...input.questionFixes.map((t) => ({ t, kind: "owner-fixed" })),
    ...input.commits
  ].sort((a, b) => a.t - b.t);
  let granted = false;
  let owner = false;
  let red = false;
  let run = false;
  for (const ev of events) {
    const rest2 = path.at(-1).reached;
    if (ev.kind === "answer") {
      if (rest2 !== "reviewed" && rest2 !== "fixed" || path.filter((s) => isReviewRound(s.leg)).length !== ev.a.rounds) continue;
      if (ev.a.answer === "round") granted = true;
      else path.push({ leg: "adjudicate", reached: "adjudicated" });
    } else if (ev.kind === "verdict" || ev.kind === "owner") {
      if (rest2 === "adjudicated") continue;
      path.push({ leg: ev.leg, reached: "reviewed" });
      granted = false;
      owner = ev.kind === "owner";
      red = false;
      run = false;
    } else if (ev.kind === "fixed" || ev.kind === "owner-fixed") {
      if ((ev.kind === "owner-fixed" ? owner : granted && !owner) && rest2 === "reviewed" && !red) path.push({ leg: legs.back, reached: legs.backTo });
      if (ev.kind === "owner-fixed") owner = false;
    } else if (ev.kind === "push") {
      if (run || owner) continue;
      if (rest2 === "reviewed" || rest2 === "adjudicated" || (rest2 === legs.backTo || rest2 === legs.opened) && red) {
        path.push({ leg: legs.back, reached: legs.backTo });
        red = false;
        run = true;
      }
    } else if (ev.kind === "tests") {
      if (owner) continue;
      red = ev.m.tests === "red";
      run = false;
      if (!ev.m.leg || rest2 === ev.m.reached) path.push({ leg: ev.m.leg ?? "run-tests", reached: rest2 });
    }
  }
  return path;
}
var backRunsOf = (path, legs = CREATE_PR_LEGS) => path.filter((s) => s.leg === legs.back).length;
var boundsOf = (graph) => ({
  legs: CREATE_PR_LEGS,
  back: "fix",
  rounds: graph.legs?.review?.max_runs ?? DEFAULT_CREATE_PR_REVIEW_ROUNDS,
  adjudicates: graph.legs?.adjudicate != null,
  gate: graph.legs?.["run-tests"] != null
});
var SPEC_LEGS = { open: "converse", opened: "spec-open", back: "address", backTo: "spec-open" };
var at = (station, path, next) => ({ station, path, next_leg: next[0]?.leg ?? null, next_source: "course", handoff_url: null, next, bars: {} });
var noMarkers = (stations) => ({ stations, markers: [], course_data: {} });
var closesOfTicket = (t) => {
  const c = t.course?.closes;
  if (!Array.isArray(c)) return [];
  const out = [];
  for (const x of c) {
    if (x != null && typeof x.leg === "string" && typeof x.reached === "string") out.push({ leg: x.leg, reached: x.reached });
  }
  return out;
};
var specMarkersOf = (tickets) => {
  const out = { conversed: /* @__PURE__ */ new Set(), addressed: /* @__PURE__ */ new Map() };
  for (const t of tickets) {
    for (const m of closesOfTicket(t)) {
      if (m.leg === "converse" && m.reached === "requested") out.conversed.add(t.id);
      if (m.leg === "address" && m.reached === "reviewed") out.addressed.set(t.id, (out.addressed.get(t.id) ?? 0) + 1);
    }
  }
  return out;
};
function adjudicationOf(fact) {
  const last = verdictsOf(fact).at(-1)?.submittedAt ?? Number.NEGATIVE_INFINITY;
  const marks = fact.reviews.filter((r) => r.submittedAt > last && markerOf2(r, ADJUDICATED)).sort((a, b) => a.submittedAt - b.submittedAt);
  const m = marks.length ? markerOf2(marks.at(-1), ADJUDICATED) : null;
  return m ? m[1] === "merge" ? "merge" : "owner" : null;
}
var NO_GATE = { gate: "green", commits: [], answers: /* @__PURE__ */ new Map(), roundAnswers: [], reviewFixes: [], questionFixes: [], reviews: { historical: [], current: [], legs: /* @__PURE__ */ new Map(), questions: /* @__PURE__ */ new Map() }, url: null, unreachable: [] };
var fixStart = (fix) => {
  const value = fix.outputs?.find((o) => o.name === FIX_START && o.schema === FIX_START_SCHEMA)?.value;
  return value?.sha;
};
function noPushPlacement(path, pr, markers, journal, input, bounds) {
  if (input.gate === "red") return;
  if (path.at(-1)?.leg !== "fix" && path.at(-1)?.leg !== "run-tests") return;
  const fixIndex = journal.findIndex((r) => r.leg === "fix" && r.reached === "fixed");
  if (fixIndex < 0) return;
  const fix = journal[fixIndex];
  const reviewIndex = journal.findIndex((r) => isReviewRound(r.leg));
  const reviewRun = journal[reviewIndex];
  const review = input.reviews.current.find((r) => r.url === reviewRun?.evidence);
  const head = pr.commits?.at(-1)?.sha;
  const sinceFix = journal.slice(0, fixIndex);
  const runTests = () => at("fixed", path, [{ leg: "run-tests", state: "ready", waiting_on: null }]);
  const fallback = fixStart(fix) && !sinceFix.some((r) => r.leg === "run-tests") ? runTests : () => void 0;
  if (reviewIndex <= fixIndex || !head || !pr.commits || (pr.headSha ?? pr.headOid) && (pr.headSha ?? pr.headOid) !== head || !review || review.url !== reviewRun.evidence || verdictOf(review) !== "changes") return fallback();
  const rounds = path.filter((step) => isReviewRound(step.leg)).length;
  const ownerQuestion = input.reviews.questions.get(reviewRun.evidence);
  if (ownerQuestion) {
    const decision2 = reviewQuestionDecision(rounds, ownerQuestion, pr.url ?? null);
    if (!decision2.options?.some((o) => o.id === input.answers.get(decision2.id))) {
      return { ...at("fixed", path, []), decisions: [decision2] };
    }
    return fallback();
  }
  const tested = journal.slice(reviewIndex + 1).find((r) => r.leg === "run-tests");
  const gate = journal.slice(fixIndex + 1).find((r) => r.leg === "run-tests");
  const marker = markers.find((m) => m.sha === tested?.evidence && m.tests === "green");
  const lastGate = markers.find((m) => m.sha === gate?.evidence && m.tests === "green");
  const prepared = new Map(journal.flatMap((r) => {
    const start = r.leg === "fix" ? fixStart(r) : void 0;
    return start && start !== r.evidence ? [[r.evidence, start]] : [];
  }));
  const content = contentHeads(pr.commits, markers, prepared);
  if (!marker || !lastGate || !pr.commits.some((c) => c.sha === fix.evidence) || content(marker.sha) !== content(lastGate.sha) || content(marker.sha) !== content(fix.evidence) || content(marker.sha) !== content(head) || review.headSha && content(review.headSha) !== content(head)) return fallback();
  const decision = fixQuestionDecision(path.filter((s) => s.leg === "fix").length, blockingCount(review.body ?? ""), pr.url ?? null, rounds >= bounds.rounds);
  switch (input.answers.get(decision.id)) {
    case "park":
      return at("fixed", path, []);
    case "fix":
      return at("fixed", path, [{ leg: "fix", state: "ready", waiting_on: null }]);
    case "review": {
      const retest = sinceFix.find((r) => r.leg === "run-tests");
      if (!retest) return runTests();
      if (input.gate !== "green") return;
      const ready = checksDone(pr);
      return at("fixed", path, [{ leg: "review", state: ready ? "ready" : "waiting", waiting_on: ready ? null : "ci" }]);
    }
    default:
      return { ...at("fixed", path, []), decisions: [decision] };
  }
}
function reviewQuestionPlacement(path, decision, answer, hasOpenPr) {
  if (decision.options?.some((o) => o.id === answer)) {
    return at("reviewed", path, [{ leg: "fix", state: hasOpenPr ? "ready" : "waiting", waiting_on: hasOpenPr ? null : "pr" }]);
  }
  return { ...at("reviewed", path, [{ leg: "fix", state: "waiting", waiting_on: "owner" }]), decisions: [decision] };
}
var ordinal = (n) => {
  const tens = n % 100;
  const suffix2 = tens >= 11 && tens <= 13 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th";
  return `${n}${suffix2}`;
};
var roundsDecision = (rounds, url) => ({
  id: `review-rounds-${rounds}`,
  leg: "adjudicate",
  asks: "owner",
  ...url ? { url } : {},
  question: `${rounds} failed reviews \u2014 manual review or start a ${ordinal(rounds + 1)} round?`,
  options: [{ id: "merge" }, { id: "owner" }, { id: "round", grants: { leg: "review", runs: 1 } }]
});
var UNREACHABLE = "run-tests-unreachable";
var unreachableDecision = (prs, url) => ({
  id: UNREACHABLE,
  leg: "run-tests",
  asks: "owner",
  ...url ? { url } : {},
  question: `The test gate cannot run on ${prs.slice(0, 3).join(", ")}${prs.length > 3 ? ", \u2026" : ""} \u2014 skip it for this ticket?`.slice(0, 200),
  options: [{ id: "skip" }]
});
function placeOf(fact, graph, bounds = boundsOf(graph), pending = false, input = NO_GATE) {
  const { position } = input;
  const walked = timelineOf(fact, bounds.legs, bounds.gate ? input : void 0);
  const rounds = bounds.gate ? input.reviews.historical.length + input.reviews.current.length : walked.filter((s) => s.leg === "review").length;
  const path = position ? [...position.path] : walked;
  const last = position?.station ?? path.at(-1).reached;
  const verdict = bounds.gate ? input.reviews.current.at(-1) : verdictsOf(fact).at(-1);
  const replacementAtReviewed = bounds.gate && isReplacementAtReviewed(last, input.reviews);
  const spent = rounds >= bounds.rounds;
  const answer = bounds.gate ? input.answers.get(`review-rounds-${rounds}`) : void 0;
  const fixed = last === "fixed" || replacementAtReviewed;
  const reReview = last === "fixed" && input.pendingConflictReview && graph.legs?.["review-resolution"] != null;
  const canAdjudicate = last === "adjudicated" || (fixed ? bounds.gate && input.gate === "green" : last === "reviewed");
  const adjudication = !bounds.adjudicates || !canAdjudicate || reReview ? null : bounds.gate ? spent && (answer === "merge" || answer === "owner" || answer === "round") ? answer : null : adjudicationOf(fact);
  const question = () => ({ ...at(last, path, [{ leg: "adjudicate", state: "waiting", waiting_on: "owner" }]), decisions: [roundsDecision(rounds, input.url ?? fact.url ?? null)] });
  if (fact.state === "merged") {
    if ((last === "reviewed" || last === "fixed") && adjudication && adjudication !== "round") path.push({ leg: "adjudicate", reached: "adjudicated" });
    const end = path.at(-1).reached;
    if (end !== "reviewed" && end !== "adjudicated") path.push({ leg: "review", reached: "reviewed" });
    return at("merged", [...path, { leg: "merge", reached: "merged" }], []);
  }
  const reviewQuestion = verdict?.url ? input.reviews.questions.get(verdict.url) : void 0;
  if (last === "reviewed" && reviewQuestion && !input.questionFix) {
    const decision = reviewQuestionDecision(rounds, reviewQuestion, verdict?.url?.split("#")[0] ?? input.url);
    return reviewQuestionPlacement(path, decision, input.answers.get(decision.id), fact.state === "open");
  }
  if (adjudication === "round") {
    const leg = last === "reviewed" && verdict && verdictOf(verdict) === "changes" ? bounds.back : "review";
    const wait2 = leg === "review" && !checksDone(fact) ? "ci" : null;
    return at(last, path, [{ leg, state: wait2 ? "waiting" : "ready", waiting_on: wait2 }]);
  }
  if (position && last !== "adjudicated" && adjudication) {
    return at(last, path, [{ leg: "adjudicate", state: adjudication === "merge" ? "ready" : "waiting", waiting_on: adjudication === "merge" ? null : "owner" }]);
  }
  if ((last === "reviewed" || last === "fixed") && adjudication) path.push({ leg: "adjudicate", reached: "adjudicated" });
  const approved = last === "reviewed" && verdict && verdictOf(verdict) === "approve";
  if (bounds.gate && (adjudication === "merge" || adjudication === null && approved)) {
    const rest2 = adjudication ? "adjudicated" : "reviewed";
    if (input.gate === "open") return at(rest2, path, [{ leg: "run-tests", state: "ready", waiting_on: null }]);
    if (input.gate === "red") return at(rest2, path, [{ leg: bounds.back, state: "ready", waiting_on: null }]);
    if (input.gate === "ci") return at(rest2, path, [{ leg: "merge", state: "waiting", waiting_on: "ci" }]);
    if (input.gate === "unreachable") {
      return { ...at(rest2, path, [{ leg: "run-tests", state: "waiting", waiting_on: "owner" }]), decisions: [unreachableDecision(input.unreachable, input.url ?? fact.url ?? null)] };
    }
  }
  if (adjudication) return at("adjudicated", path, [{ leg: "merge", state: adjudication === "merge" ? "ready" : "waiting", waiting_on: adjudication === "merge" ? null : "owner" }]);
  const wait = checksDone(fact) ? null : "ci";
  if (last === bounds.legs.opened || last === bounds.legs.backTo || replacementAtReviewed) {
    if (bounds.gate) {
      if (input.gate === "unreachable") {
        return { ...at(last, path, [{ leg: "run-tests", state: "waiting", waiting_on: "owner" }]), decisions: [unreachableDecision(input.unreachable, input.url ?? fact.url ?? null)] };
      }
      if (input.gate === "open") return at(last, path, [{ leg: "run-tests", state: "ready", waiting_on: null }]);
      if (input.gate === "red") return at(last, path, [{ leg: bounds.back, state: "ready", waiting_on: null }]);
      if (input.gate === "ci") return at(last, path, [{ leg: "review", state: "waiting", waiting_on: "ci" }]);
      if (reReview && spent) return at(last, path, [{ leg: "review-resolution", state: wait ? "waiting" : "ready", waiting_on: wait }]);
      if (fixed && spent && bounds.adjudicates) return question();
    }
    return at(last, path, [{ leg: "review", state: wait ? "waiting" : "ready", waiting_on: wait }]);
  }
  if (approved) return at("reviewed", path, [{ leg: "merge", state: "ready", waiting_on: null }]);
  if (spent) {
    if (!bounds.adjudicates) return at("reviewed", path, [{ leg: "merge", state: "waiting", waiting_on: "owner" }]);
    if (!bounds.gate) return at("reviewed", path, [{ leg: "adjudicate", state: "ready", waiting_on: null }]);
    return question();
  }
  if (pending) return at("reviewed", path, [{ leg: bounds.back, state: "waiting", waiting_on: "owner" }]);
  return at("reviewed", path, [{ leg: bounds.back, state: "ready", waiting_on: null }]);
}
function isReplacementAtReviewed(station, reviews) {
  return station === "reviewed" && reviews.current.length === 0 && reviews.historical.length > 0;
}
function branchMatches(pattern, branch) {
  const p = pattern.toLowerCase();
  const b = branch.toLowerCase();
  let i = 0;
  let j = 0;
  let star = -1;
  let mark = 0;
  while (i < b.length) {
    if (j < p.length && (p[j] === b[i] || p[j] === "*")) {
      if (p[j] === "*") {
        star = j++;
        mark = i;
      } else {
        i++;
        j++;
      }
    } else if (star >= 0) {
      i = ++mark;
      j = star + 1;
    } else {
      return false;
    }
  }
  while (j < p.length && p[j] === "*") j++;
  return j === p.length;
}
var sameRepo = (a, b) => a.toLowerCase() === b.toLowerCase();
function prRefs(prs, home) {
  const out = [];
  for (const p of prs) {
    const text = String(p).trim();
    if (/^#?\d+$/.test(text)) out.push({ repository: home ?? null, number: text.replace(/^#/, "") });
    let url = text.replace(/[?#].*$/, "");
    for (let i = 0; i < 8 && url.startsWith("http"); i++) {
      const ref = parsePrUrl(url);
      if (ref) {
        out.push({ repository: ref.path, number: ref.number });
        break;
      }
      url = url.slice(0, url.lastIndexOf("/"));
    }
  }
  return out;
}
var refNames = (ref, f, home) => {
  if (ref.number !== String(f.number)) return false;
  const repo = f.repository ?? home ?? null;
  return ref.repository == null || repo == null || sameRepo(ref.repository, repo);
};
var matchPatterns = (branchPatterns) => (branchPatterns?.length ? branchPatterns : [DEFAULT_BRANCH_PATTERN]).map((p) => p.replace(/\{repository\}/g, "*"));
var readsRepo = (t, f, home) => {
  const repo = f.repository ?? home ?? null;
  return repo == null || home == null || sameRepo(repo, home) || (t.repos ?? []).some((r) => sameRepo(r, repo));
};
function ticketOwns(t, pr, patterns, repository2) {
  if (!readsRepo(t, pr, repository2)) return false;
  return prRefs(t.course?.prs ?? [], repository2).some((r) => refNames(r, pr, repository2)) || pr.sameRepository !== false && patterns.some((p) => branchMatches(p.replace(/\{ticket\}/g, t.id), pr.head));
}
function together(facts) {
  if (facts.length === 1) return facts[0];
  const open = facts.filter((f) => f.state === "open");
  const pushes = facts.flatMap((f) => f.pushes?.length ? f.pushes : [f.pushedAt]).sort((a, b) => a - b);
  return {
    number: Math.min(...facts.map((f) => f.number)),
    head: facts[0].head,
    repository: facts[0].repository,
    state: open.length ? "open" : "merged",
    pushedAt: Math.max(...pushes),
    pushes,
    checks: open.flatMap((f) => f.checks),
    reviews: facts.flatMap((f) => f.reviews)
  };
}
function stationsPr(ctx2) {
  const graph = ctx2.graph ?? {};
  const stations = {};
  const patterns = matchPatterns(ctx2.branchPatterns);
  const markers = [];
  const bounds = boundsOf(graph);
  const record = ctx2.baton?.legs ?? [];
  const stationQuestions = new Map((ctx2.baton?.station_questions ?? []).map((q) => [q.ticket, q]));
  const verdictByUrl = /* @__PURE__ */ new Map();
  if (bounds.gate) for (const f of ctx2.facts) for (const v of f.reviews) {
    if (v.url && verdictOf(v) != null) verdictByUrl.set(v.url, v);
  }
  const done = ctx2.done ?? ctx2.closed;
  const delivers = graph.legs?.[CONFIRM_LEG]?.kind === "person";
  const prefixes = /* @__PURE__ */ new Map();
  for (const t of ctx2.tickets) {
    if (ctx2.closed.has(t.id)) continue;
    const mine = ctx2.facts.filter((f) => f.state !== "closed" && ticketOwns(t, f, patterns, ctx2.repository));
    const recorded = ctx2.baton?.outside?.positions[t.id];
    const question = stationQuestions.get(t.id);
    let questionPlacement;
    if (bounds.gate && recorded?.station === "reviewed" && recorded.path?.at(-1)?.leg === "review" && question) {
      const round = recorded.path.filter((step) => isReviewRound(step.leg)).length;
      const decision = reviewQuestionDecision(round, question.value, question.evidence.split("#")[0]);
      const answer = ctx2.baton?.answers?.find((a) => a.ticket === t.id && a.decision === decision.id);
      questionPlacement = reviewQuestionPlacement(recorded.path, decision, answer?.answer, mine.some((f) => f.state === "open"));
      if (!mine.length) {
        stations[t.id] = questionPlacement;
        continue;
      }
    }
    const ran = delivers ? deliveredRuns(record, t.id) : { count: 0, pending: false };
    if (!mine.length && ran.pending) {
      stations[t.id] = at(DELIVERED_STATION, [...deliveredLoops(ran.count - 1), { leg: "implement", reached: DELIVERED_STATION }], [{ leg: CONFIRM_LEG, state: "ready", waiting_on: null }]);
      continue;
    }
    if (!mine.length) {
      const waiting = t.depends_at ? [] : t.depends_on.filter((d) => !done.has(d));
      const ready = waiting.length === 0 && t.blocked_by.length === 0;
      const waitingOn = waiting.length ? "dependencies" : t.blocked_by.length ? "children" : null;
      stations[t.id] = {
        station: "filed",
        path: deliveredLoops(ran.count),
        next_leg: "implement",
        next_source: "course",
        handoff_url: null,
        next: [{ leg: "implement", state: ready ? "ready" : "waiting", waiting_on: waitingOn }],
        bars: {}
      };
      continue;
    }
    if (ran.count > 0) prefixes.set(t.id, deliveredLoops(ran.count));
    if (!bounds.gate) {
      stations[t.id] = placeOf(together(mine), graph, bounds);
      continue;
    }
    const counted = new Map(mine.map((f) => [f, f.commits ? verifiedMarkers(f.commits, t.id, record) : []]));
    const fixes = record.filter((r) => r.ticket === t.id && r.leg === "fix" && r.reached === "fixed");
    const fixed = new Set(fixes.map((r) => r.evidence));
    const preparations = new Map(mine.map((f) => [f, unchangedPreparations(f.commits ?? [], counted.get(f), fixed)]));
    const mineAnswers = (ctx2.baton?.answers ?? []).filter((a) => a.ticket === t.id);
    const answers = new Map(mineAnswers.map((a) => [a.decision, a.answer]));
    const roundAnswers = mineAnswers.flatMap((a) => {
      const m = /^review-rounds-(\d+)$/.exec(a.decision);
      if (!m || !bounds.adjudicates || Number(m[1]) < bounds.rounds || typeof a.answered_at !== "number" || a.answer !== "round" && a.answer !== "merge" && a.answer !== "owner") return [];
      return [{ at: a.answered_at, rounds: Number(m[1]), answer: a.answer }];
    });
    const fact = together(mine);
    const activeReviewRefs = new Set(fact.reviews.map((v) => v.url));
    const reviews = recordedReviews(record, t, ctx2.repository, verdictByUrl, activeReviewRefs);
    const rounds = reviews.historical.length + reviews.current.length;
    const grant = roundAnswers.find((a) => a.answer === "round" && a.rounds === rounds);
    const reviewFixes = fixes.flatMap((f) => f.from === "reviewed" && f.finished_at != null ? [f.finished_at] : []);
    const grantFix = grant && fixes.find((f) => f.from === "reviewed" && f.finished_at != null && f.finished_at >= grant.at);
    const fixesByQuestion = reviews.current.map((v, index) => {
      const question2 = v.url ? reviews.questions.get(v.url) : void 0;
      if (!question2) return void 0;
      const round = index === reviews.current.length - 1 && recorded?.station === "fixed" && recorded.path ? recorded.path.filter((step) => isReviewRound(step.leg)).length : reviews.historical.length + index + 1;
      const decision = reviewQuestionDecision(round, question2, null);
      const answeredAt = mineAnswers.find((a) => a.decision === decision.id && decision.options?.some((o) => o.id === a.answer))?.answered_at;
      const reviewIndex = record.findIndex((r) => r.evidence === v.url && r.ticket === t.id && r.leg === "review");
      return answeredAt == null ? void 0 : record.slice(0, reviewIndex).findLast((f) => f.ticket === t.id && f.leg === "fix" && f.reached === "fixed" && f.from === "reviewed" && f.finished_at != null && f.finished_at >= answeredAt);
    });
    const questionFix = fixesByQuestion.at(-1);
    const questionFixes = fixesByQuestion.flatMap((f) => f?.finished_at == null ? [] : [f.finished_at]);
    const retestFix = questionFix ?? grantFix;
    const postFixGates = retestFix?.finished_at != null ? new Set(record.slice(0, record.indexOf(retestFix)).filter((r) => r.ticket === t.id && r.leg === "run-tests").map((r) => r.evidence)) : null;
    const commits = mine.flatMap((f) => commitEvents(f, counted.get(f), roundAnswers, preparations.get(f)));
    for (const ev of commits) {
      if (ev.kind === "tests" && retestFix?.finished_at != null && postFixGates?.has(ev.m.sha)) ev.t = Math.max(ev.t, retestFix.finished_at);
    }
    const open = mine.filter((f) => f.state === "open");
    const isHome = (f) => f.repository == null || ctx2.repository == null || sameRepo(f.repository, ctx2.repository);
    const home = open.filter(isHome);
    const conflicts = new Set(home.flatMap((f) => counted.get(f).filter((m) => m.mergeConflict).map((m) => m.sha)));
    const lastReviewOrConflict = record.find((r) => r.ticket === t.id && (reviews.legs.has(r.evidence) || conflicts.has(r.evidence)));
    const pendingConflictReview = lastReviewOrConflict != null && conflicts.has(lastReviewOrConflict.evidence);
    const unreachable = home.length <= 1 ? [] : open.map((f) => `${f.repository ?? ctx2.repository ?? "the home repository"}#${f.number}`);
    const homeGate = home.length === 0 ? "green" : home[0].commits ? gateOfBranch(
      home[0].commits,
      counted.get(home[0]),
      ctx2.defaultHead,
      preparations.get(home[0]),
      (m) => !postFixGates || m.tests === "red" || postFixGates.has(m.sha)
    ) : "open";
    const siblings = open.filter((f) => !isHome(f));
    const ci = siblingCiOf(siblings);
    const hasDraft = open.some((f) => f.draft);
    const gate = answers.get(UNREACHABLE) === "skip" ? "green" : unreachable.length ? "unreachable" : homeGate === "red" || ci === "red" ? "red" : homeGate === "open" ? "open" : ci === "running" ? "ci" : hasDraft ? "open" : "green";
    const withChanges = open.filter((f) => f.reviews.some((r) => verdictOf(r) === "changes"));
    const url = (withChanges.at(-1) ?? open[0] ?? mine[0]).url ?? null;
    const journal = record.filter((r) => r.ticket === t.id);
    const position = graph.legs?.reconcile && recorded?.path && ["pr-open", "reviewed", "fixed", "adjudicated"].includes(recorded.station) ? { station: recorded.station, path: recorded.path } : void 0;
    const input = {
      gate,
      commits,
      answers,
      roundAnswers,
      url,
      unreachable,
      reviewFixes,
      reviews,
      position,
      questionFix,
      questionFixes,
      pendingConflictReview
    };
    const fixedPlacement = position?.station !== "fixed" || fact.state !== "open" || pendingConflictReview ? void 0 : open.length === 1 && home.length === 1 && home[0].sameRepository !== false ? noPushPlacement(position.path, home[0], counted.get(home[0]), journal, input, bounds) : gate !== "red" && home.length === 1 && position.path.at(-1)?.leg === "fix" && journal[0]?.leg === "fix" && fixStart(journal[0]) ? at("fixed", position.path, [{ leg: "run-tests", state: "ready", waiting_on: null }]) : void 0;
    const placed = (fact.state === "open" ? questionPlacement : void 0) ?? fixedPlacement ?? placeOf(fact, graph, bounds, false, input);
    const queued = position && recorded?.next_leg;
    if (!questionPlacement && queued && placed.station === position.station && placed.next_leg && placed.next_leg !== queued && (position.station === "fixed" || isReplacementAtReviewed(position.station, reviews) || position.station === "pr-open" && hasDraft && (gate === "open" || gate === "red") || queued === "merge" && (placed.next_leg === "run-tests" || placed.next_leg === bounds.back) || queued === "adjudicate" || placed.next_leg === "adjudicate")) {
      placed.next.push({ leg: queued, state: "waiting", waiting_on: "exhausted" });
    }
    stations[t.id] = placed;
    for (const m of [...counted.values()].flat()) markers.push({ ticket: t.id, leg: m.leg ?? "run-tests", ref: m.sha, claim_nonce: m.claim });
  }
  for (const [id, loops] of prefixes) stations[id] = { ...stations[id], path: [...loops, ...stations[id].path] };
  return { stations, markers, course_data: {} };
}
var DELIVERED_STATION = "delivered";
var CONFIRM_LEG = "confirm";
function deliveredRuns(record, ticket) {
  const runs = record.filter((r) => r.ticket === ticket && r.leg === "implement");
  return { count: runs.filter((r) => r.reached === DELIVERED_STATION).length, pending: runs[0]?.reached === DELIVERED_STATION };
}
var deliveredLoops = (n) => Array.from({ length: Math.max(0, n) }, () => [{ leg: "implement", reached: DELIVERED_STATION }, { leg: CONFIRM_LEG, reached: "filed" }]).flat();
function stationsSpec(ctx2) {
  const graph = ctx2.graph ?? {};
  const stations = {};
  const patterns = matchPatterns(ctx2.branchPatterns);
  const done = ctx2.done ?? ctx2.closed;
  const bounds = {
    legs: SPEC_LEGS,
    back: SPEC_LEGS.back,
    rounds: graph.legs?.review?.max_runs ?? CREATE_SPEC_COURSE.legs.review.max_runs,
    adjudicates: graph.legs?.adjudicate != null,
    gate: false
  };
  const marks = specMarkersOf(ctx2.tickets);
  for (const t of ctx2.tickets) {
    if (ctx2.closed.has(t.id)) continue;
    const mine = ctx2.facts.filter((f) => f.state !== "closed" && ticketOwns(t, f, patterns, ctx2.repository));
    if (!mine.length) {
      const waiting = t.depends_at ? [] : t.depends_on.filter((d) => !done.has(d));
      const blocked = waiting.length ? "dependencies" : t.blocked_by.length ? "children" : null;
      const wait = blocked ?? (marks.conversed.has(t.id) ? "owner" : null);
      stations[t.id] = at("requested", [], [{ leg: "converse", state: wait ? "waiting" : "ready", waiting_on: wait }]);
      continue;
    }
    const fact = together(mine);
    const path = timelineOf(fact, bounds.legs);
    const pending = (marks.addressed.get(t.id) ?? 0) > backRunsOf(path, bounds.legs);
    stations[t.id] = placeOf(fact, graph, bounds, pending);
  }
  return noMarkers(stations);
}
function stationsReviewPr(ctx2) {
  const rounds = ctx2.graph?.legs?.review?.max_runs ?? 3;
  const done = ctx2.done ?? ctx2.closed;
  const stations = {};
  for (const t of ctx2.tickets) {
    if (ctx2.closed.has(t.id)) continue;
    const refs = prRefs(t.course?.prs ?? [], ctx2.repository);
    const fact = ctx2.facts.find((f) => readsRepo(t, f, ctx2.repository) && refs.some((r) => refNames(r, f, ctx2.repository)));
    if (!fact) {
      stations[t.id] = at("requested", [], [{ leg: "review", state: "waiting", waiting_on: "pr" }]);
      continue;
    }
    const verdicts = verdictsOf(fact);
    const path = verdicts.map((v) => ({ leg: "review", reached: verdictOf(v) === "approve" ? "approved" : "changes-requested" }));
    const station = path.at(-1)?.reached ?? "requested";
    if (station === "approved") {
      stations[t.id] = at("approved", path, []);
      continue;
    }
    const lastVerdict = verdicts.at(-1)?.submittedAt ?? Number.NEGATIVE_INFINITY;
    if (fact.reviews.some((r) => r.submittedAt > lastVerdict && markerOf2(r, CONCLUDED))) {
      stations[t.id] = at("concluded", [...path, { leg: "conclude", reached: "concluded" }], []);
      continue;
    }
    if (fact.state !== "open" || path.length >= rounds) {
      stations[t.id] = at(station, path, [
        { leg: "conclude", state: "ready", waiting_on: null },
        ...ctx2.graph?.legs?.reconcile ? [{ leg: "review", state: "waiting", waiting_on: "exhausted" }] : []
      ]);
      continue;
    }
    const pushes = fact.pushes?.length ? fact.pushes : [fact.pushedAt];
    const before = path.length ? null : !t.depends_at && t.depends_on.some((d) => !done.has(d)) ? "dependencies" : t.blocked_by.length ? "children" : null;
    const wait = before ?? (station === "changes-requested" && !pushes.some((p) => p > lastVerdict) ? "author" : checksDone(fact) ? null : "ci");
    stations[t.id] = at(station, path, [
      { leg: "review", state: wait ? "waiting" : "ready", waiting_on: wait },
      { leg: "conclude", state: "ready", waiting_on: null }
    ]);
  }
  return { stations, markers: [], course_data: {} };
}

// src/defaults/output-evidence.ts
var MAX = 256 * 1024;

// src/shared/mask.mjs
var KEY_HOLD = 16 * 1024;

// src/defaults/forges/rest.ts
var sha2 = (v) => typeof v === "string" && /^[a-f0-9]{40}$/.test(v);
var prNumber = (v) => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 999999999;
var immutableId = (id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0;
var sameRepository = (head, base) => immutableId(head) && head === base;
function field(v, ...keys) {
  let at2 = v;
  for (const key of keys) {
    if (typeof at2 !== "object" || at2 === null) return void 0;
    at2 = at2[key];
  }
  return at2;
}
function openRef(number3, branch, oid) {
  if (!prNumber(number3) || typeof branch !== "string" || !branch || branch.length > 1024 || !sha2(oid)) throw new Error("malformed PR head");
  return { number: number3, headRefName: branch, headRefOid: oid };
}

// src/shared/githubSyncQueries.mjs
var PR_DETAIL = Object.freeze({
  name: "BatonPrDetail",
  id: "20c84bf24a559b8f81bb779837b5e0de94420e33e7476ac2a47a85b0b167be42",
  variables: Object.freeze({ owner: "owner", name: "name", n0: "number", i0: "boolean", n1: "number", i1: "boolean", n2: "number", i2: "boolean", n3: "number", i3: "boolean", n4: "number", i4: "boolean", n5: "number", i5: "boolean", n6: "number", i6: "boolean", n7: "number", i7: "boolean", n8: "number", i8: "boolean", n9: "number", i9: "boolean", n10: "number", i10: "boolean", n11: "number", i11: "boolean", n12: "number", i12: "boolean", n13: "number", i13: "boolean", n14: "number", i14: "boolean", n15: "number", i15: "boolean", n16: "number", i16: "boolean", n17: "number", i17: "boolean", n18: "number", i18: "boolean", n19: "number", i19: "boolean", n20: "number", i20: "boolean", n21: "number", i21: "boolean", n22: "number", i22: "boolean", n23: "number", i23: "boolean", n24: "number", i24: "boolean" }),
  document: `query BatonPrDetail($owner: String!, $name: String!, $n0: Int!, $i0: Boolean!, $n1: Int!, $i1: Boolean!, $n2: Int!, $i2: Boolean!, $n3: Int!, $i3: Boolean!, $n4: Int!, $i4: Boolean!, $n5: Int!, $i5: Boolean!, $n6: Int!, $i6: Boolean!, $n7: Int!, $i7: Boolean!, $n8: Int!, $i8: Boolean!, $n9: Int!, $i9: Boolean!, $n10: Int!, $i10: Boolean!, $n11: Int!, $i11: Boolean!, $n12: Int!, $i12: Boolean!, $n13: Int!, $i13: Boolean!, $n14: Int!, $i14: Boolean!, $n15: Int!, $i15: Boolean!, $n16: Int!, $i16: Boolean!, $n17: Int!, $i17: Boolean!, $n18: Int!, $i18: Boolean!, $n19: Int!, $i19: Boolean!, $n20: Int!, $i20: Boolean!, $n21: Int!, $i21: Boolean!, $n22: Int!, $i22: Boolean!, $n23: Int!, $i23: Boolean!, $n24: Int!, $i24: Boolean!) {
  repository(owner: $owner, name: $name) {
    p0: pullRequest(number: $n0) @include(if: $i0) { ...BatonPr }
    p1: pullRequest(number: $n1) @include(if: $i1) { ...BatonPr }
    p2: pullRequest(number: $n2) @include(if: $i2) { ...BatonPr }
    p3: pullRequest(number: $n3) @include(if: $i3) { ...BatonPr }
    p4: pullRequest(number: $n4) @include(if: $i4) { ...BatonPr }
    p5: pullRequest(number: $n5) @include(if: $i5) { ...BatonPr }
    p6: pullRequest(number: $n6) @include(if: $i6) { ...BatonPr }
    p7: pullRequest(number: $n7) @include(if: $i7) { ...BatonPr }
    p8: pullRequest(number: $n8) @include(if: $i8) { ...BatonPr }
    p9: pullRequest(number: $n9) @include(if: $i9) { ...BatonPr }
    p10: pullRequest(number: $n10) @include(if: $i10) { ...BatonPr }
    p11: pullRequest(number: $n11) @include(if: $i11) { ...BatonPr }
    p12: pullRequest(number: $n12) @include(if: $i12) { ...BatonPr }
    p13: pullRequest(number: $n13) @include(if: $i13) { ...BatonPr }
    p14: pullRequest(number: $n14) @include(if: $i14) { ...BatonPr }
    p15: pullRequest(number: $n15) @include(if: $i15) { ...BatonPr }
    p16: pullRequest(number: $n16) @include(if: $i16) { ...BatonPr }
    p17: pullRequest(number: $n17) @include(if: $i17) { ...BatonPr }
    p18: pullRequest(number: $n18) @include(if: $i18) { ...BatonPr }
    p19: pullRequest(number: $n19) @include(if: $i19) { ...BatonPr }
    p20: pullRequest(number: $n20) @include(if: $i20) { ...BatonPr }
    p21: pullRequest(number: $n21) @include(if: $i21) { ...BatonPr }
    p22: pullRequest(number: $n22) @include(if: $i22) { ...BatonPr }
    p23: pullRequest(number: $n23) @include(if: $i23) { ...BatonPr }
    p24: pullRequest(number: $n24) @include(if: $i24) { ...BatonPr }
  }
}
fragment BatonPr on PullRequest {
  head: commits(last: 1) { nodes { commit { oid checkSuites(first: 10) { pageInfo { hasNextPage } nodes { checkRuns(first: 100, filterBy: { checkType: LATEST }) { pageInfo { hasNextPage } nodes { status conclusion } } } } } } }
  commits(first: 100) { pageInfo { hasNextPage } nodes { commit { oid committedDate message tree { oid } parents(first: 1) { nodes { oid tree { oid } } } } } }
  reviews(first: 100) { pageInfo { hasNextPage } nodes { author { ...BatonActor } authorAssociation state submittedAt url commit { oid } } }
  comments(first: 100) { ...BatonComments }
}
fragment BatonActor on Actor { __typename login ... on User { databaseId } ... on Bot { databaseId } ... on Organization { databaseId } ... on Mannequin { databaseId } }
fragment BatonComments on IssueCommentConnection { pageInfo { hasNextPage endCursor } nodes { author { ...BatonActor } authorAssociation body createdAt updatedAt url } }
`
});
var PR_COMMENTS = Object.freeze({
  name: "BatonPrComments",
  id: "3700b51cdac4b00cc28ea2d9262fddfd9f93ec53d507e895feb1314aa082203f",
  variables: Object.freeze({ owner: "owner", name: "name", number: "number", after: "cursor" }),
  document: `query BatonPrComments($owner: String!, $name: String!, $number: Int!, $after: String!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { comments(first: 100, after: $after) { ...BatonComments } } }
}
fragment BatonActor on Actor { __typename login ... on User { databaseId } ... on Bot { databaseId } ... on Organization { databaseId } ... on Mannequin { databaseId } }
fragment BatonComments on IssueCommentConnection { pageInfo { hasNextPage endCursor } nodes { author { ...BatonActor } authorAssociation body createdAt updatedAt url } }
`
});
var GITHUB_SYNC_QUERIES = Object.freeze([PR_DETAIL, PR_COMMENTS]);

// src/defaults/forges/index.ts
function githubEvidence(url) {
  const m = /^\/([^/]+)\/([^/]+)\/(pull|issues|commit)\/([^/]+)\/?$/.exec(url.pathname);
  if (!m) return null;
  const [, owner, name, kind, id] = m;
  const at2 = (api) => ({ repo: `${owner}/${name}`, api: `/repos/${owner}/${name}${api}` });
  const hash = url.hash.slice(1);
  if (kind === "commit") return /^[0-9a-f]{7,40}$/.test(id) ? at2(`/commits/${id}`) : null;
  if (!/^\d+$/.test(id)) return null;
  let f;
  if (f = /^issuecomment-(\d+)$/.exec(hash)) return at2(`/issues/comments/${f[1]}`);
  if (kind === "issues") return hash === "" ? at2(`/issues/${id}`) : null;
  if (f = /^pullrequestreview-(\d+)$/.exec(hash)) return at2(`/pulls/${id}/reviews/${f[1]}`);
  if (f = /^discussion_r(\d+)$/.exec(hash)) return at2(`/pulls/comments/${f[1]}`);
  return hash === "" ? at2(`/pulls/${id}`) : null;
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
    attest: { commit: (path, sha3) => `/repos/${path}/commits/${sha3}`, evidence: githubEvidence, witness: (path, sha3) => `/repos/${path}/commits/${sha3}/comments` },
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

// src/client/git-env.mjs
var GIT_NONINTERACTIVE_ENV = {
  GIT_TERMINAL_PROMPT: "0",
  GIT_ASKPASS: "",
  SSH_ASKPASS: "",
  GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o ConnectTimeout=20"
};

// src/defaults/git.mjs
var { GIT_SSH_COMMAND: defaultSsh, ...noPrompts } = GIT_NONINTERACTIVE_ENV;

// src/defaults/ticket-state.ts
function machineOf(fm) {
  if (fm == null) return {};
  const out = {};
  if (typeof fm.station === "string") out.station = fm.station;
  if (typeof fm.next_leg === "string") out.next_leg = fm.next_leg;
  else if (fm.next_leg === null) out.next_leg = null;
  if (typeof fm.claim === "string") out.claim = fm.claim;
  return out;
}
var closesOf = (t) => {
  const c = t.course ?? {};
  return Array.isArray(c.closes) ? c.closes.filter((x) => x != null && typeof x.leg === "string" && typeof x.reached === "string") : [];
};
var tosOf = (to) => Array.isArray(to) ? to : [to];
function legsOut(graph, station, runs) {
  return Object.entries(graph.legs).filter(([id, l]) => l.from.includes(station) && (l.max_runs == null || (runs.get(id) ?? 0) < l.max_runs)).map(([id]) => id);
}
function stationsTickets(ctx2) {
  const done = ctx2.done ?? ctx2.closed;
  const stations = {};
  for (const t of ctx2.tickets) {
    if (ctx2.closed.has(t.id)) continue;
    let station = null;
    let queued = null;
    const path = [];
    const runs = /* @__PURE__ */ new Map();
    const closes = closesOf(t);
    const fm = machineOf(t.course ?? {});
    if (closes.length === 0) {
      const stations2 = /* @__PURE__ */ new Set([ctx2.graph.start, ...ctx2.graph.end, ...Object.values(ctx2.graph.legs).flatMap((l) => [...l.from, ...tosOf(l.to)])]);
      if (typeof fm.station === "string" && fm.claim != null && stations2.has(fm.station)) station = fm.station;
      queued = fm.next_leg ?? null;
    }
    for (const m of closes) {
      const leg = Object.hasOwn(ctx2.graph.legs, m.leg) ? ctx2.graph.legs[m.leg] : void 0;
      if (station == null) {
        station = ctx2.graph.start;
      }
      if (leg == null || !leg.from.includes(station) || !tosOf(leg.to).includes(m.reached)) continue;
      if (leg.max_runs != null && (runs.get(m.leg) ?? 0) >= leg.max_runs) continue;
      runs.set(m.leg, (runs.get(m.leg) ?? 0) + 1);
      path.push({ leg: m.leg, reached: m.reached });
      station = m.reached;
      queued = m.next ?? null;
    }
    if (station == null) station = ctx2.graph.start;
    const atEnd = ctx2.graph.end.includes(station);
    const out = atEnd ? [] : legsOut(ctx2.graph, station, runs);
    const fromMarker = queued != null && out.includes(queued);
    const nextLeg = atEnd ? null : fromMarker ? queued : out[0] ?? null;
    const waitOf = (leg) => {
      if (path.length === 0 && leg === ctx2.graph.start_leg) {
        if (t.depends_on.some((d) => !done.has(d))) return "dependencies";
        if (t.blocked_by.length) return "children";
      }
      return ctx2.waits?.(t, leg) ?? null;
    };
    stations[t.id] = {
      station,
      path,
      next_leg: nextLeg,
      next_source: "course",
      handoff_url: null,
      next: out.map((leg) => {
        const w = waitOf(leg);
        return { leg, state: w ? "waiting" : "ready", waiting_on: w };
      }),
      bars: {}
    };
  }
  return { stations, markers: [], course_data: {} };
}

// src/defaults/courses.ts
var BUG_REPORT_COURSE = {
  start: "reported",
  start_leg: "trace",
  end: ["closed"],
  stations: {
    reported: { label: "Reported" },
    traced: { label: "Cause found" },
    explained: { label: "Origin traced" },
    "new-cause": { label: "Not a duplicate" },
    duplicate: { label: "Duplicate of an open ticket" },
    ticketed: { label: "Fix ticket filed" },
    folded: { label: "Folded into the existing ticket" },
    closed: { label: "Prevention weighed" }
  },
  legs: {
    trace: { from: ["reported"], to: "traced", label: "Trace the symptom to a cause" },
    origin: { from: ["traced"], to: "explained", label: "Trace the cause to its origin" },
    dedupe: { from: ["explained"], to: ["new-cause", "duplicate"], label: "Dedupe by cause" },
    file: { from: ["new-cause"], to: "ticketed", label: "File the fix ticket" },
    fold: { from: ["duplicate"], to: "folded", label: "Fold into the existing ticket" },
    prevent: { from: ["ticketed", "folded"], to: "closed", label: "Weigh prevention" }
  }
};
var DRAFT_TICKET_COURSE = {
  start: "requested",
  start_leg: "research",
  end: ["filed"],
  stations: { requested: { label: "Requested" }, researched: { label: "Researched" }, drafted: { label: "Drafted" }, filed: { label: "Filed" } },
  legs: {
    research: { from: ["requested"], to: "researched", label: "Read the code and the sources" },
    draft: { from: ["researched"], to: "drafted", label: "Write the ticket" },
    check: { from: ["drafted"], to: "filed", label: "Check it, split it, file it" }
  }
};
var SPEC_TO_TICKETS_COURSE = {
  start: "reading",
  start_leg: "decompose",
  end: ["filed"],
  // B-98: entered by `baton request "<one sentence naming the spec>"`, like create-spec and build-app.
  starts_from: "request",
  stations: {
    reading: { label: "Reading the spec" },
    drafted: { label: "Child tickets drafted" },
    checked: { label: "Set checked against the spec" },
    filed: { label: "Children filed" }
  },
  legs: {
    decompose: { from: ["reading"], to: "drafted", label: "Draft one child ticket per spec section" },
    check: { from: ["drafted"], to: "checked", label: "Check the set against the spec" },
    file: { from: ["checked"], to: "filed", label: "File the children, close the request" }
  }
};
var DECISION_COURSE = {
  start: "raised",
  start_leg: "prepare",
  end: ["decided"],
  stations: { raised: { label: "Raised" }, asked: { label: "Waiting on the owner" }, decided: { label: "Answer carried out" } },
  legs: {
    prepare: { from: ["raised"], to: "asked", label: "Write the decision packet" },
    "carry-out": { from: ["asked"], to: "decided", label: "Carry the answer out" }
  }
};
var BUILD_APP_COURSE = {
  start: "requested",
  start_leg: "define",
  end: ["shipped"],
  // B-98: its request pattern, made a command's.
  starts_from: "request",
  stations: {
    requested: { label: "Requested" },
    defined: { label: "Product definition drafted" },
    designed: { label: "Interface designed" },
    architected: { label: "Architecture drafted" },
    planned: { label: "Plan drafted" },
    building: { label: "Tickets filed, being built" },
    shipped: { label: "Verified against the definition" }
  },
  legs: {
    define: { from: ["requested"], to: "defined", label: "Draft the product definition" },
    design: { from: ["defined"], to: "designed", label: "Design the interface and mock it up" },
    architect: { from: ["designed"], to: "architected", label: "Decide the architecture and operations" },
    plan: { from: ["architected"], to: "planned", label: "Plan the tickets" },
    file: { from: ["planned"], to: "building", label: "File the planned tickets" },
    verify: { from: ["building"], to: ["shipped", "building"], max_runs: 3, label: "Verify the build, file fixes" }
  }
};
var APPROVAL_STAGES = ["define", "design", "architect", "plan"];
var BUILD_APP_GATES = { design: "define", architect: "design", plan: "architect", file: "plan" };
var buildAppWaits = (t, leg) => {
  if (leg === "verify") return t.blocked_by.length ? "children" : null;
  const gate = BUILD_APP_GATES[leg];
  if (gate == null) return null;
  const a = t.course?.answer;
  const approved = typeof a === "string" ? APPROVAL_STAGES.indexOf(a.trim().toLowerCase()) : -1;
  return approved >= APPROVAL_STAGES.indexOf(gate) ? null : "owner";
};
var answered = (t) => {
  const a = t.course?.answer;
  return typeof a === "string" && a.trim() !== "" && a.trim().toLowerCase() !== "open";
};
var ticketStations = (waits) => (ctx2) => stationsTickets({ tickets: ctx2.tickets, closed: ctx2.closed, done: ctx2.done, graph: ctx2.graph, waits });
var VERDICT2 = { name: "verdict", values: ["approve", "changes"] };
var ADJUDICATE = { ask: { name: "adjudication", values: ["merge", "owner"] }, positions: {
  merge: { reached: "adjudicated", next: "merge" },
  owner: { reached: "adjudicated", next: "merge", suspend: true }
} };
var CREATE_PR = {
  id: "create-pr",
  // 6: B-429's inference needs. A runner without `executor.provides` is refused rule 4 by them, so
  // min_runner_version stays 3 (B-311's reconcile leg).
  version: 6,
  summary: "implement a ticket in a PR, gate every review round behind its tests, review it in up to three blind rounds, fix, hand the third round's blockers to the owner, merge",
  course: CREATE_PR_COURSE,
  reads: "prs",
  stations: (ctx2) => stationsPr({ tickets: ctx2.tickets, facts: ctx2.facts, closed: ctx2.closed, done: ctx2.done, branchPatterns: ctx2.branchPatterns, repository: ctx2.repository, graph: ctx2.graph, baton: ctx2.baton, defaultHead: ctx2.defaultHead }),
  legs: {
    // B-81: the stub verifies its PR on the forge (open, on a branch the patterns map to this
    // ticket, its head pushed) before returning pr-open — never the agent's exit code alone.
    // B-110: what follows implement is the gate, not the round — the claim's walk runs
    // run-tests before any review, green advancing and red routing back to a fix.
    // B-257: an agent that finds the ticket already on the default branch answers `delivered
    // <sha> <evidence>`; the stub checks the commit is there and returns `delivered`, where the
    // person leg `confirm` waits — no PR, no note branch, no failed attempt.
    implement: { position: { reached: "pr-open", next: "run-tests" }, verify: "pr", delivered: true },
    // B-110: the deterministic gate — no agent. The stub runs `npm run <test_script>` itself on
    // the PR branch's fetched head, bounded, and returns the station it ran from (the claim's,
    // pr-open or fixed): green advances to review, red routes to fix — never back to implement —
    // wherever the push came from, naming the failing script's last lines in the marker it
    // makes on the tested head and the close pushes.
    "run-tests": { tests: true },
    // The verdict decides what the review queues: merge for approve, fix for changes — until the
    // rounds run out (B-110: the run that reaches the file's `max_runs`, or one the owner granted
    // past it): then changes queue `adjudicate`, waiting on the owner, so the claim suspends
    // there rather than spend a fix the owner has not asked for (round 1, finding 6).
    review: { ask: { ...VERDICT2, values: [...VERDICT2.values, "owner"] }, positions: {
      approve: { reached: "reviewed", next: "merge" },
      owner: { reached: "reviewed", next: "fix", suspend: true },
      changes: { reached: "reviewed", next: "fix", atRun: {
        min: "review-limit",
        position: { reached: "reviewed", next: "adjudicate", suspend: true }
      } }
    } },
    "review-resolution": { ask: VERDICT2, positions: {
      approve: { reached: "reviewed", next: "merge" },
      changes: { reached: "reviewed", next: "adjudicate", suspend: true }
    } },
    // B-110: a fix's push re-opens the gate, so what follows fix is run-tests again — the next
    // round waits on a green head, never on the fix's own word for it.
    // B-231: from the gate's red (pr-open, fixed) a fix that pushed nothing is no fix — the stub
    // fails the leg rather than send the unchanged tree back to the gate, up to 30 times.
    fix: { position: { reached: "fixed", next: "run-tests" }, pushes: "after-red" },
    // B-110: the third round's blockers are the owner's — the leg waits on them (the sync posts
    // the `review-rounds-<n>` decision carrying their question) until they answer through Baton
    // (`baton owner resolve … merge|owner|round`). No agent reproduces anything, so no runner is
    // offered the leg: the position below is what a holder would report if one ever ran it by hand.
    adjudicate: ADJUDICATE,
    // R-BTN-131: the stub reads the forge before it reports `merged` — every PR of the ticket
    // merged, none open. On 2026-11-23 B-259's merge agent rightly refused PR #357 over red CI and
    // exited 0; the leg said `merged` and Baton ended the claim done with the PR open.
    merge: { position: { reached: "merged", next: null }, verify: "merged" },
    archive: { position: { reached: "archived", next: null }, archive: true },
    reconcile: { reconcile: true }
  },
  skill: "baton-create-pr"
};
var BUILT_INS = [
  CREATE_PR,
  {
    id: "review-pr",
    version: 2,
    summary: "review a PR someone else opened, in rounds, and conclude with a summary",
    course: REVIEW_PR_COURSE,
    reads: "prs",
    stations: (ctx2) => stationsReviewPr({ tickets: ctx2.tickets, facts: ctx2.facts, closed: ctx2.closed, done: ctx2.done, repository: ctx2.repository, graph: ctx2.graph }),
    legs: {
      // Changes: the next round waits on the author's push, so the claim suspends.
      review: { ask: VERDICT2, positions: {
        approve: { reached: "approved", next: null },
        changes: { reached: "changes-requested", next: "review", suspend: true }
      } },
      reconcile: { reconcile: true },
      conclude: { position: { reached: "concluded", next: null } }
    },
    skill: "baton-review-pr"
  },
  {
    id: "bug-report",
    summary: "trace a reported bug to its cause and origin, dedupe it by cause, file the fix ticket, weigh prevention",
    course: BUG_REPORT_COURSE,
    reads: "markers",
    stations: ticketStations(),
    legs: {
      trace: { position: { reached: "traced", next: "origin" } },
      origin: { position: { reached: "explained", next: "dedupe" } },
      dedupe: { ask: { name: "outcome", values: ["new-cause", "duplicate"] }, positions: {
        "new-cause": { reached: "new-cause", next: "file" },
        duplicate: { reached: "duplicate", next: "fold" }
      } },
      file: { position: { reached: "ticketed", next: "prevent" } },
      fold: { position: { reached: "folded", next: "prevent" } },
      prevent: { position: { reached: "closed", next: null } }
    },
    skill: "baton-bug-report"
  },
  {
    id: "draft-ticket",
    summary: "research, draft and file a ticket that prescribes its architecture, tests and requirements",
    course: DRAFT_TICKET_COURSE,
    reads: "markers",
    stations: ticketStations(),
    legs: {
      research: { position: { reached: "researched", next: "draft" } },
      draft: { position: { reached: "drafted", next: "check" } },
      check: { position: { reached: "filed", next: null } }
    },
    skill: "baton-draft-ticket"
  },
  {
    id: "decision",
    summary: "turn a question only the owner can settle into a one-letter packet, then carry the answer out",
    course: DECISION_COURSE,
    reads: "markers",
    // `carry-out` waits on the owner until the ticket's `answer:` is set.
    stations: ticketStations((t, leg) => leg === "carry-out" && !answered(t) ? "owner" : null),
    legs: {
      // The packet is written; carry-out waits on the owner's answer, so the claim suspends.
      prepare: { position: { suspend: true, reached: "asked", next: "carry-out" } },
      "carry-out": { position: { reached: "decided", next: null } }
    },
    skill: "baton-decision"
  },
  {
    id: "build-app",
    summary: "define a product, design it, decide its architecture and plan it with the owner, file the tickets, verify the build",
    course: BUILD_APP_COURSE,
    reads: "markers",
    stations: ticketStations(buildAppWaits),
    legs: {
      // Each drafted document waits on the owner's approval, so the claim suspends.
      define: { position: { suspend: true, reached: "defined", next: "design" } },
      design: { position: { suspend: true, reached: "designed", next: "architect" } },
      architect: { position: { suspend: true, reached: "architected", next: "plan" } },
      plan: { position: { suspend: true, reached: "planned", next: "file" } },
      // The filed tickets are children: verify waits on them.
      file: { position: { suspend: true, reached: "building", next: "verify" } },
      // `building`: fix tickets were filed, and the next verification waits on them.
      verify: { ask: { name: "outcome", values: ["shipped", "building"] }, positions: {
        shipped: { reached: "shipped", next: null },
        building: { reached: "building", next: "verify", suspend: true }
      } }
    },
    skill: "baton-build-app"
  },
  {
    id: "create-spec",
    version: 2,
    summary: "design a specification in conversation with the owner, review it adversarially, address blocking findings in conversation, merge",
    course: CREATE_SPEC_COURSE,
    reads: "prs",
    stations: (ctx2) => stationsSpec({ tickets: ctx2.tickets, facts: ctx2.facts, branchPatterns: ctx2.branchPatterns, closed: ctx2.closed, done: ctx2.done, repository: ctx2.repository, graph: ctx2.graph }),
    legs: {
      // The design conversation is the owner's session, which Baton neither runs nor waits for:
      // the leg writes its marker at `requested`, ends the claim, and the ticket waits there —
      // on the owner, the sync reading the marker — until the conversation's work lands as a PR.
      converse: { position: { suspend: true, reached: "requested", next: "converse" } },
      // The verdict decides what the review queues: merge for approve, address for changes (once
      // the address rounds run out the sync queues adjudicate instead, and a refused fix suspends).
      review: { ask: VERDICT2, positions: {
        approve: { reached: "reviewed", next: "merge" },
        changes: { reached: "reviewed", next: "address" }
      } },
      // The owner's second conversation: the findings are answered, suspended like `converse`.
      address: { position: { suspend: true, reached: "reviewed", next: "address" } },
      // `merge`: no open blocking finding reproduced; `owner`: one did, and the owner decides —
      // the claim suspends until they do.
      adjudicate: ADJUDICATE,
      merge: { position: { reached: "merged", next: null } },
      reconcile: { reconcile: true }
    },
    skill: "baton-create-spec"
  },
  {
    id: "spec-to-tickets",
    summary: "decompose a merged specification into child tickets, check the set against the spec, and file them",
    course: SPEC_TO_TICKETS_COURSE,
    reads: "markers",
    stations: ticketStations(),
    legs: {
      decompose: { position: { reached: "drafted", next: "check" } },
      check: { position: { reached: "checked", next: "file" } },
      file: { position: { reached: "filed", next: null } }
    },
    skill: "baton-spec-to-tickets"
  }
];
var REPLACED = { pr: "create-pr" };
function builtIn(id) {
  const name = REPLACED[id] ?? id;
  return BUILT_INS.find((b) => b.id === name);
}
var DEFAULT_COURSE = CREATE_PR.id;

// baton-default-entry.ts
var baton_default_entry_default = {
  // The same signature the sync calls a repository's own function with: edit freely. ctx carries
  // the course's tickets, the PR facts, the closing markers and the course file. Returns
  // {stations, markers, course_data} (R-BTN-74).
  async stations(ctx2) {
    return builtIn("spec-to-tickets").stations(ctx2);
  }
};
export {
  baton_default_entry_default as default
};
