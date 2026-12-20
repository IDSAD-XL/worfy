// The asks of «Add habit…» of the Command palette (palette/commands.ts) and of «Don't ask this again» (DontAskAgain.tsx,
// worfy-habits ticket 07) to the chip «Habits · N» of the input field (HabitsChip.tsx, worfy-habits ticket 06). A file
// of its own, so that the palette, the question card and the transcript do not load the chip.
import { create } from 'zustand'

/** A draft of a Habit for the chip of Project `projectId`: its new Habit's field gets `text`, saved as from a question. */
export interface HabitDraftAsk {
  projectId: string
  text: string
  /** Counts the drafts asked for, so the same text asked twice opens the popover twice. */
  seq: number
}

interface HabitAsks {
  /** How many chips are on the page. */
  chips: number
  /** How many chips of each Project are on the page. */
  projects: Readonly<Record<string, number>>
  /** How many times the palette asked for the field of a new Habit. */
  asks: number
  /** The last draft asked for; null before the first. */
  draft: HabitDraftAsk | null
}

export const useHabitAsks = create<HabitAsks>(() => ({ chips: 0, projects: {}, asks: 0, draft: null }))

/** Counts a chip of Project `projectId` on the page; the function it returns counts it off. */
export function chipShown(projectId: string): () => void {
  const by = (state: HabitAsks, step: number) => ({ chips: state.chips + step, projects: { ...state.projects, [projectId]: (state.projects[projectId] ?? 0) + step } })
  useHabitAsks.setState((state) => by(state, 1))
  return () => useHabitAsks.setState((state) => by(state, -1))
}

/** Whether a chip of Project `projectId` is on the page: a draft for it has a popover to open in. */
export const useHabitChipOf = (projectId: string | null | undefined): boolean => useHabitAsks((state) => projectId != null && (state.projects[projectId] ?? 0) > 0)

/**
 * Opens the popover of the chip with the focus in the new Habit's field; false when no chip is on the page (the Session
 * view shows no running Session of a Project). The Session view stays mounted while another view shows, so the chip
 * of its Session is there to be asked; the caller shows the Session view.
 */
export function openAddHabit(): boolean {
  if (useHabitAsks.getState().chips === 0) return false
  useHabitAsks.setState((state) => ({ asks: state.asks + 1 }))
  return true
}

/**
 * Opens the popover of the chip of Project `projectId` with `text` in the new Habit's field, for the owner to edit and
 * save with Enter: nothing is saved here. False when no chip of that Project is on the page; the caller shows the
 * Session view.
 */
export function openHabitDraft(projectId: string, text: string): boolean {
  if ((useHabitAsks.getState().projects[projectId] ?? 0) === 0) return false
  useHabitAsks.setState((state) => ({ draft: { projectId, text, seq: (state.draft?.seq ?? 0) + 1 } }))
  return true
}
