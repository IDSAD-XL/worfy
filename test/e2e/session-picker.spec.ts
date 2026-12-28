import { spawn, type ChildProcess } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { launchApp, showSidebarSection } from './helpers'
import { ms } from '../time-scale'

// The Session view's choice of Session (worfy-polish tickets 44, 552), against the built app: a temporary
// WORFY_CLAUDE_HOME stands in for ~/.claude, and two `sleep` processes play two Claude Code
// Sessions started in a terminal (as in external-session.spec.ts). «All Sessions» at the end of the row of
// tabs opens any of them on a tab of its own; a row of the sidebar opens its Session in the Session view when
// that is shown; ⌃Tab goes round the tabs; ✕ closes a tab, not its Session; the row is the same after a
// restart. With WORFY_EVIDENCE_DIR set, the shots of the row are copied there.

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

const PROJECT = 'alpha-0000000a'
const FIRST = 'e0000000-0000-4000-8000-00000000f001'
const SECOND = 'e0000000-0000-4000-8000-00000000f002'
const EVIDENCE_DIR = process.env.WORFY_EVIDENCE_DIR
/** The window is vibrant on macOS: under a screenshot its backdrop is transparent, so the sidebar colour stands in. */
const VIBRANCY_BACKDROP = 'html { background: var(--sidebar) !important; }'

let scratch: string
let dataDir: string
let claudeHome: string
let projectPath: string
const processes: ChildProcess[] = []

/** The folder Claude Code keeps a cwd's transcripts in (src/main/claude-home/registry.ts, projectDirName). */
const transcriptDir = (cwd: string): string => join(claudeHome, 'projects', cwd.normalize('NFC').replace(/[^a-zA-Z0-9]/g, '-'))

const line = (record: Record<string, unknown>): string => `${JSON.stringify({ isSidechain: false, timestamp: '2026-10-27T10:00:00.000Z', cwd: projectPath, ...record })}\n`

/** A Claude Code Session started in a terminal in the Project: its transcript, a process that runs, its registry entry. */
function terminalSession(sessionId: string, name: string, text: string): void {
  mkdirSync(transcriptDir(projectPath), { recursive: true })
  writeFileSync(
    join(transcriptDir(projectPath), `${sessionId}.jsonl`),
    line({ type: 'user', uuid: `${sessionId}-u`, sessionId, message: { role: 'user', content: text } }) +
      line({ type: 'assistant', uuid: `${sessionId}-a`, sessionId, message: { id: `msg_${sessionId}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: `On it: ${text}` }] } }),
  )
  const child = spawn('sleep', ['600'], { stdio: 'ignore' })
  processes.push(child)
  writeFileSync(
    join(claudeHome, 'sessions', `${child.pid}.json`),
    JSON.stringify({ pid: child.pid, sessionId, cwd: projectPath, kind: 'interactive', entrypoint: 'cli', status: 'busy', version: '2.1.289', name }),
  )
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise<void>((done) => child.once('exit', () => done()))
  child.kill('SIGTERM')
  await exited
}

/** Shots of the row of tabs and the header, the list open or not, in both themes: <test output>/session-tabs-<state>-<scheme>.png. */
async function shoot(window: Page, area: Locator, state: string): Promise<void> {
  const box = await area.boundingBox()
  if (box === null) throw new Error('the Session view is not on screen')
  // The row, the header and, under them, room for the open list.
  const clip = { x: box.x, y: box.y, width: Math.min(box.width, 900), height: 260 }
  try {
    for (const scheme of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme: scheme })
      const path = test.info().outputPath(`session-tabs-${state}-${scheme}.png`)
      await window.screenshot({ path, clip, animations: 'disabled', style: VIBRANCY_BACKDROP })
      if (EVIDENCE_DIR !== undefined) {
        mkdirSync(EVIDENCE_DIR, { recursive: true })
        copyFileSync(path, join(EVIDENCE_DIR, `552-session-tabs-${state}-${scheme}.png`))
      }
    }
  } finally {
    await window.emulateMedia({ colorScheme: null })
  }
}

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-session-picker-')))
  dataDir = join(scratch, 'data')
  claudeHome = join(scratch, 'claude-home')
  projectPath = join(scratch, 'alpha')
  mkdirSync(join(claudeHome, 'sessions'), { recursive: true })
  mkdirSync(projectPath)
  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'alpha', path: projectPath }], activeId: PROJECT }))
})

test.afterEach(async () => {
  await Promise.all(processes.splice(0).map(stop))
  await removeDir(scratch)
})

test('open Sessions stand as tabs: «All Sessions» and a sidebar row open them, ⌃Tab goes round, ✕ closes the tab alone, and a restart keeps the row', async () => {
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'turn' }
  const launched = await launchApp({ env })
  try {
    const { window } = launched
    await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    await expect(window.getByTestId('orchestrator-node')).toBeVisible()
    terminalSession(FIRST, 'fix-flaky-test', 'Fix the flaky test')
    terminalSession(SECOND, 'release-notes', 'Write the release notes')
    await expect(window.locator('[data-testid="session-node"]')).toHaveCount(2, { timeout: ms(10_000) })

    // The Session tab shows the Orchestrator: nothing was opened in this Project yet.
    const canvasView = window.locator('.w-shell__view[data-view="canvas"]')
    const sessionView = window.locator('.w-shell__view[data-view="session"]')
    const views = window.getByRole('group', { name: 'View', exact: true })
    await views.getByRole('button', { name: 'Session' }).click()
    await expect(sessionView).toBeVisible()
    const view = sessionView.getByTestId('session-view')
    const orchestratorNode = await window.getByTestId('orchestrator-node').getAttribute('data-node-id')
    await expect(view).toHaveAttribute('data-node-id', orchestratorNode ?? '')
    const row = sessionView.getByRole('tablist', { name: 'Open Sessions' })
    const selected = row.getByRole('tab', { selected: true })
    await expect(selected).toContainText('Orchestrator')
    await expect(row.getByTestId('session-tab').first().getByTestId('session-tab-close')).toHaveCount(0)

    // «All Sessions» lists the Orchestrator first, then the two running Sessions, each with its status.
    const all = sessionView.getByTestId('session-all')
    await all.click()
    const list = window.getByTestId('session-all-menu')
    const items = list.getByTestId('session-all-item')
    await expect(items).toHaveCount(3)
    await expect(items.nth(0)).toContainText('Orchestrator')
    await expect(items.filter({ hasText: 'fix-flaky-test' })).toContainText('busy')
    await expect(items.filter({ hasText: 'release-notes' })).toContainText('busy')
    await shoot(window, sessionView, 'open')

    // A choice shows that Session at once on a tab of its own, read-only: worfy does not run it.
    await items.filter({ hasText: 'fix-flaky-test' }).click()
    await expect(list).toBeHidden()
    await expect(view).toHaveAttribute('data-session-id', FIRST)
    await expect(view.getByTestId('session-read-only')).toHaveText('Read-only: started in terminal')
    await expect(view.getByTestId('transcript-prompt').locator('.w-tr__prompt')).toHaveText('Fix the flaky test')
    await expect(selected).toContainText('fix-flaky-test')

    // A row of the sidebar, with the Session view shown, opens its Session there: the Canvas stays hidden.
    await showSidebarSection(window, 'Sessions')
    await window.locator(`[data-testid="sidebar-session"][data-session-id="${SECOND}"]`).click()
    await expect(view).toHaveAttribute('data-session-id', SECOND)
    await expect(view.getByTestId('transcript-prompt').locator('.w-tr__prompt')).toHaveText('Write the release notes')
    await expect(canvasView).toBeHidden()
    await expect(row.getByRole('tab')).toContainText(['Orchestrator', 'fix-flaky-test', 'release-notes'])
    await expect(selected).toContainText('release-notes')
    await shoot(window, sessionView, 'three')

    // On the Canvas and back: the Session tab shows the last Session of the Project.
    await views.getByRole('button', { name: 'Canvas' }).click()
    await expect(canvasView).toBeVisible()
    await views.getByRole('button', { name: 'Session' }).click()
    await expect(view).toHaveAttribute('data-session-id', SECOND)

    // ⌃Tab goes round: from the last tab to the Orchestrator, from the message field too, and ⌃⇧Tab back.
    await window.keyboard.press('Control+Tab')
    await expect(view).toHaveAttribute('data-node-id', orchestratorNode ?? '')
    await view.locator('.w-composer__field').focus()
    await window.keyboard.press('Control+Tab')
    await expect(view).toHaveAttribute('data-session-id', FIRST)
    await window.keyboard.press('Control+Shift+Tab')
    await expect(view).toHaveAttribute('data-node-id', orchestratorNode ?? '')

    // ✕ closes the tab shown: its neighbour shows, and the Session goes on, on the Canvas and in «All Sessions».
    await row.getByRole('tab', { name: /^fix-flaky-test/ }).click()
    await expect(view).toHaveAttribute('data-session-id', FIRST)
    await row.getByTestId('session-tab').filter({ hasText: 'fix-flaky-test' }).getByTestId('session-tab-close').click()
    await expect(view).toHaveAttribute('data-session-id', SECOND)
    await expect(row.getByRole('tab')).toContainText(['Orchestrator', 'release-notes'])
    await all.click()
    await expect(items).toHaveCount(3)
    await expect(items.filter({ hasText: 'fix-flaky-test' })).toContainText('busy')
    await window.keyboard.press('Escape')
    await expect(list).toBeHidden()
  } finally {
    await launched.close()
  }

  // worfy starts again over the same data folder: the same tabs in the same order.
  const second = await launchApp({ env })
  try {
    const { window } = second
    await second.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    await window.getByRole('group', { name: 'View', exact: true }).getByRole('button', { name: 'Session' }).click()
    const row = window.locator('.w-shell__view[data-view="session"]').getByRole('tablist', { name: 'Open Sessions' })
    await expect(row.getByRole('tab')).toContainText(['Orchestrator', 'release-notes'])
  } finally {
    await second.close()
  }
})

// worfy-polish ticket 51: a Session with a title of several sentences made the list as wide as the
// window, starting at its left edge over the Projects list, and its row ran past the right edge.
test('a long Session title keeps «All Sessions» under its button and inside the window, the row and the tab cut with «…»', async () => {
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'turn' } })
  try {
    const { window } = launched
    await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    await expect(window.getByTestId('orchestrator-node')).toBeVisible()
    const long =
      'Create the folder /tmp/acceptance if it does not exist. Then run ls -la /tmp/acceptance and tell me what is there. After that create the file notes.md in it with one line: "acceptance, step 2". Do not touch anything else.'
    terminalSession(FIRST, long, 'Fix the flaky test')
    terminalSession(SECOND, 'release-notes', 'Write the release notes')
    await expect(window.locator('[data-testid="session-node"]')).toHaveCount(2, { timeout: ms(10_000) })

    const sessionView = window.locator('.w-shell__view[data-view="session"]')
    await window.getByRole('group', { name: 'View', exact: true }).getByRole('button', { name: 'Session' }).click()
    await expect(sessionView).toBeVisible()
    const all = sessionView.getByTestId('session-all')
    await all.click()
    const list = window.getByTestId('session-all-menu')
    const items = list.getByTestId('session-all-item')
    await expect(items).toHaveCount(3)

    const button = await all.boundingBox()
    const box = await list.boundingBox()
    const width = await window.evaluate(() => (globalThis as unknown as { innerWidth: number }).innerWidth)
    if (button === null || box === null) throw new Error('the button or its list is not on screen')
    // Under the button, from its left edge, no wider than 480 px: not across the window from its left edge.
    expect(box.y).toBeGreaterThanOrEqual(button.y + button.height)
    expect(Math.abs(box.x - button.x)).toBeLessThanOrEqual(1)
    expect(box.width).toBeLessThanOrEqual(480)
    expect(box.x + box.width).toBeLessThanOrEqual(width - 8)

    // The long row is one line cut with «…», its full text in the tooltip.
    const item = items.filter({ hasText: 'Create the folder' })
    await expect(item).toHaveAttribute('title', long)
    const cutOf = (label: Locator) => label.evaluate((node) => {
      // The e2e typecheck has no DOM library: the few page types used here.
      type Element = { scrollWidth: number; clientWidth: number }
      const page = globalThis as unknown as { getComputedStyle(element: Element): { textOverflow: string; whiteSpace: string } }
      const element = node as unknown as Element
      const style = page.getComputedStyle(element)
      return { overflow: style.textOverflow, wraps: style.whiteSpace, cut: element.scrollWidth > element.clientWidth }
    })
    expect(await cutOf(item.locator('.w-row__label'))).toEqual({ overflow: 'ellipsis', wraps: 'nowrap', cut: true })

    await shoot(window, sessionView, 'long')

    // Its tab is one line cut with «…» as well, at most 220 px wide.
    await item.click()
    const tab = sessionView.locator('[data-testid="session-tab"][data-selected]')
    await expect(tab).toContainText('Create the folder')
    expect(await cutOf(tab.locator('.w-session-tabs__title'))).toEqual({ overflow: 'ellipsis', wraps: 'nowrap', cut: true })
    expect((await tab.boundingBox())!.width).toBeLessThanOrEqual(220.5)
  } finally {
    await launched.close()
  }
})
