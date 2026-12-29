---
title: "S-BTN-243 reads under mixed busy and idle polling"
description: "Another runner's activity and an identical sync between an idle runner's polls leave its remembered answer standing; a candidate change, a rollback and a backoff deadline do not."
section: "§2"
order: 30
---
Another runner's activity and an identical sync between an idle runner's polls leave its remembered answer standing; a candidate change, a rollback and a backoff deadline do not. The candidate projection equals its source and recommendations equal the reference. An identical same-head snapshot skips materialization while observation ordering holds, and a changed placement takes full validation. A session's ticket read checks the principal before the `ETag`, and its tag stands through activity. Rows read and written per poll stay bounded for these reads. The record a sync's observation carries reads each ticket's own runs, never every run of a leg. The runners read uses indexed lookups that stay within R-BTN-87's history read budget and serve the latest transcript and report only for live runners; both fields are `null` for other runners (§14).

**Rules:** R-BTN-196, R-BTN-61, R-BTN-62, R-BTN-87
