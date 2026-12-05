// The step of a work row in In work of the Project panel (worfy-project-panel ticket 02; spec, «In work»): the Stage
// kinds of the Pipeline (ADR-0067, src/shared/workflow/pipeline.ts) folded into three steps — Working, PR, Landing.
// Pure: no Node, no DOM.
import type { StageKind } from '../workflow/pipeline'

/** The steps of a work row, in the order the row draws them. */
export const WORK_STEPS = ['working', 'pr', 'landing'] as const
export type WorkStep = (typeof WORK_STEPS)[number]

/** The step of each Stage kind; Queued and Done have none — such a Ticket is not in work. */
export const STAGE_STEPS: Readonly<Record<StageKind, WorkStep | null>> = {
  queued: null,
  implementing: 'working',
  ci: 'pr',
  'agent-review': 'pr',
  'human-review': 'pr',
  check: 'pr',
  release: 'pr',
  'gate-merge': 'landing',
  'awaiting-merge': 'landing',
  deploy: 'landing',
  closing: 'landing',
  done: null,
}

/** The step of a Ticket on a Stage of `kind`; null on Queued and Done. */
export const stepOf = (kind: StageKind): WorkStep | null => STAGE_STEPS[kind]
