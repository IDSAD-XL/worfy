// claudeHome.subagents on the heavy Session: the first call reads the 142 MB transcript and every
// Subagent file in main, and p99 is over 50 ms. Ticket 04 moves the reading into the worker of the
// transcript index.
// Measured 2026-12-01 on the Linux CI runner (GitHub Actions run 46697301979, linux-tests 4/4): the higher number of its two tries.
import type { KnownViolation } from '../../contract/perf/budget'

export default { scenario: 'subagents', ticket: '04', maxMs: 249, p99Ms: 135.6, speedMs: 14.5 } satisfies KnownViolation
