# Compatibility and migration

Keep the source ICS and the digest of the original bytes. The SDK is ESM. Use the [API and migration guide](../../engineering/candidate.md) and [wire contract](../../engineering/data-contract.md). The source version is still 0.1.0. This branch changes public behavior and needs a major-version release review.

* Regenerate variadic legacy jCal from original ICS. The new wire format uses triples with a child array even on leaves. The legacy fixture remains a negative test. The workbench browser test inspects the third slot and still requires both events.
* Existing integrations must handle BLOCKED without output. Review exclusions before allowing a lossy projection. Preserve the input digest and consent report. Validation reports carry independent scope fields.
* Missing or ambiguous timezone definitions, unsafe recurrence projections, malformed text and duplicate graph identities can block output that Genesis attempted. An unzoned offset timestamp can be rendered as UTC, but applying the old recurrence rule after moving the calendar day is unsafe.
* The v1 schema and digest are unchanged. Unknown fields get diagnostics. Check original bytes independently of projection. A DOM snapshot can be intact and fail strict calendar recovery. See the [joint results](joint-verification.md).
* Independent consumers differ on custom zones and typed values. See [Z-13](defect-ledger.md) and [reader details](protocol-conformance.md). Windows and the CI Linux environment were exercised. macOS, end-user calendar programs and published v1.0.0 clients are NOT_TESTED.
