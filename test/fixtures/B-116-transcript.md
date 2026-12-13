# B-116 by-hand fixture walkthrough

December 13, 2026. A disposable Git repository and local Baton test instance only.
The operator played both sides of the conversation; the confirmation below is
fixture role-play, not a human approval or a live Baton answer. The scratch repo
contained one person leg and used the shipped instructions and schema. A local
test bridge seeded the waiting leg, captured `syncMain`'s board payload, and
submitted its decision attestations to the local Baton. Only the bridge had test
sync access; none of the drafting or commit commands used it.

## Pick and work the leg

The fixture reviewer supplied a read-only Needs you entry. The skill view:

```text
docs:T-411 | decide | asks: owner | waiting since 2026-12-13 06:36:49 UTC
```

The reviewer picked `T-411`. The ticket asked for a short local plan. The course
offered `ship -> approved` and required `answer` as `build-app:document-answer@1`
at that station. The latest hand-off said there was no plan yet and nothing was
to be deployed. In the fixture interview the reviewer chose to keep the
deliverable local and approved recording that constraint in `plan.md`.

## Review the draft, then commit

`baton tickets check --repo .` reported one ticket and no findings. The exact
answer and proposed diff were shown before the commit:

```diff
diff --git a/tickets/T-411.md b/tickets/T-411.md
index 7d8a1ee..8f3f5d8 100644
--- a/tickets/T-411.md
+++ b/tickets/T-411.md
@@ -1,6 +1,7 @@
 ---
 id: T-411
 title: Approve the fixture plan
+answer: 'git:{"id":"approve-plan","leg":"decide","option":"ship","reached":"approved","ref":"plan.md#sha256:8df60fa9862bb8d3684411fe58c75f7b11efab3d312629c8f5df9d18147c29ff"}'
 ---

 Choose a short scope for a local plan and approve its exact contents.
diff --git a/plan.md b/plan.md
new file mode 100644
index 0000000..d2fd843
--- /dev/null
+++ b/plan.md
@@ -0,0 +1,3 @@
+# Fixture plan
+
+Keep the deliverable local to this fixture. Do not deploy anything.
```

While those edits were still uncommitted, sync read the original head
`8bee9f758a638ab43870ea5cc701e07df45249a2` and printed `Sync decisions: []`.

Fixture reviewer (role-play): "Yes, commit this exact diff."

```sh
git add -- plan.md
git commit -m 'Fixture: record the approved plan' -- tickets/T-411.md plan.md
git rev-parse HEAD
```

The commit contained exactly those two paths and was
`179420df755a3a48c5989058020f7b805245c91f`.

## Observe sync acceptance

The local bridge observed one `std:decision@1` for `T-411`, with the answer
commit as the attestation ref. Baton reached `approved`, stored the following
output under `build-app:document-answer@1`, and returned `Needs you: []`:

```json
{
  "id": "approve-plan",
  "leg": "decide",
  "option": "ship",
  "reached": "approved",
  "answered_by": "sync",
  "ref": "plan.md#sha256:8df60fa9862bb8d3684411fe58c75f7b11efab3d312629c8f5df9d18147c29ff",
  "commit": "179420df755a3a48c5989058020f7b805245c91f"
}
```

The permanent S-BTN-433 tests cover the same boundary, including refusal of
an answer without the required document ref.
