// The asks of «Add habit…» of the Command palette (palette/commands.ts) to the chip «Habits · N» of the input field
// (HabitsChip.tsx, worfy-habits ticket 06). A file of its own, so that the palette does not load the chip.
import { create } from 'zustand'

/** How many chips are on the page, and how many times the palette asked for the field of a new Habit. */
export const useHabitAsks = create<{ chips: number; asks: number }>(() => ({ chips: 0, asks: 0 }))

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
