import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { Check, FirstRunReport } from '../../src/shared/ipc/first-run'
import type { MigrationPlan } from '../../src/shared/ipc/harness-migration'
import { SIGN_IN_REPLACED } from '../../src/shared/ipc/integrations'
import type { ProjectsState } from '../../src/shared/ipc/projects'
import { useCanvasRequests } from '../../src/renderer/find/canvas-requests'
import { MachineDialogs } from '../../src/renderer/machines/MachineDialogs'
import { acceptProjectsState, openProject } from '../../src/renderer/projects/useProjects'
import { SettingsDialogView } from '../../src/renderer/settings/SettingsDialog'
import { collectSections, settingsSections } from '../../src/renderer/settings/sections'
import { closeSettings, openSettings, selectSection, SETTINGS_LAYER, useSettingsWindow } from '../../src/renderer/settings/settings-window'
import { FirstRun } from '../../src/renderer/shell/FirstRun'
import { openFirstRun, useFirstRun } from '../../src/renderer/shell/first-run-store'
import { LAYERS } from '../../src/renderer/theme/layers'
import { resetToasts, toasts } from '../../src/renderer/toast/toasts'
import { flush as frames } from './kit-window'
import { pressTab } from './tab-key'

// worfy-ui ticket 6: Settings → Health shows the checks of the First run dialog, from the same
// store, and never writes the mark of that dialog. main is a fake preload bridge: each channel
// answers what the test gave it, and every call is recorded.

type Answer = { ok: true; value: unknown } | { ok: false; error: string }
type Handler = (input: unknown) => Answer | Promise<Answer>

const handlers: Record<string, Handler> = {}
const invoke = vi.fn((channel: string, input?: unknown): Promise<Answer> => Promise.resolve((handlers[channel] ?? (() => ({ ok: false, error: `${channel}: not in this test` })))(input)))
;(globalThis as { worfy?: WorfyBridge }).worfy = { invoke, on: () => 1, off: () => undefined } as unknown as WorfyBridge

const callsOf = (channel: string): unknown[] => invoke.mock.calls.filter(([name]) => name === channel).map(([, input]) => input)

/** An answer the test gives later, to look at the screen while main is still working. */
function later(): { answer: Promise<Answer>; give: (answer: Answer) => Promise<void> } {
  let resolve: (answer: Answer) => void = () => undefined
  const answer = new Promise<Answer>((done) => {
    resolve = done
  })
  return { answer, give: (value) => act(async () => resolve(value)) }
}

const check = (id: Check['id'], group: Check['group'], title: string, extra: Partial<Check> = {}): Check => ({ id, group, title, status: 'ok', severity: 'non-critical', detail: '', hint: '', command: null, actions: [], ...extra })

/** One report: a row of every status, a command to copy, and the actions the tests press. */
const report = (extra: Partial<Record<Check['id'], Partial<Check>>> = {}): FirstRunReport => ({
  checkedAt: '2026-10-13T00:00:00.000Z',
  checks: [
    check('claude-login', 'Claude Code', 'Sign-in', { detail: 'me@example.com' }),
    check('jq', 'Command-line tools', 'jq', { status: 'fail', detail: 'not found', hint: 'Install it', command: 'brew install jq' }),
    check('gh-auth', 'GitHub', 'GitHub accounts', { status: 'fail', detail: 'signed in nowhere', hint: 'Sign in', command: 'gh auth login', actions: [{ id: 'gh-login', label: 'Sign in…' }] }),
    check('harness', 'Harness', 'Harness plugin', { status: 'fail', detail: 'not installed', actions: [{ id: 'harness-install', label: 'Install' }] }),
    check('legacy-harness', 'Harness', 'Old Harness in ~/.claude', { status: 'warn', detail: 'files of the old Harness are in ~/.claude', actions: [{ id: 'migration-form', label: 'Move…' }] }),
    check('qmd-models', 'qmd', 'qmd models', { status: 'warn', detail: 'not downloaded', actions: [{ id: 'qmd-models-download', label: 'Download…' }, { id: 'qmd-models-skip', label: 'Skip…' }] }),
  ].map((each) => ({ ...each, ...extra[each.id] })),
})

const installed = (): FirstRunReport => report({ harness: { status: 'ok', detail: '1.2.3', actions: [] } })

/** The Settings window over the real Health section and a stub one to leave it for. */
const sections = () => {
  const health = settingsSections.find((each) => each.id === 'HealthSection')
  if (health === undefined) throw new Error('src/renderer/settings/HealthSection.tsx is not among the sections')
  return [health, ...collectSections({ './OtherSection.tsx': { default: () => <p>Other body</p>, order: 99, title: 'Other', group: 'App', icon: 'sliders' } })]
}

function renderApp(options: { firstRun?: boolean } = {}) {
  return render(
    <>
      <button type="button">opener</button>
      {options.firstRun ? <FirstRun /> : null}
      <SettingsDialogView sections={sections()} />
      {/* The shell draws "Link a machine…" (worfy-polish ticket 402). */}
      <MachineDialogs />
    </>,
  )
}

// Under the move form, a window of the kit too, Settings is hidden from a screen reader, not gone.
const settings = () => screen.getByRole('dialog', { name: 'Settings', hidden: true })
// Under the Settings window First run is hidden from a screen reader (the kit's modal Dialog), not gone.
const firstRun = () => screen.getByRole('dialog', { name: 'First run', hidden: true })
const rowsOf = (place: HTMLElement): HTMLElement[] => [...place.querySelectorAll<HTMLElement>('[data-check]')]
const rowOf = (place: HTMLElement, id: Check['id']): HTMLElement => {
  const found = place.querySelector<HTMLElement>(`[data-check="${id}"]`)
  if (found === null) throw new Error(`no row ${id}`)
  return found
}
/** A row as the person reads it: its name, the word of its chip and what was found. */
const readRow = (each: HTMLElement) => ({
  id: each.dataset.check,
  name: each.getAttribute('aria-label'),
  status: each.dataset.status,
  chip: each.querySelector('.w-chip')?.textContent,
  detail: each.querySelector('[title]')?.getAttribute('title') ?? null,
})
/** The groups in the order of First run (shell/FirstRunChecks.tsx) when their rows weigh the same. */
const GROUP_ORDER: readonly Check['group'][] = ['Claude Code', 'Windows', 'Command-line tools', 'GitHub', 'worfy', 'Harness', 'qmd', 'Projects', 'Codex', 'Linked machines']
/** worfy-auth-check ticket 04: a critical row not in `ok`, then another row not in `ok`, then an `ok` row; `unknown` is never critical. */
const weight = (each: Check): number => (each.status === 'ok' ? 2 : each.status !== 'unknown' && each.severity === 'critical' ? 0 : 1)
/** The rows as the screen shows them: each group goes by its weightiest row, and inside a group the rows go by weight too. */
const inOrder = (from: FirstRunReport): Check[] => {
  const groups = GROUP_ORDER.map((group) => from.checks.filter((each) => each.group === group).sort((a, b) => weight(a) - weight(b))).filter((rows) => rows.length > 0)
  return groups.sort((a, b) => weight(a[0]!) - weight(b[0]!)).flat()
}
const expected = (from: FirstRunReport) =>
  inOrder(from).map((each) => ({ id: each.id, name: each.title, status: each.status, chip: { ok: 'OK', warn: 'Warning', fail: 'Failed', unknown: 'Unknown' }[each.status], detail: each.detail }))
const summaryOf = (place: HTMLElement): string | null => within(place).queryByTestId('first-run-summary')?.textContent ?? null
const isInactive = (button: HTMLElement): boolean => button.getAttribute('aria-disabled') === 'true'

/** Opens Settings → Health and waits for the checks main answered with. */
async function openHealth(): Promise<HTMLElement> {
  act(() => openSettings('HealthSection'))
  // The button says "Checking…" while the check runs, and only it (worfy-polish ticket 134).
  await waitFor(() => expect(within(settings()).getByRole('button', { name: 'Check again' })).toBeTruthy())
  return settings()
}

const flush = (): Promise<void> => act(async () => undefined)

beforeEach(() => {
  for (const channel of Object.keys(handlers)) delete handlers[channel]
  handlers['firstRun.checks'] = () => ({ ok: true, value: report() })
  handlers['firstRun.startup'] = () => ({ ok: true, value: { show: false, report: null } })
  handlers['firstRun.close'] = () => ({ ok: true, value: undefined })
  handlers['projects.list'] = () => ({ ok: true, value: { projects: [], activeId: null, revision: 0 } satisfies ProjectsState })
  invoke.mockClear()
  useSettingsWindow.setState({ open: false, section: null })
  useFirstRun.setState({ open: false, report: null, checking: false, failure: null })
})

afterEach(async () => {
  act(() => closeSettings())
  cleanup()
  await flush()
})

describe('Settings → Health: the section', () => {
  it('is a section file of the Settings window, after General', () => {
    const ids = settingsSections.map((each) => each.id)
    expect(ids.slice(0, 2)).toEqual(['GeneralSection', 'HealthSection'])
    expect(settingsSections[1]).toMatchObject({ order: 20, title: 'Health' })
  })

  it('its row is reached from the keyboard as the row of General is: ↓ from General shows Health and takes the focus along', async () => {
    render(<SettingsDialogView sections={settingsSections} />)
    act(() => openSettings())
    const rows = within(screen.getByRole('navigation', { name: 'Settings sections' })).getAllByRole('button')
    expect(rows.slice(0, 2).map((each) => each.textContent)).toEqual(['General', 'Health'])
    expect(document.activeElement).toBe(rows[0])
    // General is still what Settings opens on, and nothing has checked.
    expect(within(settings()).getByRole('heading', { level: 2 }).textContent).toBe('General')
    expect(callsOf('firstRun.checks')).toHaveLength(0)
    fireEvent.keyDown(rows[0]!, { key: 'ArrowDown' })
    expect(within(settings()).getByRole('heading', { level: 2 }).textContent).toBe('Health')
    expect(document.activeElement).toBe(rows[1])
    expect(rows[1]?.getAttribute('aria-current')).toBe('true')
    await waitFor(() => expect(rowsOf(settings())).toHaveLength(report().checks.length))
  })

  it('opening it asks main for the checks and shows a row for each: name, status, what was found, in the groups of First run', async () => {
    renderApp()
    expect(callsOf('firstRun.checks')).toHaveLength(0)
    act(() => openSettings('HealthSection'))
    expect(within(settings()).getByRole('heading', { level: 2 }).textContent).toBe('Health')
    // The running check shows once, on the button: no summary chip until there is a result (worfy-polish ticket 134).
    expect(summaryOf(settings())).toBeNull()
    expect(within(settings()).getByRole('button', { name: 'Checking…' })).toBeTruthy()
    const health = await openHealth()
    expect(callsOf('firstRun.checks')).toHaveLength(1)
    expect(rowsOf(health).map(readRow)).toEqual(expected(report()))
    // The groups of First run; Claude Code, all `ok`, after those with a row to look at (worfy-auth-check ticket 04).
    expect([...health.querySelectorAll('section[aria-label] h3')].map((each) => each.textContent)).toEqual(['Command-line tools', 'GitHub', 'Harness', 'qmd', 'Claude Code'])
    expect(summaryOf(health)).toBe('3 failed · 2 warnings')
    // What to do, and the command to copy.
    expect(rowOf(health, 'jq').textContent).toContain('Install it')
    expect(rowOf(health, 'jq').querySelector('code')?.textContent).toBe('brew install jq')
    expect(within(rowOf(health, 'jq')).getByRole('button', { name: 'Copy brew install jq' })).toBeTruthy()
  })

  it('the status chips are the Chip of F-SPEC\'s look, a word alone: OK ready, Warning quiet blocked, Failed blocked in its ring (worfy-ui-kit ticket 16)', async () => {
    renderApp()
    act(() => openSettings('HealthSection'))
    const look = (chip: Element | null) => (chip === null ? null : { classes: ['w-chip--ready', 'w-chip--working', 'w-chip--blocked', 'w-chip--bordered', 'w-chip--quiet'].filter((name) => chip.classList.contains(name)), icons: chip.children.length })
    const LOOK = {
      ok: { classes: ['w-chip--ready', 'w-chip--bordered'], icons: 0 },
      warn: { classes: ['w-chip--blocked', 'w-chip--quiet'], icons: 0 },
      fail: { classes: ['w-chip--blocked', 'w-chip--bordered'], icons: 0 },
    }
    expect(within(settings()).queryByTestId('first-run-summary')).toBeNull()
    const health = await openHealth()
    const rows = rowsOf(health)
    expect(new Set(rows.map((each) => each.dataset.status))).toEqual(new Set(['ok', 'warn', 'fail']))
    for (const each of rows) expect(look(each.querySelector('.w-chip')), each.dataset.check).toEqual(LOOK[each.dataset.status as keyof typeof LOOK])
    // "3 failed · 2 warnings": the fail look.
    expect(look(within(health).getByTestId('first-run-summary'))).toEqual(LOOK.fail)
  })

  it('a check that could not run keeps the summary off "Everything is ready": with only ok rows besides it, the summary says "1 not checked"', async () => {
    handlers['firstRun.checks'] = () => ({
      ok: true,
      value: {
        checkedAt: '2026-10-13T00:00:00.000Z',
        checks: [check('claude-login', 'Claude Code', 'Sign-in'), check('github-access', 'Projects', 'GitHub access', { status: 'unknown', detail: 'no network' })],
      } satisfies FirstRunReport,
    })
    renderApp()
    const health = await openHealth()
    expect(rowsOf(health).map((each) => each.dataset.status)).toEqual(['unknown', 'ok'])
    expect(summaryOf(health)).toBe('1 not checked')
  })

  it('Copy puts the command on the clipboard and says so in a success toast; the label stays "Copy"', async () => {
    const written: string[] = []
    const clipboard = { writeText: (text: string) => (written.push(text), Promise.resolve()) }
    Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true })
    resetToasts()
    try {
      renderApp()
      act(() => openSettings('HealthSection'))
      const health = await openHealth()
      const copy = within(rowOf(health, 'jq')).getByRole('button', { name: 'Copy brew install jq' })
      await act(async () => {
        fireEvent.click(copy)
      })
      expect(written).toEqual(['brew install jq'])
      expect(toasts.getState().toasts).toMatchObject([{ kind: 'success', text: 'Copied brew install jq' }])
      expect(copy.textContent).toBe('Copy')
    } finally {
      delete (navigator as { clipboard?: unknown }).clipboard
      resetToasts()
    }
  })

  it('a check main could not run is said in an alert, and the next "Check again" clears it', async () => {
    // Answered a turn of the event loop later, as main does: were the failed check asked again by
    // itself, the test would fail on its count instead of spinning without end.
    handlers['firstRun.checks'] = () => new Promise<Answer>((resolve) => setTimeout(() => resolve({ ok: false, error: 'the login shell did not start' }), 0))
    renderApp()
    const health = await openHealth()
    await new Promise((resolve) => setTimeout(resolve, 20))
    // One call: a failed check is not asked again by itself.
    await flush()
    expect(callsOf('firstRun.checks')).toHaveLength(1)
    expect(within(health).getByRole('alert').textContent).toContain('the login shell did not start')
    handlers['firstRun.checks'] = () => ({ ok: true, value: report() })
    fireEvent.click(within(health).getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(rowsOf(health)).toHaveLength(report().checks.length))
    expect(within(health).queryByRole('alert')).toBeNull()
  })

  it('"Check again" asks main again; while a check runs it and the actions are inactive', async () => {
    renderApp()
    const health = await openHealth()
    const pending = later()
    handlers['firstRun.checks'] = () => pending.answer
    const again = within(health).getByRole('button', { name: 'Check again' })
    const actions = (): HTMLElement[] => rowsOf(health).flatMap((each) => within(each).queryAllByRole('button').filter((button) => !button.getAttribute('aria-label')?.startsWith('Copy ')))
    expect(actions().map((each) => each.textContent)).toEqual(['Install', 'Move…', 'Download…', 'Skip…'])
    expect([again, ...actions()].map(isInactive)).toEqual([false, false, false, false, false])
    fireEvent.click(again)
    expect(callsOf('firstRun.checks')).toHaveLength(2)
    expect(summaryOf(health)).toBeNull()
    // Inactive to the eye too (F-SPEC "First run": muted, no fill), not only deaf to the click.
    expect([again, ...actions()].map(isInactive)).toEqual([true, true, true, true, true])
    fireEvent.click(again)
    fireEvent.click(within(rowOf(health, 'harness')).getByRole('button', { name: 'Install' }))
    fireEvent.click(within(rowOf(health, 'legacy-harness')).getByRole('button', { name: 'Move…' }))
    expect(callsOf('firstRun.checks')).toHaveLength(2)
    expect(callsOf('firstRun.run')).toHaveLength(0)
    expect(screen.queryByTestId('migration-form')).toBeNull()
    await pending.give({ ok: true, value: installed() })
    expect(rowOf(health, 'harness').dataset.status).toBe('ok')
    expect(summaryOf(health)).toBe('2 failed · 2 warnings')
    expect([again, ...actions()].map(isInactive)).toEqual([false, false, false, false])
  })
})

describe('Settings → Health: the order, the level and Fix (worfy-auth-check ticket 04)', () => {
  const alpha = { id: 'alpha-0000000a', name: 'alpha' }
  const beta = { id: 'beta-0000000b', name: 'beta' }
  const mixed = (): FirstRunReport => ({
    checkedAt: '2026-11-18T00:00:00.000Z',
    checks: [
      // An `ok` row with a safe button: nothing to fix, so no Fix.
      check('claude-login', 'Claude Code', 'Sign-in', { severity: 'critical', detail: 'me@example.com', actions: [{ id: 'use-login', label: 'Use bob', safe: true }] }),
      check('jq', 'Command-line tools', 'jq', { status: 'warn', detail: 'not found' }),
      check('harness', 'Harness', 'Harness plugin', { status: 'fail', severity: 'critical', detail: 'not installed', actions: [{ id: 'harness-install', label: 'Install' }] }),
      check('harness-scripts', 'Harness', 'Harness scripts', { severity: 'critical', detail: 'run' }),
      check('qmd-models', 'qmd', 'qmd models', { status: 'warn', detail: 'not downloaded', actions: [{ id: 'qmd-models-download', label: 'Download…' }] }),
      check('github-access', 'Projects', 'GitHub access', {
        project: alpha,
        status: 'fail',
        severity: 'critical',
        detail: 'GH_TOKEN from your environment has no access to acme/app',
        actions: [
          { id: 'open-link', label: 'Open link' },
          { id: 'use-login', label: 'Use alice', safe: true },
        ],
      }),
      // Marked critical by mistake: a row that could not be checked still never counts as critical.
      check('github-access', 'Projects', 'GitHub access', { project: beta, status: 'unknown', severity: 'critical', detail: 'no network' }),
      check('codex-login', 'Codex', 'Codex sign-in', { status: 'warn', detail: 'signed out' }),
      check('linked-machine', 'Linked machines', 'Linked machine', { status: 'fail', detail: 'the certificate changed' }),
    ],
  })
  const level = (each: HTMLElement): string | null => each.querySelector('[data-testid="check-level"]')?.textContent ?? null

  beforeEach(() => {
    handlers['firstRun.checks'] = () => ({ ok: true, value: mixed() })
  })

  it('shows critical rows not in ok first, then the other rows not in ok, then ok ones; each group, the Codex and Linked machines ones too, by its weightiest row; Projects one by one', async () => {
    renderApp()
    const health = await openHealth()
    expect([...health.querySelectorAll('section[aria-label] h3')].map((each) => each.textContent)).toEqual([
      'Harness',
      'Projects · alpha',
      'Command-line tools',
      'qmd',
      'Projects · beta',
      'Codex',
      'Linked machines',
      'Claude Code',
    ])
    expect(rowsOf(health).map((each) => [each.getAttribute('aria-label'), each.dataset.status])).toEqual([
      ['Harness plugin', 'fail'],
      ['Harness scripts', 'ok'],
      ['GitHub access, alpha', 'fail'],
      ['jq', 'warn'],
      ['qmd models', 'warn'],
      ['GitHub access, beta', 'unknown'],
      ['Codex sign-in', 'warn'],
      ['Linked machine', 'fail'],
      ['Sign-in', 'ok'],
    ])
    // The first row of every group, in order: critical, critical, then the rest, then ok.
    expect([...health.querySelectorAll('section[aria-label]')].map((section) => section.querySelector<HTMLElement>('[data-check]')?.dataset.status)).toEqual(['fail', 'fail', 'warn', 'warn', 'unknown', 'warn', 'fail', 'ok'])
    expect(summaryOf(health)).toBe('3 failed · 3 warnings · 1 not checked')
  })

  it('a row not in ok says its level by name, a row in ok says none; a row that could not be checked says why and is not critical', async () => {
    renderApp()
    const health = await openHealth()
    expect(rowsOf(health).map(level)).toEqual(['Critical', '', 'Critical', 'Non-critical', 'Non-critical', 'Non-critical', 'Non-critical', 'Non-critical', ''])
    const unknown = rowsOf(health)[5]!
    expect(unknown.textContent).toContain("Couldn't check: no network")
    expect(unknown.querySelector('.w-chip')?.classList.contains('w-chip--blocked')).toBe(false)
  })

  it('a reason that says "Couldn\'t check" itself is not told it twice; a row without a reason says "no answer" (worfy-polish 466)', async () => {
    const unknown = (id: Check['id'], detail: string): Check => ({ id, group: 'Command-line tools', title: id, status: 'unknown', severity: 'non-critical', detail, hint: '', command: null, actions: [] })
    handlers['firstRun.checks'] = () => ({ ok: true, value: { checkedAt: '2026-12-25T00:00:00.000Z', checks: [unknown('gh', "Couldn't check: gh did not answer within 15 s"), unknown('jq', '')] } })
    renderApp()
    const health = await openHealth()
    expect(rowsOf(health).map((each) => readRow(each).detail)).toEqual(["Couldn't check: gh did not answer within 15 s", "Couldn't check: no answer"])
  })

  // worfy-polish 473.
  it('says «Couldn\'t check:» once when main sent the reason with those words, and nothing of it on a row still being checked', async () => {
    const sent = report()
    sent.checks = [
      check('gh-auth', 'GitHub', 'GitHub accounts', { status: 'unknown', severity: 'non-critical', detail: "Couldn't check: gh did not answer within 15 s" }),
      check('harness-claude', 'Harness', 'Harness on Claude Code', { status: 'unknown', severity: 'non-critical', running: true, detail: '2.1.322 (worfy) · running the checks…' }),
    ]
    handlers['firstRun.checks'] = () => ({ ok: true, value: sent })
    renderApp()
    const health = await openHealth()
    expect(readRow(rowOf(health, 'gh-auth'))).toMatchObject({ chip: 'Unknown', detail: "Couldn't check: gh did not answer within 15 s" })
    expect(readRow(rowOf(health, 'harness-claude'))).toMatchObject({ chip: 'Checking…', detail: '2.1.322 (worfy) · running the checks…' })
    expect(summaryOf(health)).toBe('1 not checked · 1 being checked')
  })

  it('Fix is the button of a fixable row only: its safe button, named by what it does; the other buttons keep their labels', async () => {
    renderApp()
    const health = await openHealth()
    const fixes = [...health.querySelectorAll<HTMLElement>('[data-fix]')]
    expect(fixes.map((each) => [each.closest<HTMLElement>('[data-check]')?.getAttribute('aria-label'), each.textContent, each.getAttribute('aria-label'), each.title])).toEqual([
      ['GitHub access, alpha', 'Fix', 'Fix: Use alice', 'Use alice'],
    ])
    expect(within(rowsOf(health)[2]!).getByRole('button', { name: 'Open link' }).hasAttribute('data-fix')).toBe(false)
    expect(within(rowOf(health, 'harness')).getByRole('button', { name: 'Install' }).hasAttribute('data-fix')).toBe(false)
    expect(within(health).queryAllByRole('button', { name: /^Fix/ })).toHaveLength(1)
    expect(within(rowOf(health, 'claude-login')).getByRole('button', { name: 'Use bob' }).hasAttribute('data-fix')).toBe(false)
  })
})

describe('Settings → Health: actions', () => {
  it('an action goes to main as firstRun.run, which asks before it runs; its row says "Running…" and the answer replaces the checks', async () => {
    renderApp()
    const health = await openHealth()
    const pending = later()
    handlers['firstRun.run'] = () => pending.answer
    // Two clicks before the screen has drawn the lock: still one action.
    const install = within(rowOf(health, 'harness')).getByRole('button', { name: 'Install' })
    act(() => {
      install.click()
      install.click()
    })
    expect(callsOf('firstRun.run')).toEqual([{ action: 'harness-install', projectName: undefined }])
    expect(rowOf(health, 'harness').querySelector('.w-chip')?.textContent).toBe('Running…')
    expect(rowOf(health, 'jq').querySelector('.w-chip')?.textContent).toBe('Failed')
    // Everything waits for the action: no second action, no check, and the buttons show it.
    const skip = within(rowOf(health, 'qmd-models')).getByRole('button', { name: 'Skip…' })
    expect([skip, within(rowOf(health, 'harness')).getByRole('button', { name: 'Installing…' }), within(health).getByRole('button', { name: 'Check again' })].map(isInactive)).toEqual([true, true, true])
    fireEvent.click(skip)
    fireEvent.click(within(health).getByRole('button', { name: 'Check again' }))
    expect(callsOf('firstRun.run')).toHaveLength(1)
    expect(callsOf('firstRun.checks')).toHaveLength(1)
    await pending.give({ ok: true, value: { outcome: 'done', message: 'Installed 1.2.3', report: installed() } })
    expect(isInactive(skip)).toBe(false)
    expect(rowOf(health, 'harness').dataset.status).toBe('ok')
    expect(rowOf(health, 'harness').querySelector('.w-chip')?.textContent).toBe('OK')
    expect(health.textContent).toContain('Installed 1.2.3')
    expect(within(health).queryByRole('alert')).toBeNull()
    // The checks came with the answer: main is not asked for them again.
    expect(callsOf('firstRun.checks')).toHaveLength(1)
  })

  it('"Cancel" in main\'s dialog (declined) changes nothing; a failed action is an alert; an action main could not take is an alert too', async () => {
    renderApp()
    const health = await openHealth()
    const install = () => fireEvent.click(within(rowOf(health, 'harness')).getByRole('button', { name: 'Install' }))

    handlers['firstRun.run'] = () => ({ ok: true, value: { outcome: 'declined', message: null, report: report() } })
    install()
    await flush()
    expect(rowsOf(health).map(readRow)).toEqual(expected(report()))
    expect(within(health).queryByRole('alert')).toBeNull()

    const failed = report({ harness: { status: 'fail', detail: 'The last attempt failed: no network', actions: [{ id: 'harness-install', label: 'Retry' }] } })
    handlers['firstRun.run'] = () => ({ ok: true, value: { outcome: 'failed', message: 'no network', report: failed } })
    install()
    await flush()
    expect(within(health).getByRole('alert').textContent).toBe('no network')
    expect(within(rowOf(health, 'harness')).getByRole('button', { name: 'Retry' })).toBeTruthy()

    handlers['firstRun.run'] = () => ({ ok: false, error: 'main is gone' })
    fireEvent.click(within(rowOf(health, 'harness')).getByRole('button', { name: 'Retry' }))
    await flush()
    expect(within(health).getByRole('alert').textContent).toContain('main is gone')
    // Nothing is left running.
    expect(isInactive(within(health).getByRole('button', { name: 'Check again' }))).toBe(false)
  })

  it('an action that outlives the section is still running when the section comes back: no check and no second action meanwhile', async () => {
    renderApp()
    await openHealth()
    const pending = later()
    handlers['firstRun.run'] = () => pending.answer
    fireEvent.click(within(rowOf(settings(), 'harness')).getByRole('button', { name: 'Install' }))

    // To another section and back, then the window closed and opened again.
    act(() => selectSection('OtherSection'))
    expect(screen.getByText('Other body')).toBeTruthy()
    act(() => selectSection('HealthSection'))
    act(() => closeSettings())
    act(() => openSettings('HealthSection'))
    await flush()
    const health = settings()
    expect(rowOf(health, 'harness').querySelector('.w-chip')?.textContent).toBe('Running…')
    expect(isInactive(within(health).getByRole('button', { name: 'Check again' }))).toBe(true)
    fireEvent.click(within(rowOf(health, 'harness')).getByRole('button', { name: 'Installing…' }))
    fireEvent.click(within(health).getByRole('button', { name: 'Check again' }))
    expect(callsOf('firstRun.run')).toHaveLength(1)
    expect(callsOf('firstRun.checks')).toHaveLength(1)

    await pending.give({ ok: true, value: { outcome: 'done', message: null, report: installed() } })
    expect(rowOf(health, 'harness').dataset.status).toBe('ok')
    expect(isInactive(within(health).getByRole('button', { name: 'Check again' }))).toBe(false)
  })

  // worfy-update ticket 08: the row of a failed Update build, in the group "worfy".
  it('a failed Update shows "worfy version" red in the group "worfy"; "Show log" asks main for update.showLog, not for an action, and its error is an alert', async () => {
    const failed = report()
    failed.checks.push(
      check('worfy-update', 'worfy', 'worfy version', { status: 'fail', detail: 'update failed', hint: 'pnpm exited with 1', actions: [{ id: 'update-log', label: 'Show log' }], opensFirstRun: false }),
    )
    handlers['firstRun.checks'] = () => ({ ok: true, value: failed })
    handlers['update.showLog'] = () => ({ ok: true, value: undefined })
    renderApp()
    const health = await openHealth()
    const row = rowOf(health, 'worfy-update')
    expect(readRow(row)).toEqual({ id: 'worfy-update', name: 'worfy version', status: 'fail', chip: 'Failed', detail: 'update failed' })
    expect(row.textContent).toContain('pnpm exited with 1')
    expect(within(health).getByRole('region', { name: 'worfy' }).contains(row)).toBe(true)

    fireEvent.click(within(row).getByRole('button', { name: 'Show log' }))
    await flush()
    expect(callsOf('update.showLog')).toEqual([undefined])
    expect(callsOf('firstRun.run')).toEqual([])
    expect(within(health).queryByRole('alert')).toBeNull()

    handlers['update.showLog'] = () => ({ ok: false, error: 'there is no build log yet: no Update was built' })
    fireEvent.click(within(row).getByRole('button', { name: 'Show log' }))
    await flush()
    expect(within(health).getByRole('alert').textContent).toContain('there is no build log yet')
  })

  // worfy-harness-guarantees ticket 09: the rows "Harness on Claude Code". "Run again" asks firstRun.harnessClaude for
  // its own row, with no dialog of firstRun.run; "Copy details" copies the whole answer; "Changelog" opens its link.
  it('a red row "Harness on Claude Code": Run again asks firstRun.harnessClaude for that row, Copy details copies its details, Changelog opens the changelog', async () => {
    const changelog = 'https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md'
    const red = (): FirstRunReport => {
      const value = report()
      value.checks.push(
        check('harness-claude', 'Harness', 'Harness on Claude Code', { detail: '2.1.322 (worfy) · 6 of 6 checks · Nov 14, 10:02', actions: [{ id: 'harness-claude-run', label: 'Run again' }] }),
        check('harness-claude-terminal', 'Harness', 'Harness on Claude Code', {
          status: 'fail',
          detail: '2.1.330 (terminal) · guard-reset-hard: the guard did not refuse: the edit was wiped',
          details: 'guard-reset-hard: failed — the guard did not refuse: the edit was wiped',
          actions: [
            { id: 'harness-claude-run', label: 'Run again' },
            { id: 'copy-details', label: 'Copy details' },
            { id: 'open-link', label: 'Changelog', url: changelog },
          ],
        }),
      )
      return value
    }
    handlers['firstRun.checks'] = () => ({ ok: true, value: red() })
    const again = later()
    handlers['firstRun.harnessClaude'] = () => again.answer
    handlers['shell.openExternal'] = (input) => ({ ok: true, value: input })
    const written: string[] = []
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: (text: string) => (written.push(text), Promise.resolve()) }, configurable: true })
    resetToasts()
    try {
      renderApp()
      const health = await openHealth()
      const terminal = rowOf(health, 'harness-claude-terminal')
      expect(readRow(terminal)).toMatchObject({ status: 'fail', detail: '2.1.330 (terminal) · guard-reset-hard: the guard did not refuse: the edit was wiped' })

      await act(async () => {
        fireEvent.click(within(terminal).getByRole('button', { name: 'Copy details' }))
      })
      expect(written).toEqual(['guard-reset-hard: failed — the guard did not refuse: the edit was wiped'])
      expect(toasts.getState().toasts).toMatchObject([{ kind: 'success', text: 'Copied the details of Harness on Claude Code' }])

      fireEvent.click(within(terminal).getByRole('button', { name: 'Changelog' }))
      await flush()
      expect(callsOf('shell.openExternal')).toEqual([{ url: changelog }])

      fireEvent.click(within(terminal).getByRole('button', { name: 'Run again' }))
      await flush()
      expect(callsOf('firstRun.harnessClaude')).toEqual([{ id: 'harness-claude-terminal' }])
      expect(callsOf('firstRun.run')).toEqual([])
      expect(terminal.textContent).toContain('Running the Harness checks on Claude Code…')
      const green = red()
      green.checks[green.checks.length - 1] = check('harness-claude-terminal', 'Harness', 'Harness on Claude Code', { detail: '2.1.330 (terminal) · 6 of 6 checks · Nov 28, 10:05', actions: [{ id: 'harness-claude-run', label: 'Run again' }] })
      await again.give({ ok: true, value: green })
      expect(readRow(rowOf(health, 'harness-claude-terminal'))).toMatchObject({ status: 'ok', detail: '2.1.330 (terminal) · 6 of 6 checks · Nov 28, 10:05' })

      handlers['firstRun.harnessClaude'] = () => ({ ok: true, value: green })
      fireEvent.click(within(rowOf(health, 'harness-claude')).getByRole('button', { name: 'Run again' }))
      await flush()
      expect(callsOf('firstRun.harnessClaude')).toEqual([{ id: 'harness-claude-terminal' }, { id: 'harness-claude' }])
    } finally {
      delete (navigator as { clipboard?: unknown }).clipboard
      resetToasts()
    }
  })

  // worfy-integrations ticket 09: a row per Integration of a Project whose sign-in the service refused; Sign in of an
  // OAuth one opens its sign-in window through integrations.signIn — not an action of firstRun.run — and checks again.
  it('two Integrations of one Project are two rows; Sign in of one asks integrations.signIn for it, then the checks again', async () => {
    const refused = report()
    const project = { id: 'alpha-1', name: 'alpha' }
    refused.checks.push(
      check('integration', 'Projects', 'Integration', { status: 'fail', project, subject: { id: 'int-jira', label: 'Jira — client A' }, detail: 'Jira — client A: sign-in needed', actions: [{ id: 'integration-sign-in', label: 'Sign in', integration: 'int-jira' }], opensFirstRun: false }),
      check('integration', 'Projects', 'Integration', { status: 'fail', project, subject: { id: 'int-linear', label: 'Linear' }, detail: 'Linear: sign-in needed', opensFirstRun: false }),
    )
    handlers['firstRun.checks'] = () => ({ ok: true, value: refused })
    handlers['integrations.signIn'] = () => ({ ok: true, value: { signIn: { account: null, site: null, at: '2026-11-22T10:00:00.000Z' } } })
    renderApp()
    const health = await openHealth()
    const rows = [...health.querySelectorAll<HTMLElement>('[data-check="integration"]')]
    expect(rows.map((each) => each.textContent?.includes('Jira — client A: sign-in needed') ?? false)).toContain(true)
    expect(rows).toHaveLength(2)
    const jira = rows.find((each) => each.textContent?.includes('Jira — client A') === true)!
    const checksBefore = callsOf('firstRun.checks').length
    fireEvent.click(within(jira).getByRole('button', { name: 'Sign in' }))
    await flush()
    await flush()
    expect(callsOf('integrations.signIn')).toEqual([{ projectId: 'alpha-1', id: 'int-jira', via: 'browser' }])
    expect(callsOf('firstRun.run')).toEqual([])
    expect(callsOf('firstRun.checks').length).toBeGreaterThan(checksBefore)
  })

  // worfy-polish ticket 364, review round 1.
  it('a sign-in another screen started again in the worfy window is followed; one that failed is no news once the Integration is signed in', async () => {
    const refused = report()
    const project = { id: 'alpha-1', name: 'alpha' }
    refused.checks.push(
      check('integration', 'Projects', 'Integration', { status: 'fail', project, subject: { id: 'int-jira', label: 'Jira — client A' }, detail: 'Jira — client A: sign-in needed', actions: [{ id: 'integration-sign-in', label: 'Sign in', integration: 'int-jira' }], opensFirstRun: false }),
    )
    let now = refused
    handlers['firstRun.checks'] = () => ({ ok: true, value: now })
    handlers['integrations.signIn'] = () => ({ ok: false, error: `integrations.signIn failed: Jira — client A: ${SIGN_IN_REPLACED}` })
    let end: (answer: Answer) => void = () => undefined
    handlers['integrations.signInFollow'] = () => new Promise<Answer>((resolve) => (end = resolve))
    renderApp()
    const health = await openHealth()
    const jira = (): HTMLElement => [...health.querySelectorAll<HTMLElement>('[data-check="integration"]')].find((each) => each.textContent?.includes('Jira — client A') === true)!
    fireEvent.click(within(jira()).getByRole('button', { name: 'Sign in' }))
    await flush()
    await flush()
    expect(health.textContent).toContain('Finish signing in in the worfy window')
    expect(health.textContent).not.toContain('another way to sign in was chosen')
    end({ ok: false, error: 'integrations.signInFollow failed: Jira — client A: The sign-in was cancelled.' })
    await flush()
    await flush()
    expect(health.textContent).toContain('Jira — client A: The sign-in was cancelled.')
    // Signed in from another screen: the checks read again have no such row.
    now = report()
    fireEvent.click(within(health).getByRole('button', { name: 'Check again' }))
    await flush()
    await flush()
    expect(health.textContent).not.toContain('The sign-in was cancelled.')
  })

  it('without a Project the GitHub sign-in is a command to copy, as in First run', async () => {
    renderApp()
    const health = await openHealth()
    const accounts = rowOf(health, 'gh-auth')
    expect(within(accounts).queryByRole('button', { name: 'Sign in…' })).toBeNull()
    expect(accounts.textContent).toContain('No Project is connected yet')
    expect(within(accounts).getByRole('button', { name: 'Copy gh auth login' })).toBeTruthy()
  })

  it('with a Project a confirmed GitHub sign-in opens a Terminal on its Canvas and closes Settings, without the mark', async () => {
    const projects: ProjectsState = { projects: [{ id: 'alpha-1', name: 'alpha', path: '/repo/alpha', branch: 'main' }], activeId: 'alpha-1', revision: 1 }
    handlers['projects.list'] = () => ({ ok: true, value: projects })
    act(() => acceptProjectsState(projects))
    handlers['firstRun.run'] = () => ({ ok: true, value: { outcome: 'confirmed', message: null, report: report() } })
    handlers['viewport.get'] = () => ({ ok: true, value: null })
    handlers['layout.apply'] = () => ({ ok: true, value: { projectId: 'alpha-1', layout: { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 } })
    handlers['terminal.open'] = () => ({ ok: true, value: undefined })
    renderApp()
    const health = await openHealth()
    fireEvent.click(within(rowOf(health, 'gh-auth')).getByRole('button', { name: 'Sign in…' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull())
    expect(callsOf('firstRun.run')).toEqual([{ action: 'gh-login', projectName: 'alpha' }])
    expect(callsOf('terminal.open')).toMatchObject([{ projectId: 'alpha-1', command: 'gh auth login' }])
    expect(callsOf('firstRun.close')).toHaveLength(0)
  })

  it('a GitHub sign-in confirmed in Health over the open First run dialog closes Settings only: the dialog stays and no mark is written', async () => {
    const projects: ProjectsState = { projects: [{ id: 'alpha-1', name: 'alpha', path: '/repo/alpha', branch: 'main' }], activeId: 'alpha-1', revision: 2 }
    handlers['projects.list'] = () => ({ ok: true, value: projects })
    act(() => acceptProjectsState(projects))
    handlers['firstRun.run'] = () => ({ ok: true, value: { outcome: 'confirmed', message: null, report: report() } })
    handlers['viewport.get'] = () => ({ ok: true, value: null })
    handlers['layout.apply'] = () => ({ ok: true, value: { projectId: 'alpha-1', layout: { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 2 } })
    handlers['terminal.open'] = () => ({ ok: true, value: undefined })
    renderApp({ firstRun: true })
    act(() => openFirstRun())
    await waitFor(() => expect(rowsOf(firstRun())).toHaveLength(report().checks.length))
    const health = await openHealth()
    fireEvent.click(within(rowOf(health, 'gh-auth')).getByRole('button', { name: 'Sign in…' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull())
    expect(callsOf('terminal.open')).toHaveLength(1)
    expect(screen.queryByRole('dialog', { name: 'First run' })).not.toBeNull()
    expect(callsOf('firstRun.close')).toHaveLength(0)
    fireEvent.click(within(firstRun()).getByRole('button', { name: 'Close' }))
  })

  it('a GitHub sign-in confirmed after the section left the screen still opens its Terminal, and closes nothing: Settings stays on the section the person went to', async () => {
    const projects: ProjectsState = { projects: [{ id: 'alpha-1', name: 'alpha', path: '/repo/alpha', branch: 'main' }], activeId: 'alpha-1', revision: 2 }
    handlers['projects.list'] = () => ({ ok: true, value: projects })
    act(() => acceptProjectsState(projects))
    const asked = later()
    handlers['firstRun.run'] = () => asked.answer
    handlers['viewport.get'] = () => ({ ok: true, value: null })
    handlers['layout.apply'] = () => ({ ok: true, value: { projectId: 'alpha-1', layout: { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 2 } })
    handlers['terminal.open'] = () => ({ ok: true, value: undefined })
    renderApp()
    const health = await openHealth()
    fireEvent.click(within(rowOf(health, 'gh-auth')).getByRole('button', { name: 'Sign in…' }))
    // main's dialog is still up; the person goes to another section and answers "Confirm" there.
    act(() => selectSection('OtherSection'))
    await asked.give({ ok: true, value: { outcome: 'confirmed', message: null, report: report() } })
    await waitFor(() => expect(callsOf('terminal.open')).toMatchObject([{ projectId: 'alpha-1', command: 'gh auth login' }]))
    await flush()
    expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeNull()
    expect(screen.getByText('Other body')).toBeTruthy()
    expect(callsOf('firstRun.close')).toHaveLength(0)
  })
})

describe('Settings → Health: the mark of First run and the shared checks', () => {
  it('closing Settings — Close, Esc, another section — never tells main that First run was closed', async () => {
    renderApp()
    let health = await openHealth()
    fireEvent.click(within(health).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    health = await openHealth()
    fireEvent.keyDown(within(health).getByRole('button', { name: 'Check again' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    await openHealth()
    act(() => selectSection('OtherSection'))
    await flush()
    expect(callsOf('firstRun.close')).toHaveLength(0)
    // Each opening of the section checked.
    expect(callsOf('firstRun.checks')).toHaveLength(3)
  })

  it('leaves no checks behind: First run opened afterwards checks afresh, as it does after its own Close', async () => {
    renderApp({ firstRun: true })
    const health = await openHealth()
    expect(useFirstRun.getState().report).not.toBeNull()
    fireEvent.click(within(health).getByRole('button', { name: 'Close' }))
    expect(useFirstRun.getState()).toMatchObject({ open: false, report: null, failure: null })
    act(() => openFirstRun())
    expect(summaryOf(firstRun())).toBeNull()
    expect(within(firstRun()).getByRole('button', { name: 'Checking…' })).toBeTruthy()
    await waitFor(() => expect(rowsOf(firstRun())).toHaveLength(report().checks.length))
    expect(callsOf('firstRun.checks')).toHaveLength(2)
  })

  it('a check or an action that ends after Settings closed leaves no checks behind either', async () => {
    renderApp()
    const health = await openHealth()
    const checking = later()
    handlers['firstRun.checks'] = () => checking.answer
    fireEvent.click(within(health).getByRole('button', { name: 'Check again' }))
    act(() => closeSettings())
    await checking.give({ ok: true, value: installed() })
    expect(useFirstRun.getState()).toMatchObject({ report: null, checking: false })

    handlers['firstRun.checks'] = () => ({ ok: true, value: report() })
    const running = later()
    handlers['firstRun.run'] = () => running.answer
    fireEvent.click(within(rowOf(await openHealth(), 'harness')).getByRole('button', { name: 'Install' }))
    act(() => closeSettings())
    await running.give({ ok: true, value: { outcome: 'done', message: null, report: installed() } })
    expect(useFirstRun.getState()).toMatchObject({ report: null, checking: false })
    // The action is over: the section opened again checks and is not locked.
    const again = await openHealth()
    expect(isInactive(within(again).getByRole('button', { name: 'Check again' }))).toBe(false)
  })

  it('First run opening in the same moment Settings closes keeps the checks the section had: the dialog shows them and asks for none', async () => {
    renderApp({ firstRun: true })
    await openHealth()
    expect(callsOf('firstRun.checks')).toHaveLength(1)
    // One render: the section leaves the screen before the dialog is on it.
    act(() => {
      openFirstRun()
      closeSettings()
    })
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
    expect(rowsOf(firstRun()).map(readRow)).toEqual(expected(report()))
    await flush()
    expect(rowsOf(firstRun()).map(readRow)).toEqual(expected(report()))
    expect(callsOf('firstRun.checks')).toHaveLength(1)
    fireEvent.click(within(firstRun()).getByRole('button', { name: 'Close' }))
  })

  it('opened while a check of the closed First run dialog still runs: that check is dropped with the dialog, and the section asks for its own', async () => {
    const dropped = later()
    handlers['firstRun.checks'] = () => dropped.answer
    renderApp({ firstRun: true })
    act(() => openFirstRun())
    fireEvent.click(within(firstRun()).getByRole('button', { name: 'Close' }))
    expect(callsOf('firstRun.close')).toHaveLength(1)

    act(() => openSettings('HealthSection'))
    // One check at a time: the section waits for the one that runs.
    expect(callsOf('firstRun.checks')).toHaveLength(1)
    expect(summaryOf(settings())).toBeNull()
    expect(within(settings()).getByRole('button', { name: 'Checking…' })).toBeTruthy()
    handlers['firstRun.checks'] = () => ({ ok: true, value: installed() })
    await dropped.give({ ok: true, value: report() })
    await waitFor(() => expect(rowsOf(settings()).map(readRow)).toEqual(expected(installed())))
    expect(callsOf('firstRun.checks')).toHaveLength(2)
    expect(callsOf('firstRun.close')).toHaveLength(1)
  })

  it('shows the checks of the First run dialog and shares a check and an action with it; only the dialog\'s Close writes the mark', async () => {
    renderApp({ firstRun: true })
    act(() => openFirstRun())
    await waitFor(() => expect(rowsOf(firstRun())).toHaveLength(report().checks.length))
    expect(callsOf('firstRun.checks')).toHaveLength(1)

    // Health over the dialog: the same rows at once, and its own check shows in both.
    const pending = later()
    handlers['firstRun.checks'] = () => pending.answer
    act(() => openSettings('HealthSection'))
    expect(rowsOf(settings()).map(readRow)).toEqual(rowsOf(firstRun()).map(readRow))
    expect(callsOf('firstRun.checks')).toHaveLength(2)
    expect(summaryOf(settings())).toBeNull()
    expect(summaryOf(firstRun())).toBeNull()
    await pending.give({ ok: true, value: installed() })
    expect(rowsOf(settings()).map(readRow)).toEqual(expected(installed()))
    expect(rowsOf(firstRun()).map(readRow)).toEqual(expected(installed()))

    // An action pressed in Health: the dialog under it is "Running…" too and its Close waits.
    const running = later()
    handlers['firstRun.run'] = () => running.answer
    fireEvent.click(within(rowOf(settings(), 'qmd-models')).getByRole('button', { name: 'Skip…' }))
    expect(rowOf(firstRun(), 'qmd-models').querySelector('.w-chip')?.textContent).toBe('Running…')
    fireEvent.click(within(firstRun()).getByRole('button', { name: 'Close', hidden: true }))
    expect(screen.queryByRole('dialog', { name: 'First run', hidden: true })).not.toBeNull()
    const skipped = report({ harness: { status: 'ok', actions: [] }, 'qmd-models': { status: 'ok', detail: 'skipped', actions: [] } })
    await running.give({ ok: true, value: { outcome: 'done', message: null, report: skipped } })
    expect(rowsOf(firstRun()).map(readRow)).toEqual(expected(skipped))

    // Settings closed: the dialog keeps its checks and no mark is written.
    fireEvent.click(within(settings()).getByRole('button', { name: 'Close' }))
    expect(rowsOf(firstRun()).map(readRow)).toEqual(expected(skipped))
    expect(callsOf('firstRun.close')).toHaveLength(0)
    fireEvent.click(within(firstRun()).getByRole('button', { name: 'Close', hidden: true }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(callsOf('firstRun.close')).toHaveLength(1)
  })
})

describe('Settings → Health: the move form of the old Harness', () => {
  const plan: MigrationPlan = {
    offered: true,
    available: false,
    missing: ['the plugin worfy is not installed: install it first'],
    claudeHome: '/Users/someone/.claude',
    harnessHome: '/Users/someone/.claude/worfy-harness',
    claudeJson: '/Users/someone/.claude.json',
    warnings: [],
    rows: [{ id: 'file:agents/scout.md', group: 'files', label: '~/.claude/agents/scout.md', detail: null, choices: ['remove', 'keep'], defaultChoice: 'remove', note: null }],
    claudeMd: null,
    profiles: [],
  }

  const form = () => screen.getByTestId('migration-form')
  /** The element right under <body> that holds `element`: its layer. */
  const layerOf = (element: Element): HTMLElement => {
    let layer = element as HTMLElement
    while (layer.parentElement !== document.body) layer = layer.parentElement!
    return layer
  }

  // worfy-ui-kit ticket 07: the form is a window of the kit. Opened inside Settings, Base UI draws it
  // into the layer of Settings, after the window; opened from First run, a window of the kit since
  // ticket 06, into the layer of First run, on the dialog layer, after the dialog.
  it('"Move…" in Health draws the form in the layer of the Settings window, after it; from First run on the dialog layer, above the dialog', async () => {
    handlers['harnessMigration.plan'] = () => ({ ok: true, value: plan })
    renderApp({ firstRun: true })
    const health = await openHealth()
    fireEvent.click(within(rowOf(health, 'legacy-harness')).getByRole('button', { name: 'Move…' }))
    await waitFor(() => expect(within(form()).getByTestId('migration-missing')).toBeTruthy())
    expect(layerOf(form())).toBe(layerOf(settings()))
    expect(Number(layerOf(settings()).style.zIndex)).toBe(SETTINGS_LAYER)
    expect(settings().contains(form())).toBe(false)
    expect(settings().compareDocumentPosition(form()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.keyDown(within(form()).getByTestId('migration-close'), { key: 'Escape' })
    await frames()
    act(() => closeSettings())
    await frames()

    act(() => openFirstRun())
    await waitFor(() => expect(rowsOf(firstRun())).toHaveLength(report().checks.length))
    const moveInDialog = within(rowOf(firstRun(), 'legacy-harness')).getByRole('button', { name: 'Move…' })
    moveInDialog.focus()
    fireEvent.click(moveInDialog)
    await waitFor(() => expect(within(form()).getByTestId('migration-missing')).toBeTruthy())
    await frames()
    expect(Number(layerOf(form()).style.zIndex)).toBe(LAYERS.dialog)
    // A window of the kit takes the focus, from First run too.
    expect(form().contains(document.activeElement)).toBe(true)
    // Esc on the dialog under the form is the form's: it closes the form, and the dialog stays (F-SPEC "First run", Keys).
    fireEvent.keyDown(firstRun(), { key: 'Escape' })
    await frames()
    expect(screen.queryByTestId('migration-form')).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'First run' })).not.toBeNull()
    expect(document.activeElement).toBe(moveInDialog)
  })

  it('the keyboard is the form\'s while it is open: the focus goes into it and stays through its change, Tab turns round inside, Esc closes the form and not Settings, and the checks run again', async () => {
    const reading = later()
    handlers['harnessMigration.plan'] = () => reading.answer
    renderApp()
    const health = await openHealth()
    const move = within(rowOf(health, 'legacy-harness')).getByRole('button', { name: 'Move…' })
    move.focus()
    fireEvent.click(move)
    await frames()
    // "Reading ~/.claude…": the focus is in the form already, not on the window under it.
    expect(form().contains(document.activeElement)).toBe(true)
    // main answered: the form drew itself anew and the control that had the focus is gone.
    await reading.give({ ok: true, value: plan })
    expect(within(form()).getByTestId('migration-missing')).toBeTruthy()
    expect(form().contains(document.activeElement)).toBe(true)

    // Tab at the last control goes to the first, Shift+Tab back: never to the window under the form.
    const controls = [...form().querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"])')]
    expect(controls.length).toBeGreaterThan(1)
    const first = controls[0]!
    const last = controls.at(-1)!
    act(() => last.focus())
    await pressTab()
    expect(document.activeElement).toBe(first)
    await pressTab(true)
    expect(document.activeElement).toBe(last)
    expect(settings().contains(document.activeElement)).toBe(false)

    const checksBefore = callsOf('firstRun.checks').length
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await frames()
    expect(screen.queryByTestId('migration-form')).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Settings', hidden: true })).not.toBeNull()
    expect(within(settings()).getByRole('heading', { level: 2 }).textContent).toBe('Health')
    // Back on the button that opened the form; what the form may have moved is checked again.
    expect(document.activeElement).toBe(move)
    expect(callsOf('firstRun.checks')).toHaveLength(checksBefore + 1)
    await flush()
    expect(callsOf('firstRun.close')).toHaveLength(0)
  })

  /** A plan main lets the person move: a row with two choices, and "Move" is on. */
  const movable: MigrationPlan = { ...plan, available: true, missing: [] }
  /**
   * What a press of the mouse on text that takes no focus does in the app: the focus falls to the
   * page. jsdom moves no focus on a press, so the test takes it off the control the same way.
   */
  const pressOnText = async (): Promise<void> => {
    act(() => (document.activeElement as HTMLElement).blur())
    await flush()
  }
  /** Opens the form from Health with the focus on "Move…", as a click leaves it, and waits for the plan. */
  async function openForm(shown: MigrationPlan): Promise<HTMLElement> {
    handlers['harnessMigration.plan'] = () => ({ ok: true, value: shown })
    const move = within(rowOf(await openHealth(), 'legacy-harness')).getByRole('button', { name: 'Move…' })
    move.focus()
    fireEvent.click(move)
    await waitFor(() => expect(within(form()).getByTestId('migration-actions')).toBeTruthy())
    return move
  }

  it('a press on the text of the form does not hand the keyboard to the window under it: Tab brings the focus into the form, Esc closes the form only', async () => {
    renderApp()
    const move = await openForm(plan)
    const held = within(form()).getByTestId('migration-close')
    held.focus()
    await pressOnText()

    // Tab, pressed with the focus on the page, goes into the form instead of walking the Settings window.
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
    expect(form().contains(document.activeElement)).toBe(true)
    expect(settings().contains(document.activeElement)).toBe(false)

    await pressOnText()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await frames()
    expect(screen.queryByTestId('migration-form')).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Settings', hidden: true })).not.toBeNull()
    expect(within(settings()).getByRole('heading', { level: 2 }).textContent).toBe('Health')
    expect(document.activeElement).toBe(move)
  })

  it('the form redrawn while one of its controls has the focus leaves the focus on that control', async () => {
    renderApp()
    await openForm(movable)
    const held = within(form()).getByTestId('migration-close')
    held.focus()
    // Any change of the form's elements, as when main answers or a row changes.
    act(() => {
      form().append(document.createElement('span'))
    })
    await flush()
    expect(document.activeElement).toBe(held)
  })

  it('"Move" switched off under the focus while main moves, the focus fallen to the page: the next Tab brings it back into the form, onto a control that is on, and neither Tab nor Esc reaches Settings', async () => {
    renderApp()
    await openForm(movable)
    const moving = later()
    handlers['harnessMigration.apply'] = () => moving.answer
    const start = within(form()).getByRole('button', { name: 'Move' })
    start.focus()
    fireEvent.click(start)
    await flush()
    expect((start as HTMLButtonElement).disabled).toBe(true)
    // A browser takes the focus off a control that is switched off, to the page; jsdom does not, so
    // the test does it. The next Tab is the form's: the kit's guard puts the focus on its first control.
    await pressOnText()
    expect(fireEvent.keyDown(document.body, { key: 'Tab' })).toBe(false)
    const holder = document.activeElement as HTMLElement
    expect(holder).not.toBe(form())
    expect(form().contains(holder)).toBe(true)
    expect(holder.matches(':disabled')).toBe(false)
    expect(settings().contains(holder)).toBe(false)
    fireEvent.keyDown(holder, { key: 'Escape' })
    await pressOnText()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await frames()
    expect(screen.queryByTestId('migration-form')).not.toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Settings', hidden: true })).not.toBeNull()
    await moving.give({ ok: true, value: { outcome: 'refused', reason: 'not now' } })
    expect(screen.queryByTestId('migration-form')).not.toBeNull()
  })

  it('with every control of the form switched off, Tab with the focus on the page brings it to the form itself and Esc closes nothing', async () => {
    renderApp()
    // Nothing to choose: the form has "Cancel" and "Move" only, and both are off while main moves.
    await openForm({ ...movable, rows: [] })
    const moving = later()
    handlers['harnessMigration.apply'] = () => moving.answer
    const start = within(form()).getByRole('button', { name: 'Move' })
    start.focus()
    fireEvent.click(start)
    await flush()
    expect(form().querySelectorAll('button:not([disabled])')).toHaveLength(0)
    await pressOnText()
    expect(fireEvent.keyDown(document.body, { key: 'Tab' })).toBe(false)
    expect(document.activeElement).toBe(form())
    // The window covers no more than itself, but holds the focus: no focus ring round it.
    expect(form().style.outline).toBe('none')
    fireEvent.keyDown(form(), { key: 'Escape' })
    await frames()
    expect(screen.queryByTestId('migration-form')).not.toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Settings', hidden: true })).not.toBeNull()
    await moving.give({ ok: true, value: { outcome: 'refused', reason: 'not now' } })
  })

  it('Esc while the form still reads ~/.claude, or says it could not, closes neither the form nor Settings, with the focus in the form or fallen to the page; "Cancel" closes the form', async () => {
    const reading = later()
    handlers['harnessMigration.plan'] = () => reading.answer
    renderApp()
    const health = await openHealth()
    fireEvent.click(within(rowOf(health, 'legacy-harness')).getByRole('button', { name: 'Move…' }))
    await frames()
    expect(form().textContent).toContain('Reading ~/.claude…')
    expect(form().contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await frames()
    expect(screen.queryByTestId('migration-form')).not.toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Settings', hidden: true })).not.toBeNull()
    // The focus fallen to the page: the kit's guard of the keys takes that Esc for the top window, the form.
    act(() => (document.activeElement as HTMLElement).blur())
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await frames()
    expect(screen.queryByTestId('migration-form')).not.toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Settings', hidden: true })).not.toBeNull()
    // Tab with the focus on the page brings it back into the form.
    fireEvent.keyDown(document.body, { key: 'Tab' })
    expect(form().contains(document.activeElement)).toBe(true)

    await reading.give({ ok: false, error: 'cannot read ~/.claude' })
    expect(form().textContent).toContain('cannot read ~/.claude')
    expect(form().contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await frames()
    expect(screen.queryByTestId('migration-form')).not.toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Settings', hidden: true })).not.toBeNull()
    act(() => (document.activeElement as HTMLElement).blur())
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await frames()
    expect(screen.queryByTestId('migration-form')).not.toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Settings', hidden: true })).not.toBeNull()

    fireEvent.click(within(form()).getByTestId('migration-close'))
    expect(screen.queryByTestId('migration-form')).toBeNull()
    expect(within(settings()).getByRole('heading', { level: 2 }).textContent).toBe('Health')
  })

  it('the form closed in the same moment the focus fell to the page: the focus goes back to "Move…", not after the form that is gone', async () => {
    renderApp()
    const move = await openForm(plan)
    const cancel = within(form()).getByTestId('migration-close')
    cancel.focus()
    act(() => {
      cancel.blur()
      cancel.click()
    })
    await flush()
    expect(screen.queryByTestId('migration-form')).toBeNull()
    expect(document.activeElement).toBe(move)
    expect(screen.queryByRole('dialog', { name: 'Settings', hidden: true })).not.toBeNull()
  })

  it('opened from First run, a modal window of the kit, the form keeps the keyboard as over Settings: after a press on its text, Tab brings the focus into the form, Esc closes the form only', async () => {
    handlers['harnessMigration.plan'] = () => ({ ok: true, value: plan })
    renderApp({ firstRun: true })
    act(() => openFirstRun())
    await waitFor(() => expect(rowsOf(firstRun())).toHaveLength(report().checks.length))
    fireEvent.click(within(rowOf(firstRun(), 'legacy-harness')).getByRole('button', { name: 'Move…' }))
    await waitFor(() => expect(within(form()).getByTestId('migration-actions')).toBeTruthy())
    within(form()).getByTestId('migration-close').focus()
    await pressOnText()

    // Tab, pressed with the focus on the page, goes into the form instead of walking First run.
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
    expect(form().contains(document.activeElement)).toBe(true)

    await pressOnText()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await frames()
    expect(screen.queryByTestId('migration-form')).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'First run' })).not.toBeNull()
    fireEvent.click(within(firstRun()).getByRole('button', { name: 'Close' }))
  })
})

// worfy-polish ticket 77: a pressed button shows that its check or action is running, the row says
// so, the other buttons say why they are off, and a long action names its step and its time.
describe('Settings → Health: a pressed button shows the work under way', () => {
  const spinnerOf = (button: HTMLElement): Element | null => button.querySelector('.w-update-spinner[aria-hidden="true"]')
  const chipOf = (row: HTMLElement): string | null | undefined => row.querySelector('.w-chip')?.textContent
  /** Every button of the section except Copy and the window's own, with its words and whether it is off. */
  const buttonsOf = (health: HTMLElement): { name: string | null; off: boolean; title: string | null }[] =>
    [...rowsOf(health).flatMap((each) => within(each).queryAllByRole('button')), within(health).getByRole('button', { name: /^(Check again|Checking…)$/ })]
      .filter((button) => !button.getAttribute('aria-label')?.startsWith('Copy '))
      .map((button) => ({ name: button.textContent, off: isInactive(button), title: button.getAttribute('title') }))

  afterEach(() => {
    vi.useRealTimers()
  })

  it('"Check again": the button says "Checking…" with a spinner and is off, every row chip says "Checking…", the summary chip goes; the answer brings the labels back', async () => {
    renderApp()
    const health = await openHealth()
    expect(summaryOf(health)).toBe('3 failed · 2 warnings')
    const pending = later()
    handlers['firstRun.checks'] = () => pending.answer
    fireEvent.click(within(health).getByRole('button', { name: 'Check again' }))

    // The running check shows once, on the button: the summary chip says only a result (worfy-polish ticket 134).
    expect(summaryOf(health)).toBeNull()
    const busy = within(health).getByRole('button', { name: 'Checking…' })
    expect(isInactive(busy)).toBe(true)
    expect(spinnerOf(busy)).not.toBeNull()
    expect(busy.getAttribute('title')).toBeNull()
    expect(within(health).queryByRole('button', { name: 'Check again' })).toBeNull()
    expect(rowsOf(health).map(chipOf)).toEqual(report().checks.map(() => 'Checking…'))
    expect(rowsOf(health).map((each) => each.getAttribute('aria-busy'))).toEqual(report().checks.map(() => 'true'))
    // The actions keep their words and say why they are off.
    const actions = buttonsOf(health).slice(0, -1)
    expect(actions.map((each) => each.name)).toEqual(expect.arrayContaining(['Install', 'Move…', 'Download…', 'Skip…']))
    for (const each of actions) expect(each).toMatchObject({ off: true, title: 'Another check is running' })
    expect(health.querySelector('[data-testid="first-run-progress"]')).toBeNull()

    await pending.give({ ok: true, value: report() })
    const again = within(health).getByRole('button', { name: 'Check again' })
    expect(isInactive(again)).toBe(false)
    expect(spinnerOf(again)).toBeNull()
    expect(summaryOf(health)).toBe('3 failed · 2 warnings')
    expect(rowsOf(health).map(readRow)).toEqual(expected(report()))
    expect(rowsOf(health).map((each) => each.getAttribute('aria-busy'))).toEqual(report().checks.map(() => null))
    expect(buttonsOf(health).map((each) => each.name)).toEqual(expect.arrayContaining(['Install', 'Move…', 'Download…', 'Skip…', 'Check again']))
    for (const each of buttonsOf(health)) expect(each.off).toBe(false)
    expect(buttonsOf(health).some((each) => each.title === 'Another check is running')).toBe(false)
  })

  // Every action main runs, with the words of its button while it runs. The rows come from one report.
  const actionRows = (): FirstRunReport => ({
    checkedAt: '2026-11-09T00:00:00.000Z',
    checks: [
      check('limits', 'Windows', 'Limits', { status: 'warn', detail: 'no bridge', actions: [{ id: 'limits-bridge', label: 'Set up…' }] }),
      check('gh-auth', 'GitHub', 'GitHub accounts', { status: 'fail', detail: 'signed in nowhere', actions: [{ id: 'gh-login', label: 'Sign in…' }] }),
      check('harness', 'Harness', 'Harness plugin', { status: 'warn', detail: '1.0.0 → 1.2.3', actions: [{ id: 'harness-install', label: 'Update' }] }),
      check('harness-dependencies', 'Harness', 'Harness dependencies', { status: 'fail', detail: 'missing', actions: [{ id: 'harness-install', label: 'Install…' }] }),
      check('qmd', 'qmd', 'qmd', { status: 'warn', detail: 'not installed', actions: [{ id: 'qmd-install', label: 'Install…' }] }),
      check('qmd-models', 'qmd', 'qmd models', { status: 'warn', detail: 'not downloaded', actions: [{ id: 'qmd-models-download', label: 'Download…' }, { id: 'qmd-models-skip', label: 'Skip…' }] }),
      check('qmd-collections', 'qmd', 'qmd collections', { status: 'warn', detail: 'none', actions: [{ id: 'qmd-collections', label: 'Set up…' }] }),
    ],
  })

  it.each([
    { row: 'limits', label: 'Set up…', busy: 'Setting up…', step: null },
    { row: 'gh-auth', label: 'Sign in…', busy: 'Signing in…', step: null },
    { row: 'harness', label: 'Update', busy: 'Updating…', step: 'Updating the Harness…' },
    { row: 'harness-dependencies', label: 'Install…', busy: 'Installing…', step: 'Installing the Harness…' },
    { row: 'qmd', label: 'Install…', busy: 'Installing…', step: 'Installing qmd with npm…' },
    { row: 'qmd-models', label: 'Download…', busy: 'Downloading…', step: 'Downloading models…' },
    { row: 'qmd-models', label: 'Skip…', busy: 'Skipping…', step: null },
    { row: 'qmd-collections', label: 'Set up…', busy: 'Setting up…', step: 'Setting up collections…' },
  ] as const)('$label of $row says "$busy" with a spinner while main runs it; the others are off with the reason', async ({ row, label, busy, step }) => {
    const projects: ProjectsState = { projects: [{ id: 'alpha-1', name: 'alpha', path: '/repo/alpha', branch: 'main' }], activeId: 'alpha-1', revision: 3 }
    handlers['projects.list'] = () => ({ ok: true, value: projects })
    act(() => acceptProjectsState(projects))
    handlers['firstRun.checks'] = () => ({ ok: true, value: actionRows() })
    renderApp()
    const health = await openHealth()
    const pending = later()
    handlers['firstRun.run'] = () => pending.answer
    fireEvent.click(within(rowOf(health, row)).getByRole('button', { name: label }))

    const pressed = within(rowOf(health, row)).getByRole('button', { name: busy })
    expect(isInactive(pressed)).toBe(true)
    expect(spinnerOf(pressed)).not.toBeNull()
    expect(pressed.getAttribute('title')).not.toBe('Another check is running')
    expect(chipOf(rowOf(health, row))).toBe('Running…')
    expect(rowOf(health, row).getAttribute('aria-busy')).toBe('true')
    // Every other button keeps its words, is off and says why; "Check again" too.
    const others = buttonsOf(health).filter((each) => each.name !== busy)
    expect(others.length).toBe(actionRows().checks.flatMap((each) => each.actions).length)
    for (const other of others) expect(other).toMatchObject({ off: true, title: 'Another check is running' })
    expect(within(health).getByRole('button', { name: 'Check again' })).toBeTruthy()
    // Only a long action names its step, under its own row.
    const progress = health.querySelector('[data-testid="first-run-progress"]')
    if (step === null) expect(progress).toBeNull()
    else {
      expect(rowOf(health, row).contains(progress)).toBe(true)
      expect(progress?.textContent).toBe(`${step} 0:00`)
    }

    await pending.give({ ok: true, value: { outcome: 'declined', message: null, report: actionRows() } })
    expect(within(rowOf(health, row)).getByRole('button', { name: label })).toBeTruthy()
    expect(buttonsOf(health).every((each) => !each.off && each.title !== 'Another check is running')).toBe(true)
    expect(health.querySelector('[data-testid="first-run-progress"]')).toBeNull()
    expect(chipOf(rowOf(health, row))).not.toBe('Running…')
  })

  it('a long action counts its time each second as m:ss: "Downloading models… 1:20"; a refusal brings the label back and says why', async () => {
    renderApp()
    const health = await openHealth()
    const pending = later()
    handlers['firstRun.run'] = () => pending.answer
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    fireEvent.click(within(rowOf(health, 'qmd-models')).getByRole('button', { name: 'Download…' }))
    const progress = (): string | null | undefined => rowOf(health, 'qmd-models').querySelector('[data-testid="first-run-progress"]')?.textContent
    expect(progress()).toBe('Downloading models… 0:00')
    act(() => vi.advanceTimersByTime(80_000))
    expect(progress()).toBe('Downloading models… 1:20')
    await pending.give({ ok: true, value: { outcome: 'failed', message: 'qmd pull timed out', report: report() } })
    vi.useRealTimers()
    expect(progress()).toBeUndefined()
    expect(within(rowOf(health, 'qmd-models')).getByRole('button', { name: 'Download…' })).toBeTruthy()
    expect(within(health).getByRole('alert').textContent).toBe('qmd pull timed out')
  })

  it('"Show log" says "Opening…" until main has opened the log', async () => {
    const failed = report()
    failed.checks.push(check('worfy-update', 'worfy', 'worfy version', { status: 'fail', detail: 'update failed', actions: [{ id: 'update-log', label: 'Show log' }], opensFirstRun: false }))
    handlers['firstRun.checks'] = () => ({ ok: true, value: failed })
    const opening = later()
    handlers['update.showLog'] = () => opening.answer
    renderApp()
    const health = await openHealth()
    fireEvent.click(within(rowOf(health, 'worfy-update')).getByRole('button', { name: 'Show log' }))
    const busy = within(rowOf(health, 'worfy-update')).getByRole('button', { name: 'Opening…' })
    expect([isInactive(busy), spinnerOf(busy) !== null]).toEqual([true, true])
    expect(isInactive(within(health).getByRole('button', { name: 'Check again' }))).toBe(true)
    await opening.give({ ok: true, value: undefined })
    expect(within(rowOf(health, 'worfy-update')).getByRole('button', { name: 'Show log' })).toBeTruthy()
    expect(isInactive(within(health).getByRole('button', { name: 'Check again' }))).toBe(false)
    expect(callsOf('firstRun.run')).toEqual([])
  })

  it('"Move…" says "Moving…" while its form is open, and "Move…" again once the form closed', async () => {
    handlers['harnessMigration.plan'] = () => ({ ok: true, value: { offered: true, available: false, missing: ['not now'], claudeHome: '/h/.claude', harnessHome: '/h/.claude/worfy-harness', claudeJson: '/h/.claude.json', warnings: [], rows: [], claudeMd: null, profiles: [] } satisfies MigrationPlan })
    renderApp()
    const health = await openHealth()
    fireEvent.click(within(rowOf(health, 'legacy-harness')).getByRole('button', { name: 'Move…' }))
    await waitFor(() => expect(screen.getByTestId('migration-form')).toBeTruthy())
    // The row is under the form, a modal window of the kit: hidden from a screen reader, not gone.
    const busy = within(rowOf(health, 'legacy-harness')).getByRole('button', { name: 'Moving…', hidden: true })
    expect([isInactive(busy), spinnerOf(busy) !== null]).toEqual([true, true])
    fireEvent.click(within(screen.getByTestId('migration-form')).getByTestId('migration-close'))
    await waitFor(() => expect(summaryOf(health)).not.toBeNull())
    expect(isInactive(within(rowOf(health, 'legacy-harness')).getByRole('button', { name: 'Move…' }))).toBe(false)
  })

  it('Copy says "Copying…" until the clipboard took the command', async () => {
    let took: () => void = () => undefined
    const clipboard = { writeText: () => new Promise<void>((resolve) => (took = resolve)) }
    Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true })
    resetToasts()
    try {
      renderApp()
      const health = await openHealth()
      const copy = within(rowOf(health, 'jq')).getByRole('button', { name: 'Copy brew install jq' })
      fireEvent.click(copy)
      expect(copy.textContent).toBe('Copying…')
      expect([isInactive(copy), spinnerOf(copy) !== null]).toEqual([true, true])
      await act(async () => took())
      expect(copy.textContent).toBe('Copy')
      expect(isInactive(copy)).toBe(false)
    } finally {
      delete (navigator as { clipboard?: unknown }).clipboard
      resetToasts()
    }
  })
})

describe('Settings → Health: "Use <login>" of a Project row (worfy-auth-check ticket 05)', () => {
  const alpha = { id: 'alpha-0000000a', name: 'alpha' }
  const beta = { id: 'beta-0000000b', name: 'beta' }
  const access = (project: { id: string; name: string }, login: string): Check =>
    check('github-access', 'Projects', 'GitHub access', { project, status: 'warn', detail: 'github.account is not set', actions: [{ id: 'use-login', label: `Use ${login}`, safe: true, login }] })
  const rowNamed = (place: HTMLElement, name: string): HTMLElement => {
    const found = rowsOf(place).find((each) => each.getAttribute('aria-label') === name)
    if (found === undefined) throw new Error(`no row ${name}`)
    return found
  }

  it('the button of the second Project sends that Project and its login only, and only its row runs', async () => {
    // The current Project is the first one: the button sends its row's Project, not the current one. The list of
    // Projects stays for the tests after this one (its store keeps the highest revision), so this describe is the last.
    const projects: ProjectsState = { projects: [{ id: alpha.id, name: alpha.name, path: '/repo/alpha', branch: 'main' }, { id: beta.id, name: beta.name, path: '/repo/beta', branch: 'main' }], activeId: alpha.id, revision: 100 }
    handlers['projects.list'] = () => ({ ok: true, value: projects })
    act(() => acceptProjectsState(projects))
    handlers['firstRun.checks'] = () => ({ ok: true, value: { checkedAt: '2026-11-18T00:00:00.000Z', checks: [access(alpha, 'alice'), access(beta, 'bob')] } })
    renderApp()
    const health = await openHealth()
    const pending = later()
    handlers['firstRun.run'] = () => pending.answer
    const answer = { ok: true as const, value: { outcome: 'done', message: 'github.account of beta is now bob', report: { checkedAt: '2026-11-18T00:00:01.000Z', checks: [access(alpha, 'alice'), { ...access(beta, 'bob'), status: 'ok', actions: [] }] } } }
    try {
      fireEvent.click(within(rowNamed(health, 'GitHub access, beta')).getByRole('button', { name: 'Fix: Use bob' }))
      expect(callsOf('firstRun.run')).toEqual([{ action: 'use-login', projectName: 'alpha', projectId: 'beta-0000000b', login: 'bob' }])
      expect(rowNamed(health, 'GitHub access, beta').querySelector('.w-chip')?.textContent).toBe('Running…')
      expect(rowNamed(health, 'GitHub access, alpha').querySelector('.w-chip')?.textContent).toBe('Warning')
    } finally {
      // The action ends either way: a running one would lock the tests after this one.
      await pending.give(answer)
    }
    expect(rowNamed(health, 'GitHub access, beta').dataset.status).toBe('ok')
    expect(rowNamed(health, 'GitHub access, alpha').dataset.status).toBe('warn')
    expect(health.textContent).toContain('github.account of beta is now bob')
  })
})

describe('Settings → Health: the buttons of Codex, Browser and Link (worfy-auth-check ticket 08)', () => {
  const alpha = { id: 'alpha-0000000a', name: 'alpha' }
  const rowsWith = (...checks: Check[]): void => {
    handlers['firstRun.checks'] = () => ({ ok: true, value: { checkedAt: '2026-11-19T00:00:00.000Z', checks } })
  }

  it('«Sign in to Codex…» starts the Codex sign-in of Settings → Vendors, then checks again', async () => {
    rowsWith(check('codex-login', 'Codex', 'Codex sign-in', { status: 'warn', detail: 'not signed in to Codex', actions: [{ id: 'codex-sign-in', label: 'Sign in to Codex…' }] }))
    const signIn = later()
    handlers['vendors.startLogin'] = () => signIn.answer
    renderApp()
    const health = await openHealth()
    const before = callsOf('firstRun.checks').length
    fireEvent.click(within(rowOf(health, 'codex-login')).getByRole('button', { name: 'Sign in to Codex…' }))
    expect(callsOf('vendors.startLogin')).toEqual([{ vendor: 'codex' }])
    await waitFor(() => expect(health.textContent).toContain('Sign in to Codex in the page it opened in your browser'))
    await signIn.give({ ok: true, value: { connections: [{ provider: 'openai', signedIn: true, email: null, plan: null }], command: null } })
    await waitFor(() => expect(callsOf('firstRun.checks').length).toBe(before + 1))
  })

  it('«Sign in to Codex…» pressed again while the sign-in goes on asks main again, which opens its page once more', async () => {
    rowsWith(check('codex-login', 'Codex', 'Codex sign-in', { status: 'warn', actions: [{ id: 'codex-sign-in', label: 'Sign in to Codex…' }] }))
    handlers['vendors.startLogin'] = () => later().answer
    renderApp()
    const health = await openHealth()
    const button = within(rowOf(health, 'codex-login')).getByRole('button', { name: 'Sign in to Codex…' })
    fireEvent.click(button)
    await waitFor(() => expect(health.textContent).toContain('Sign in to Codex in the page it opened in your browser'))
    fireEvent.click(button)
    expect(callsOf('vendors.startLogin')).toEqual([{ vendor: 'codex' }, { vendor: 'codex' }])
  })

  it('a Codex sign-in that failed is an alert', async () => {
    rowsWith(check('codex-login', 'Codex', 'Codex sign-in', { status: 'warn', actions: [{ id: 'codex-sign-in', label: 'Sign in to Codex…' }] }))
    handlers['vendors.startLogin'] = () => ({ ok: false, error: 'the Codex sign-in was cancelled' })
    renderApp()
    const health = await openHealth()
    fireEvent.click(within(rowOf(health, 'codex-login')).getByRole('button', { name: 'Sign in to Codex…' }))
    await waitFor(() => expect(within(health).getByRole('alert').textContent).toContain('the Codex sign-in was cancelled'))
  })

  it('«Link a machine…» opens the Link a machine dialog over the section; Settings stays', async () => {
    rowsWith(check('linked-machine', 'Linked machines', 'Linked machine', { status: 'fail', detail: 'pc answered with another certificate', actions: [{ id: 'link-machine', label: 'Link a machine…' }], opensFirstRun: false }))
    renderApp()
    const health = await openHealth()
    const opener = within(rowOf(health, 'linked-machine')).getByRole('button', { name: 'Link a machine…' })
    opener.focus()
    fireEvent.click(opener)
    const dialog = await screen.findByTestId('link-machine-dialog')
    expect(settings()).toBeTruthy()
    expect(callsOf('firstRun.run')).toEqual([])
    // Its own Esc closes it alone, and the focus goes back to the button of the row.
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('link-machine-dialog')).toBeNull())
    expect(settings()).toBeTruthy()
    expect(document.activeElement).toBe(opener)
  })

  // Linked, the row is over and its button gone (worfy-polish ticket 402): the focus is not left on the page behind.
  it.each([
    ['its button', true],
    ['the window, when the row is gone,', false],
  ])('«Link a machine…» of First run gives the focus back to %s', async (_what, stays) => {
    rowsWith(check('linked-machine', 'Linked machines', 'Linked machine', { status: 'fail', detail: 'pc answered with another certificate', actions: [{ id: 'link-machine', label: 'Link a machine…' }], opensFirstRun: false }))
    renderApp({ firstRun: true })
    act(() => openFirstRun())
    const opener = await waitFor(() => within(rowOf(firstRun(), 'linked-machine')).getByRole('button', { name: 'Link a machine…', hidden: true }))
    opener.focus()
    fireEvent.click(opener)
    const dialog = await screen.findByTestId('link-machine-dialog')
    if (!stays) act(() => useFirstRun.setState({ report: { checkedAt: '2026-11-19T00:01:00.000Z', checks: [] } }))
    // Esc on First run's own window does nothing while the window over it is open.
    fireEvent.keyDown(firstRun(), { key: 'Escape' })
    expect(firstRun()).toBeTruthy()
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('link-machine-dialog')).toBeNull())
    expect(document.activeElement).toBe(stays ? opener : firstRun())
  })

  it("«Open Browser» makes the row's Project the current one, shows its Browser on the Canvas and closes Settings", async () => {
    const projects: ProjectsState = { projects: [{ id: alpha.id, name: alpha.name, path: '/repo/alpha', branch: 'main' }], activeId: null, revision: 200 }
    handlers['projects.list'] = () => ({ ok: true, value: projects })
    handlers['projects.select'] = () => ({ ok: true, value: { ...projects, activeId: alpha.id, revision: 201 } })
    act(() => acceptProjectsState(projects))
    rowsWith(
      check('browser-profile', 'Projects', 'Browser profile', { project: alpha, status: 'fail', detail: 'the sign-in of Browser profile "user" expired', actions: [{ id: 'open-browser', label: 'Open Browser', node: 'browser-1' }], opensFirstRun: false }),
    )
    renderApp()
    const health = await openHealth()
    fireEvent.click(within(rowOf(health, 'browser-profile')).getByRole('button', { name: 'Open Browser' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull())
    expect(callsOf('projects.select')).toEqual([{ id: alpha.id }])
    expect(useCanvasRequests.getState().focus).toMatchObject({ projectId: alpha.id, nodeId: 'browser-1' })
    expect(callsOf('firstRun.run')).toEqual([])
  })
})

// worfy-polish ticket 320: the rows are of this Machine in every window. A window on a Linked machine has only that
// Machine's Canvas, so a sign-in that needs a Terminal opens nothing there and says what to do instead.
describe('Settings → Health: the sign-ins in a window on a Linked machine', () => {
  const MACHINE = '22222222-2222-4222-8222-222222222222'
  const OPEN_HERE = "Open a Project of this Machine first: this sign-in is this Machine's, and its Terminal opens on that Project's Canvas."
  /** Newer than the lists of the tests above: the store keeps the newest. */
  const REVISION = 1000
  /** The calls that reached the Linked machine: they change something there or start a shell. */
  const writesThere = (): string[] =>
    callsOf('linked.invoke')
      .map((input) => (input as { channel: string }).channel)
      .filter((channel) => channel !== 'projects.list')

  /** The window shows Project alpha of the Linked machine, or no Project of it. */
  async function onLinkedMachine(shown: string | null): Promise<void> {
    const projects: ProjectsState = { projects: [{ id: 'alpha-1', name: 'alpha', path: '/repo/alpha', branch: 'main' }], activeId: null, revision: REVISION }
    const there: Record<string, unknown> = {
      'projects.list': projects,
      'layout.apply': { projectId: 'alpha-1', layout: { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 },
      'terminal.open': undefined,
    }
    handlers['linked.invoke'] = (input) => {
      const { channel } = input as { channel: string }
      return { ok: true, value: channel in there ? { ok: true, value: there[channel] } : { ok: false, error: `${channel}: not in this test` } }
    }
    handlers['linked.open'] = () => ({ ok: true, value: undefined })
    handlers['linked.state'] = () => ({ ok: true, value: { revision: 0, machines: [] } })
    handlers['viewport.get'] = () => ({ ok: true, value: null })
    handlers['firstRun.run'] = () => ({ ok: true, value: { outcome: 'confirmed', message: null, report: report() } })
    window.history.replaceState(null, '', `/?machine=${MACHINE}`)
    if (shown !== null) await act(async () => void (await openProject(MACHINE, shown)))
    act(() => acceptProjectsState(projects))
  }

  afterEach(() => {
    window.history.replaceState(null, '', '/')
    act(() => acceptProjectsState({ projects: [], activeId: null, revision: REVISION }))
  })

  it.each([
    { name: 'a Project of it on the screen', shown: 'alpha-1' },
    { name: 'no Project of it on the screen', shown: 'gone-1' },
  ])('Sign in… of GitHub accounts opens no Terminal there, asks nothing and says to open a Project of this Machine: $name', async ({ shown }) => {
    await onLinkedMachine(shown)
    renderApp()
    const health = await openHealth()
    const accounts = rowOf(health, 'gh-auth')
    const button = within(accounts).getByRole('button', { name: 'Sign in…' })
    fireEvent.click(button)
    await flush()
    await flush()
    expect(writesThere()).toEqual([])
    expect(callsOf('firstRun.run')).toEqual([])
    expect(within(health).getByRole('alert').textContent).toBe(OPEN_HERE)
    expect(button.title).toBe(OPEN_HERE)
    expect(accounts.textContent).not.toContain('No Project is connected yet')
    expect(isInactive(button)).toBe(false)
  })

  it("Sign in… of a Vendor account's row opens no Terminal there, nor a shell here for a Canvas of that Machine", async () => {
    const signedOut = report()
    signedOut.checks.push(check('claude-login', 'Claude Code', 'Sign-in · Work', { status: 'fail', subject: { id: 'work-1', label: 'Work' }, actions: [{ id: 'account-sign-in', label: 'Sign in…', account: 'work-1' }] }))
    handlers['firstRun.checks'] = () => ({ ok: true, value: signedOut })
    await onLinkedMachine('alpha-1')
    renderApp()
    const health = await openHealth()
    const button = within(within(health).getByRole('listitem', { name: 'Sign-in · Work' })).getByRole('button', { name: 'Sign in…' })
    fireEvent.click(button)
    await flush()
    await flush()
    expect(writesThere()).toEqual([])
    expect(callsOf('vendors.openSignInTerminal')).toEqual([])
    expect(within(health).getByRole('alert').textContent).toBe(OPEN_HERE)
    expect(button.title).toBe(OPEN_HERE)
  })

  it('Sign in of an Integration, whose window needs no Canvas, opens on this Machine', async () => {
    const refused = report()
    refused.checks.push(
      check('integration', 'Projects', 'Integration', { status: 'fail', project: { id: 'alpha-1', name: 'alpha' }, subject: { id: 'int-jira', label: 'Jira' }, detail: 'Jira: sign-in needed', actions: [{ id: 'integration-sign-in', label: 'Sign in', integration: 'int-jira' }], opensFirstRun: false }),
    )
    handlers['firstRun.checks'] = () => ({ ok: true, value: refused })
    handlers['integrations.signIn'] = () => ({ ok: true, value: { signIn: { account: null, site: null, at: '2026-11-22T10:00:00.000Z' } } })
    await onLinkedMachine('alpha-1')
    renderApp()
    const health = await openHealth()
    fireEvent.click(within(rowOf(health, 'integration')).getByRole('button', { name: 'Sign in' }))
    await flush()
    await flush()
    expect(callsOf('integrations.signIn')).toEqual([{ projectId: 'alpha-1', id: 'int-jira', via: 'browser' }])
    expect(writesThere()).toEqual([])
  })
})
