---
title: "10. Checks"
description: "The rules of this section leave with their code."
---
## 10. Checks

The rules of this section leave with their code. A **check course** is a course a repository's owners name in their `checks` setting. What is built
is that map. The rest of the design — check tickets, check-runners, the bound check claim, the
`forge-check` deliverer and its read-back — is not built and is in
[the proposal page](../proposals/checks-and-executors.md).

- **R-BTN-114 (the owners' conclusions map).** `status: retiring B-140` To be removed with its code. The owner
  setting `checks: {<course>: {name?, url?, conclusions: {<end station>: "success" | "failure" |
  "timed_out"}}}` (R-BTN-66, `PUT /v1/owner/{repository}/settings`) maps a course's end stations
  to conclusions, so no edit in git turns a failure into a success.
  - It names at most 200 courses, each one the repository registers. A course's map names only
    end stations of the course, exactly one `success`, exactly one `failure` and at most one
    `timed_out`; `name` and `url` are strings of 1 to 100 characters. Anything else is refused
    `invalid-params`. `neutral` is not a conclusion.
  - A change that maps a station to `success` that was not, or removes a course's entry, is a
    loosening (R-BTN-186); any other change is a tightening. Delegated keys change no `checks`
    map (`forbidden`); interactive grants are governed by R-BTN-130.
  - A course file carries no `checks` (R-BTN-69).
- **R-BTN-153 (legacy exit status).** `status: retiring B-290` `exit_status` is not a verdict.
  Advance and end treat it as an unknown field (§9.1).
- **R-BTN-115 (the forge-check deliverer and `forge-check` entries).** `status: retiring B-140` To be removed with its code. Baton queues no `forge-check` entry and no runner delivers one. Built is the
  instance setting `check_app_id` (§12.7), which nothing reads.
