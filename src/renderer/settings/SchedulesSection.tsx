// Settings → Schedules (worfy-schedules ticket 04): the thresholds of the Limits a scheduled run starts under, of every
// Schedule that has none of its own. "5-hour window threshold" — 80 % until the person picks another; "Weekly threshold" —
// off until they pick a share. They are an app setting of this Machine (`scheduleLimits`,
// src/shared/settings/app-settings.ts) that main reads right before a run starts (src/main/schedules/limits.ts). A
// threshold set outside the offered values (by hand in app-settings.json) is shown as it is.
import { useState } from 'react'
import { scheduleThresholdsOf, type AppSettingsPatch } from '../../shared/settings/app-settings'
import { Select, type SelectOption } from '../theme/Select'
import { SettingRow } from './controls'
import { setAppSettings, useAppSettings } from './useAppSettings'
import type { SettingsRows } from './search'
import type { SettingsGroup, SettingsIconName } from './sections'

export const order = 73
export const title = 'Schedules'
export const group: SettingsGroup = 'Workflow'
export const icon: SettingsIconName = 'clock'

export const FIVE_HOUR_LABEL = '5-hour window threshold'
export const WEEK_LABEL = 'Weekly threshold'

export const searchRows = {
  fiveHour: {
    label: FIVE_HOUR_LABEL,
    description: 'A scheduled run does not start while this much of the 5-hour window is used, and its history says why. A run that has started goes on.',
    words: 'Limits percent',
  },
  week: { label: WEEK_LABEL, description: 'The same for the weekly window. A schedule can have thresholds of its own in place of both.', words: 'Limits percent 7-day' },
} satisfies SettingsRows

/** The offered thresholds, percent of a window. */
const SHARES = [50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100] as const
const OFF = 'off'

/** The options of a threshold, with the current one among them when it is not one of the offered. */
function shareOptions(current: number | null): SelectOption[] {
  return [...new Set<number>([...SHARES, ...(current === null ? [] : [current])])].sort((a, b) => a - b).map((value) => ({ value: String(value), label: `${value} %` }))
}

export default function SchedulesSection() {
  const fiveHour = useAppSettings((settings) => scheduleThresholdsOf(settings).fiveHour)
  const week = useAppSettings((settings) => scheduleThresholdsOf(settings).week)
  const [problem, setProblem] = useState<string>()
  const choose = (scheduleLimits: AppSettingsPatch['scheduleLimits']): void => {
    void setAppSettings({ scheduleLimits }).then(setProblem)
  }

  return (
    <>
      <SettingRow row={searchRows.fiveHour} testId="settings-schedules-five-hour-row">
        <Select aria-label={FIVE_HOUR_LABEL} value={String(fiveHour)} options={shareOptions(fiveHour)} onChange={(value) => choose({ fiveHour: Number(value) })} data-testid="settings-schedules-five-hour" />
      </SettingRow>
      <SettingRow row={searchRows.week} testId="settings-schedules-week-row">
        <Select
          aria-label={WEEK_LABEL}
          value={week === null ? OFF : String(week)}
          options={[{ value: OFF, label: 'Off' }, ...shareOptions(week)]}
          onChange={(value) => choose({ week: value === OFF ? null : Number(value) })}
          data-testid="settings-schedules-week"
        />
      </SettingRow>
      {problem !== undefined ? (
        <p role="alert" className="w-setting-row__description" data-testid="settings-schedules-problem">
          Not saved: {problem}
        </p>
      ) : null}
    </>
  )
}
