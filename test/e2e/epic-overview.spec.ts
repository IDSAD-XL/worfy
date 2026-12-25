import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { blockLogFiles, parseBlockLine, WATCHDOG_TICK_MS } from '../../src/main/perf/watchdog'
import { cdpEvaluate, CPU_SAMPLE_MS, cpuInMain, FRAME_BUDGET, frameLine, frameStats, recordFramesIn, SLOW_FRAME_MS, slowFrameLines, watchCpuInMain, wheelToEnds, type CdpSend } from './frame-budget'
import { canvasReady, launchApp, showSidebarSection, viewButton } from './helpers'
import { catScript } from '../harness-node'
import { ms } from '../time-scale'

// The Epic overview in the built app (worfy-epic-overview ticket 05, Seam 5 of its spec): a double click on an Epic
// frame opens the overview over the main area, read from the main branch, with the focus on its heading, and Esc goes
// back to the Canvas; the Command palette's «Open epic overview» opens it too; a double click on the empty plane still
// creates a Note. The Project is a temporary git repository with one Epic of two Tickets; `bin/epic-status` in a
// temporary WORFY_CLAUDE_HOME answers with them. Nothing reaches GitHub and no model is called.
//
// An Epic of 200+ Tickets (ticket 06, Seam 5 of the spec; ADR-0116): its overview opens and its Tickets tab scrolls to
// the end and back with no block of main's thread over 200 ms (the watchdog's log, src/main/perf/watchdog.ts) and no
// frame of the window longer than FRAME_BUDGET.maxMs (test/e2e/frame-budget.ts, the same measure). A frame from
// SLOW_FRAME_MS on prints how busy the app's processes and the machine were (worfy-polish ticket 277): in the retry of
// main's run 50950222616 the window stood for 515.7 ms at a wheel step the first attempt passed in 37 ms or less, and the
// log could not say what it waited for.

const PROJECT_ID = 'ovw-0000e005'
const EPIC = 'ep'

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
let scratch: string

/** git for the fixture, without GIT_* variables of a surrounding hook. */
function git(cwd: string, ...args: string[]): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, stdio: 'ignore' })
}

/** How many of `count` Tickets are done: 01 of two, else the first 70 %. */
const doneOf = (count: number): number => (count === 2 ? 1 : Math.floor(count * 0.7))

/** The Project, its Layout and the stand-in of epic-status: `count` Tickets, the first doneOf(count) done, each with a result. */
function makeProject(count = 2): { dataDir: string; claudeHome: string } {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-epic-overview-')))
  const dataDir = join(scratch, 'data')
  const claudeHome = join(scratch, 'claude-home')
  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  const tickets = Array.from({ length: count }, (_, index) => {
    const done = index < doneOf(count)
    return {
      epic: EPIC,
      num: index + 1,
      slug: `t${index + 1}`,
      title: `Ticket ${index + 1}`,
      statusRaw: done ? 'done 2026-12-05' : 'open',
      state: done ? 'done' : 'open',
      blockedRaw: '—',
      blockedNums: [],
      blockedParsed: true,
    }
  })
  const answer = join(claudeHome, 'epic-status.json')
  writeFileSync(answer, JSON.stringify({ ref: 'main', epics: [{ epic: EPIC, hasSpec: true, hasMap: false }], tickets }))
  const script = join(claudeHome, 'bin', 'epic-status')
  writeFileSync(script, catScript(answer))
  chmodSync(script, 0o755)

  const repo = join(scratch, 'ovw')
  mkdirSync(join(repo, '.scratch', EPIC, 'issues'), { recursive: true })
  writeFileSync(join(repo, '.scratch', EPIC, 'spec.md'), `# ${EPIC}: checkout\n\nStatus: open\n\n## Problem\n\nThe till is slow.\n\n## Decision\n\nOne till per shop.\n`)
  for (const ticket of tickets) {
    const nn = String(ticket.num).padStart(2, '0')
    const result = ticket.state === 'done' ? `\n## Result\n\nThe till takes cards (${nn}).\n` : ''
    writeFileSync(join(repo, '.scratch', EPIC, 'issues', `${nn}-${ticket.slug}.md`), `# ${nn}: ${ticket.title}\n\nStatus: ${ticket.statusRaw}\n${result}`)
  }
  git(repo, 'init', '-q')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')
  // Full mode reads origin/main: a local bare origin, so the overview is read from a commit of main, not the folder.
  const origin = join(scratch, 'origin.git')
  git(scratch, 'clone', '-q', '--bare', repo, origin)
  git(repo, 'remote', 'add', 'origin', origin)
  git(repo, 'fetch', '-q', 'origin')
  mkdirSync(join(dataDir, PROJECT_ID), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT_ID, name: 'ovw', path: repo }], activeId: PROJECT_ID }))
  writeFileSync(join(dataDir, PROJECT_ID, 'layout.json'), JSON.stringify({ nodes: [], viewport: { x: 40, y: 60, zoom: 1 } }))
  return { dataDir, claudeHome }
}

test.afterEach(async () => {
  if (scratch) await removeDir(scratch)
})

test('a double click on an Epic frame and the palette open the Epic overview, Esc goes back; the empty plane still makes a Note', async () => {
  test.setTimeout(ms(120_000))
  const { dataDir, claudeHome } = makeProject()
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome } })
  try {
    const { window } = launched
    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const overview = window.locator(`[data-testid="epic-overview"][data-epic="${EPIC}"]`)
    await canvasReady(launched, { size: { width: 1400, height: 900 }, visible: [frame], timeout: ms(30_000) })

    // A double click on the frame's title: the overview, read from main, the focus on its heading.
    await frame.locator('.w-epic__title').dblclick()
    await expect(overview).toBeVisible({ timeout: ms(30_000) })
    await expect(overview.getByTestId('epic-overview-source')).toHaveText(/^read from main · [0-9a-f]{7}$/)
    await expect(overview.getByRole('heading', { level: 1 })).toBeFocused()
    await expect(overview.getByTestId('epic-overview-progress')).toHaveText('1 of 2 done')
    await overview.getByRole('tab', { name: 'Spec' }).click()
    await expect(overview.getByRole('navigation', { name: 'Sections of the spec' }).getByRole('link')).toHaveText(['Problem', 'Decision'])

    // Esc: back to the Canvas.
    await window.keyboard.press('Escape')
    await expect(overview).toBeHidden()
    await expect(frame).toBeVisible()

    // The palette's «Open epic overview», then Esc to the Canvas again.
    await window.keyboard.press('ControlOrMeta+k')
    await expect(window.getByTestId('command-palette')).toBeVisible()
    await window.getByTestId('palette-input').fill(`epic overview ${EPIC}`)
    await window.locator(`[data-testid="palette-option"][data-command="epic-overview:${EPIC}"]`).click()
    await expect(overview).toBeVisible()
    await window.keyboard.press('Escape')
    await expect(overview).toBeHidden()
    await expect(frame).toBeVisible()

    // The empty plane under the frame: a Note, as before. The frame is wider than the window and runs past its right
    // edge, so a point to its right is outside the window; one under its left end is on the visible plane.
    const pane = window.locator('.react-flow__pane')
    const [box, plane] = [await frame.boundingBox(), await pane.boundingBox()]
    if (box === null || plane === null) throw new Error('the frame or the plane has no box')
    const point = { x: Math.round(box.x + 40 - plane.x), y: Math.round(box.y + box.height + 120 - plane.y) }
    expect(point.x > 0 && point.x < plane.width && point.y > 0 && point.y < plane.height, `${JSON.stringify(point)} inside the plane`).toBe(true)
    await pane.dblclick({ position: point })
    await expect(window.getByTestId('note-node')).toHaveCount(1)
    await expect(overview).toBeHidden()
  } finally {
    await launched.close()
  }
})

// A window that starts on the Orchestrator's conversation, as worfy does by default (worfy-polish ticket 451): a click on
// an Epic of the sidebar shows the Canvas centred on its frame, for the open Project and for another one, whose Canvas is
// drawn only then. The saved cameras look elsewhere, so a frame in the middle was brought there by the click. A double
// click opens the overview, and Esc goes back to the conversation.
test('a click on an Epic of the sidebar shows the Canvas centred on it from the conversation, in the open Project and in another', async () => {
  test.setTimeout(ms(120_000))
  const { dataDir, claudeHome } = makeProject()
  const other = 'two-0000e006'
  cpSync(join(scratch, 'ovw'), join(scratch, 'two'), { recursive: true })
  const projects = [{ id: PROJECT_ID, name: 'ovw', path: join(scratch, 'ovw') }, { id: other, name: 'two', path: join(scratch, 'two') }]
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects, activeId: PROJECT_ID }))
  for (const { id } of projects) {
    mkdirSync(join(dataDir, id), { recursive: true })
    writeFileSync(join(dataDir, id, 'layout.json'), JSON.stringify({ nodes: [], viewport: { x: -6000, y: -6000, zoom: 1 } }))
  }
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_OPEN_ON: 'orchestrator' } })
  try {
    const { window } = launched
    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const row = (project: string) => window.locator(`[data-testid="sidebar-epics-project"][data-project="${project}"] [data-testid="sidebar-epic"][data-epic="${EPIC}"]`)
    const canvasOf = (project: string) => window.locator(`[data-testid="canvas"][data-project-id="${project}"]`)
    /** How far the middle of the frame is from the middle of the plane, in pixels; Infinity while either has no box. */
    const offCentre = async (): Promise<number> => {
      const [box, plane] = [await frame.boundingBox(), await window.locator('.react-flow__pane').boundingBox()]
      if (box === null || plane === null) return Infinity
      return Math.round(Math.hypot(box.x + box.width / 2 - plane.x - plane.width / 2, box.y + box.height / 2 - plane.y - plane.height / 2))
    }
    await expect(viewButton(window, 'session')).toHaveAttribute('aria-pressed', 'true', { timeout: ms(30_000) })
    await showSidebarSection(window, 'Epics')
    for (const project of [PROJECT_ID, other]) {
      await expect(row(project)).toBeVisible({ timeout: ms(30_000) })
      await row(project).click()
      await expect(canvasOf(project)).toBeVisible({ timeout: ms(30_000) })
      await expect(viewButton(window, 'canvas')).toHaveAttribute('aria-pressed', 'true')
      // Not to a pixel: ELK's answer and the cards' chips may still change the frame's size after the camera went there.
      await expect.poll(offCentre, { timeout: ms(30_000), message: `the frame of ${project} in the middle of the Canvas` }).toBeLessThan(100)
      await viewButton(window, 'session').click()
      await expect(canvasOf(project)).toBeHidden()
    }

    await row(other).dblclick()
    await expect(window.locator(`[data-testid="epic-overview"][data-epic="${EPIC}"]`)).toBeVisible({ timeout: ms(30_000) })
    await window.keyboard.press('Escape')
    await expect(viewButton(window, 'session')).toHaveAttribute('aria-pressed', 'true')
  } finally {
    await launched.close()
  }
})

// The edit of a paragraph of the spec in Full mode (ticket 12, Seam 5): «Edit» on the section, the editor with the focus
// in it, «Done» keeps the edit in worfy's data folder: the section shows «not in main yet», the header «Save» with one
// unsaved edit, and the spec in the repository is not written. «Save» is not pressed: it would message an Orchestrator.
test('a paragraph of the spec edited in Full mode shows «not in main yet» and «Save»; the repository is not written', async () => {
  test.setTimeout(ms(120_000))
  const { dataDir, claudeHome } = makeProject()
  const specFile = join(scratch, 'ovw', '.scratch', EPIC, 'spec.md')
  const before = await readFile(specFile, 'utf8')
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome } })
  try {
    const { window } = launched
    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const overview = window.locator(`[data-testid="epic-overview"][data-epic="${EPIC}"]`)
    await canvasReady(launched, { size: { width: 1400, height: 900 }, visible: [frame], timeout: ms(30_000) })
    await frame.locator('.w-epic__title').dblclick()
    await expect(overview).toBeVisible({ timeout: ms(30_000) })
    await overview.getByRole('tab', { name: 'Spec' }).click()

    const text = overview.getByTestId('epic-overview-spec-text')
    await text.getByRole('button', { name: 'Edit «Decision»' }).click()
    const editor = text.getByRole('textbox', { name: 'Markdown of «Decision»' })
    await expect(editor).toBeFocused({ timeout: ms(10_000) })
    await expect(editor).toContainText('One till per shop.')
    await window.keyboard.press('ControlOrMeta+a')
    await window.keyboard.type('## Decision\n\nTwo tills per shop.')
    // Esc keeps the text and the overview.
    await window.keyboard.press('Escape')
    await expect(overview).toBeVisible()
    await expect(editor).toContainText('Two tills per shop.')
    await overview.getByRole('button', { name: 'Done' }).click()

    const section = text.locator('[data-testid="epic-section"]', { hasText: 'Two tills per shop.' })
    await expect(section.getByText('not in main yet', { exact: true })).toBeVisible({ timeout: ms(10_000) })
    await expect(overview.getByTestId('epic-overview-header').getByRole('button', { name: 'Save 1 unsaved edit' })).toBeVisible({ timeout: ms(10_000) })
    await expect(text.getByRole('button', { name: 'Edit «Decision»' })).toBeFocused()
    expect(await readFile(specFile, 'utf8')).toBe(before)
  } finally {
    await launched.close()
  }
})

/** The Tickets of the large Epic: over 200, as `worfy-polish` has 207. */
const MANY = 210

/** The scrolling panel of the Tickets tab. */
const TICKETS_PANEL = '[data-testid="epic-overview-tickets-panel"]'

test('an Epic of 200+ Tickets: its overview opens and its Tickets tab scrolls within the main thread budget', async () => {
  test.setTimeout(ms(180_000))
  const { dataDir, claudeHome } = makeProject(MANY)
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome } })
  try {
    const { app, window } = launched
    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const overview = window.locator(`[data-testid="epic-overview"][data-epic="${EPIC}"]`)
    await canvasReady(launched, { size: { width: 1400, height: 900 }, visible: [frame], timeout: ms(60_000) })
    const session = await window.context().newCDPSession(window)
    const send: CdpSend = (method, params) => session.send(method as never, params as never)
    // A block only the watchdog's histogram saw is dated by the tick that found it, up to a tick after it happened
    // (test/unit/main-watchdog.test.ts), so one of the app's start would count as one of the opening. The start is
    // not measured here: its ticks go by before the measure starts.
    await window.waitForTimeout(WATCHDOG_TICK_MS * 2)
    await app.evaluate(watchCpuInMain, CPU_SAMPLE_MS)
    const startedAt = Date.now()

    // Opened from the palette, read from main; the Tickets tab draws its first part, then the rest as it scrolls.
    const taken = await recordFramesIn(cdpEvaluate(send), SLOW_FRAME_MS, async () => {
      await window.keyboard.press('ControlOrMeta+k')
      await window.getByTestId('palette-input').fill(`epic overview ${EPIC}`)
      await window.locator(`[data-testid="palette-option"][data-command="epic-overview:${EPIC}"]`).click()
      await expect(overview.getByTestId('epic-overview-progress')).toHaveText(`${doneOf(MANY)} of ${MANY} done`, { timeout: ms(30_000) })
      await overview.getByRole('tab', { name: 'Tickets' }).click()
      await expect(overview.getByTestId('epic-overview-ticket').first()).toBeVisible()
      expect(await overview.getByTestId('epic-overview-ticket').count(), 'the first part only').toBeLessThan(MANY)
      await wheelToEnds(send, TICKETS_PANEL, { stepPx: 150, everyMs: 50, maxSteps: 400 })
    })
    const { samples: cpu } = await app.evaluate(cpuInMain)
    await expect(overview.getByTestId('epic-overview-ticket')).toHaveCount(MANY)
    await expect(overview.getByTestId('epic-overview-ticket').last()).toContainText('Ticket 210')

    // The watchdog writes a block at its next tick: one tick more, and its log has every block of the run.
    await window.waitForTimeout(WATCHDOG_TICK_MS * 2)
    const texts = await Promise.all(blockLogFiles(join(dataDir, 'diagnostics')).map((file) => readFile(file, 'utf8').catch(() => '')))
    const blocks = texts
      .join('\n')
      .split('\n')
      .map(parseBlockLine)
      .filter((block) => block !== null)
      .filter((block) => block.at >= startedAt)
    const stats = frameStats(taken.intervals)
    console.info(frameLine('epic-overview-tickets', stats, taken.durationMs))
    const slow = taken.slow.map((each) => ({ part: 'epic-overview-tickets', ...each }))
    for (const line of slowFrameLines(slow, { events: [], longFrames: null, mainBlocks: blocks, cpu })) console.info(line)
    expect(blocks, "main's thread held over 200 ms while the overview opened and scrolled").toEqual([])
    expect(stats.maxMs, `the longest frame of the window, of ${stats.frames}`).toBeLessThanOrEqual(FRAME_BUDGET.maxMs)
  } finally {
    await launched.close()
  }
})
