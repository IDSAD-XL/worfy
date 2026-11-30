// The calibration of the Limits ledger the app computed last (Epic worfy-limits-ledger, ticket 10): `k` of the current
// 7-day window, as the last `ledger.read` of any Project found it (src/main/ipc/ledger.ts). The calibration divides
// the window by every response of this Machine, whichever Project asked, so the Assistant's section and Settings →
// Assistant take the Assistant's share of the week from it (withLedgerShare of src/shared/assistant/budget.ts; owner's
// decision 2026-11-28, Q8 (a)) without reading the transcripts again. The chips of the Canvas read the ledger every
// few minutes (src/renderer/canvas/badges/limits-share.ts), which keeps it fresh. Only in memory (ADR-0092).
import type { LedgerCalibration } from '../../shared/ipc/ledger'

let last: LedgerCalibration | null = null

export function noteCalibration(calibration: LedgerCalibration): void {
  last = calibration
}

/** The calibration of the last read; null before any. */
export const lastCalibration = (): LedgerCalibration | null => last
