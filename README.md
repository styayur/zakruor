# zakruor

[English](README.md) · [简体中文](docs/zh-CN/README.md)

An auditable, local-first calendar data interoperability engine. Zakruor reads
iCalendar exactly, keeps the original bytes restorable, explains what it
understands versus what it merely preserves, and converts to jCal without
inventing data.

**v1.0.0 · Stable** · Apache-2.0 · Web workbench: https://styayur.github.io/zakruor/

## Using version 1

Inspect and search local calendars by title, location or UID. Review monthly and yearly series, including supported BYSETPOS and THISANDFUTURE changes. Keep original ICS bytes for recovery. Regenerate legacy jCal from ICS and review exclusions before authorizing lossy output. Reader differences remain for time zones, typed values and some recurrence rules. See [field-level evidence](docs/acceptance/rc2/z13-adjudication.md).

[Migration guide](docs/engineering/candidate.md) · [Discovery v1 contract](docs/engineering/data-contract.md)

## What works in v1.0.0

| Capability | Status |
| --- | --- |
| ICS structural parsing (CRLF/LF, folding, quoted parameters, UTF-8 validation) | Implemented |
| Time semantics: DATE, floating, zoned (TZID), UTC, numeric offset | Implemented; no UTC instant inferred for floating/zoned time |
| VEVENT, VTIMEZONE, VALARM inspection; unknown properties/components preserved | Implemented |
| DAILY / WEEKLY / MONTHLY / YEARLY recurrence preview (INTERVAL, COUNT, UNTIL, BYDAY, WKST, RDATE, EXDATE, overrides, cancellations) | Implemented within declared limits |
| ICS → jCal (RFC 7265 subset) and jCal → ICS with structural verification | Implemented |
| Byte-exact original restore (SHA-256) | Implemented |
| Purqiek Discovery Bundle import and reviewed ICS generation | Implemented |
| CLI `zakruor` with inspect / validate / convert / roundtrip / import-discovery | Implemented |
| Browser workbench (drag/drop, diagnostics, conversion, downloads, restore) | Implemented |
| CalDAV, OAuth, JSCalendar, IANA time zone database, cloud sync | Out of scope |

The exact matrix, including preserved-only and unsupported details, is in
[docs/engineering/candidate.md](docs/engineering/candidate.md). Preservation is not proof that another calendar
understands the data.

## Install and use the SDK

Build artifacts are attached to the GitHub release.

```bash
npm install ./zakruor-sdk-v1.0.0.tgz
```

```ts
import { inspectCalendar, convertCalendar, restoreOriginal } from "zakruor";

const bytes = new Uint8Array(await file.arrayBuffer());
const inspection = inspectCalendar(bytes);
console.log(inspection.events.length, inspection.diagnostics);

const converted = convertCalendar(bytes, { to: "jcal" });
if (converted.ok && converted.verification.equivalent) {
  console.log(converted.output);
}

const restored = restoreOriginal(bytes); // original bytes, same SHA-256
```

The SDK runs in browsers and Node.js; the published build uses no Node-only APIs.

## CLI

```bash
node zakruor.js inspect fixtures/ics/basic.ics
node zakruor.js validate event.ics --json
node zakruor.js convert event.ics --to jcal --output event.json
node zakruor.js roundtrip event.ics
node zakruor.js import-discovery bundle.json --to-ics reviewed.ics
```

Exit codes: `0` success, `1` validation errors, `2` usage, `3` blocked
conversion/import, `4` internal, `5` I/O. The CLI refuses to overwrite the
input file unless `--force` is passed explicitly.

## Web workbench

The static site at https://styayur.github.io/zakruor/ processes files in the
browser only. It has no backend, telemetry or analytics. Build locally with:

```bash
npm ci
npm run build:web   # writes dist-web/
```

## Development

```bash
npm ci
npm run typecheck
npm test                 # Vitest
npm run build:sdk
python -m venv .venv && .venv/Scripts/python -m pip install icalendar  # or bin/python
npm run test:crosscheck  # independent Python parser cross-check
npx playwright install chromium
npm run e2e              # real Chromium against a local preview
npm run build
```

Architecture: [ARCHITECTURE.md](ARCHITECTURE.md) · Scope:
[docs/SCOPE.md](docs/SCOPE.md) · Decisions: [docs/adr](docs/adr) · Security:
[SECURITY.md](SECURITY.md) · Contributing: [CONTRIBUTING.md](CONTRIBUTING.md).

## Privacy and licensing

Files never leave the user's machine. The web build makes no network requests.
Source is licensed under the Apache License 2.0; see [LICENSE](LICENSE).
