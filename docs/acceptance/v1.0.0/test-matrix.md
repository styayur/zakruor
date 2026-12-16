# Test matrix

Reproduction starts with the committed npm lock and [candidate guide](../../engineering/candidate.md). The [commands and exits](evidence/commands.json) and [selected logs](evidence/checks.txt) cover Windows with Node 24.24.0. The independent results deliberately retain two nonzero exits.

| Gate | Execution and observations |
| --- | --- |
| Strict TypeScript and SDK, CLI, web build | Passed on 6fd64aa. Vitest ran 178 tests across ten files. See the [ledger](defect-ledger.md) for test targets. |
| Raw, loss and input bounds | BOM and newline byte comparisons, byte-split Unicode recovery, hostile syntax, duplicate JSON, invalid UTF-8, resource budgets and exclusions in integrity, jcal, raw and convert tests. |
| Seeded properties and fuzzing | Seeds 72656868 and 0x55457265 exercise escaped Unicode, damaged bytes, recurrence permutations and graph mutations. Additional fixtures cover quoting, multi-values, malformed zones and excessive recurrence. Cases are bounded. No exhaustive grammar proof or long-running fuzzer. |
| RFC 5545 and recurrence | [Python cross-check](evidence/crosscheck.json) on 13 fixtures and one bundle and [33 matched instances](evidence/time-crosscheck.json) across nine dateutil cases. A missing zone remains a negative case. |
| RFC 7265 bidirectional interoperability | **Failed** Z-13. The scoped field comparator ran. Raw Python/ical.js comparison and a fourth Java reader recorded changes. See [protocol assessment](protocol-conformance.md). |
| Installation and CLI | [Windows installed package](evidence/rc-installed.json) passed ESM resolution, subprocess calls, stdin, output identity and failure exits. Windows symlink creation was unavailable, NOT_TESTED. [Linux CI smoke](evidence/ci-installed.txt) verified symlinks with its own Linux npm pack. |
| Workbench | Seven Playwright Chromium cases. File picker, drag and drop, original recovery, jCal, guarded export, invalid input and request isolation. |
| Joint and distribution | [Chrome to packaged consumer](joint-verification.md) passed locally. Final main, deployed workbench, public download, installed public SDK and public CLI are NOT_TESTED. |

To repeat strict checks run `node tools/strict-jcal.mjs --sdk <consumer>/node_modules/zakruor/dist/index.js`. Preserve the report even on failure. For the JVM comparison use JDK 21. Obtain the three Maven Central jars given in [the pinned inventory](evidence/biweekly-jcal.json) in test-results/biweekly using their URL basenames. Run `node tools/biweekly-jcal.mjs`. It verifies SHA-256 before use. These probes run separately from the scoped CI checks.
