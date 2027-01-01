# zakruor

[English](README.md) · [简体中文](README.zh-CN.md)

Open an iCalendar file in the [workbench](https://styayur.github.io/zakruor/). Preview recurring events and see which fields zakruor understands and which it preserves without interpretation. Convert the supported subset to jCal and keep the original bytes for recovery.

**v1.0.0 · Stable** · Apache-2.0 · [Download the CLI, SDK or web app](https://github.com/styayur/zakruor/releases/tag/v1.0.0)

## Using version 1

Inspect and search local calendars by title, location or UID. Review monthly and yearly series, including supported BYSETPOS and THISANDFUTURE changes. Choose **Original** in the workbench or call `restoreOriginal` in the SDK to recover the exact input bytes. Reserializing the calendar can change them. Regenerate legacy jCal from ICS and review exclusions before authorizing lossy output. Reader differences remain for time zones, typed values and some recurrence rules. See [field-level evidence](docs/acceptance/rc2/z13-adjudication.md).

[Migration guide](docs/engineering/candidate.md) · [Discovery v1 contract](docs/engineering/data-contract.md)

## Install and use the SDK

Download the SDK tarball from [v1.0.0](https://github.com/styayur/zakruor/releases/tag/v1.0.0). The example uses a browser `File` named `file`. Keep its original bytes.
`restoreOriginal` takes those bytes as input and returns a copy and its hash
when parsing succeeds. Converting back from jCal cannot guarantee byte-for-byte recovery.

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

const restored = restoreOriginal(bytes);
if (restored.ok && restored.bytes) {
  console.log(restored.bytes.length, restored.sha256);
} else {
  console.warn(restored.diagnostics);
}
```

The SDK runs in browsers and Node.js. The published build uses no Node-only APIs.

## CLI

Use Node.js 20.19 or later. Unzip the CLI archive from the same release. Run these commands beside `zakruor.js` with your own input files. Lossy conversion is blocked by default. Preserved fields may be uninterpreted. Floating and zoned times do not imply a UTC instant.

```bash
node zakruor.js inspect event.ics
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
npm run build            # builds the SDK for cross-checks and dist-web/ for preview
python -m venv .venv
# On Windows use .venv/Scripts/python.exe instead of .venv/bin/python
.venv/bin/python -m pip install icalendar
npm run test:crosscheck  # independent Python parser cross-check
npx playwright install chromium
npm run e2e              # real Chromium against a local preview
```

[Architecture](ARCHITECTURE.md) · [Version 1 API and migration](docs/engineering/candidate.md) · [Historical v0.1.0 scope](docs/SCOPE.md) · [Decisions](docs/adr) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## Privacy and licensing

The browser downloads the workbench when you open the site. The workbench parses and converts calendars locally, without uploading your files.
The source is available under the [Apache License 2.0](LICENSE).
