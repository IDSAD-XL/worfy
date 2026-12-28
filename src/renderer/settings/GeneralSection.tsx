// Settings → General: the interface scale of this Machine (a slider, 80–150 % by steps of 10 %),
// «Open worfy on», the view a window starts on (`openOn`, worfy-project-panel ticket 11), whether the version popover of the footer shows worfy's own memory (worfy-ui ticket 20; worfy-layout ticket 03), when an Epic of the sidebar without work
// moves into the folded «Older» group (`epicsOlderAfter`, worfy-polish ticket 98), Reset layout of the View buttons
// (`viewButtons`, worfy-layout ticket 05), the build version
// (`app.version`), numbered as the version chip shows it with the build version next to it (worfy-update
// ticket 14), and, under it, the block "Updates" (worfy-update ticket 09, UpdatesBlock.tsx). On Windows only, before the
// version, the two switches of the background while Schedules are active and of the start at sign-in (worfy-schedules
// ticket 11).
import { useEffect, useRef, useState } from 'react'
import { failureReason } from '../../shared/ipc/channels'
import { DEFAULT_VIEW_BUTTONS, isDefault, sameViewButtons } from '../../shared/layout/view-buttons'
import { buildVersionTooltip, numberedVersion } from '../../shared/version-number'
import {
  backgroundWhileScheduledOf,
  epicsOlderAfterOf,
  INTERFACE_SCALE_MAX,
  INTERFACE_SCALE_MIN,
  INTERFACE_SCALE_STEP,
  openOnOf,
  startAtSignInOf,
  type EpicsOlderAfter,
  type OpenOn,
} from '../../shared/settings/app-settings'
import { invoke } from '../ipc'
import { currentPlatform } from '../platform'
import { Button } from '../theme/Button'
import { Select, type SelectOption } from '../theme/Select'
import { SettingRow, SettingSwitch } from './controls'
import { UpdatesBlock, updateRows } from './UpdatesBlock'
import { formatScale, scaleToPercent } from './interface-scale'
import { setAppSettings, useAppSettings } from './useAppSettings'
import type { SettingsRow, SettingsRows } from './search'
import type { SettingsGroup, SettingsIconName } from './sections'

export const order = 10
export const title = 'General'
export const group: SettingsGroup = 'App'
export const icon: SettingsIconName = 'sliders'

export const OPEN_ON_LABEL = 'Open worfy on'
export const OLDER_AFTER_LABEL = 'Fold Epics without work after'

const onWindows = (): boolean => currentPlatform() === 'windows'

export const searchRows = {
  scale: { label: 'Interface scale', description: 'Zooms the whole window.', words: 'zoom font size text size bigger smaller larger' },
  openOn: { label: OPEN_ON_LABEL, description: 'The view a new window starts on. Changing the Project keeps the view you are in.', words: 'start view Orchestrator Canvas' },
  memory: {
    label: 'Memory in the version popover',
    description: "Shows how much memory worfy's own processes use, in the popover of the version chip. Terminal sessions are not counted.",
    words: 'RAM usage footer',
  },
  older: {
    label: OLDER_AFTER_LABEL,
    description:
      'An Epic with no status change for this long and no Ticket in work moves into «Older» at the bottom of the Epics in the sidebar. Never keeps every Epic in the list.',
    words: 'hide old',
  },
  viewButtons: {
    label: 'View buttons',
    description: 'Puts Canvas and Session back in the header, Pull requests, Jira and Acceptance on the sidebar, Pipeline, Runs and Schedules in the footer.',
    words: 'reset layout default toolbar',
  },
  background: {
    label: 'Keep worfy running in the background while schedules are active',
    description: 'Closing the window leaves worfy in the tray while a schedule is active, so its runs still start. Open worfy and Quit are in the menu of the tray icon.',
    available: onWindows,
  },
  startAtSignIn: {
    label: 'Start worfy when I sign in',
    description: 'With the background on and a schedule active, worfy starts in the tray without a window.',
    words: 'login autostart startup launch',
    available: onWindows,
  },
  version: { label: 'Version', description: 'The build of worfy on this Machine.', words: 'about commit number' },
  ...updateRows,
} satisfies SettingsRows

type Version = { kind: 'loading' } | { kind: 'ok'; version: string; number?: number | undefined } | { kind: 'failed'; reason: string }

/**
 * The interface scale: a native range input and the value next to it. While the thumb is dragged
 * only the value changes; the scale is applied when the browser reports `change` — the thumb was
 * let go, or a key made a step. Applied on every `input`, the window would zoom under the pointer,
 * the slider would move away from it, and the value would jump.
 */
function InterfaceScaleRow() {
  const scale = useAppSettings((settings) => settings.interfaceScale)
  // The percent under the thumb from the first `input` until main has answered the `change`;
  // undefined when the slider shows the scale in force.
  const [dragged, setDragged] = useState<number>()
  const [problem, setProblem] = useState<string>()
  const slider = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const element = slider.current
    if (element === null) return undefined
    // React's onChange is the browser's `input` event; the browser's own `change` has no prop.
    const commit = (): void => {
      const percent = Number(element.value)
      void setAppSettings({ interfaceScale: percent / 100 }).then((error) => {
        setProblem(error)
        // Back to the scale in force, unless the thumb has been taken somewhere else meanwhile.
        setDragged((now) => (now === percent ? undefined : now))
      })
    }
    element.addEventListener('change', commit)
    return () => element.removeEventListener('change', commit)
  }, [])

  const shown = dragged === undefined ? scale : dragged / 100
  return (
    <SettingRow
      row={searchRows.scale}
      description={
        problem === undefined ? undefined : (
          <span role="alert" data-testid="settings-interface-scale-problem">
            Not saved: {problem}
          </span>
        )
      }
      testId="settings-interface-scale-row"
    >
      <input
        ref={slider}
        type="range"
        className="w-setting-slider"
        min={scaleToPercent(INTERFACE_SCALE_MIN)}
        max={scaleToPercent(INTERFACE_SCALE_MAX)}
        step={scaleToPercent(INTERFACE_SCALE_STEP)}
        value={scaleToPercent(shown)}
        aria-label="Interface scale"
        aria-valuetext={formatScale(shown)}
        data-testid="settings-interface-scale"
        onChange={(event) => setDragged(Number(event.target.value))}
      />
      <span className="w-setting-value" data-testid="settings-interface-scale-value">
        {formatScale(shown)}
      </span>
    </SettingRow>
  )
}

/**
 * Whether the version popover of the footer shows worfy's own memory (src/renderer/memory/AppMemory.tsx). Every open
 * window follows the change at once, through `appSettings.changed`.
 */
function MemoryIndicatorRow() {
  const enabled = useAppSettings((settings) => settings.memoryIndicator)
  const [problem, setProblem] = useState<string>()
  return (
    <SettingRow
      row={searchRows.memory}
      description={
        problem === undefined ? undefined : (
          <span role="alert" data-testid="settings-memory-indicator-problem">
            Not saved: {problem}
          </span>
        )
      }
      testId="settings-memory-indicator-row"
    >
      <SettingSwitch
        label="Show worfy's memory in the version popover"
        checked={enabled}
        onChange={(next) => {
          void setAppSettings({ memoryIndicator: next }).then(setProblem)
        }}
        testId="settings-memory-indicator"
      />
    </SettingRow>
  )
}

/** The views a window may start on, with their labels. */
const OPEN_ON_OPTIONS: readonly SelectOption<OpenOn>[] = [
  { value: 'orchestrator', label: 'Orchestrator' },
  { value: 'canvas', label: 'Canvas' },
]

/**
 * «Open worfy on» (worfy-project-panel ticket 11, Q49 of its spec): the view a window starts on — the Orchestrator's
 * conversation of the active Project with its panel, the default, or the Canvas. Read when a window opens
 * (session/navigation.ts, followStartView); the windows already open keep their view.
 */
function OpenOnRow() {
  const openOn = useAppSettings(openOnOf)
  const [problem, setProblem] = useState<string>()
  return (
    <SettingRow
      row={searchRows.openOn}
      description={
        problem === undefined ? undefined : (
          <span role="alert" data-testid="settings-open-on-problem">
            Not saved: {problem}
          </span>
        )
      }
      testId="settings-open-on-row"
    >
      <Select
        aria-label={OPEN_ON_LABEL}
        value={openOn}
        options={OPEN_ON_OPTIONS}
        onChange={(value) => {
          void setAppSettings({ openOn: value }).then(setProblem)
        }}
        data-testid="settings-open-on"
      />
    </SettingRow>
  )
}

/** The thresholds of «Older», with their labels. */
const OLDER_AFTER_OPTIONS: readonly SelectOption<EpicsOlderAfter>[] = [
  { value: 'never', label: 'Never' },
  { value: '3d', label: '3 days' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
]

/**
 * When an Epic of the sidebar's Epics section without work, and with no Ticket in work, moves into the folded
 * «Older» group (src/renderer/shell/sidebar/EpicsSection.tsx). Every window follows at once.
 */
function OlderEpicsRow() {
  const after = useAppSettings(epicsOlderAfterOf)
  const [problem, setProblem] = useState<string>()
  return (
    <SettingRow
      row={searchRows.older}
      description={
        problem === undefined ? undefined : (
          <span role="alert" data-testid="settings-epics-older-problem">
            Not saved: {problem}
          </span>
        )
      }
      testId="settings-epics-older-row"
    >
      <Select
        aria-label={OLDER_AFTER_LABEL}
        value={after}
        options={OLDER_AFTER_OPTIONS}
        onChange={(value) => {
          void setAppSettings({ epicsOlderAfter: value }).then(setProblem)
        }}
        data-testid="settings-epics-older"
      />
    </SettingRow>
  )
}

/**
 * Reset layout of the View buttons: every one back to its default zone and place (Q6 of worfy-layout), the same as the
 * item of a View button's menu (shell/ViewZone.tsx). Inactive while the layout is the default one. The field goes from
 * the app settings, and every window of this Machine follows at once.
 */
function ViewButtonsRow() {
  const layout = useAppSettings((settings) => settings.viewButtons)
  const moved = layout !== undefined && !isDefault(layout)
  // The reason main refused, with the layout it refused to reset: once the layout changes (another window reset or moved
  // it), the reason is of a layout no longer there, and it goes. Compared by its buttons: every change of the settings,
  // of another setting too, brings the layout in a new object.
  const [refused, setRefused] = useState<{ problem: string; layout: typeof layout }>()
  const problem =
    refused !== undefined && sameViewButtons(refused.layout ?? DEFAULT_VIEW_BUTTONS, layout ?? DEFAULT_VIEW_BUTTONS) ? refused.problem : undefined
  return (
    <SettingRow
      row={searchRows.viewButtons}
      description={
        problem === undefined ? undefined : (
          <span role="alert" data-testid="settings-view-buttons-problem">
            Not saved: {problem}
          </span>
        )
      }
      testId="settings-view-buttons-row"
    >
      <Button
        disabled={!moved}
        onClick={() => {
          void setAppSettings({ viewButtons: null }).then((error) => setRefused(error === undefined ? undefined : { problem: error, layout }))
        }}
        data-testid="settings-reset-layout"
      >
        Reset layout
      </Button>
    </SettingRow>
  )
}

/**
 * Windows only (worfy-schedules ticket 11): one of the two switches of the background, both off until chosen. Main
 * follows the change at once (src/main/schedules/tray.ts): the tray, and the login item.
 */
function BackgroundSwitchRow({ field, row, testId }: { field: 'backgroundWhileScheduled' | 'startAtSignIn'; row: SettingsRow; testId: string }) {
  const on = useAppSettings((settings) => (field === 'backgroundWhileScheduled' ? backgroundWhileScheduledOf(settings) : startAtSignInOf(settings)))
  const [problem, setProblem] = useState<string>()
  return (
    <SettingRow
      row={row}
      description={
        problem === undefined ? undefined : (
          <span role="alert" data-testid={`${testId}-problem`}>
            Not saved: {problem}
          </span>
        )
      }
      testId={`${testId}-row`}
    >
      <SettingSwitch
        label={row.label}
        checked={on}
        onChange={(next) => {
          void setAppSettings(field === 'backgroundWhileScheduled' ? { backgroundWhileScheduled: next } : { startAtSignIn: next }).then(setProblem)
        }}
        testId={testId}
      />
    </SettingRow>
  )
}

export default function GeneralSection() {
  const [version, setVersion] = useState<Version>({ kind: 'loading' })

  useEffect(() => {
    let live = true
    void invoke('app.version').then((result) => {
      if (!live) return
      setVersion(result.ok ? { kind: 'ok', version: result.value.version, number: result.value.number } : { kind: 'failed', reason: failureReason('app.version', result.error) })
    })
    return () => {
      live = false
    }
  }, [])

  // The build version with its commit, next to the number; nothing when the version shows unnumbered.
  const build = version.kind === 'ok' && buildVersionTooltip(version.version, version.number) !== undefined ? version.version : undefined
  return (
    <>
      <InterfaceScaleRow />
      <OpenOnRow />
      <MemoryIndicatorRow />
      <OlderEpicsRow />
      <ViewButtonsRow />
      {onWindows() ? (
        <>
          <BackgroundSwitchRow
            field="backgroundWhileScheduled"
            row={searchRows.background}
            testId="settings-background"
          />
          <BackgroundSwitchRow
            field="startAtSignIn"
            row={searchRows.startAtSignIn}
            testId="settings-start-at-sign-in"
          />
        </>
      ) : null}
      <SettingRow row={searchRows.version} testId="settings-version-row">
        <span className="w-mono" style={{ fontSize: 'var(--text-12)', color: 'var(--text-secondary)' }} data-testid="settings-version" title={version.kind === 'failed' ? version.reason : undefined}>
          {version.kind === 'ok' ? numberedVersion(version.version, version.number) : version.kind === 'loading' ? '…' : 'unknown'}
        </span>
        {build === undefined ? null : (
          <span
            className="w-mono"
            style={{ fontSize: 'var(--text-12)', color: 'var(--text-muted)', marginLeft: 'var(--space-2)' }}
            data-testid="settings-build-version"
            title={buildVersionTooltip(build, version.kind === 'ok' ? version.number : undefined)}
          >
            ({build})
          </span>
        )}
      </SettingRow>
      <UpdatesBlock version={version.kind === 'ok' ? version.version : undefined} />
    </>
  )
}
