// The waits for the Limits over a restart worfy makes itself (worfy-polish ticket 447). Auto-continue keeps the wait of an
// Orchestrator in memory (src/main/agent/orchestrator-continue.ts): nothing works meanwhile, so "Restart when idle" and
// the restart at a Wave boundary come right then, and the continuation at the reset would never go. The quit for an
// Update (quitForUpdate, src/main/ipc/update.ts: "Restart now" and the roll back go through it too) therefore writes the
// waits of the moment into the Update state, and the start after takes them, once (waitOnForLimits,
// src/main/agent/app-orchestrators.ts). Any other quit writes nothing: a person who quits worfy ends the waits.
import type { UpdateState } from '../../shared/ipc/update'
import { appNow } from '../clock'
import { changeUpdateState, readUpdateState } from './state'

export type KeptLimitsWait = NonNullable<UpdateState['limitsWaits']>['waits'][number]

let waitsNow: () => readonly KeptLimitsWait[] = () => []

/** `read` answers the waits that go on, asked when worfy quits for an Update. */
export function keepsLimitsWaits(read: () => readonly KeptLimitsWait[]): void {
  waitsNow = read
}

/** Writes the waits that go on into the state in `stateFile`. A failure is logged: it holds no restart. */
export function keepLimitsWaits(stateFile: string, now: number = appNow()): void {
  try {
    const waits = waitsNow()
    if (waits.length > 0) changeUpdateState((state) => ({ ...state, limitsWaits: { at: now, waits: [...waits] } }), stateFile)
  } catch (error) {
    console.warn('[update] the waits for the Limits could not be kept for the start after the restart', error)
  }
}

/** Takes the waits kept in `stateFile` out of it; none of a restart asked at `before` or earlier. */
export function takeLimitsWaits(stateFile: string, before: number): readonly KeptLimitsWait[] {
  const kept = readUpdateState(stateFile).limitsWaits
  if (kept === undefined) return []
  changeUpdateState((state) => ({ ...state, limitsWaits: undefined }), stateFile)
  return kept.at > before ? kept.waits : []
}
