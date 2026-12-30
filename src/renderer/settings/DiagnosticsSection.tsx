// Settings → Diagnostics (worfy-perf ticket 03, worfy-polish ticket 226): how many times a day, over the last 14 days,
// worfy's main process held its thread longer than 200 ms and a window took 100 ms or more for one frame, with the
// three most frequent task labels of each — from the logs of the watchdog (src/main/perf/watchdog.ts) and of the
// renderer (src/renderer/perf/long-frames.ts) through `diagnostics.blocks` — and the newest lines of both logs with
// their label and length, so right after a freeze it shows whether main or the window held it. Labels and lengths only:
// no path, file name or text of a Project. "Open log folder" opens the logs' folder in Finder; "Record CPU profile"
// records main and this window for 30 s into the same folder, and a second click stops it early. The log files stay on this
// Machine. What leaves it once a day is the daily Report, whose rows stand first (../insights/DailyReports.tsx). Read each
// time the section opens.
import { useEffect, useState, type ReactElement } from 'react'
import { CPU_PROFILE_MS, type BlockDay, type RecentLine } from '../../shared/ipc/diagnostics'
import { DailyReports } from '../insights/DailyReports'
import { reportRows } from '../insights/report-rows'
import { OwnerKey } from '../insights/week/OwnerKey'
import { ownerKeyRow } from '../insights/week/key-row'
import { invoke, readableReason } from '../ipc'
import { Button } from '../theme/Button'
import { SettingRow } from './controls'
import { useSettingsShown, type SettingsRows } from './search'
import type { SettingsGroup, SettingsIconName } from './sections'

export const order = 42
export const title = 'Diagnostics'
export const group: SettingsGroup = 'App'
export const icon: SettingsIconName = 'activity'

export const EMPTY_TEXT = 'No blocks over 200 ms and no frames of 100 ms or more in the last 14 days'

export const searchRows = {
  ...reportRows,
  ownerKey: ownerKeyRow,
  blocks: {
    label: 'Main thread blocks and long frames',
    description:
      'Each time worfy’s main process was busy for more than 200 ms, or a window took 100 ms or more for one frame, by day for the last 14 days, with the tasks that held it most often. The log files stay on this Machine: a daily report has the task, the number and the longest of main’s blocks, and nothing of the frames.',
    words: 'open log folder freeze slow performance',
  },
  profile: {
    label: 'CPU profile',
    description: `Records what worfy’s main process and this window run for ${CPU_PROFILE_MS / 1000} s, into two .cpuprofile files in the log folder.`,
    words: 'record slow performance',
  },
} satisfies SettingsRows

type Read = { state: 'reading' } | { state: 'read'; days: BlockDay[]; rendererDays: BlockDay[]; recent: RecentLine[] } | { state: 'failed'; problem: string }

type Profile = { state: 'idle' } | { state: 'recording' } | { state: 'saved'; saved: number } | { state: 'failed'; problem: string }

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

const labels = (day: BlockDay | undefined): string => (day === undefined ? '' : day.labels.map((each) => `${each.label} × ${each.blocks}`).join(', '))

const pad = (value: number): string => String(value).padStart(2, '0')

/** Local `MM-DD HH:MM:SS` of a line. */
const when = (at: number): string => {
  const date = new Date(at)
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

const SOURCE = { main: 'Main', renderer: 'Window' } as const

/** One row per day of either log, the newest first: main's blocks and the window's long frames side by side. */
function DayRows({ days, rendererDays }: { days: BlockDay[]; rendererDays: BlockDay[] }): ReactElement {
  const dates = [...new Set([...days, ...rendererDays].map((day) => day.day))].sort((a, b) => b.localeCompare(a))
  return (
    <>
      {dates.map((date) => {
        const main = days.find((day) => day.day === date)
        const renderer = rendererDays.find((day) => day.day === date)
        const description = [main && `Main: ${labels(main)}`, renderer && `Window: ${labels(renderer)}`].filter(Boolean).join(' · ')
        const counts = [main && plural(main.blocks, 'block'), renderer && plural(renderer.blocks, 'long frame')].filter(Boolean).join(' · ')
        return (
          <SettingRow key={date} label={date} description={description} testId="settings-diagnostics-day">
            <span>{counts}</span>
          </SettingRow>
        )
      })}
    </>
  )
}

export default function DiagnosticsSection(): ReactElement {
  // The log itself is no setting: a search that finds one of the two rows leaves it out.
  const { whole } = useSettingsShown()
  const [read, setRead] = useState<Read>({ state: 'reading' })
  const [problem, setProblem] = useState<string>()
  const [profile, setProfile] = useState<Profile>({ state: 'idle' })
  useEffect(() => {
    let live = true
    void invoke('diagnostics.blocks').then((result) => {
      if (live) setRead(result.ok ? { state: 'read', ...result.value } : { state: 'failed', problem: readableReason(result.error) })
    })
    return () => {
      live = false
    }
  }, [])
  const openFolder = (): void => {
    setProblem(undefined)
    void invoke('diagnostics.openFolder').then((result) => (result.ok ? undefined : setProblem(readableReason(result.error))))
  }
  // A click while it records asks main again, which stops the recording now; the first call's answer ends it here.
  const recordProfile = (): void => {
    if (profile.state === 'recording') {
      void invoke('diagnostics.cpuProfile')
      return
    }
    setProfile({ state: 'recording' })
    void invoke('diagnostics.cpuProfile').then((result) => setProfile(result.ok ? { state: 'saved', saved: result.value.saved } : { state: 'failed', problem: readableReason(result.error) }))
  }
  return (
    <div data-testid="settings-diagnostics">
      <DailyReports />
      <OwnerKey />
      <SettingRow
        row={searchRows.blocks}
        description={
          problem === undefined ? undefined : (
            <span role="alert">The folder did not open: {problem}</span>
          )
        }
      >
        <Button onClick={openFolder}>Open log folder</Button>
      </SettingRow>
      <SettingRow
        row={searchRows.profile}
        description={
          profile.state === 'recording' ? (
            `Recording for ${CPU_PROFILE_MS / 1000} s what worfy’s main process and this window run…`
          ) : profile.state === 'saved' ? (
            `${plural(profile.saved, 'CPU profile')} saved in the log folder.`
          ) : profile.state === 'failed' ? (
            <span role="alert">The CPU profile was not saved: {profile.problem}</span>
          ) : undefined
        }
      >
        <Button onClick={recordProfile}>{profile.state === 'recording' ? 'Stop and save' : 'Record CPU profile'}</Button>
      </SettingRow>
      {read.state === 'reading' || !whole ? null : read.state === 'failed' ? (
        <p role="alert" className="w-setting-row__description">
          The log could not be read: {read.problem}
        </p>
      ) : (
        <>
          {read.days.length === 0 && read.rendererDays.length === 0 ? (
            <p className="w-setting-row__description" data-testid="settings-diagnostics-empty">
              {EMPTY_TEXT}
            </p>
          ) : (
            <DayRows days={read.days} rendererDays={read.rendererDays} />
          )}
          {read.recent.length > 0 ? <p className="w-setting-row__description">The newest lines of both logs:</p> : null}
          {read.recent.map((line, index) => (
            <SettingRow key={`${line.at}-${index}`} label={when(line.at)} description={`${SOURCE[line.source]} · ${line.label}`} testId="settings-diagnostics-recent">
              <span>{line.ms} ms</span>
            </SettingRow>
          ))}
        </>
      )}
    </div>
  )
}
