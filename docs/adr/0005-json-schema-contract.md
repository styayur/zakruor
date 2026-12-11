# ADR 0005: JSON Schema (2020-12) as the cross-project contract

Status: accepted (2026-12-11)

## Context

Purqiek exports discovery bundles; Zakruor imports them. The task forbids a
shared runtime package or a third repository, but requires a normative
contract, byte-identical copies and contract tests.

## Decision

`schemas/purqiek-discovery-1.schema.json` in Zakruor is normative. It uses
JSON Schema draft 2020-12 with Ajv2020 and `ajv-formats`. Purqiek vendors a
byte-identical copy (verified by SHA-256 in both repositories). Unknown
top-level fields produce warnings, not failures, to allow additive evolution
inside v1. Unknown `purqiek-discovery/*` major versions are blocked.

## Consequences

- Schema changes require coordinated work in both repositories.
- Runtime coupling is zero; only data and a hash are shared.
- Contract tests in both projects compare schema bytes and validate exported
  bundles with the same schema.
