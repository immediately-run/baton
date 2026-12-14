---
title: "S-BTN-298 the instance and resource reads"
description: "GET /v1/admin/instances lists each instance as the state read does, with every reading in force by source, newest first, a lapsed one stale or dropped; GET /v1/admin/resources lists each resource with its schema and instances and the probe keys by fingerprint."
section: "§11"
order: 410
---
`GET /v1/admin/instances` lists each instance as the state read does, with every reading in force by source, newest first, a lapsed one `stale` or dropped; `GET /v1/admin/resources` lists each resource with its schema and instances and the probe keys by fingerprint.
