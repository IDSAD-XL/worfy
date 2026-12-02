// The Schedules of the window's Machine (worfy-schedules ticket 07): main's `schedules.list`, read again on every
// `schedules.changed`. main computes the state and the next date of each (src/main/schedules/store.ts); the window keeps
// nothing of its own. SchedulesView.tsx draws the list; the View button reads its count from here.
import { useEffect } from 'react'
import { create } from 'zustand'
import { failureReason } from '../../shared/ipc/channels'
import type { ScheduleView } from '../../shared/ipc/schedules'
import { invoke, readableReason, showSubscribeError, subscribe } from '../ipc'

export interface SchedulesStore {
  /** Every Schedule the window sees; null until main has answered once. Each answer is a new array. */
  schedules: readonly ScheduleView[] | null
  /** Why the last question got no list; the list read before stays. */
  error: string | null
}

const useSchedulesStore = create<SchedulesStore>(() => ({ schedules: null, error: null }))

let asking = false
/** The list changed after the question under way was asked. */
let askAgain = false

/** Asks for the list. One question at a time: an answer to an earlier one never comes after a later one's. */
async function read(): Promise<void> {
  if (asking) {
    askAgain = true
    return
  }
  asking = true
  do {
    askAgain = false
    const result = await invoke('schedules.list')
    if (result.ok) useSchedulesStore.setState({ schedules: result.value.schedules, error: null })
    else useSchedulesStore.setState({ error: reasonOf('schedules.list', result.error) })
  } while (askAgain)
  asking = false
}

let started = false

/** Subscribes to the changes and reads the list, once per window load: the badge needs it before the view opens. */
function start(): void {
  if (started) return
  started = true
  try {
    subscribe('schedules.changed', () => void read())
  } catch (error) {
    showSubscribeError('schedules.changed', error)
  }
  void read()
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
