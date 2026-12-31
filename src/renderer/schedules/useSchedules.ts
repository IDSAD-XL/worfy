// The Schedules of the window's Machine (worfy-schedules ticket 07): main's `schedules.list`, read again on every
// `schedules.changed`, and on `projects.changed`: a Linked machine sees only the Schedules of the Projects it sees. main computes the state and the next date of each (src/main/schedules/store.ts); the window keeps
// nothing of its own. SchedulesView.tsx draws the list; the View button reads its count from here.
import { useEffect } from 'react'
import { create } from 'zustand'
import { failureReason } from '../../shared/ipc/channels'
import type { ScheduleView } from '../../shared/ipc/schedules'
import { invoke, readableReason, showSubscribeError, subscribe } from '../ipc'

export interface SchedulesStore {
  /** Every Schedule the window sees; null until main has answered once. Each answer is a new array. */
  schedules: readonly ScheduleView[] | null
  /** The time zone of the Machine; null until then too. */
  timeZone: string | null
  /** Why the last question got no list; the list read before stays. */
  error: string | null
}

const useSchedulesStore = create<SchedulesStore>(() => ({ schedules: null, timeZone: null, error: null }))

/** The questions under way; null when there is none. */
let asking: Promise<void> | null = null
/** The list is asked for after the question under way was asked. */
let askAgain = false

async function ask(): Promise<void> {
  do {
    askAgain = false
    const result = await invoke('schedules.list')
    if (result.ok) useSchedulesStore.setState({ ...result.value, error: null })
    else useSchedulesStore.setState({ error: reasonOf('schedules.list', result.error) })
  } while (askAgain)
  asking = null
}

/**
 * Reads the list again; done when a question asked after this call is answered. One question at a time: an answer to an
 * earlier one never comes after a later one's.
 */
export function readSchedules(): Promise<void> {
  if (asking !== null) askAgain = true
  else asking = ask()
  return asking
}

/** Retry of a read that failed: the reason goes, and the view says that it reads. */
export function readSchedulesAgain(): void {
  useSchedulesStore.setState({ error: null })
  void readSchedules()
}

let started = false

/** Subscribes to the changes and reads the list, once per window load: the badge needs it before the view opens. */
function start(): void {
  if (started) return
  started = true
  for (const channel of ['schedules.changed', 'projects.changed'] as const) {
    try {
      subscribe(channel, () => void readSchedules())
    } catch (error) {
      showSubscribeError(channel, error)
    }
  }
  void readSchedules()
}

/** The list and why it could not be read; the first call starts the reading. */
export function useSchedules(): SchedulesStore {
  useEffect(start, [])
  return useSchedulesStore()
}

/** The Schedules that wait for the person: those in Needs Accept, and those paused after failed runs. */
export function useSchedulesNeedYou(): number {
  useEffect(start, [])
  return useSchedulesStore((store) => store.schedules?.filter(needsYou).length ?? 0)
}

const needsYou = ({ state, paused }: ScheduleView): boolean => state === 'Needs Accept' || (state === 'Paused' && paused?.kind === 'failures')

/** Why main refused, or could not be reached, as a person reads it. */
export const reasonOf = (channel: string, error: string): string => readableReason(failureReason(channel, error))
