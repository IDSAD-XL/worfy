// Settings → Sessions (worfy-polish ticket 24): the autocompact window of a Session, the number of
// tokens Claude Code lets the context grow to before it compacts the history. Two app settings of
// this Machine (src/shared/settings/app-settings.ts): one for every Project's Orchestrator — under
// Autopilot too, and its Subagents, which compact at their parent's window — and one for every
// other Session. Each is a window in thousands of tokens (100K–1M by steps of 10K) or "Claude Code
// default": worfy then passes nothing, and the user's settings.json and Claude Code decide.
//
// Main reads the window when a Session starts Claude Code (src/main/agent/app-registry.ts): a
// running Session keeps its own until it is started again, and worfy restarts none by itself.
// CLAUDE_CODE_AUTO_COMPACT_WINDOW in the login shell environment wins over both settings; the
// section says so when main finds it there (`sessionAutocompact.shellOverride`).
//
// A window the person never chose here gives way to `autoCompactWindow` of the user's
// ~/.claude/settings.json (worfy-polish ticket 29), which main reads (`sessionAutocompact.userSettings`):
// the row then shows "Claude Code default", as worfy passes nothing. A line under each role names
// the source — the person's own value, "Claude Code default", settings.json, or worfy's default —
// by autoCompactWindowSource, the same order main starts a Session by.
//
// Below the windows, the switch of a Product Session's live summary (worfy-product-session ticket 32): Haiku's short
// lines of what the advisor is doing while a turn runs (src/main/agent/narrator.ts). On by default; off, main makes
// no request to Haiku at all. Main reads it before each request, so a change reaches the running turn.
import { useEffect, useId, useState, type CSSProperties } from 'react'
import {
  AUTO_COMPACT_WINDOW_DEFAULTS,
  AUTO_COMPACT_WINDOW_MAX,
  AUTO_COMPACT_WINDOW_MIN,
  AUTO_COMPACT_WINDOW_STEP,
  autoCompactWindowSource,
  clampAutoCompactWindow,
  liveSummaryOf,
  type AutoCompactRole,
  type AutoCompactWindowSource,
} from '../../shared/settings/app-settings'
import { invoke } from '../ipc'
import { Select, type SelectOption } from '../theme/Select'
import { SettingRow, SettingSwitch } from './controls'
import { setAppSettings, useAppSettings } from './useAppSettings'
import { useSettingsShown, type SettingsRow, type SettingsRows } from './search'
import type { SettingsGroup, SettingsIconName } from './sections'

export const order = 60
export const title = 'Sessions'
export const group: SettingsGroup = 'Agents'
export const icon: SettingsIconName = 'chat'

/** Which window: a Project's Orchestrator, or any other Session. */
export type WindowRole = AutoCompactRole

/** The hint next to the windows: the threshold sits below the window. */
export const BELOW_WINDOW_HINT = 'Autocompact runs a little below this: Claude Code keeps room for the summary.'
/** Under each field: a running Session keeps its window. */
export const RESTART_HINT = 'Applies after restarting the Session.'
/** The switch of a Product Session's live summary (ticket 32). */
export const LIVE_SUMMARY_LABEL = 'Live summary while the advisor works'
export const LIVE_SUMMARY_DESCRIPTION = 'While a Product Session works, Haiku writes a short line now and then of what the advisor is doing. The lines go when the answer comes.'
/** The line shown when the login shell sets the window for every Session. */
export const SHELL_OVERRIDE_TEXT = 'Overridden by CLAUDE_CODE_AUTO_COMPACT_WINDOW in your shell'

const THOUSAND = 1000

export const searchRows = {
  orchestrator: {
    label: 'Orchestrator',
    description: 'The Orchestrator of each Project, under Autopilot too. Its Subagents compact at the same window.',
    words: 'autocompact context window tokens Claude Code default custom',
  },
  other: { label: 'Other Sessions', description: 'Sessions opened on the Canvas.', words: 'autocompact context window tokens Claude Code default custom' },
  liveSummary: { label: LIVE_SUMMARY_LABEL, description: LIVE_SUMMARY_DESCRIPTION, words: 'narrator' },
} satisfies SettingsRows

const ROLES: readonly { role: WindowRole; row: SettingsRow }[] = [
  { role: 'orchestrator', row: searchRows.orchestrator },
  { role: 'other', row: searchRows.other },
]

type Mode = 'default' | 'custom'

const MODE_OPTIONS: readonly SelectOption<Mode>[] = [
  { value: 'default', label: 'Claude Code default' },
  { value: 'custom', label: 'Custom' },
]

const styles = {
  control: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)' },
  input: {
    width: 64,
    height: 'var(--row-height)',
    boxSizing: 'border-box',
    padding: '0 var(--space-2)',
    borderRadius: 'var(--radius-button)',
    border: '1px solid var(--border-strong)',
    background: 'var(--bg)',
    color: 'var(--text)',
    fontSize: 'var(--text-12)',
    fontVariantNumeric: 'tabular-nums',
    textAlign: 'right',
  },
  unit: { color: 'var(--text-secondary)', fontSize: 'var(--text-12)' },
  notes: { margin: 'var(--space-3) 0 0', color: 'var(--text-secondary)', fontSize: 'var(--text-12)' },
  override: { margin: '0 0 var(--space-2)', fontSize: 'var(--text-12)', color: 'var(--text)' },
} satisfies Record<string, CSSProperties>

/** A window in tokens as the field shows it: 400 000 → "400". */
const toThousands = (tokens: number): string => String(Math.round(tokens / THOUSAND))

/** The line under a role that names where its window comes from: "worfy default (400K)". */
function sourceText(source: AutoCompactWindowSource): string {
  switch (source.kind) {
    case 'custom':
      return `Custom (${toThousands(source.window)}K)`
    case 'claude-code-default':
      return 'Claude Code default'
    case 'user-settings':
      return `From ~/.claude/settings.json (${toThousands(source.window)}K)`
    case 'worfy-default':
      return `worfy default (${toThousands(source.window)}K)`
  }
}

/**
 * What the field's text asks for: thousands of tokens brought into 100K–1M on a step of 10K
 * ("450" → 450 000, "5" → 100 000, "1200" → 1 000 000); undefined when it is no number at all, so
 * the field goes back to the window in force.
 */
function windowFromText(text: string): number | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const thousands = Number(trimmed)
  if (!Number.isFinite(thousands)) return undefined
  return clampAutoCompactWindow(thousands * THOUSAND) ?? undefined
}

/** CLAUDE_CODE_AUTO_COMPACT_WINDOW of the Sessions' environment, asked once; null while unknown or absent. */
function useShellOverride(): string | null {
  const [value, setValue] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void invoke('sessionAutocompact.shellOverride').then((result) => {
      if (live && result.ok) setValue(result.value.value)
    })
    return () => {
      live = false
    }
  }, [])
  return value
}

/**
 * `autoCompactWindow` of the user's ~/.claude/settings.json, asked once; null while unknown or absent.
 * shortcut: a window written to settings.json while the section is open shows on the next opening, redo when Settings has to follow that file live.
 */
function useUserWindow(): number | null {
  const [value, setValue] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    void invoke('sessionAutocompact.userSettings').then((result) => {
      if (live && result.ok) setValue(result.value.value)
    })
    return () => {
      live = false
    }
  }, [])
  return value
}

/**
 * One window: "Claude Code default" or "Custom", the custom window in thousands of tokens, and the
 * line that names its source. A window not chosen shows as "Custom" at worfy's default, or as
 * "Claude Code default" when settings.json has one: what a start passes either way.
 */
function WindowRow({ role, row, userWindow }: { role: WindowRole; row: SettingsRow; userWindow: number | null }) {
  const { label } = row
  // Both are the store's own objects, so the selectors keep their identity until the settings change.
  const autoCompactWindow = useAppSettings((settings) => settings.autoCompactWindow)
  const autoCompactWindowChosen = useAppSettings((settings) => settings.autoCompactWindowChosen)
  const source = autoCompactWindowSource({ autoCompactWindow, autoCompactWindowChosen }, role, userWindow)
  const shown = source.kind === 'custom' || source.kind === 'worfy-default' ? source.window : null
  // The text being typed, from the first key until the field commits it; undefined shows the window in force.
  const [draft, setDraft] = useState<string>()
  const [problem, setProblem] = useState<string>()
  const fieldId = useId()

  const save = (next: number | null): void => {
    void setAppSettings({ autoCompactWindow: role === 'orchestrator' ? { orchestrator: next } : { other: next } }).then(setProblem)
  }

  const commit = (): void => {
    if (draft === undefined) return
    const next = windowFromText(draft)
    setDraft(undefined)
    if (next !== undefined && next !== shown) save(next)
  }

  return (
    <SettingRow
      row={row}
      label={<label htmlFor={shown === null ? undefined : fieldId}>{label}</label>}
      description={
        <>
          {row.description}
          <br />
          <span data-testid={`settings-autocompact-${role}-source`}>{sourceText(source)}</span>
          <br />
          {problem === undefined ? (
            RESTART_HINT
          ) : (
            <span role="alert" data-testid={`settings-autocompact-${role}-problem`}>
              Not saved: {problem}
            </span>
          )}
        </>
      }
      testId={`settings-autocompact-${role}-row`}
    >
      <div style={styles.control}>
        <Select
          aria-label={`${label} autocompact window`}
          data-testid={`settings-autocompact-${role}-mode`}
          value={shown === null ? 'default' : 'custom'}
          options={MODE_OPTIONS}
          onChange={(mode) => {
            setDraft(undefined)
            save(mode === 'default' ? null : AUTO_COMPACT_WINDOW_DEFAULTS[role])
          }}
        />
        {shown === null ? null : (
          <>
            <input
              id={fieldId}
              type="number"
              inputMode="numeric"
              style={styles.input}
              min={AUTO_COMPACT_WINDOW_MIN / THOUSAND}
              max={AUTO_COMPACT_WINDOW_MAX / THOUSAND}
              step={AUTO_COMPACT_WINDOW_STEP / THOUSAND}
              value={draft ?? toThousands(shown)}
              aria-label={`${label} autocompact window, thousands of tokens`}
              data-testid={`settings-autocompact-${role}`}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commit}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) commit()
              }}
            />
            <span style={styles.unit} aria-hidden="true">
              K tokens
            </span>
          </>
        )}
      </div>
    </SettingRow>
  )
}

export default function SessionsSection() {
  const shellOverride = useShellOverride()
  const userWindow = useUserWindow()
  // What stands beside the two windows is on screen with either of them.
  const windows = useSettingsShown().shows(searchRows.orchestrator, searchRows.other)
  return (
    <>
      {shellOverride === null || !windows ? null : (
        <p role="note" style={styles.override} data-testid="settings-autocompact-shell-override">
          {SHELL_OVERRIDE_TEXT} ({shellOverride}).
        </p>
      )}
      {ROLES.map((each) => (
        <WindowRow key={each.role} {...each} userWindow={userWindow} />
      ))}
      {windows ? (
        <p style={styles.notes} data-testid="settings-autocompact-hint">
          {BELOW_WINDOW_HINT}
        </p>
      ) : null}
      <LiveSummaryRow />
    </>
  )
}

function LiveSummaryRow() {
  const on = useAppSettings(liveSummaryOf)
  const [problem, setProblem] = useState<string | undefined>(undefined)
  return (
    <SettingRow
      row={searchRows.liveSummary}
      description={
        problem === undefined ? undefined : (
          <span role="alert" data-testid="settings-live-summary-problem">
            Not saved: {problem}
          </span>
        )
      }
      testId="settings-live-summary-row"
    >
      <SettingSwitch
        label={LIVE_SUMMARY_LABEL}
        checked={on}
        onChange={(next) => void setAppSettings({ productSession: { liveSummary: next } }).then(setProblem)}
        testId="settings-live-summary"
      />
    </SettingRow>
  )
}
