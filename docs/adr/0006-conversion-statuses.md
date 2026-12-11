# ADR 0006: Explicit conversion statuses and lossy blocking

Status: accepted (2026-12-11)

## Context

Conversions can silently drop information. The task requires machine-readable
diagnostics, statuses EXACT/NORMALIZED/PRESERVED/LOSSY/BLOCKED, verified EXACT
claims and blocking known lossy conversion by default.

## Decision

Every conversion produces `status`, a diagnostic list and verification
metadata (`performed`, `equivalent`, `identicalBytes`, `differences`). The
status is the worst of the contributing diagnostics using the order
EXACT < NORMALIZED < PRESERVED < LOSSY < BLOCKED. `allowLossy` is opt-in and
does not upgrade the status. Verification recomposes output and compares
structure; mismatch yields BLOCKED. PRESERVED is reported even when verification
succeeds, because semantic understanding is not guaranteed.

## Consequences

- Callers and the web UI can refuse or explain conversions consistently.
- More diagnostics plumbing, but no silent loss.
- Some conversions that would succeed are blocked until explicitly allowed.
