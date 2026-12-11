# ADR 0007: Vite static workbench with relative base

Status: accepted (2026-12-11)

## Context

The web playground must run entirely in the browser, support drag/drop,
inspection, conversion, downloads and bundle import, and deploy to GitHub
Pages without a backend. Tests must not hard-code localhost or the site root.

## Decision

Use Vite 8 with `base: "./"`, root `apps/web`, output `dist-web/`. The app uses
vanilla TypeScript DOM APIs and imports the SDK through a build-time alias.
Playwright E2E runs against `vite preview` locally, or against
`ZAKRUOR_BASE_URL` for the deployed site, always navigating relative (`"./"`).

## Consequences

- The same build works at `/` and `/zakruor/`.
- No framework runtime is needed for a small workbench.
- Assets are content-hashed; the static site has no external fetches.
