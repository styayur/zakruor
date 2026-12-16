# Performance and resource limits

[Seven-sample comparison](evidence/bench-integrity.json) on Node 24.24.0, Windows x64. Run `node tools/benchmark-integrity.mjs` after building. The tool reads baseline source from Git, bundles it in an isolated folder and compares the current build on identical inputs. The baseline has weaker checks.

| Workload | Main median ms | Candidate median ms | Main / candidate CPU ms at median wall time | Candidate heap change in that sample |
| --- | ---: | ---: | ---: | ---: |
| Basic ICS to jCal | 1.119 | 3.184 | 0 / 0 | 1,156,360 B |
| Inspect 208,293 B attendee calendar | 21.239 | 22.263 | 31 / 78 | 17,902,192 B |
| Project 3,500 candidates, 1,847,206 B | 105.659 | 360.746 | 157 / 406 | 29,889,016 B |

Large projection costs 255.087 ms more at the median, about 3.4 times the previous time. Validation now includes graph, field, conversion and output checks. This measurement cannot attribute time to each phase. A large synchronous import can visibly delay interaction. Profile graph checks and repeated parsing before optimizing. Do not disable verification to regain throughput.

[The 50-iteration microbenchmarks](evidence/performance.json) cover direct conversion, restoration and preview. The 7,326-byte bundle takes 1.537 ms at the median, with 2.505 ms p95. The process ended with 198.2 MiB RSS and 65.5 MiB used heap. CPU granularity can yield zero on short samples. Heap deltas include GC and are not peak memory. Cross-device and prolonged soak tests are NOT_TESTED.

Tests exercise byte, depth, occurrence, parameter and physical line limits, malformed UTF-8 and excessive repetition. See [limits in the raw reader](../../../src/document/raw.ts) and [temporal caps](../../engineering/time-semantics.md). No limits were increased for the benchmark.
