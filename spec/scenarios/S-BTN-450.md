---
title: "S-BTN-450 Legacy runner credential cutover"
description: "Replace active legacy bearer and seeded SSH credentials with activity-bounded API-key grants without transferring leases."
section: "§11"
order: 556
---
A full 30 days of collection precedes the freeze. An observation at the window boundary counts;
an earlier one does not. A multi-arena bearer and a signed seed with an empty declaration acquire
only the grants supported by observations, excluding disabled arenas and revoked credentials.
Their accepted times are the freeze time. Owner revocation also refuses predecessor work on that
arena; provisioning retries do not revive the grant or provision another key.
A legacy holder continues through overlap and releases its claim before its successor takes
work under a separate authenticated session. A mixed heartbeat renews the allowed claim
without retaining the disabled arena's courses. When the live allowed claim's arena is no longer
declared, a heartbeat declaring only the disabled arena still renews that claim if the holder
presents its session secret. It stores no denied course and is refused after the claim ends.
Finish refuses before the minimum overlap, before
a successor heartbeat, while an owner review remains, and until a known out-of-window arena is
explicitly retired without receiving a grant. An owner-state move restores the open grant review
notice but not a completed review. After finish the same legacy bearer
and seed signature both refuse, including when the seed config is still present. The successor
continues heartbeating. Both hosts exercise the same paths.

**Rules:** R-BTN-13, R-BTN-19, R-BTN-146, R-BTN-159
