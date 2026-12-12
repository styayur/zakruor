# ADR 0010 · Verify calendar projections before distribution

Accepted for implementation on 2026-12-12. Release approval is separate.

## Context

Genesis could emit a writable partial calendar by default and treated its own component layout as jCal. The same application maintained source bytes and a logical calendar. A calendar rebuilt from that model cannot prove recovery of its source.

## Decision

Keep the npm lock, the v1 wire schema and the independent repositories. Preserve source bytes outside the semantic projection. Require byte comparison for EXACT, a bounded parse and typed comparison for supported conversions, and explicit authorization with a source digest for lossy projection. Use only in-calendar observances. Keep uncertain values and diagnostics accessible without inventing a timezone.

Use RFC 7265 component triples and distinguish the outer stream. Reject the ambiguous legacy shape. Compare the emitted data with external implementations, storing both raw differences and the narrower semantic checks. Keep third-party reader anomalies visible. Do not change RFC encodings just to satisfy an individual reader.

## Consequences

Some files accepted by Genesis now require the original source or a corrected calendar. Verification costs CPU. Re-run the strict and field-specific checks before approval. Only a verified published SDK and CLI may qualify the downstream release. Current candidate packaging uses the existing source version in an isolated directory and cannot authorize a tag.
