# Zakruor engineering audit

Remote HEAD and clean local main agreed at 4b10895ca95289784b6633cd8448a2fdc314c038. Annotated Genesis v0.1.0 peels to f83f355d9de0bfa782b8f42e82a0657d9bc95dd4. [Public release](https://github.com/styayur/zakruor/releases/tag/v0.1.0) has SDK, CLI, web and checksum assets. Both later acceptance commits affect only evidence. [CI](https://github.com/styayur/zakruor/actions/runs/48826720505) and [CodeQL](https://github.com/styayur/zakruor/actions/runs/48826720139) succeeded. Alert 1 concerns file handling in tools/secret-scan.mjs.

## Architecture, scope and gaps

Raw bytes feed document/raw and the semantic adapter. Inspection and validation consume that tree. The jCal adapter and comparison implement conversion. The separate Ajv Bundle reader builds jCal for ICS generation. The CLI and static Vite workbench call the same SDK. The README advertises structural conversion and bounded recurrence, which do not establish interoperability. No server-side processing or implicit timezone provider exists. There are 19 tracked fixtures, six unit suites and a workbench suite. Python checks only a subset. Runtime dependencies include Ajv 8.20, ajv-formats and ical.js. The license tool counted 102 packages including seven runtime packages.

## Dependencies, evidence and release risk

Both projects use the npm v3 lockfile and strict TypeScript 5.9 with unchecked index access enabled. Both are Apache-2.0. npm audit reported zero vulnerabilities and the repository license audits rejected no package. No dependency manager or lock change is planned. Playwright 1.66 and Vitest 5.1 exercise different layers. Historical ZIP and SDK checksums match the local Genesis manifest. Independent RC packaging and verification remain necessary.

Discovery v1 is defined in Zakruor. Both copies match SHA-256 69ff354e6d2b791a01ca35b6380d743481393eaebaaaabadb052d7e6b07a1bf5. JSON Schema constrains shapes but cannot prove reciprocal links, digest integrity or time semantics. Keep v1 byte-identical. Use the existing candidate fields extension point for optional metadata and keep local history separate. A packaged SDK dependency in the extension would contradict the separate-runtime boundary. Test the wire format instead.

The remote checks below describe main before changes. GitHub lists one open PR (#1, workflow provenance and publishing) and no standalone issue in each repository. CI runs on pull requests and main, CodeQL also runs weekly, Pages deploys from main, and the tag workflows still name Genesis assets. Do not tag using those hard-coded paths. Review the pending isolation work and prevent asset replacement. Old green workflows do not resolve open alerts. No stable decision can be based on these results.

## Work sequence

Reproduce and freeze the integrity and validation gaps in the ledger. Bound the raw parser, repair the RFC 7265 representation and temporal rules, then gate both adapters, compare typed data, harden CLI writes and test installed packages. Verify [RFC 5545](https://www.rfc-editor.org/rfc/rfc5545), [RFC 7265](https://www.rfc-editor.org/rfc/rfc7265) and [RFC 6868](https://www.rfc-editor.org/rfc/rfc6868) with independent data. Test the Purqiek export and document remaining uncertainty before any release.

See the [defect ledger](../acceptance/v1.0.0/defect-ledger.md) for source evidence and reproduction steps.
