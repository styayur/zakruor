# Zakruor · Integrity candidate decision

2026-12-12 · [Draft PR 2](https://github.com/styayur/zakruor/pull/2) · Target v1.0.0

**Hold at release candidate.** Z-13 is an open P1 interoperability risk. A clean install and successful scoped checks do not establish strict jCal compatibility. Python and Java readers can lose information when consuming these calendars. No merge, version promotion, tag or release was performed.

## Baseline and changes

The starting local and remote main was 4b10895ca95289784b6633cd8448a2fdc314c038. [Pre-change audit](../../engineering/final-stable-audit.md) and [decision record](../../adr/0010-verified-interchange.md) document the baseline and scope. The [file inventory and commit history](evidence/changed-files.txt) cover the implementation through a58efe9. The final evidence commit adds records under this directory, the decision record and Git attributes to preserve byte evidence. See [all changed files](https://github.com/styayur/zakruor/pull/2/files).

The adapter now enforces typed triples and guards calendar generation. Source recovery, loss authorization, resource limits, graph integrity, CLI I/O and the workbench changed together. Z-01 through Z-12 cover the baseline. Z-14 and Z-15 cover DST interval and recurrence identity failures found during final verification. Z-16 tracks the additional validation-tool alerts.

Local runs passed strict compilation, 178 Vitest tests, seven Chromium cases, isolated SDK installation and CLI calls. Nine dateutil scenarios matched 33 occurrences. Four of twelve fixtures differed in the unnormalized Python and ical.js comparison. Biweekly read all twelve and differed on three. The semantic risks include a dropped TZID, lost multi-values and changed PERIOD data. Scope and examples are in the [protocol findings](protocol-conformance.md).

The median 3,500-event projection increased from 105.659 to 360.746 ms. A 208,293-byte attendee calendar took 22.263 ms to inspect. Review this cost before treating large synchronous imports as interactive.

[Defect ledger](defect-ledger.md) · [Test matrix](test-matrix.md) · [Protocol](protocol-conformance.md) · [Security](security-audit.md) · [Performance](performance-report.md) · [Compatibility](compatibility-report.md) · [Chrome and joint verification](joint-verification.md)

## Limits and next gate

Legacy jCal must be regenerated. The new default withholds lossy files. MONTHLY and YEARLY event expansion, BYSETPOS, RANGE=THISANDFUTURE and a complete leap-second table are outside scope. A restrictive CSP can prevent the current Ajv compilation path. Windows symlinks, macOS, end-user calendar programs, final main and all newly published v1.0.0 assets are NOT_TESTED.

Resolve Z-13 with independently reproduced field-level evidence. Establish which mismatches are reader defects and which require adapter changes, preserving the normative types. Verify corrected downstream behavior under fresh timezone registries. Re-run both strict tools and the conversion corpus. Record any remaining unsupported pair explicitly. Require a successful review of the independent-reader gate before version promotion.

[CI](https://github.com/styayur/zakruor/actions/runs/48954713189) and [CodeQL](https://github.com/styayur/zakruor/actions/runs/48954713199) completed successfully for a58efe9. The [recorded API snapshot](evidence/github.json) shows no open PR alerts. [Main alert 1](https://github.com/styayur/zakruor/security/code-scanning/1) remained open on the unmerged base. Check the [live PR checks](https://github.com/styayur/zakruor/pull/2/checks) for subsequent evidence-only commits.

The target v1.0.0 has no tag SHA, Release URL or public asset hashes. Public installation and download verification are NOT_TESTED. [Genesis](https://github.com/styayur/zakruor/releases/tag/v0.1.0) remains at f83f355d9de0bfa782b8f42e82a0657d9bc95dd4. The [SHA-256 list](SHA256SUMS.txt) covers the isolated local candidates only. [Member counts, lengths and digests](evidence/candidate-assets.json) identify the measured files. Do not upload these files under either version. See [verification details](release-verification.md).
