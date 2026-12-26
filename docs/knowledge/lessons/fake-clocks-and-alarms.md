---
type: Lesson
title: "A test's fake clock must also reach the host's alarm"
description: "A scenario passes alone and fails later, under load or after a date. Where do I look?"
x-baton-id: fake-clocks-and-alarms
x-baton-scope: baton
sources:
  - id: lesson
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/lessons.mdx"
  - id: clock
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/spec/BATON_SPEC/02-deployments.md"
  - id: test
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/test/unit/host-alarm.test.ts"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# A test's fake clock must also reach the host's alarm

Look for something reading real time. A test with a fixed date arms alarms at that date. Once the date had
passed, the runtime ran each alarm at once and it re-armed itself: 222 runs in one second, inside other
tests' measured calls.[^lesson]

The Cloudflare test host now remembers an alarm instead of firing it.[^test] So:

- set time with `setClock`, and advance alarms through the harness;
- never call `Date.now()` in `src/`; the core reads `this.now`;[^clock]
- if a read or write budget fails only sometimes, check for an alarm inside the measured call before
  raising the budget.

[^lesson]: See [Lessons](../../lessons.mdx), 2026-11-29: fixed test clocks went past.

[^clock]: See [R-BTN-32](../../../spec/BATON_SPEC/02-deployments.md#sec-2-1), one clock.

[^test]: See [`host-alarm.test.ts`](../../../test/unit/host-alarm.test.ts).
