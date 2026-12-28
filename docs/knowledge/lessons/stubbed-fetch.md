---
type: Lesson
title: "A stubbed `fetch` accepts options the Workers runtime refuses"
description: "Outbound calls fail in production as \"transport failed\" while the tests pass. Why?"
x-baton-id: stubbed-fetch
x-baton-scope: baton
sources:
  - id: lesson
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/docs/lessons.mdx"
  - id: code
    resource: "https://github.com/immediately-run/baton/blob/b3e2ea653f33da4198daaa6dde0d7ae4b9640086/src/core/dispatch.ts"
generated:
  by: "agent:claude-code"
  at: "2026-12-26T15:25:17Z"
status: draft
---

# A stubbed `fetch` accepts options the Workers runtime refuses

Check the options first. `workerd` throws on `redirect: 'error'` before it sends anything, and a catch that
calls every throw a transport failure hides it.[^lesson]

In `src/core/`, use `redirect: 'manual'` and treat a 3xx as a refusal, as `dispatch.ts` does.[^code] In a
test, build a real `Request` from the options in the Cloudflare project, so the runtime judges
them.

This is about code that runs on the Worker. Node accepts `'error'`, and the runner uses it.

[^lesson]: See [Lessons](../../lessons.mdx), 2026-12-01: a fetch option the Workers runtime refuses.

[^code]: See [`src/core/dispatch.ts`](../../../src/core/dispatch.ts), `request`.
