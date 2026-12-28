// githubSyncQueries.mjs — B-517: every GraphQL document the sync sends to GitHub, and nothing else.
//
// The sync reads its owned PRs' detail (head checks, commits, reviews, comments) with these fixed
// documents, 25 PRs a request, where REST takes five or six requests a PR (B-269 cut GraphQL; the
// owner narrowed that ruling for the sync's own reads on 2026-12-06). Every other read stays REST.
//
// Each document is a literal string, never built at runtime, with a stable id: the SHA-256 of its
// UTF-8 text, hex. A forge gate in front of a pulled sync (BATON_SPEC §12.8) admits a POST to
// `/graphql` only when its `query` hashes to one of these ids and its variables pass
// `checkVariables`; consumers vendor this source by hash (R-BTN-37), so the gate and the sync
// agree on the list. No document is a mutation. A test (test/unit/github-sync-queries.test.ts)
// recomputes every id.
//
// The detail document has 25 fixed slots: slot k reads PR `$nk` when `$ik` is true and is
// skipped otherwise, so one text serves a batch of any size from 1 to 25. An unused slot repeats
// a used number and is skipped (`@include(if: false)`), so GitHub reads nothing for it.

/** The most PRs one detail request reads. */
export const GITHUB_SYNC_BATCH = 25;

/** The bounds a variable's value must meet, by kind. `owner` is a GitHub login, `name` a
 *  repository name, `number` a PR number (GraphQL's Int), `cursor` an opaque page cursor. */
export const VARIABLE_BOUNDS = {
  owner: /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/,
  name: /^[A-Za-z0-9._-]{1,100}$/,
  cursor: /^[A-Za-z0-9+/=_-]{1,200}$/,
};

/** One PR page's detail: slots p0..p24. */
export const PR_DETAIL = Object.freeze({
  name: 'BatonPrDetail',
  id: '3a6031253912f4f075efa317a7eee8ca6481b199d4f353c0354e7d4196e513bc',
  variables: Object.freeze({ owner: 'owner', name: 'name', n0: 'number', i0: 'boolean', n1: 'number', i1: 'boolean', n2: 'number', i2: 'boolean', n3: 'number', i3: 'boolean', n4: 'number', i4: 'boolean', n5: 'number', i5: 'boolean', n6: 'number', i6: 'boolean', n7: 'number', i7: 'boolean', n8: 'number', i8: 'boolean', n9: 'number', i9: 'boolean', n10: 'number', i10: 'boolean', n11: 'number', i11: 'boolean', n12: 'number', i12: 'boolean', n13: 'number', i13: 'boolean', n14: 'number', i14: 'boolean', n15: 'number', i15: 'boolean', n16: 'number', i16: 'boolean', n17: 'number', i17: 'boolean', n18: 'number', i18: 'boolean', n19: 'number', i19: 'boolean', n20: 'number', i20: 'boolean', n21: 'number', i21: 'boolean', n22: 'number', i22: 'boolean', n23: 'number', i23: 'boolean', n24: 'number', i24: 'boolean' }),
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
  mergeable
  head: commits(last: 1) { nodes { commit { oid checkSuites(first: 10) { pageInfo { hasNextPage } nodes { checkRuns(first: 100, filterBy: { checkType: LATEST }) { pageInfo { hasNextPage } nodes { status conclusion } } } } } } }
  commits(first: 100) { pageInfo { hasNextPage } nodes { commit { oid committedDate message tree { oid } parents(first: 1) { nodes { oid tree { oid } } } } } }
  reviews(first: 100) { pageInfo { hasNextPage } nodes { author { ...BatonActor } authorAssociation state submittedAt url commit { oid } } }
  comments(first: 100) { ...BatonComments }
}
fragment BatonActor on Actor { __typename login ... on User { databaseId } ... on Bot { databaseId } ... on Organization { databaseId } ... on Mannequin { databaseId } }
fragment BatonComments on IssueCommentConnection { pageInfo { hasNextPage endCursor } nodes { author { ...BatonActor } authorAssociation body createdAt updatedAt url } }
`,
});

/** One PR's comments after the first page. */
export const PR_COMMENTS = Object.freeze({
  name: 'BatonPrComments',
  id: '3700b51cdac4b00cc28ea2d9262fddfd9f93ec53d507e895feb1314aa082203f',
  variables: Object.freeze({ owner: 'owner', name: 'name', number: 'number', after: 'cursor' }),
  document: `query BatonPrComments($owner: String!, $name: String!, $number: Int!, $after: String!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { comments(first: 100, after: $after) { ...BatonComments } } }
}
fragment BatonActor on Actor { __typename login ... on User { databaseId } ... on Bot { databaseId } ... on Organization { databaseId } ... on Mannequin { databaseId } }
fragment BatonComments on IssueCommentConnection { pageInfo { hasNextPage endCursor } nodes { author { ...BatonActor } authorAssociation body createdAt updatedAt url } }
`,
});

/** Every document the sync may send, and so every one a gate may admit. */
export const GITHUB_SYNC_QUERIES = Object.freeze([PR_DETAIL, PR_COMMENTS]);

/** The document whose id is `id`, or null. */
export function queryById(id) {
  return GITHUB_SYNC_QUERIES.find((q) => q.id === id) ?? null;
}

/** `variables` if they are exactly the document's and each meets its kind's bound; otherwise
 *  an Error naming the first that does not. The sync checks before sending, a gate on receipt. */
export function checkVariables(query, variables) {
  if (variables == null || typeof variables !== 'object' || Array.isArray(variables)) throw new Error(`${query.name}: variables must be an object`);
  const want = Object.keys(query.variables);
  for (const key of Object.keys(variables)) if (!want.includes(key)) throw new Error(`${query.name}: unexpected variable ${key}`);
  for (const key of want) {
    const kind = query.variables[key];
    const value = variables[key];
    const ok = kind === 'number' ? Number.isSafeInteger(value) && value >= 1 && value <= 2147483647
      : kind === 'boolean' ? typeof value === 'boolean'
      : typeof value === 'string' && VARIABLE_BOUNDS[kind].test(value);
    if (!ok) throw new Error(`${query.name}: variable ${key} is not a valid ${kind}`);
  }
  return variables;
}

/** The detail document's variables for `numbers` (1 to 25 PRs) of `owner/name`, checked. */
export function detailVariables(owner, name, numbers) {
  if (!Array.isArray(numbers) || numbers.length < 1 || numbers.length > GITHUB_SYNC_BATCH) throw new Error(`BatonPrDetail: 1 to ${GITHUB_SYNC_BATCH} PRs a request`);
  const vars = { owner, name };
  for (let k = 0; k < GITHUB_SYNC_BATCH; k++) {
    vars[`n${k}`] = numbers[Math.min(k, numbers.length - 1)];
    vars[`i${k}`] = k < numbers.length;
  }
  return checkVariables(PR_DETAIL, vars);
}
