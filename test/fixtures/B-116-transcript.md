# B-116 by-hand fixture walkthrough

December 13, 2026. A disposable Git repository and local Baton test instance only.
The operator played both sides of the conversation; the confirmation below is
fixture role-play, not a human approval or a live Baton answer. The scratch repo
contained the [S-BTN-433 fixture course](B-116/course.json) and used the shipped
instructions and schema. A local test host received `syncMain`'s full board at
the initial commit and at the answer commit. The course and refinement were read
from the checkout; only the test transport used a fixture sync credential.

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

After staging just `plan.md` and `tickets/T-411.md`,
`baton tickets check --repo . --offline --staged-answers` reported one ticket
and no findings. The exact answer and proposed diff were shown before the commit:

```diff
diff --git a/tickets/T-411.md b/tickets/T-411.md
index 7d8a1ee..a8cda3f 100644
--- a/tickets/T-411.md
+++ b/tickets/T-411.md
@@ -1,6 +1,7 @@
 ---
 id: T-411
 title: Approve the fixture plan
+answer: 'git:{"id":"decide","leg":"decide","option":"ship","reached":"approved","ref":"plan.md#sha256:8df60fa9862bb8d3684411fe58c75f7b11efab3d312629c8f5df9d18147c29ff"}'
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

The original head was `eca63e71500fa4db5c0bf7d76d98f2e30d04a8c7`.

Fixture reviewer (role-play): "Yes, commit this exact diff."

```sh
git commit -m 'Fixture: record the approved plan'
git rev-parse HEAD
```

The commit contained exactly those two paths and was
`e2fe3e76a3eeecb33bfaa7f8165e8e51d1e08b49`.

## Observe sync acceptance

The full board from the original head put `T-411` in Needs you. Syncing the
answer commit took it to `approved`, stored the following
output under `build-app:document-answer@1`, and returned `Needs you: []`:

```json
{
  "id": "decide",
  "leg": "decide",
  "option": "ship",
  "reached": "approved",
  "answered_by": "sync",
  "ref": "plan.md#sha256:8df60fa9862bb8d3684411fe58c75f7b11efab3d312629c8f5df9d18147c29ff",
  "commit": "e2fe3e76a3eeecb33bfaa7f8165e8e51d1e08b49"
}
```

The permanent S-BTN-433 tests use the same fixture in both Markdown reader
modes. They also check a wrong digest, refusal without the required document
ref, and that drafting over an answer cannot suppress the committed answer.
