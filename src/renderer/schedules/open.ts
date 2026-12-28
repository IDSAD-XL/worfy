// Opening the Schedules view on one Schedule (worfy-polish ticket 543): a line of Needs you of the Project panel names a
// Schedule, and the view holds those of every Project. SchedulesView.tsx takes the ask once the view is on screen and the
// list is read: it scrolls to the card and puts the focus on it.
import { create } from 'zustand'
import { setView } from '../session/navigation'

export interface AskedSchedule {
  /** The Schedule the view was last opened on; null before the first. */
  id: string | null
  /** The view has not gone to its card yet. */
  waits: boolean
}

export const useAskedSchedule = create<AskedSchedule>(() => ({ id: null, waits: false }))

/** Opens the view, on the card of Schedule `id` when one is given. */
export function openSchedules(id?: string): void {
  useAskedSchedule.setState(id === undefined ? { id: null, waits: false } : { id, waits: true })
  setView('schedules')
}
