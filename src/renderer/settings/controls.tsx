// The shared parts of Settings sections: a row with a label, a hint and its control, and a
// switch. Every section builds from these, so the sections look alike: a slider, a SettingSwitch
// or a Select goes into a SettingRow.
import type { ReactNode } from 'react'
import { useSettingsShown, type SettingsRow } from './search'
import './settings.css'

interface SettingRowParts {
  /** The control at the right: a slider, a SettingSwitch, a Select, a value. */
  children: ReactNode
  /** The control is disabled: the label and the hint are dimmed with it. */
  disabled?: boolean
  testId?: string
}

/** A setting, by its entry of the section's `searchRows` (search.ts). */
interface IndexedRowProps extends SettingRowParts {
  row: SettingsRow
  /** The label with markup; the entry's text otherwise. */
  label?: ReactNode
  /** One or two lines under the label, in 12 px secondary text; the entry's when left out. */
  description?: ReactNode
}

/** A row of what worfy keeps, not a setting with a name of its own: a Linked machine, a day of a log. */
interface LiveRowProps extends SettingRowParts {
  row?: undefined
  label: ReactNode
  description?: ReactNode
}

export type SettingRowProps = IndexedRowProps | LiveRowProps

/**
 * One setting: the label and its hint on the left, the control on the right. A row the search of the window did not find
 * is hidden, not taken away: what is typed in it, and what its section does with its control, stay.
 */
export function SettingRow({ row, label = row?.label, description = row?.description, children, disabled = false, testId }: SettingRowProps) {
  const { whole, shows } = useSettingsShown()
  return (
    <div className="w-setting-row" data-testid={testId} data-setting={row?.label} data-disabled={disabled ? '' : undefined} hidden={!(whole || (row !== undefined && shows(row)))}>
      <div className="w-setting-row__text">
        <div className="w-setting-row__label">{label}</div>
        {description !== undefined ? <div className="w-setting-row__description">{description}</div> : null}
      </div>
      <div className="w-setting-row__control">{children}</div>
    </div>
  )
}

export interface SettingSwitchProps {
  /** The accessible name: what the switch turns on. */
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  /** The tooltip, which a screen reader reads as the description: why a disabled switch is disabled. */
  title?: string
  testId?: string
}

/** An on/off switch; a click asks for the other value, a disabled switch asks for nothing. */
export function SettingSwitch({ label, checked, onChange, disabled = false, title, testId }: SettingSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      className="w-setting-switch"
      aria-checked={checked}
      aria-label={label}
      title={title}
      data-testid={testId}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked)
      }}
    >
      <span aria-hidden="true" className="w-setting-switch__thumb" />
    </button>
  )
}
