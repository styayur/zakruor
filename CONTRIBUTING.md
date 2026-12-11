# Contributing

## Setup

Node.js >= 20.19 and npm are the supported toolchain (see ADR 0002). Python
3.10+ is needed only for the independent cross-check.

```bash
npm ci
npm run typecheck
npm test
npm run build
python -m venv .venv
.venv/Scripts/python -m pip install icalendar   # .venv/bin/python on POSIX
npm run test:crosscheck
npx playwright install chromium
npm run e2e
```

## Before opening a pull request

- `npm run typecheck`, `npm test` and `npm run test:crosscheck` pass.
- `npm run e2e` passes locally (Chromium).
- New behavior has a fixture and a test. Fixtures live in `fixtures/`.
- No new network request, remote asset or Node-only API in `src/` or
  `apps/web`.
- Conversion behavior changes keep the lossy gate and verification intact.
- The Discovery Bundle schema stays backward compatible within v1. If it must
  change, coordinate with the Purqiek repository and keep the copy byte-identical.

## Commit and branch style

Short-lived branches, descriptive commits, no force pushes to shared branches
and no moving published tags. Releases are tagged only from a green `main`.

## License

By contributing you agree that your contribution is licensed under
Apache-2.0. Do not paste code from incompatible licenses; reference projects
must be attributed and their licenses respected.
