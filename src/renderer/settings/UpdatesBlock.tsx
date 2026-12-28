// Settings → General → Updates (worfy-update ticket 09): the state of the Update of this copy, with
// "Check now" and "Update worfy" (once built: "Restart now", or while a Session works, or an Autopilot
// Wave or a scheduled run is under way, "Restart when idle" and "Restart now" next to it, worfy-continuity ticket 08), the switches "Update automatically" and
// "Install updates at a Wave boundary" (worfy-dev-speed ticket 07), and "Roll back to previous version".
// The texts are the spec's (.scratch/worfy-update/spec.md, "Settings → General → Updates").
//
// Main owns the state (src/main/ipc/update.ts) and asks the native dialog of the roll back itself
// (spec R8); this block only shows the snapshot of src/renderer/update/store.ts and calls the
// `update` channels. Without Update in this copy (`enabled: false`) there is no block.
//
// While it builds (ticket 16) the line has the step, its place and the time since the build began,
// counting each second, and "Show log" opens the log of the build so far. "Update worfy" reads
// "Starting update…" from the press until the build reaches its first step.
import { useState } from 'react'
import { failureReason } from '../../shared/ipc/channels'
import type { UpdateSnapshot } from '../../shared/ipc/update'
import { autoUpdateOf, installAtWaveBoundaryOf } from '../../shared/settings/app-settings'
import { invoke } from '../ipc'
import {
  buildStepText,
  checkForUpdateNow,
  elapsedText,
  installUpdate,
  RESTART_LABEL,
  restartIntoUpdate,
  restartWhens,
  rollBackUpdate,
  updateStep,
  updateVersionLabel,
  useTicking,
  useUpdate,
  useUpdateStore,
  WAITING_TEXT,
} from '../update/store'
import { SettingRow, SettingSwitch } from './controls'
import type { SettingsRows } from './search'
import { setAppSettings, useAppSettings } from './useAppSettings'

/** No block in a copy without Update: the search finds nothing there. */
const updateOn = (): boolean => useUpdateStore.getState().snapshot?.enabled === true

/** The rows of the block for the search of the window, part of the section's `searchRows` (GeneralSection.tsx). */
export const updateRows = {
  updates: { label: 'Updates', words: 'check now new version install upgrade restart', available: updateOn },
  auto: { label: 'Update automatically', description: 'Build new versions of worfy in the background. worfy restarts only when you say so.', words: 'upgrade', available: updateOn },
  wave: {
    label: 'Install updates at a Wave boundary',
    description:
      'When an update is built, the Orchestrator finishes its Wave and starts no new one; worfy then restarts by itself once nothing works, and the Orchestrator continues its Epic. Waits 3 h at most.',
    available: updateOn,
  },
  rollback: { label: 'Roll back to previous version', words: 'return downgrade undo update', available: updateOn },
} satisfies SettingsRows

/** The time of the last check: the clock today, the day and the clock before. */
function checkedAt(at: string, now: Date = new Date()): string {
  const time = new Date(at)
  const clock = time.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return time.toDateString() === now.toDateString() ? clock : `${time.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${clock}`
}

/**
 * The line of the state, as the spec words it. The copy that runs is main's `running`, filled in by
 * the first check; before it, `version`, the build version the line "Version" shows. Neither known —
 * only the last check, or no line. The versions are numbered where the snapshot knows their build
 * number (ticket 14).
 */
function statusLine(snapshot: UpdateSnapshot, version: string | undefined, now: number): string {
  const step = updateStep(snapshot)
  const label = (each: string): string => updateVersionLabel(snapshot, each)
  if (step.kind === 'restart') return `worfy ${label(step.version)} is ready.`
  if (step.kind === 'install' && step.building) {
    const { build } = snapshot
    const parts = [buildStepText(build), build.startedAt === undefined ? undefined : elapsedText(build.startedAt, now)].filter((part) => part !== undefined)
    return [`Building worfy ${label(step.version)}…`, parts.join(' · ')].filter((part) => part !== '').join(' ')
  }
  if (step.kind === 'install') return `worfy ${label(step.version)} is available.`
  const running = snapshot.running?.version ?? version
  const checked = snapshot.lastCheck === null ? undefined : `Last checked ${checkedAt(snapshot.lastCheck.at)}.`
  return [running === undefined ? undefined : `worfy ${label(running)}.`, checked].filter((part) => part !== undefined).join(' ')
}

/** Opens the log of the build (`update.showLog`); the reason when main refused. */
async function showLog(): Promise<string | undefined> {
  const result = await invoke('update.showLog')
  return result.ok ? undefined : failureReason('update.showLog', result.error)
}

/** The row "Updates": the state, its notes and the buttons. */
function UpdatesRow({ snapshot, version, now }: { snapshot: UpdateSnapshot; version: string | undefined; now: () => number }) {
  // The reason of the last press here: a refusal, or the skipped check that "Check now" ran.
  const [problem, setProblem] = useState<string>()
  const [checkedHere, setCheckedHere] = useState(false)
  const [pressing, setPressing] = useState(false)
  const step = updateStep(snapshot)
  const checking = snapshot.checking || pressing
  const skipped = checkedHere && snapshot.lastCheck?.result === 'skipped' ? (snapshot.lastCheck.reason ?? 'the check was skipped') : undefined
  const reason = problem ?? skipped
  const missing = snapshot.build.missing ?? []
  const building = step.kind === 'install' && step.building
  const time = useTicking(building && snapshot.build.startedAt !== undefined, now)
  // Pressed here and not answered yet, or begun and before its first step.
  const starting = useUpdateStore((store) => store.starting) || (building && snapshot.build.step === undefined)

  const press = (action: () => Promise<string | undefined>): void => {
    setProblem(undefined)
    void action().then(setProblem)
  }
  const checkNow = (): void => {
    setProblem(undefined)
    setPressing(true)
    void checkForUpdateNow().then((error) => {
      setPressing(false)
      setCheckedHere(true)
      setProblem(error)
    })
  }

  const notes: { text: string; testId: string; alert?: boolean }[] = []
  if (snapshot.rolledBackFrom !== null && snapshot.running !== null) {
    notes.push({ text: `worfy is back to ${updateVersionLabel(snapshot, snapshot.running.version)}. Automatic updates wait for the next commit on main.`, testId: 'settings-updates-rolled-back' })
  }
  if (step.kind === 'restart' && snapshot.restartWhenIdle) {
    notes.push({ text: WAITING_TEXT, testId: 'settings-updates-waiting' })
  }
  if (missing.length > 0) {
    notes.push({ text: `Updates need git, node and pnpm: ${missing.join(', ')} not found. See Settings → Health.`, testId: 'settings-updates-missing' })
  }
  if (reason !== undefined) notes.push({ text: reason, testId: 'settings-updates-reason', alert: true })

  return (
    <SettingRow
      row={updateRows.updates}
      description={
        <>
          <span data-testid="settings-updates-status">{statusLine(snapshot, version, time)}</span>
          {notes.map((note) => (
            <span key={note.testId} style={{ display: 'block' }} data-testid={note.testId} role={note.alert === true ? 'alert' : undefined}>
              {note.text}
            </span>
          ))}
        </>
      }
      testId="settings-updates-row"
    >
      <span style={{ display: 'flex', gap: 'var(--space-2)' }}>
        <button type="button" className="w-action" disabled={checking} aria-disabled={checking ? 'true' : undefined} onClick={checkNow} data-testid="settings-updates-check">
          Check now
        </button>
        {building ? (
          <button type="button" className="w-action" onClick={() => press(showLog)} data-testid="settings-updates-show-log">
            Show log
          </button>
        ) : null}
        {step.kind === 'install' ? (
          <button
            type="button"
            className="w-action w-action--primary"
            disabled={step.building || starting}
            aria-disabled={step.building || starting ? 'true' : undefined}
            onClick={() => press(() => installUpdate())}
            data-testid="settings-updates-install"
          >
            {starting ? 'Starting update…' : 'Update worfy'}
          </button>
        ) : null}
        {step.kind === 'restart'
          ? restartWhens(step.when).map((when) => {
              // The wish of "Restart when idle" waits: its button is inactive, "Restart now" is not.
              const waiting = when === 'idle' && snapshot.restartWhenIdle
              return (
                <button
                  key={when}
                  type="button"
                  className={when === step.when ? 'w-action w-action--primary' : 'w-action'}
                  disabled={waiting}
                  aria-disabled={waiting ? 'true' : undefined}
                  onClick={() => press(() => restartIntoUpdate(when))}
                  data-testid={when === step.when ? 'settings-updates-restart' : 'settings-updates-restart-now'}
                >
                  {RESTART_LABEL[when]}
                </button>
              )
            })
          : null}
      </span>
    </SettingRow>
  )
}

/** The switch "Update automatically" (`autoUpdate`, on by default). */
function AutoUpdateRow() {
  const enabled = useAppSettings(autoUpdateOf)
  const [problem, setProblem] = useState<string>()
  return (
    <SettingRow
      row={updateRows.auto}
      description={
        problem === undefined ? undefined : (
          <span role="alert" data-testid="settings-updates-auto-problem">
            Not saved: {problem}
          </span>
        )
      }
      testId="settings-updates-auto-row"
    >
      <SettingSwitch
        label="Update automatically"
        checked={enabled}
        onChange={(next) => {
          void setAppSettings({ autoUpdate: next }).then(setProblem)
        }}
        testId="settings-updates-auto"
      />
    </SettingRow>
  )
}

/**
 * The switch "Install updates at a Wave boundary" (`installAtWaveBoundary`, off by default; worfy-dev-speed ticket
 * 07): turning it on is the consent to a restart without a press once the Wave in work has ended.
 */
function WaveBoundaryRow() {
  const enabled = useAppSettings(installAtWaveBoundaryOf)
  const [problem, setProblem] = useState<string>()
  return (
    <SettingRow
      row={updateRows.wave}
      description={
        problem === undefined ? undefined : (
          <span role="alert" data-testid="settings-updates-wave-problem">
            Not saved: {problem}
          </span>
        )
      }
      testId="settings-updates-wave-row"
    >
      <SettingSwitch
        label="Install updates at a Wave boundary"
        checked={enabled}
        onChange={(next) => {
          void setAppSettings({ installAtWaveBoundary: next }).then(setProblem)
        }}
        testId="settings-updates-wave"
      />
    </SettingRow>
  )
}

/** "Roll back to previous version": inactive without a previous copy. */
function RollbackRow({ snapshot }: { snapshot: UpdateSnapshot }) {
  const [problem, setProblem] = useState<string>()
  const [asking, setAsking] = useState(false)
  const { previous } = snapshot
  const off = previous === null || asking
  return (
    <SettingRow
      row={updateRows.rollback}
      description={
        <>
          {previous === null ? 'No previous version is kept.' : `Return to worfy ${updateVersionLabel(snapshot, previous.version)}. Automatic updates wait for the next commit on main.`}
          {problem === undefined ? null : (
            <span style={{ display: 'block' }} role="alert" data-testid="settings-updates-rollback-problem">
              {problem}
            </span>
          )}
        </>
      }
      disabled={previous === null}
      testId="settings-updates-rollback-row"
    >
      <button
        type="button"
        className="w-action"
        disabled={off}
        aria-disabled={off ? 'true' : undefined}
        onClick={() => {
          setProblem(undefined)
          setAsking(true)
          void rollBackUpdate().then((error) => {
            setAsking(false)
            setProblem(error)
          })
        }}
        data-testid="settings-updates-rollback"
      >
        Roll back
      </button>
    </SettingRow>
  )
}

/**
 * The block "Updates" of Settings → General; nothing without Update in this copy. `version`: the
 * build version of this copy (`app.version`), for the line before main knows the copy that runs.
 * `now`: the clock of the build's elapsed time; tests give their own.
 */
export function UpdatesBlock({ version, now = Date.now }: { version?: string | undefined; now?: () => number } = {}) {
  const snapshot = useUpdate()
  if (snapshot === null || !snapshot.enabled) return null
  return (
    <>
      <UpdatesRow snapshot={snapshot} version={version} now={now} />
      <AutoUpdateRow />
      <WaveBoundaryRow />
      <RollbackRow snapshot={snapshot} />
    </>
  )
}
