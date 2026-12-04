// The sections of the Project panel's tab Work (ProjectPanel.tsx, worfy-project-panel ticket 03). The frame draws
// them one under another; a section opens the details of one of its rows in place of the sections, with «← Work»
// back (spec of the Epic: details never open in a third column).
import type { ComponentType, ReactNode } from 'react'

/** The details a Work section opens in place of the sections. */
export interface WorkDetail {
  title: string
  body: ReactNode
}

export interface WorkSectionProps {
  projectId: string
  /** Shows `detail` in place of the sections, with «← Work» back. */
  openDetail: (detail: WorkDetail) => void
}

/** One section of the tab Work; its component draws nothing while it has nothing to show. */
export interface WorkSection {
  id: string
  Component: ComponentType<WorkSectionProps>
}

/** The sections of the tab Work, in order: Needs you (ticket 07) and In work (ticket 05) come here. */
export const WORK_SECTIONS: readonly WorkSection[] = []
