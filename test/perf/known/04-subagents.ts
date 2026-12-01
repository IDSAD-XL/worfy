// claudeHome.subagents on the heavy Session: the first call reads the 142 MB transcript and every
// Subagent file in main, and p99 is over 50 ms. Ticket 04 moves the reading into the worker of the
// transcript index.
// Measured 2026-12-01 on a Mac: the highest of three runs of test/contract/main-thread-budget.test.ts.
import type { KnownViolation } from '../../contract/perf/budget'

export default { scenario: 'subagents', ticket: '04', maxMs: 128.9, p99Ms: 71.7, speedMs: 10.8 } satisfies KnownViolation
