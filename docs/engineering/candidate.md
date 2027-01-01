# Zakruor SDK and migration guide

## API and compatibility

The ESM package exports `parseCalendar`, `inspectCalendar`, `validateCalendar`, `convertCalendar`, `compareCalendar`, `restoreOriginal` and `importDiscoveryBundle`. See [public types](../../src/index.ts), [time and validation](time-semantics.md) and [jCal scope](jcal.md). The web playground and CLI use the same checks.

| API | Input and result |
| --- | --- |
| parseCalendar / inspectCalendar | ICS string or bytes. The first exposes the raw and semantic trees. The second provides event projections, recurrence previews, diagnostics and capabilities. |
| validateCalendar | ICS and optional limits. Inspect structure, semantics, conformance and diagnostic codes independently. |
| compareCalendar | Two ICS inputs. Compares typed values, parameters, RRULE parts and component multisets, retaining multiplicity. Unrecognized values fall back to raw syntax. This cannot establish equivalence of arbitrary recurrence algorithms. |
| convertCalendar | ICS or jCal with a required target. EXACT requires equal output bytes. NORMALIZED covers wire encoding, folding and typed property conversion. PRESERVED flags opaque content. LOSSY reports explicit exclusions. BLOCKED has no writable output. |
| restoreOriginal | Supply original bytes to recover a defensive copy and hash. A JavaScript string can only identify its UTF-8 encoding. |
| importDiscoveryBundle | v1 string or object. Use generateIcs=false for inspection. A blocked projection returns diagnostics and exclusions, without ICS. Set allowLossy=true only after reviewing losses. |

The raw layer bounds bytes, physical lines, unfolded strings, properties, parameters and nesting before semantic processing. See [defaults](../../src/document/raw.ts). Input stays in memory. Diagnostics and downloads can contain private calendar content. Keep source bytes locally, and do not share raw reports without review. The SDK needs no server, calendar API, browser history or timezone lookup service.

## Migration from Genesis

Regenerate legacy variadic jCal from the stored ICS. The stream contains three-field components. Preserve JSON arrays for multi-valued properties. Missing VTIMEZONE and invalid component structures now block calendar generation. Supply the source definition or retain bytes without converting. The SDK no longer returns a writable lossy projection by default. Use `--allow-lossy` for a reviewed CLI projection. JSON with convert and -o sends the report to stdout and the artifact to the path. Output writes are atomic per file. Avoid using --force unless the input can be replaced.

## Reproduce the checks

Run `npm run typecheck`, `npm test` and `npm run build`. Install Python icalendar and dateutil in the local virtual environment. Run `npm run test:crosscheck`, `node tools/jcal-crosscheck.mjs`, `node tools/time-crosscheck.mjs`, `node tools/installed-smoke.mjs`, `npm run bench` and `npm run e2e`. The installed test creates a disposable consumer directory, uses the tarball and invokes a CLI process. Optional arguments select an already built SDK tarball and extracted CLI script. Python readers can disagree on custom zones and encoded or multi-valued fields. Review the saved per-field differences.

## Testing and release

For the published version, see [v1.0.0 downloads](https://github.com/styayur/zakruor/releases/tag/v1.0.0)
and the [later reader comparison](../acceptance/rc2/z13-adjudication.md).
The instructions below document the earlier candidate and its release gates.
The version number and open checks refer to that candidate.

Use the committed npm lock with `npm ci`. Run strict checks, the Vitest corpus, builds, license audit, secret scan, npm audit and Playwright on the candidate commit. Pin checks to that commit. Package to a fresh directory with `npm run package:release -- --candidate` and verify each digest in `release/candidate/SHA256SUMS.txt`. Keep existing releases intact. The candidate still uses the source version 0.1.0. Never distribute it as the public Genesis or as a stable release.

Review open alerts, archive paths, dependency changes and both sets of acceptance evidence. Resolve any P0/P1 and blocked gates before merging or tagging. After review, coordinate the version, changelog, release asset names and tag workflow. Run the full checks on final main, then tag Zakruor first. Verify its public SDK, CLI and web downloads in a clean environment. Pin the verified published contract for Purqiek, repeat the extension and browser gates, and verify both public ZIP files after publication. Re-run the joint import from freshly downloaded artifacts. Never replace an existing tag or asset.

See [contract](data-contract.md), [audit](final-stable-audit.md) and [decision and remaining checks](../acceptance/v1.0.0/final-report.md).
