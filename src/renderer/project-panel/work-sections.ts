// The sections of the Project panel's tab Work (ProjectPanel.tsx, worfy-project-panel ticket 03). The frame draws
// them one under another; a section opens the details of one of its rows in place of the sections, with «← Work»
// back (spec of the Epic: details never open in a third column).
import type { ComponentType, ReactNode } from 'react'
import { InWork } from './InWork'
import { NeedsYou } from './NeedsYou'
import { Results } from './Results'
import { Waiting } from './Waiting'

/** The details a Work section opens in place of the sections. */
export interface WorkDetail {
  title: string
  body: ReactNode
}

export interface WorkSectionProps {
  projectId: string
  /** The Orchestrator's Node, whose conversation the panel stands beside. */
  nodeId: string
  /** The Orchestrator's Session (rail/index.ts, RailBlockProps): its Subagents are the Tickets of a Wave at work. */
  sessionId: string | null
  claudeSessionId?: string | null | undefined
  /** Shows `detail` in place of the sections, with «← Work» back. */
  openDetail: (detail: WorkDetail) => void
}

/** One section of the tab Work; its component draws nothing while it has nothing to show. */
export interface WorkSection {
  id: string
  Component: ComponentType<WorkSectionProps>
}

/**
 * The sections of the tab Work, in order: Needs you (ticket 07), Results (worfy-results ticket 05), In work
 * (ticket 05) and Waiting, folded (worfy-polish ticket 220).
 */
export const WORK_SECTIONS: readonly WorkSection[] = [
  { id: 'needs-you', Component: NeedsYou },
  { id: 'results', Component: Results },
  { id: 'in-work', Component: InWork },
  { id: 'waiting', Component: Waiting },
]
