# Candidate architecture

The bounded raw parser feeds typed property conversion, validation and the explicit observance engine. ical.js is used for independent comparisons. See [current API and data flow](docs/engineering/candidate.md). The following sections document Genesis.

# Architecture

Zakruor separates what it can prove about bytes from what it infers about
calendar semantics. The raw document layer never needs the semantic layer, and
the semantic layer never rewrites bytes.

## Layers

```
input bytes
   │
   ├─ document/raw.ts ──────────────► RawDocument (tree, properties, SHA-256)
   │     unfolding, limits, diagnostics      │
   │                                         ├─ restoreOriginal → original bytes
   │                                         │
   │                                         └─ adapters/ical/semantic.ts
   │                                                → SemanticCalendar + diagnostics
   │                                                      │
   │                            ┌─────────────────────────┼───────────────────────┐
   │                            │                         │                       │
   │                     domain/recurrence.ts     transform/convert.ts      adapters/purqiek
   │                     expansion preview        ICS ⇄ jCal + verify      bundle import → ICS
   │                            │                         │                       │
   └────────────────────────────┴─────────────◄───────────┴───────────────────────┘
                                       interchange/inspect.ts
                                    InspectionResult (views, capabilities)
```

- `src/document/` — byte-faithful parsing: UTF-8 validation, NUL rejection,
  CRLF/LF and folding, content lines and parameters, component stack, limits,
  SHA-256 (pure TypeScript).
- `src/domain/` — time as a discriminated union (`date`, `floating`, `zoned`,
  `utc`, `offset`, `unknown`) plus civil arithmetic, durations and recurrence.
  No conversion of zoned or floating time to a UTC instant is implied.
- `src/adapters/ical/` — semantic extraction and diagnostics. ical.js validates
  RRULE syntax; it is not used for the raw or semantic layer.
- `src/adapters/jcal/` — RFC 7265 subset serialization, folding at 75 octets,
  typed values and strict parse validation.
- `src/transform/convert.ts` — conversion orchestration. Lossy conversions are
  blocked by default; results carry a status and verification metadata.
- `src/adapters/purqiek/bundle.ts` — schema validation (Ajv 2020-12 + formats),
  referential integrity, original hash verification, sensitive URL detection,
  semantic time conversion without invention, UID dedupe and exclusion reasons.
- `src/interchange/` — inspection views, capability statements and structural
  comparison used both for verification and roundtrip checks.

## Conversion status meanings

| Status | Meaning |
| --- | --- |
| EXACT | No transformation; for same-format copy the bytes are unchanged. |
| NORMALIZED | Faithful representation change; structure was compared and found equivalent. |
| PRESERVED | Data is carried verbatim, but a target calendar is not guaranteed to understand it. |
| LOSSY | Some information cannot be represented. Blocked unless explicitly allowed. |
| BLOCKED | Above loss tolerance or verification failed; no artifact is presented as converted. |

`EXACT` requires semantic verification or byte equality. `PRESERVED` is never
presented as target-understood data.

## Determinism and limits

Parsing and conversion are deterministic for a given input except for bundle
`DTSTAMP`, which can be fixed via options for tests. Declared limits: 5 MB
input, 10,000 components, 16 nesting levels, 256,000 octet line length, 1,000
recurrence instances and a 10-year horizon; bundles are capped at 12 MB.

## Applications

- `apps/cli` — argument parsing, file I/O and exit codes only; all logic is in
  the SDK.
- `apps/web` — static Vite app using the SDK directly in the browser. Relative
  asset base (`./`) so it works at any mount path, including GitHub Pages.
- `schemas/purqiek-discovery-1.schema.json` — normative contract for the
  Purqiek Discovery Bundle. Purqiek keeps a byte-identical copy.

## Deliberate non-goals

No backend, database, container, cloud AI, OCR, OAuth or CalDAV. No IANA time
zone database; VTIMEZONE is preserved, not expanded across DST. No JSCalendar
conversion in v0.1.0.
