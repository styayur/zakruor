# Release verification · HOLD

The target v1.0.0 has no tag SHA, Release URL or public asset hashes. Public installation and download verification are NOT_TESTED. [Genesis](https://github.com/styayur/zakruor/releases/tag/v0.1.0) remains at f83f355d9de0bfa782b8f42e82a0657d9bc95dd4. The [SHA-256 list](SHA256SUMS.txt) covers the isolated local candidates only. [Member counts, lengths and digests](evidence/candidate-assets.json) identify the measured files. Do not upload these files under either version.

## Local provenance

Run npm ci in a clean checkout, build, and use `npm run package:release -- --candidate` in a fresh checkout with no existing release/candidate directory. The recorded local asset build is 6fd64aa. Source metadata still identifies 0.1.0. The original release directory and already published assets are separate. Existing candidate files are protected from replacement.

The SDK tarball has 89 files, the CLI ZIP four and the web ZIP four. Python checked each member path and compared content with the built trees, using semantic JSON equality for npm's package metadata. The CLI archive was extracted and exercised in subprocesses. The consumer installed the actual local tarball with scripts disabled and ESM resolution verified. Linux CI uses its own pack, which has a different archive digest. Do not substitute either for a GitHub download.

Run `python docs/acceptance/v1.0.0/evidence/verify-local.py` from the repository root in a fresh test environment after packaging. The independent check uses Python tarfile, zipfile and hashlib with assertions enabled. It writes a local inventory and, for the CLI package, an extracted test entry point. [The browser surface check](evidence/inspect-web.py) inspects local ZIPs.

## Distribution gate

[CI](https://github.com/styayur/zakruor/actions/runs/48954713189) and [CodeQL](https://github.com/styayur/zakruor/actions/runs/48954713199) completed successfully for a58efe9. The [recorded API snapshot](evidence/github.json) shows no open PR alerts. [Main alert 1](https://github.com/styayur/zakruor/security/code-scanning/1) remained open on the unmerged base. Check the [live PR checks](https://github.com/styayur/zakruor/pull/2/checks) for subsequent evidence-only commits.

Resolve Z-13 with independently reproduced field-level evidence. Establish which mismatches are reader defects and which require adapter changes, preserving the normative types. Verify corrected downstream behavior under fresh timezone registries. Re-run both strict tools and the conversion corpus. Record any remaining unsupported pair explicitly. Require a successful review of the independent-reader gate before version promotion.

The tag workflow still names Genesis assets. Coordinate source metadata, version, release title and asset paths in a dedicated promotion commit after approval. Require final-main CI and alert review. Tag Zakruor first, verify the actual public assets after downloading, then repeat with Purqiek and finally both public releases together. No later stage is inferred from an earlier one.
