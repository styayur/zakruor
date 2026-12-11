# ADR 0003: Raw document layer separate from semantic layer

Status: accepted (2026-12-11)

## Context

Calendar interoperability fails most often when parsers normalize while
reading: unknown properties disappear, line endings change, time zones are
flattened. Auditable behavior requires preserving bytes and explaining
interpretation separately.

## Decision

Two layers:

1. `RawDocument`: unfolded content lines, parameters, component tree, unknown
   data, SHA-256, original bytes. Parsing is lossless within declared limits.
2. `SemanticCalendar`: events, time kinds, recurrence, status, diagnostics.
   It never rewrites the document.

All exports start from one of these layers. `restoreOriginal` returns the raw
bytes only; converted output is always labeled as a new artifact.

## Consequences

- Byte-exact restore and honest capability reporting.
- Some duplication (raw properties plus semantic fields), justified by
  auditability.
- Diagnostics attach to source paths for traceability.
