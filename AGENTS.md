# Agent guide

This repository is maintained with AI assistance. These invariants are binding
for any agent or contributor.

## Commands

```bash
eval "$(fnm env)"          # this machine; not needed in CI
npm ci
npm run typecheck          # root + web app
npm test                   # Vitest
npm run build              # SDK, CLI, web
npm run test:crosscheck    # needs .venv with icalendar
npm run e2e                # Playwright Chromium
```

Build the SDK before running `test:crosscheck`; it imports `dist/index.js`.

## Invariants

- Never present reserialized output as the original file. Original bytes are
  returned only by `restoreOriginal`/the Original download.
- Never convert floating or zoned times into an implied UTC instant.
- Never invent events or times, including when importing Discovery Bundles.
- Lossy conversion stays blocked by default. Do not weaken this gate.
- `PRESERVED` is not `UNDERSTOOD`. Keep capability statements honest.
- The schema in `schemas/purqiek-discovery-1.schema.json` is normative for the
  pair of projects. Purqiek must carry a byte-identical copy.
- `apps/web` is static and local-only: no backend calls, telemetry, remote
  fonts or third-party scripts.
- Do not add a third repository or a shared runtime package between Zakruor
  and Purqiek.

## Tests and evidence

- Add fixtures to `fixtures/` rather than hard-coding long strings in tests.
- Time-sensitive tests must use fixed times (no `Date.now()` assertions).
- A gate is PASS only when it ran in this revision. Record unexecuted checks
  as NOT_TESTED.
- Never move or rewrite a published tag; never force push a release branch.
- E2E against a deployed site must use `ZAKRUOR_BASE_URL`; do not hard-code
  localhost or the site root into tests.

## Style

- TypeScript strict, ESM with `.js` specifiers, no Node-only APIs in `src/`.
- Prefer small pure functions. Avoid speculative abstractions.
- Comments only for non-obvious constraints; no change-log comments.

## Documentation

Update existing guides first. Verify examples against the implementation and distinguish released features from development work. Keep key facts aligned across README translations. Link to the canonical design and change history. Keep temporary reports, agent handoffs and historical checklists out of READMEs.
