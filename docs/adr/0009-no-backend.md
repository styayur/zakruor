# ADR 0009: No backend, no telemetry, no runtime network

Status: accepted (2026-12-11)

## Context

Calendar data is sensitive. The task requires local-first processing, no
unrelated network services, and no backend/DB/container.

## Decision

All processing happens in the user's browser or CLI. The static site ships no
analytics, remote fonts or third-party scripts. Detection of accidental
network use is a test gate (Playwright aborts cross-origin requests), not just
a policy statement. The SDK performs no I/O; only the CLI reads/writes files
requested by the user.

## Consequences

- Strong privacy story and simple deployment.
- No usage metrics; quality feedback must come from issues and tests.
- Future online features would require a separate, explicit design decision.
