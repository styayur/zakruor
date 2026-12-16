# Security and supply chain

No CLI or SDK component needs a calendar service. Files and diagnostics can include personal data. Keep source bytes and exports separate. The CLI checks aliases and stages single-file writes. The Linux symlink probe succeeded. Windows symlink creation was NOT_TESTED. No filesystem race freedom across hostile concurrent local writers is claimed.

The [built web scan](evidence/web-surface.json) shows one fetch call in the local Vite module-preload helper and one Function constructor in Ajv's compilation of the bundled schema. No remote import, beacon, socket, remote font or script reference was found. The browser tests observed no cross-origin requests. The static HTML has no embedded CSP. Hosts forbidding runtime code generation can block this Ajv build. A precompiled validator and a separate deployment CSP test remain follow-up work. A production server response policy was NOT_TESTED.

The Apache-2.0 project retains the npm lock. The license audit counted 102 packages, seven runtime, zero missing or disallowed. The optional Java test uses SHA-256-pinned Biweekly 0.6.8, Vinnie 2.0.2 and Jackson Core 2.23.0 with [dependency and notice inventory](evidence/biweekly-jcal.json). The jars stay out of product assets. The audit of npm dependencies does not cover the JDK or Python environment.

A secret-scanner descriptor race was corrected. The first JVM probe triggered additional CodeQL alerts [2](https://github.com/styayur/zakruor/security/code-scanning/2) and [3](https://github.com/styayur/zakruor/security/code-scanning/3). The revised tool reads preinstalled bytes, checks the pinned digest and stages them in a fresh directory. Offline replay gives the same comparison report. No alert was dismissed.

## Recorded checks

[CI](https://github.com/styayur/zakruor/actions/runs/48954713189) and [CodeQL](https://github.com/styayur/zakruor/actions/runs/48954713199) completed successfully for a58efe9. The [recorded API snapshot](evidence/github.json) shows no open PR alerts. [Main alert 1](https://github.com/styayur/zakruor/security/code-scanning/1) remained open on the unmerged base. Check the [live PR checks](https://github.com/styayur/zakruor/pull/2/checks) for subsequent evidence-only commits.

The [command record](evidence/commands.json) and [log extracts](evidence/checks.txt) include license, secret-pattern, version and npm audit checks. No npm vulnerability was reported. Pattern scanning cannot prove absence of secrets. Test data contains synthetic examples only. ZIP member review excluded traversal paths, absolute names, backslashes, case-folded duplicates and symbolic links. See [local artifact review](release-verification.md).

The PR incorporates the previously reviewed workflow isolation identified in the [commit log](evidence/changed-files.txt). CI uses a committed lock and SHA-pinned actions. Publication is separated from building and verifies the tag's main ancestry and same-run checksums. No tag workflow was exercised. Existing PR 1 was left alone.
