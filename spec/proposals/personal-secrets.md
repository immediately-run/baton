---
title: "Proposal — personal secrets and notification"
description: "Deferred work beyond sealed personal secrets and notifications in BATON_SPEC."
---
# Proposal — personal secrets and notification

The settled design moved to [BATON_SPEC §7.3](../BATON_SPEC/07-conditions.md#sec-7-3)
and [§12.10](../BATON_SPEC/12-security.md#sec-12-10). Deferred safeguards remain in
[hardening](hardening.md).

**Status:** superseded by BATON_SPEC §7.3 and §12.10; tickets: none yet.

## The parts

The notifier is the runner duty in [R-BTN-209](../BATON_SPEC/07-conditions.md#sec-7-3);
its sealing keys are defined by [R-BTN-208](../BATON_SPEC/12-security.md#sec-12-10).

## Delivering

See [R-BTN-209](../BATON_SPEC/07-conditions.md#sec-7-3) for recipient selection and delivery.

## Deferred

- **Escalation**: telling more people when no one answers. Left out: one push to a shared channel
  is where it would go.
- **Sealing in the browser**. The first client is the CLI (R-BTN-127).
- **Secrets used to act as the person** — their own model subscription, a token that acts as them
  at a forge. The same sealing serves them, but a leg using one is an agent-driven act *on behalf
  of* the person ([human intent](../../docs/context/human-intent.mdx)), which needs its own design.
- **Short-lived credentials from an identity provider** (OIDC), which avoid stored secrets
  altogether where a provider offers them.
- **The rest of the secret strategy** (B-309): the host's own
  secrets, runners' and legs' credentials, deliverers' tokens. This proposal covers a person's own.
