// The window's side of the weekly analytics (worfy-insights ticket 12): whether this computer has the key of the developer, and
// the weeks read so far. Without a key nothing of it is on the screen: no View button, no row of the Command palette but for
// who types its whole name, no field in Settings. The key itself never comes here (src/shared/ipc/insights-week.ts).
//
// The channels are `local`, so a window on a Project of a Linked machine would show the numbers of its own Machine among the
// things of another one: there the view is not offered at all.
import { useEffect } from 'react'
import { create } from 'zustand'
import type { Week } from '../../../shared/insights/week'
import type { WeekProblem } from '../../../shared/ipc/insights-week'
import { hasPreloadBridge, invoke, readableReason, subscribe, windowMachine } from '../../ipc'
import { setView, useNavigation } from '../../session/navigation'
import { openSettingsField, useSettingsWindow } from '../../settings/settings-window'

export interface WeekStore {
  /** Null until main has answered. */
  has: boolean | null
  /** The field of the key was asked for: it is on its page while Settings are open, also without a key. */
  asked: boolean
  /** Counts the keys that were kept: the view reads again with a new one. */
  keys: number
  /** The week that is shown, by its name; null: the last one that has ended, whichever it is then. */
  chosen: string | null
  reading: boolean
  /** What the last read answered: numbers, or why there are none, or both. */
  shown: { numbers: Week | null; read: string | null; problem: WeekProblem | null } | null
  /** Main did not answer at all. */
  failed: string | null
  /** The weeks read since the window was loaded, by name, each with the time the server gave them. */
  weeks: Readonly<Record<string, { numbers: Week; read: string }>>
  /** The weeks the server has, the newest first. */
  list: Pick<Week, 'running' | 'weeks'> | null
}

const nothing = { chosen: null, reading: false, shown: null, failed: null, weeks: {}, list: null } satisfies Partial<WeekStore>

export const useWeeks = create<WeekStore>(() => ({ has: null, asked: false, keys: 0, ...nothing }))

let started = false
/** The number of the last read: the answer to an earlier one is dropped. */
let latest = 0
/** The weeks asked for only to compare with. */
const compared = new Set<string>()

/** Asks main once per window load, and follows it. */
export function followWeeks(): void {
  if (started || !hasPreloadBridge() || windowMachine() !== null) return
  started = true
  let heard = false
  subscribe('insights.week.changed', (has) => {
    heard = true
    latest += 1
    compared.clear()
    const { keys, chosen } = useWeeks.getState()
    // The view goes with the key.
    if (!has && useNavigation.getState().view === 'week') setView('canvas')
    // Of numbers read by the key that is gone nothing stays.
    useWeeks.setState(has ? { has, keys: keys + 1, reading: false, chosen } : { has, ...nothing })
  })
  void invoke('insights.week.has').then((result) => {
    if (!result.ok) console.error('insights.week.has failed:', result.error)
    else if (!heard) useWeeks.setState({ has: result.value })
  })
}

/** Whether this window has the view: its Machine has a key, and the window shows that Machine. */
export function useWeekly(): boolean {
  useEffect(followWeeks, [])
  return useWeeks((store) => store.has === true)
}

/** What "Show weekly analytics" of the Command palette does here: opens the view, asks for the key, or is not there. */
export function useWeekCommand(): 'view' | 'key' | null {
  useEffect(followWeeks, [])
  const has = useWeeks((store) => store.has)
  return has === null ? null : has ? 'view' : 'key'
}

/** Opens Settings at the field of the key, which stays on its page until they are closed. */
export function askForKey(): void {
  useWeeks.setState({ asked: true })
  openSettingsField('DiagnosticsSection')
  const end = useSettingsWindow.subscribe(({ open }) => {
    if (open) return
    end()
    useWeeks.setState({ asked: false })
  })
}

/** Reads a week and shows it; until the answer the numbers this window has of it, if any. */
export async function readWeek(week: string | null): Promise<void> {
  latest += 1
  const turn = latest
  const { weeks, chosen, shown, list } = useWeeks.getState()
  const known = weeks[week ?? list?.weeks[0] ?? '']
  useWeeks.setState({ chosen: week, reading: true, failed: null, shown: known !== undefined ? { ...known, problem: null } : week === chosen ? shown : null })
  const result = await invoke('insights.week.read', week)
  if (turn !== latest) return
  if (!result.ok) {
    useWeeks.setState({ reading: false, failed: readableReason(result.error) })
    return
  }
  const { numbers, read, problem } = result.value
  const now = useWeeks.getState()
  useWeeks.setState({
    reading: false,
    shown: result.value,
    ...(numbers === null || read === null ? {} : { weeks: { ...now.weeks, [numbers.week]: { numbers, read } } }),
    // Numbers of the disk may be weeks old: they know of fewer weeks than an answer of the server.
    ...(numbers === null || (problem !== null && now.list !== null) ? {} : { list: { running: numbers.running, weeks: numbers.weeks } }),
  })
  if (numbers !== null) void readBefore(numbers.week)
}

/** The week before `week` on the list of the server; undefined when it has none. */
export const weekBefore = (list: WeekStore['list'], week: string): string | undefined => list?.weeks.find((each) => each < week)

/** Reads the week before without showing it, once: the details of a Feature name both. */
async function readBefore(week: string): Promise<void> {
  const before = weekBefore(useWeeks.getState().list, week)
  if (before === undefined || compared.has(before) || useWeeks.getState().weeks[before] !== undefined) return
  compared.add(before)
  const { keys, has } = useWeeks.getState()
  const result = await invoke('insights.week.read', before)
  const now = useWeeks.getState()
  if (now.keys !== keys || now.has !== has || !result.ok) return
  const { numbers, read } = result.value
  if (numbers !== null && read !== null) useWeeks.setState({ weeks: { [numbers.week]: { numbers, read }, ...now.weeks } })
}
