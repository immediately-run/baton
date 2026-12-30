---
title: "Proposal: operational evidence for read-only investigation"
description: "How an operator's agent can follow a queue symptom to a run, distinguish an earlier refusal from a current block and check the outcome of an intervention."
---

**Status:** proposed; tickets: none yet.

The [product decision](../../docs/context/product.mdx#investigating-the-work) is settled.
This page proposes the additional reads, their limits and the tests for them. The
[delivery plan](../../docs/plans/mcp-investigation.mdx) sets the order. The endpoint and
credentials remain proposals under [R-BTN-130](../BATON_SPEC/11-people.md#sec-11-3).

## What a reader can establish

Suppose a ticket is waiting for tests today. Its last attempt was a merge yesterday.
The runner reported that the tested base moved. A later sync reports a conflict. An
investigator needs both observations, each bound to its own time and revision. If the
earlier report is missing, the current conflict cannot explain yesterday's refusal.

Start with a bounded overview, select an affected group, follow one ticket to its runs
and decisions, and compare the incident with current state. The client can repeat those
reads with a different hypothesis. A read neither calls a model nor changes work.
The optional [private queue observer](../BATON_SPEC/05-courses.md#sec-5-4) is independent.

## Evidence contract

Use the existing domain fields where possible. This is a contract for meaning across
the API, CLI, dashboard and MCP. A result can carry common context once for a whole
page. Only include fields the reader may see.

| Question | Required for an applicable observation |
|---|---|
| Which work? | Tenant and arena scope, stable subject identifiers and links between ticket, course, leg, claim, run and decision. Use the run ID for an attempt; a leg name can recur. |
| When? | Separate event time, observation time and the read's reference time. Preserve recorded order for ties. Identify clock source when comparing host and server times. |
| Who says so? | Distinguish Baton's own decisions, attributed runner or sync reports, external references and derived measurements. Identify the writer or derivation and supporting records. |
| Under what conditions? | Bind the observed head, base, course version, relevant policy or runner revision and declarations to that event where available. Never fill gaps from current settings. |
| Where can I check? | Give a stable record reference or a permitted external locator scoped to the run and revision. Describe missing evidence without disclosing inaccessible targets. |
| How complete? | Define interval, population, units, denominator and sample limits. Distinguish zero, unknown, stale, incomplete and truncated results. State how to continue a page and which gaps cannot be paged away. |

Preserve the distinction between an observed refusal, a current eligibility check and an
inference about why a runner was idle. A runner that never asked for work has no observed
refusal. A partial set of runners cannot establish fleet-wide absence of capacity.
Scope counts and examples consistently. Never disclose hidden totals through a difference
between a summary and its detail.

### Following a change

Link the recorded action, its actor and exact subjects to later events in recorded order.
For a retry show the decision, hold change, next claim, leg start, finish, station change,
renewed hold and closure where observed. A ticket can finish a leg and later be held.
Use [R-BTN-79](../BATON_SPEC/05-courses.md#sec-5-4) for retry boundaries and comparison
windows. For other interventions specify an equivalent boundary before adding a metric.
Show concurrent changes and unobserved intervals. If the intervention occurred outside
Baton, distinguish a later sync's observation from evidence of who performed the act.
The reader assesses causation.

### Filling a gap

Prefer a query over existing history. For a fact lost at source, capture a bounded,
typed report there: for example a course-defined refusal code, run reference and tested
revisions. Keep course semantics in the course. Validate and mask at the existing boundaries,
record the writer and define retention, size and visibility before adding storage. Older
runners and expired records yield unknowns. Keep [R-BTN-33](../BATON_SPEC/01-what-baton-is.md#sec-1):
ticket bodies, log bytes and transcripts stay at their sources. An external reader needs
its own permission. Baton neither fetches arbitrary URLs nor passes on credentials.

## Investigation access

Use [one registry and one authority check](people-and-dashboard.md#1-the-action-registry).
The [MCP transport](people-and-dashboard.md#2-mcp) owns protocol, paging, rate and size
limits. A tool executes the corresponding core read. A smaller result needed by agents
is a shared projection with a schema that other callers can use. Keep the tool description
static and describe scope, freshness, units and how to get detail.

- Use one arena and an explicit set of eligible read action IDs fixed at approval. For
  delegated automation, use named IDs at minting. For a person's own agent, propose a
  selection of investigation reads **within** the OAuth `read` scope at consent. Show the
  actual reads, store the approved subset and recheck it at every call. Update
  [OAuth §§5 and 7](../BATON_MCP_OAUTH_SPEC.md#5-consent) before shipping that selection.
  The existing broad `read` shorthand alone cannot express this narrower choice.
- Intersect that selection with current permissions, target and field restrictions.
  Expose only eligible actions in discovery. Check direct calls and every page even after
  discovery. A new action, expired token, lost role or revoked grant cannot expand access.
  Respect owner-only run detail and session-only options. Reconcile delegated read eligibility
  in [R-BTN-186](../BATON_SPEC/12-security.md#sec-12-8) with the registry proposal before
  issuing any delegation. An unresolved permission excludes the read.
- Exclude writes, claims, confirmations, credential management, machine protocols, private
  observer calls and administrator-only advice. Usage accounting still applies. An investigation
  cannot become an [intervention session](intervention-sessions.md) by following a link.
- Scope and minimise every output, including plain text, errors and continuations. Exclude
  session links, join tokens, secrets, private case text and raw host paths. Treat labels,
  failure reports and other supplied text as untrusted data. Explain to the user what the
  chosen client and model can receive. Keep unrelated tools and writable credentials out
  of the investigation session.
- Bound queries at the source. Return compact summaries by default for new reads, with
  filters, stable ordering and explicit continuation. Keep existing API defaults compatible.
  Identify the observation or time window for each page. If the underlying set changes,
  signal the change or require a restart before combining pages. Never imply that separate
  reads are an atomic snapshot.

## Dashboard handoff

Offer a previewable, copyable question with the minimum permitted arena, course, leg,
incident or ticket references and observation time. For example:

> Why did the test queue stop draining? Compare the last failed attempts with current
> blocks. Cite the runs, say what is missing and suggest one check before any retry.

Keep the question fixed and identifiers structured. Include no ticket prose, secrets,
session URLs or executable instructions from evidence. Copying neither connects a client
nor sends data to a provider. The client authenticates independently, checks that the
target matches its arena and reads again. Show changed or unavailable evidence explicitly.
Keep ordinary dashboard investigation and action confirmation usable throughout.

## Verification and spec ownership

When implementing, move each part into its owning section and allocate scenarios with the
corresponding changes. Run the same contracts on the local host and Cloudflare.

| Home | Required demonstration |
|---|---|
| §§5–9, 13: measurements, reports and storage | A past refusal and a different current block survive independently; missing data stays unknown. Equal timestamps, a second retry, a later hold and a partial window produce the correct outcome sets. |
| §§11–12 and OAuth: registry and credentials | Discovery and direct invocation agree. Wrong arena, lost grant, disallowed parameter, private field and write are refused or omitted consistently. An old cursor cannot restore access. |
| §14: API and projections | An authorised reader follows a count to a run with the same facts across surfaces. A changed page, a partial fleet and an expired pointer each limit what can be concluded. |
| §11.4: dashboard | A copied question reveals no capability, tolerates a stale target and leaves current controls unchanged. |
| §15: verification | Replay the investigation with inference disabled, compare work state before and after, and check that no model call or work mutation occurred. Keep live model quality assessment separate from deterministic CI. |
