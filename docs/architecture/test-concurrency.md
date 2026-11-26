# Test concurrency

The workspace test runner prepares the native service once, then runs Runtime,
Host, TLS conformance and the remaining package lane in their established order.
Individual test files remain isolated. Parallelism is a scheduling decision, not
permission to share stores, fixture ports, credentials or global fetch state.

Default scheduling uses one CPU/memory-derived worker budget:

- At most half of available logical CPUs, capped at eight workers.
- At least 2 GiB of total RAM per worker, with a minimum of one worker.
- Runtime and Host each receive that budget while their stage runs alone.
- The remaining lane runs at most four packages concurrently, dividing the same
  worker budget between them. Each active package receives at least one worker.
- TLS conformance and installed/native-effect acceptance retain their own explicit
  isolation constraints; this policy does not parallelize shared external effects.

For the current 18-core/64-GiB development machine this means eight workers in a
single-package stage, then four packages with two workers each. The policy adapts
downward for smaller CI machines. It uses total memory for a stable process-start
budget; changing free-memory readings during a test run never reshuffles workers.
This is a conservative default, not a guarantee against unrelated system pressure.

Existing deliberate overrides remain: `WANEX_TEST_CONCURRENCY` selects concurrent
packages, and forwarded `--maxWorkers` arguments select each package's worker
limit. Explicit overrides can exceed the default aggregate budget. Direct package
commands keep their own Vite+/Vitest defaults unless the caller supplies flags.
Do not disable file isolation, loosen timeouts or weaken assertions to accommodate
parallel execution.

The executable policy and low-resource/override tests live in `scripts/test.mjs`
and `scripts/test-runner.test.mjs`. Implementation 1987 records actual acceptance
and timings. One Host run fell from 149.82 seconds at one worker to 45.64 seconds
at eight with all 740 tests passing; these individual runs establish a useful
local observation, not a controlled performance benchmark.


The final fresh complete workspace verification passed under this policy:
`/tmp/wanex-title-verify-closure.log`, exit 0, ending `wanex verify passed`.
All 3,012 sealed source/test/config/API files remained identical. Packaged Server,
four SDK consumers, installed TUI credential cleanup and SDK determinism passed
in their established ordered stages. No further concurrency increase is justified
without new measurements; shared artifact and credential effects remain ordered.
