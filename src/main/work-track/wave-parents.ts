// The Waves of a Run's Journal as the parents of the turns and Subagents of the Session each went to (worfy-work-track
// ticket 08): Work track (service.ts) and the Limits ledger (src/main/usage/ledger-view.ts, also in the transcript
// index's worker thread) place them so. No Electron, git or GitHub module here: the worker bundles it.
import type { WorkFact } from '../../shared/work-track/facts'

type Iso = string

/** A Wave of a Journal, with what tells it from a marker. */
export interface JournalWave {
  fact: WorkFact
  epic: string
  tickets: readonly string[]
}

/**
 * The turns and Subagents with the Wave of a Run they were part of as their parent: of the Session the
 * Wave went to, begun within it, with no parent and no Epic of their own.
 */
export function withWaveParents(facts: readonly WorkFact[], waves: readonly JournalWave[], now: Iso): WorkFact[] {
  const bySession = new Map<string, WorkFact[]>()
  for (const { fact } of waves) if (fact.session !== null) bySession.set(fact.session, [...(bySession.get(fact.session) ?? []), fact])
  return facts.map((fact) => {
    if ((fact.kind !== 'turn' && fact.kind !== 'subagent') || fact.session === null || fact.parent !== undefined || fact.epic !== undefined) return fact
    const at = Date.parse(fact.start)
    const wave = bySession.get(fact.session)?.find((candidate) => at >= Date.parse(candidate.start) && at <= Date.parse(candidate.end ?? now))
    return wave === undefined ? fact : { ...fact, parent: wave.id }
  })
}
