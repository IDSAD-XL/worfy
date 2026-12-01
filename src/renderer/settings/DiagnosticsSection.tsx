// Settings → Diagnostics (worfy-perf ticket 03): how many times a day, over the last 14 days, worfy's main process held
// its thread longer than 200 ms, and the three most frequent task labels of each day — from the watchdog's log
// (src/main/perf/watchdog.ts) through `diagnostics.blocks`. "Open log folder" opens that log's folder in Finder. The
// log stays on this Machine; nothing is sent anywhere. Read each time the section opens.
import { useEffect, useState, type ReactElement } from 'react'
import type { BlockDay } from '../../shared/ipc/diagnostics'
import { invoke, readableReason } from '../ipc'
import { Button } from '../theme/Button'
import { SettingRow } from './controls'
import type { SettingsGroup, SettingsIconName } from './sections'

export const order = 42
export const title = 'Diagnostics'
export const group: SettingsGroup = 'App'
export const icon: SettingsIconName = 'activity'

export const EMPTY_TEXT = 'No blocks over 200 ms'

type Read = { state: 'reading' } | { state: 'read'; days: BlockDay[] } | { state: 'failed'; problem: string }

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

export default function DiagnosticsSection(): ReactElement {
  const [read, setRead] = useState<Read>({ state: 'reading' })
  const [problem, setProblem] = useState<string>()
  useEffect(() => {
    let live = true
    void invoke('diagnostics.blocks').then((result) => {
      if (live) setRead(result.ok ? { state: 'read', days: result.value.days } : { state: 'failed', problem: readableReason(result.error) })
    })
    return () => {
      live = false
    }
  }, [])
  const openFolder = (): void => {
    setProblem(undefined)
    void invoke('diagnostics.openFolder').then((result) => (result.ok ? undefined : setProblem(readableReason(result.error))))
  }
  return (
    <div data-testid="settings-diagnostics">
      <SettingRow
        label="Main thread blocks"
        description={
          problem === undefined ? (
            'Each time worfy’s main process was busy for more than 200 ms, by day for the last 14 days, with the tasks that held it most often. The log stays on this Machine.'
          ) : (
            <span role="alert">The folder did not open: {problem}</span>
          )
        }
      >
        <Button onClick={openFolder}>Open log folder</Button>
      </SettingRow>
      {read.state === 'reading' ? null : read.state === 'failed' ? (
        <p role="alert" className="w-setting-row__description">
          The log could not be read: {read.problem}
        </p>
      ) : read.days.length === 0 ? (
        <p className="w-setting-row__description" data-testid="settings-diagnostics-empty">
          {EMPTY_TEXT}
        </p>
      ) : (
        read.days.map((day) => (
          <SettingRow key={day.day} label={day.day} description={day.labels.map((each) => `${each.label} × ${each.blocks}`).join(', ')} testId="settings-diagnostics-day">
            <span>{plural(day.blocks, 'block')}</span>
          </SettingRow>
        ))
      )}
    </div>
  )
}
