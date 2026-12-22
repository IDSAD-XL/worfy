// The asks of «Add habit…» of the Command palette (palette/commands.ts) and of «Don't ask this again» (DontAskAgain.tsx,
// worfy-habits ticket 07) to the chip «Habits · N» of the input field (HabitsChip.tsx, worfy-habits ticket 06). A file
// of its own, so that the palette, the question card and the transcript do not load the chip.
import { create } from 'zustand'
import { dismissToast } from '../toast/toasts'

/**
 * A draft of a Habit for the chip of Project `projectId`: its new Habit's field gets `text`, saved as from a question. It
 * waits here until a chip of the Project takes it into the field or the owner discards it (worfy-polish 292), so a chip
 * that is not on the page, or a field with a text typed in it, loses none.
 */
export interface HabitDraftAsk {
  projectId: string
  text: string
  /** Counts the drafts asked for: its id, and the same text asked twice opens the popover twice. */
  seq: number
}

interface HabitAsks {
  /** How many chips of each Project are on the page. */
  projects: Readonly<Record<string, number>>
  /** How many times the palette asked for the field of a new Habit. */
  asks: number
  /** The drafts no field has taken yet, oldest first. */
  drafts: readonly HabitDraftAsk[]
}

export const useHabitAsks = create<HabitAsks>(() => ({ projects: {}, asks: 0, drafts: [] }))

/** Counts a chip of Project `projectId` on the page; the function it returns counts it off. */
export function chipShown(projectId: string): () => void {
  const by = (state: HabitAsks, step: number) => ({ projects: { ...state.projects, [projectId]: (state.projects[projectId] ?? 0) + step } })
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
  if (!Object.values(useHabitAsks.getState().projects).some((count) => count > 0)) return false
  useHabitAsks.setState((state) => ({ asks: state.asks + 1 }))
  return true
}

let drafted = 0

/** The key of the toast that says draft `seq` waits (DontAskAgain.tsx). */
export const habitDraftToast = (seq: number): string => `habit-draft:${seq}`

/**
 * Hands `text` to the chip of Project `projectId`, which opens its popover with it once the Session view shows, for the
 * owner to edit and save with Enter: nothing is saved here. `opens` is false when no chip of that Project is on the page:
 * the draft waits for one, and the caller tells the owner; else the caller shows the Session view.
 */
export function openHabitDraft(projectId: string, text: string): { opens: boolean; seq: number } {
  const seq = ++drafted
  useHabitAsks.setState((state) => ({ drafts: [...state.drafts, { projectId, text, seq }] }))
  return { opens: (useHabitAsks.getState().projects[projectId] ?? 0) > 0, seq }
}

/** Draft `seq` waits no more: the field took it, or the owner discarded it. Its toast goes too. */
export function dropHabitDraft(seq: number): void {
  useHabitAsks.setState((state) => ({ drafts: state.drafts.filter((each) => each.seq !== seq) }))
  dismissToast(habitDraftToast(seq))
}
