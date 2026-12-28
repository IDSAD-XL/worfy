import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { writeMarkedTranscript } from '../big-transcript'
import { animatedText, launchApp } from './helpers'
import { ms } from '../time-scale'

// The Session view against the built app, on the fake agent: the script
// test/fixtures/agent-scripts/session-view.jsonl plays two turns and starts over. Turn 1 runs a
// tool and answers with markdown (a table, a task list, a link) at $0.0021; turn 2 starts to
// count and holds until it is interrupted ($0.0026 for its process). Everything goes through the
// window: a double click on the Orchestrator Node, the input field, the Interrupt button.

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

const PROJECT = 'alpha-0000000a'

type Bridge = { on(channel: string, handler: (payload: unknown) => void): number }
interface Envelope {
  sessionId: string
  event: { type: string; state?: string }
}

let scratch: string
let dataDir: string
let claudeHome: string

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-session-view-')))
  dataDir = join(scratch, 'data')
  claudeHome = join(scratch, 'claude-home')
  mkdirSync(claudeHome)
  const path = join(scratch, 'alpha')
  mkdirSync(path)
  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'alpha', path }], activeId: PROJECT }))
})

test.afterEach(async () => {
  await removeDir(scratch)
})

/**
 * The transcript Claude Code writes for a turn of test/fixtures/agent-scripts/hide-tools.jsonl:
 * the prompt, Bash ✓, Edit ✗, Grep ✓ and the answer.
 */
function sessionTranscript(sessionId: string, cwd: string): void {
  let n = 0
  const record = (type: 'user' | 'assistant', content: unknown) =>
    JSON.stringify({ type, isSidechain: false, timestamp: '2026-10-23T10:00:00.000Z', cwd, sessionId, entrypoint: 'sdk-ts', uuid: `${sessionId}-${(n += 1)}`, message: { role: type, content, ...(type === 'assistant' ? { id: `msg_${n}`, model: 'claude-haiku-4-5-20251001' } : {}) } })
  const call = (id: string, name: string, input: unknown, result: string, isError: boolean) => [
    record('assistant', [{ type: 'tool_use', id, name, input }]),
    record('user', [{ type: 'tool_result', tool_use_id: id, content: result, is_error: isError }]),
  ]
  const lines = [
    record('user', 'lint and fix'),
    ...call('toolu_hide_1', 'Bash', { command: 'pnpm lint' }, '0 problems', false),
    ...call('toolu_hide_2', 'Edit', { file_path: 'src/renderer/session/fold.ts' }, 'String to replace not found in file.', true),
    ...call('toolu_hide_3', 'Grep', { pattern: 'hideTools' }, 'src/renderer/session/Transcript.tsx', false),
    record('assistant', [{ type: 'text', text: 'The lint is clean; the edit missed, so the old line stays.' }]),
  ]
  const dir = join(claudeHome, 'projects', cwd.normalize('NFC').replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${sessionId}.jsonl`), `${lines.join('\n')}\n`)
}

/** Starts recording the state events the window receives, to read back with states(). */
async function record(window: Page): Promise<void> {
  await window.evaluate(() => {
    const store = globalThis as unknown as { worfy: Bridge; recorded: unknown[] }
    store.recorded = []
    store.worfy.on('agent.event', (payload) => store.recorded.push(payload))
  })
}

async function states(window: Page): Promise<string[]> {
  const recorded = await window.evaluate(() => (globalThis as unknown as { recorded: Envelope[] }).recorded)
  return recorded.flatMap((envelope) => (envelope.event.type === 'state' && envelope.event.state ? [envelope.event.state] : []))
}

async function results(window: Page): Promise<number> {
  const recorded = await window.evaluate(() => (globalThis as unknown as { recorded: Envelope[] }).recorded)
  return recorded.filter((envelope) => envelope.event.type === 'result').length
}

/**
 * The user's message at the right edge with an accent side, the answer at the left (worfy-polish
 * ticket 57): the prompt's box starts right of where the answer's text starts, "you" stands right of
 * the box, and the box's right side is 3 px of the accent (the colour of the answer's label) while
 * its left side stays a 1 px border.
 */
async function expectUserRowOnTheRight(prompt: Locator, answer: Locator): Promise<void> {
  const box = prompt.locator('.w-tr__prompt')
  const promptBox = await box.boundingBox()
  const userLabel = await prompt.locator('.w-tr__who').boundingBox()
  const answerBody = await answer.locator('.w-tr__body').boundingBox()
  expect(promptBox && userLabel && answerBody).toBeTruthy()
  if (!promptBox || !userLabel || !answerBody) return
  expect(promptBox.x).toBeGreaterThan(answerBody.x)
  expect(userLabel.x).toBeGreaterThanOrEqual(promptBox.x + promptBox.width)
  const accent = await answer.locator('.w-tr__who--assistant').evaluate((label) => (globalThis as unknown as { getComputedStyle(element: object): { color: string } }).getComputedStyle(label).color)
  const scale = await prompt.page().evaluate(() => (globalThis as unknown as { devicePixelRatio: number }).devicePixelRatio)
  await expect(box).toHaveCSS('border-right-width', paintedBorder(3, scale))
  await expect(box).toHaveCSS('border-right-color', accent)
  await expect(box).toHaveCSS('border-left-width', paintedBorder(1, scale))
}

/**
 * A border of `width` CSS px as getComputedStyle reports it on a display of `scale` device px per CSS
 * px. Chromium paints a border in whole device pixels, at least one (floor of width × scale), and
 * reports that painted width: 3px is 3px at 100 % and 200 %, but 4 device px = 2.66667px at 150 %
 * (pc-main-red #1423). The string has the 6 significant digits Chromium prints.
 */
function paintedBorder(width: number, scale: number): string {
  return `${Number((Math.max(1, Math.floor(width * scale + 1e-6)) / scale).toPrecision(6))}px`
}

/** The window's clock: the one the transcript stamps a live row with and tells today by. */
const windowNow = (window: Page): Promise<number> => window.evaluate(() => Date.now())

const two = (value: number): string => String(value).padStart(2, '0')
const clock = (at: number): string => `${two(new Date(at).getHours())}:${two(new Date(at).getMinutes())}`
const sameLocalDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString()
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The date the transcript puts before the clock of a row of another day: `Oct 4`, `Dec 31 '25` in another year. */
function dateLabel(at: number, today: number): string {
  const when = new Date(at)
  const day = `${MONTHS[when.getMonth()] ?? ''} ${when.getDate()}`
  return when.getFullYear() === new Date(today).getFullYear() ? day : `${day} '${String(when.getFullYear()).slice(-2)}`
}

/**
 * Checks the time a live row shows (ticket 14): HH:MM of the window's clock, taken between the send
 * and the check, seconds in the tooltip, and a date only when the local day has turned since the
 * row arrived. A row of today has no date; a row of yesterday, when midnight passed between the
 * send and the check, shows the date it arrived on.
 */
async function expectLiveRowTime(window: Page, row: Locator, sentFrom: number): Promise<void> {
  const shown = await row.getByTestId('transcript-clock').textContent()
  // The date as the row shows it, read before the clock it is checked against.
  const dates = await row.getByTestId('transcript-date').count()
  const checkedAt = await windowNow(window)
  const at = Date.parse((await row.getByTestId('transcript-time').getAttribute('datetime')) ?? '')
  expect(at).toBeGreaterThanOrEqual(sentFrom)
  expect(at).toBeLessThanOrEqual(checkedAt)
  expect([clock(sentFrom), clock(checkedAt)]).toContain(shown)
  if (sameLocalDay(at, checkedAt)) expect(dates).toBe(0)
  // The transcript dates the row on its own timer for midnight, which may fire a moment after the check.
  else await expect(row.getByTestId('transcript-date')).toHaveText(dateLabel(at, checkedAt))
  await expect(row.getByTestId('transcript-time')).toHaveAttribute('title', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
}

test('the Session view: opened from the Orchestrator Node, a turn, an interrupted turn, and the prompt history', async () => {
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'session-view' } })
  try {
    const { window } = launched
    await record(window)
    const node = window.getByTestId('orchestrator-node')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')

    // A double click on the Node opens its Session in the Session view.
    const canvasView = window.locator('.w-shell__view[data-view="canvas"]')
    const sessionView = window.locator('.w-shell__view[data-view="session"]')
    await expect(sessionView).toBeHidden()
    await node.locator('.w-orchestrator__header').dblclick()
    await expect(sessionView).toBeVisible()
    await expect(canvasView).toBeHidden()
    const view = sessionView.getByTestId('session-view')
    await expect(view.getByTestId('session-state')).toHaveText('idle')
    await expect(view.getByTestId('session-cost').locator('..')).toHaveAttribute('title', /\$0\.00 API-equivalent/u)
    const nodeId = await node.getAttribute('data-node-id')
    await expect(view).toHaveAttribute('data-node-id', nodeId ?? '')

    // Turn 1: Return sends; busy, then the answer as markdown, then idle with the cost in the header.
    const field = view.getByRole('textbox', { name: 'Message Orchestrator' })
    await field.fill('first prompt')
    const sentFrom = await windowNow(window)
    await field.press('Enter')
    await expect(field).toHaveValue('')
    const firstPrompt = view.getByTestId('transcript-prompt').first()
    await expect(firstPrompt).toContainText('first prompt')
    // A live row shows when it arrived.
    await expectLiveRowTime(window, firstPrompt, sentFrom)
    const answer = view.getByTestId('transcript-text').first()
    await expect(answer.locator('table td').first()).toHaveText('33')
    // The answer keeps its time in the tooltip of its label, as the F mockups draw it.
    await expect(answer.getByTestId('transcript-time')).toHaveCount(0)
    await expect(answer.locator('.w-tr__who')).toHaveAttribute('title', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    await expect(answer.locator('strong')).toHaveText('Wave 6')
    await expect(answer.locator('input[type="checkbox"]')).toHaveCount(2)
    // The user's message at the right with an accent side, in both themes (worfy-polish ticket 57).
    for (const scheme of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme: scheme })
      await expectUserRowOnTheRight(firstPrompt, answer)
      await view.getByTestId('transcript').screenshot({ path: test.info().outputPath(`57-claude-session-${scheme}.png`) })
    }
    await window.emulateMedia({ colorScheme: null })
    // The turn's one call is an icon (worfy-polish ticket 559); a click shows its row.
    await expect(view.getByTestId('work-step')).toHaveCount(1)
    await view.getByTestId('work-step').click()
    await expect(view.getByTestId('tool-call')).toHaveCount(1)
    await expect(view.getByTestId('tool-call')).toContainText('epic-status worfy-mvp --json')
    await expect(view.getByTestId('tool-ok')).toHaveCount(1)
    await view.getByTestId('work-step').click()
    await expect(view.getByTestId('tool-call')).toHaveCount(0)
    await expect(view.getByTestId('session-state')).toHaveText('idle')
    await expect(view.getByTestId('transcript-turn-done')).toHaveCount(1)
    await expect(view.getByTestId('session-cost').locator('..')).toHaveAttribute('title', /\$0\.0021 API-equivalent/u)
    // The model the Session runs on is in the tooltip of its picker, under the input field (worfy-polish ticket 559).
    await expect(view.getByTestId('picker-model')).toHaveAttribute('title', /\nclaude-haiku-4-5-20251001$/u)
    await expect(view.getByTestId('picker-permissions')).toHaveAttribute('title', 'Bypass permissions')
    // main sends `orchestrator.changed` (the header) before the `agent.event` of the same change.
    await expect.poll(async () => (await states(window)).slice(-2)).toEqual(['busy', 'idle'])

    // Turn 2 holds while running: Interrupt appears and the send button queues; Interrupt stops the turn.
    await field.fill('second prompt')
    await field.press('Enter')
    await expect(view.getByTestId('session-state')).toHaveText('busy')
    await expect(view.getByTestId('input-send')).toHaveAttribute('aria-label', 'Queue message')
    await expect(view.getByTestId('transcript-text').last()).toContainText('1 2')
    for (const scheme of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme: scheme })
      await window.screenshot({ path: test.info().outputPath(`session-view-busy-${scheme}.png`) })
    }
    await window.emulateMedia({ colorScheme: null })
    await view.getByTestId('input-interrupt').click()
    await expect(view.getByTestId('transcript-interrupted')).toHaveCount(1)
    await expect(view.getByTestId('session-state')).toHaveText('idle')
    await expect(view.getByTestId('input-send')).toHaveAttribute('aria-label', 'Send message')
    await expect(view.getByTestId('session-cost').locator('..')).toHaveAttribute('title', /\$0\.0026 API-equivalent/u)
    // The interruption is a marker, not a message from the user.
    await expect(view.getByTestId('transcript-prompt')).toHaveCount(2)

    // ↑/↓ in the empty field step through this Session's prompts.
    await field.click()
    await field.press('ArrowUp')
    await expect(field).toHaveValue('second prompt')
    await field.press('ArrowUp')
    await expect(field).toHaveValue('first prompt')
    await field.press('ArrowDown')
    await expect(field).toHaveValue('second prompt')
    await field.press('ArrowDown')
    await expect(field).toHaveValue('')

    // Shift+Return is a new line, not a send; the field grows with it.
    const before = (await field.boundingBox())?.height ?? 0
    await field.fill('line 1')
    await field.press('Shift+Enter')
    await field.pressSequentially('line 2')
    await expect(field).toHaveValue('line 1\nline 2')
    expect((await field.boundingBox())?.height ?? 0).toBeGreaterThan(before)
    await expect(view.getByTestId('transcript-prompt')).toHaveCount(2)

    for (const scheme of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme: scheme })
      await window.screenshot({ path: test.info().outputPath(`session-view-${scheme}.png`) })
    }
    await window.emulateMedia({ colorScheme: null })

    // A window low enough that the transcript scrolls; the reader is at its bottom.
    await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(800, 520))
    const transcript = view.getByTestId('transcript')
    await expect.poll(() => transcript.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0)
    await transcript.evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })

    // The toolbar switch goes back to the Canvas.
    await window.getByRole('button', { name: /Canvas/ }).click()
    await expect(canvasView).toBeVisible()
    await expect(sessionView).toBeHidden()

    // A whole turn arrives while the Canvas is on screen (sent through the bridge, as the Session
    // view would); back on the Session view, the transcript shows its end.
    const sessionId = await view.getAttribute('data-session-id')
    expect(sessionId).not.toBeNull()
    await window.evaluate((id) => (globalThis as unknown as { worfy: { invoke(channel: string, input: unknown): Promise<unknown> } }).worfy.invoke('agent.send', { sessionId: id, text: 'third prompt' }), sessionId)
    await expect.poll(() => results(window)).toBe(3)
    await window.getByRole('button', { name: 'Session', exact: true }).click()
    await expect(sessionView).toBeVisible()
    await expect(view.getByTestId('transcript-turn-done')).toHaveCount(2)
    await expect(view.getByTestId('transcript-turn-done').last()).toBeInViewport()
    await expect.poll(() => transcript.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(24)
  } finally {
    await launched.close()
  }
})

test('a turn’s work is one line of icons, its error in sight; «Detailed» draws a row for each call, per Session: kept after a restart, not for a New Orchestrator Session (worfy-polish ticket 559)', async () => {
  // test/fixtures/agent-scripts/hide-tools.jsonl: one turn of Bash ✓, Edit ✗, Grep ✓, then the answer.
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'hide-tools' }
  const sessionViewOf = (window: Page): Locator => window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
  /** Opens the Orchestrator's Session view from its Node. */
  const open = async (window: Page): Promise<Locator> => {
    const node = window.getByTestId('orchestrator-node')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    await node.locator('.w-orchestrator__header').dblclick()
    const view = sessionViewOf(window)
    await expect(view.getByTestId('session-state')).toHaveText('idle')
    return view
  }
  /** Plays the turn and waits for its end. */
  const turn = async (view: Locator, turns: number): Promise<void> => {
    const field = view.getByRole('textbox', { name: 'Message Orchestrator' })
    await field.fill('lint and fix')
    await field.press('Enter')
    await expect(view.getByTestId('transcript-turn-done')).toHaveCount(turns)
    await expect(view.getByTestId('transcript-text').last()).toContainText('the edit missed')
  }
  /** The run in order: the icons of its line by their names, then the calls drawn as rows by their tools. */
  const runOrder = (view: Locator): Promise<string[]> =>
    view.locator('[data-testid="work-step"], [data-testid="tool-call"]').evaluateAll((elements) => elements.map((element) => element.getAttribute('data-tool') ?? `[${element.getAttribute('aria-label') ?? ''}]`))
  const LINE = ['[Bash]', '[Edit, failed]', '[Grep]']
  const ROWS = ['Bash', 'Edit', 'Grep']
  const shots = async (window: Page, name: string): Promise<void> => {
    for (const scheme of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme: scheme })
      await window.screenshot({ path: test.info().outputPath(`${name}-${scheme}.png`) })
    }
    await window.emulateMedia({ colorScheme: null })
  }

  // The Session of the first start, as the window names it.
  const seen = { session: '' }
  const first = await launchApp({ env })
  try {
    const { app, window } = first
    // The default window, 1280 px wide (src/shared/window/bounds.ts). Its content is set to that width:
    // on Windows the 1280 px are the outer width and the frame takes some of them.
    await app.evaluate(({ BrowserWindow }) => {
      const [win] = BrowserWindow.getAllWindows()
      win?.setContentSize(1280, win.getContentSize()[1] ?? 800)
    })
    await expect.poll(() => window.evaluate(() => (globalThis as unknown as { innerWidth: number }).innerWidth)).toBe(1280)
    const view = await open(window)
    await turn(view, 1)
    seen.session = (await view.getAttribute('data-session-id')) ?? ''
    expect(seen.session).toMatch(/^[0-9a-f-]{36}$/)
    // Compact, as every Session opens: one line of icons, and why the edit failed under it.
    const toggle = view.getByRole('button', { name: 'Detailed', exact: true })
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(await runOrder(view)).toEqual(LINE)
    await expect(view.getByTestId('work-error')).toHaveText('EditString to replace not found in file.')
    const line = await view.getByTestId('work-strip').locator('.w-work__line').boundingBox()
    expect(line?.height).toBeLessThanOrEqual(28)
    // At 1280 px the header keeps the title whole and Interrupt inside it; the Session picker gives way.
    const title = view.locator('.w-session__title')
    await expect(title).toHaveText('Orchestrator · alpha')
    expect(await title.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    const header = await view.locator('.w-session__header').boundingBox()
    const interrupt = await view.getByTestId('session-interrupt').boundingBox()
    if (header === null || interrupt === null) throw new Error('the header or Interrupt has no box')
    expect(interrupt.x + interrupt.width).toBeLessThanOrEqual(header.x + header.width)
    await shots(window, 'compact')

    // A click on an icon opens its step under the line, with its status.
    await view.getByTestId('work-step').first().click()
    await expect.poll(() => runOrder(view)).toEqual([...LINE, 'Bash'])
    await expect(view.getByTestId('tool-ok')).toHaveCount(1)
    await shots(window, 'compact-opened')

    // Detailed: a row for each call; the answer stays.
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => runOrder(view)).toEqual(ROWS)
    await expect(view.getByTestId('tool-error')).toHaveCount(1)
    await expect(view.getByTestId('transcript-text').last()).toContainText('the edit missed')
  } finally {
    await first.close()
  }

  // Claude Code would have written the Session's transcript (the fake agent writes none): without it
  // the Orchestrator starts a new Session instead of resuming this one.
  sessionTranscript(seen.session, join(scratch, 'alpha'))

  // worfy starts again over the same data folder: the Orchestrator resumes the same Session, whose
  // turn read from its transcript is still Detailed.
  const second = await launchApp({ env })
  try {
    const { window } = second
    const view = await open(window)
    await expect(view.getByTestId('transcript-text').last()).toContainText('the edit missed')
    await expect(view.getByRole('button', { name: 'Detailed', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => runOrder(view)).toEqual(ROWS)

    // New Orchestrator Session on the same Node: another Session, which starts Compact.
    await window.getByRole('button', { name: /Canvas/ }).click()
    await window.getByTestId('orchestrator-new-conversation').click()
    await expect(window.getByTestId('orchestrator-state')).toHaveText('idle')
    const renewed = await open(window)
    await expect(renewed.getByRole('button', { name: 'Detailed', exact: true })).toHaveAttribute('aria-pressed', 'false')
    await turn(renewed, 1)
    await expect.poll(() => renewed.getAttribute('data-session-id')).not.toBe(seen.session)
    expect(await runOrder(renewed)).toEqual(LINE)
    await expect(renewed.getByRole('button', { name: 'Detailed', exact: true })).toHaveAttribute('aria-pressed', 'false')
  } finally {
    await second.close()
  }
})

/**
 * The transcript of a turn with calls and a Subagent, as Claude Code writes it (worfy-agent-turn ticket 05): the
 * prompt; an Agent call whose Explore Subagent reads a file in its own transcript; Bash ✓ in 0.4 s, Edit ✗, a 12 s
 * Bash; the answer.
 */
function sequenceTranscript(sessionId: string, cwd: string): void {
  let n = 0
  const at = (seconds: number): string => new Date(Date.UTC(2026, 9, 23, 10, 0, 0) + seconds * 1000).toISOString()
  const record = (type: 'user' | 'assistant', content: unknown, seconds: number, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ type, isSidechain: false, timestamp: at(seconds), cwd, sessionId, entrypoint: 'sdk-ts', uuid: `${sessionId}-${(n += 1)}`, message: { role: type, content, ...(type === 'assistant' ? { id: `msg_${n}`, model: 'claude-haiku-4-5-20251001' } : {}) }, ...extra })
  const call = (id: string, name: string, input: unknown, from: number, to: number, result: string, isError = false, extra: Record<string, unknown> = {}) => [
    record('assistant', [{ type: 'tool_use', id, name, input }], from),
    record('user', [{ type: 'tool_result', tool_use_id: id, content: result, is_error: isError }], to, extra),
  ]
  const agentId = 'aseq0000000000001'
  const lines = [
    record('user', 'map the parser and fix the lint', 0),
    ...call('toolu_seq_agent', 'Agent', { description: 'Map the parser', subagent_type: 'Explore', prompt: 'Find the parser.' }, 1, 5, 'The parser is in src/shared/transcript/parse.ts.', false, {
      toolUseResult: { status: 'completed', agentId, description: 'Map the parser', agentType: 'Explore' },
    }),
    ...call('toolu_seq_bash', 'Bash', { command: 'pnpm lint' }, 6, 6.4, '0 problems'),
    ...call('toolu_seq_edit', 'Edit', { file_path: 'src/renderer/session/fold.ts' }, 7, 7.3, 'String to replace not found in file.', true),
    ...call('toolu_seq_test', 'Bash', { command: 'pnpm test' }, 8, 20, 'Tests passed'),
    record('assistant', [{ type: 'text', text: 'The parser is mapped; the edit missed.' }], 21),
  ]
  const dir = join(claudeHome, 'projects', cwd.normalize('NFC').replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(join(dir, sessionId, 'subagents'), { recursive: true })
  writeFileSync(join(dir, `${sessionId}.jsonl`), `${lines.join('\n')}\n`)
  // The Subagent's own transcript: its prompt and one step.
  let m = 0
  const own = (type: 'user' | 'assistant', content: unknown, seconds: number) =>
    JSON.stringify({ type, isSidechain: true, agentId, timestamp: at(seconds), cwd, sessionId, uuid: `${agentId}-${(m += 1)}`, message: { role: type, content, ...(type === 'assistant' ? { id: `msg_a${m}`, model: 'claude-haiku-4-5-20251001' } : {}) } })
  const subagent = [
    own('user', 'Find the parser.', 1.5),
    own('assistant', [{ type: 'tool_use', id: 'toolu_seq_read', name: 'Read', input: { file_path: 'src/shared/transcript/parse.ts' } }], 2),
    own('user', [{ type: 'tool_result', tool_use_id: 'toolu_seq_read', content: '1\t// the parser' }], 2.3),
    own('assistant', [{ type: 'text', text: 'The parser is in src/shared/transcript/parse.ts.' }], 4),
  ]
  writeFileSync(join(dir, sessionId, 'subagents', `agent-${agentId}.jsonl`), `${subagent.join('\n')}\n`)
}

test('Session view → Sequence: a turn read from the transcript with its calls and its Subagent, «Show in Transcript», the header in one line (worfy-agent-turn ticket 05)', async () => {
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'hide-tools' }
  const open = async (window: Page): Promise<Locator> => {
    const node = window.getByTestId('orchestrator-node')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    await node.locator('.w-orchestrator__header').dblclick()
    const view = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
    await expect(view.getByTestId('session-state')).toHaveText('idle')
    return view
  }
  // A first start gives the Orchestrator its Session; the fake agent writes no transcript, so the test writes one.
  const seen = { session: '' }
  const first = await launchApp({ env })
  try {
    const view = await open(first.window)
    const field = view.getByRole('textbox', { name: 'Message Orchestrator' })
    await field.fill('lint and fix')
    await field.press('Enter')
    await expect(view.getByTestId('transcript-turn-done')).toHaveCount(1)
    seen.session = (await view.getAttribute('data-session-id')) ?? ''
    expect(seen.session).toMatch(/^[0-9a-f-]{36}$/)
  } finally {
    await first.close()
  }
  sequenceTranscript(seen.session, join(scratch, 'alpha'))

  const second = await launchApp({ env })
  try {
    const { app, window } = second
    // The default window, 1280 px wide (src/shared/window/bounds.ts), as in the test of «Detailed».
    await app.evaluate(({ BrowserWindow }) => {
      const [win] = BrowserWindow.getAllWindows()
      win?.setContentSize(1280, win.getContentSize()[1] ?? 800)
    })
    await expect.poll(() => window.evaluate(() => (globalThis as unknown as { innerWidth: number }).innerWidth)).toBe(1280)
    const view = await open(window)
    await expect(view.getByTestId('transcript-text').last()).toContainText('the edit missed')
    const header = view.locator('.w-session__header')
    await expect(view.getByRole('button', { name: 'Detailed' })).toBeVisible()
    await view.getByTestId('session-mode').getByRole('button', { name: 'Sequence' }).click()
    const sequence = view.getByTestId('sequence-view')
    await expect(sequence).toBeVisible()
    await expect(view.getByRole('button', { name: 'Detailed' })).toHaveCount(0)

    // The turn: one turn of Claude Code, the calls on their lanes, the Subagent's step on its own.
    await expect(sequence.getByTestId('sequence-picker-label')).toHaveText('Prompt 1 of 1 · 1 turn')
    await expect(sequence.getByTestId('sequence-lane')).toHaveText(['You', 'Agent', 'Explore', 'Read', 'Bash', 'Edit'])
    const lint = sequence.getByTestId('sequence-row-toolu_seq_bash')
    await expect(lint.getByTestId('sequence-chip')).toHaveText('Bash')
    await expect(lint.getByTestId('sequence-arg-program')).toHaveText('pnpm')
    await expect(lint.getByTestId('sequence-answer')).toHaveText('✓ 0.4 s')
    await expect(sequence.getByTestId('sequence-row-toolu_seq_edit').getByTestId('sequence-arg-name')).toHaveText('fold.ts')
    await expect(sequence.getByTestId('sequence-reply-toolu_seq_edit')).toHaveAttribute('data-reason', 'error')
    await expect(sequence.getByTestId('sequence-reply-toolu_seq_test')).toContainText('✓ 12.0 s')
    await expect(sequence.getByTestId('sequence-row-toolu_seq_agent')).toHaveAttribute('data-to', /^sub:/u)
    await expect(sequence.getByTestId('sequence-row-toolu_seq_read')).toHaveAttribute('data-by', /^sub:/u)

    // The header stays one line of 44 px at the default width: the title whole, the switch and Interrupt inside it.
    const title = view.locator('.w-session__title')
    await expect(title).toHaveText('Orchestrator · alpha')
    expect(await title.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    const bar = await header.boundingBox()
    const switcher = await view.getByTestId('session-mode').boundingBox()
    const interrupt = await view.getByTestId('session-interrupt').boundingBox()
    if (bar === null || switcher === null || interrupt === null) throw new Error('the header, the switch or Interrupt has no box')
    expect(bar.height).toBe(44)
    expect(switcher.x).toBeGreaterThanOrEqual(bar.x)
    expect(switcher.y).toBeGreaterThanOrEqual(bar.y)
    expect(switcher.y + switcher.height).toBeLessThanOrEqual(bar.y + bar.height)
    expect(interrupt.x + interrupt.width).toBeLessThanOrEqual(bar.x + bar.width)
    await shots(window, 'sequence-turn')

    // A step's panel, and back to its row in the Transcript.
    await sequence.getByTestId('sequence-row-toolu_seq_edit').getByRole('button').click()
    const panel = sequence.getByRole('complementary', { name: 'Step' })
    await expect(panel.getByTestId('sequence-panel-result')).toHaveText('String to replace not found in file.')
    await shots(window, 'sequence-step')
    await panel.getByRole('button', { name: 'Show in Transcript' }).click()
    await expect(view.getByTestId('sequence-view')).toHaveCount(0)
    await expect(view.getByRole('button', { name: 'Detailed' })).toBeVisible()
    await expect(view.getByTestId('tool-call').filter({ hasText: 'fold.ts' })).toBeInViewport()
  } finally {
    await second.close()
  }
})

test('a prompt sent just before local midnight shows its date once the day has turned', async () => {
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'session-view' } })
  try {
    const { window } = launched
    // The window's clock a minute before the coming local midnight. The transcript is mounted with
    // the window, so the window reloads on that clock: its timer for midnight runs on it too.
    const midnight = new Date()
    midnight.setHours(24, 0, 0, 0)
    await window.clock.install({ time: midnight.getTime() - 60_000 })
    await window.reload()
    const node = window.getByTestId('orchestrator-node')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    await node.locator('.w-orchestrator__header').dblclick()
    const view = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
    await expect(view.getByTestId('session-state')).toHaveText('idle')

    const field = view.getByRole('textbox', { name: 'Message Orchestrator' })
    await field.fill('first prompt')
    const sentFrom = await windowNow(window)
    await field.press('Enter')
    const firstPrompt = view.getByTestId('transcript-prompt').first()
    await expect(firstPrompt).toContainText('first prompt')
    await expect(firstPrompt.getByTestId('transcript-clock')).toHaveText('23:59')
    // Midnight passes between the send and the check.
    await window.clock.fastForward(60_000)
    expect(sameLocalDay(sentFrom, await windowNow(window))).toBe(false)
    await expectLiveRowTime(window, firstPrompt, sentFrom)
    await expect(firstPrompt.getByTestId('transcript-date')).toHaveCount(1)
  } finally {
    await launched.close()
  }
})

test('⌘F finds in the whole history of a resumed Session: «N of M», Enter and Shift+Enter, a match behind «Load earlier» loaded and scrolled to, Esc (worfy-ui ticket 26)', async () => {
  test.setTimeout(ms(180_000))
  // The Orchestrator saved the Session SAVED; its transcript is 10 MB, the view opens on the last 4 MiB.
  const SAVED = 'f1d00000-0000-4000-8000-0000000000e2'
  const cwd = join(scratch, 'alpha')
  const dir = join(claudeHome, 'projects', cwd.normalize('NFC').replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  writeMarkedTranscript(join(dir, `${SAVED}.jsonl`), SAVED, cwd, 10 * 1024 * 1024)
  const orchestrator = { id: 'orch', kind: 'orchestrator', x: 10, y: 20, w: 360, h: 200, hidden: false, locked: true, pinned: false, tags: [], data: { sessionId: SAVED } }
  writeFileSync(join(dataDir, PROJECT, 'layout.json'), JSON.stringify({ nodes: [orchestrator], viewport: { x: 0, y: 0, zoom: 1 } }))

  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'session-view' } })
  try {
    const { app, window } = launched
    // The default window, 1280 px wide: its content is set to that width (on Windows the frame takes some of the outer width).
    await app.evaluate(({ BrowserWindow }) => {
      const [win] = BrowserWindow.getAllWindows()
      win?.setContentSize(1280, 800)
    })
    await expect.poll(() => window.evaluate(() => (globalThis as unknown as { innerWidth: number }).innerWidth)).toBe(1280)
    const node = window.getByTestId('orchestrator-node')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    await node.locator('.w-orchestrator__header').dblclick()
    const view = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
    await expect(view.getByTestId('transcript-text').last()).toContainText('in the garden')
    await expect(view.getByTestId('transcript-load-earlier')).toBeVisible()
    await expect(view.getByText('Answer number 2: the')).toHaveCount(0)

    const bar = view.getByTestId('session-find')
    const field = view.getByTestId('session-find-input')
    const count = view.getByTestId('session-find-count')
    type Box = { top: number; bottom: number; height: number }
    type Painted = { toString(): string; getBoundingClientRect(): Box }
    type InPage = { CSS: { highlights: Map<string, Iterable<Painted>> }; document: { querySelector(selector: string): { getBoundingClientRect(): Box } | null } }
    /** The text of each painted match, and of the current one (the CSS Custom Highlight API). */
    const painted = (name: string): Promise<string[]> =>
      window.evaluate((which) => {
        const registry = (globalThis as unknown as InPage).CSS.highlights
        return [...(registry.get(which) ?? [])].map((range) => range.toString())
      }, name)
    /** Whether the current match is inside the visible part of the transcript. */
    const currentInSight = (): Promise<boolean> =>
      window.evaluate(() => {
        const page = globalThis as unknown as InPage
        const [range] = [...(page.CSS.highlights.get('worfy-find-current') ?? [])]
        const log = page.document.querySelector('.w-shell__view[data-view="session"] [data-testid="transcript"]')
        if (range === undefined || log === null) return false
        const box = range.getBoundingClientRect()
        const sight = log.getBoundingClientRect()
        return box.height > 0 && box.top >= sight.top && box.bottom <= sight.bottom
      })

    await window.keyboard.press('ControlOrMeta+f')
    await expect(bar).toBeVisible()
    await expect(field).toBeFocused()
    await field.fill('ЗЕБРА')
    // Two matches in the rows, the newest current; main counts the one before them.
    await expect(count).toHaveText('3 of 3')
    expect(await painted('worfy-find')).toEqual(['Зебра', 'зебра'])
    expect(await painted('worfy-find-current')).toEqual(['зебра'])
    await shots(window, 'session-find')

    await field.press('Shift+Enter')
    await expect(count).toHaveText('2 of 3')
    expect(await painted('worfy-find-current')).toEqual(['Зебра'])
    // Back past the first row: windows are loaded until the line of turn 2, and the log scrolls to it.
    await field.press('Shift+Enter')
    await expect(count).toHaveText('1 of 3', { timeout: ms(30_000) })
    await expect(view.getByText('Answer number 2: the')).toBeVisible()
    await expect.poll(() => painted('worfy-find-current')).toEqual(['зебра'])
    await expect.poll(currentInSight).toBe(true)
    await expect(view.getByTestId('transcript-load-earlier')).toHaveCount(0)
    // Around the end: Enter from the oldest goes to the newest.
    await field.press('Enter')
    await expect(count).toHaveText('2 of 3')
    await field.press('Enter')
    await expect(count).toHaveText('3 of 3')
    await field.press('Enter')
    await expect(count).toHaveText('1 of 3')

    await field.press('Escape')
    await expect(bar).toHaveCount(0)
    expect(await painted('worfy-find')).toEqual([])
    expect(await painted('worfy-find-current')).toEqual([])
  } finally {
    await launched.close()
  }
})

// worfy-agent-activity ticket 09: a long turn on the fake agent (test/fixtures/agent-scripts/agent-activity.jsonl) with a
// background Subagent (the reviewer, «Review the diff») and a foreground one (the scout, «Map the code»). The script
// holds at each `activity` release, so every state of the turn is seen: the Session's status line changes from its own
// command to its Subagent, each Subagent's line changes with its step, the scout's row opens into its steps and a new
// step shows in it live; once the turn ends, no line is left, and the ring of the context meter opens the Context Map.
test('a long turn with a foreground and a background Subagent: the lines change, the steps come live, the Context Map opens (worfy-agent-activity ticket 09)', async () => {
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'agent-activity' } })
  try {
    const { app, window } = launched
    const release = () => app.evaluate(() => (globalThis as unknown as { worfyFakeRelease: (name: string) => void }).worfyFakeRelease('activity'))
    const node = window.getByTestId('orchestrator-node')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    await node.locator('.w-orchestrator__header').dblclick()
    const view = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
    await expect(view.getByTestId('session-state')).toHaveText('idle')
    const field = view.getByRole('textbox', { name: 'Message Orchestrator' })
    await field.fill('map the code and review the diff')
    await field.press('Enter')

    // The Session's own command: its line says it, with the time of the step.
    const sessionLine = view.getByTestId('session-status-line')
    await expect(sessionLine.getByTestId('session-status-line-text')).toHaveText('Running git status')
    await expect(sessionLine.getByTestId('session-status-line-time')).toHaveText(/^· \d+ (s|min)$/u)

    // Both Subagents work: the Session's line names the one it waits for, each Subagent's row its own step.
    await release()
    const agentRow = (description: string): Locator => view.locator('[data-testid="tool-call"][data-tool="Agent"]').filter({ hasText: description })
    const scout = agentRow('Map the code')
    const reviewer = agentRow('Review the diff')
    await expect(sessionLine.getByTestId('session-status-line-text')).toHaveText('Scout is working on: Map the code')
    await expect(scout.getByTestId('transcript-subagent-line-text')).toHaveText('Reading fold.ts')
    await expect(reviewer.getByTestId('transcript-subagent-line-text')).toHaveText('Running pnpm lint')

    // The scout's row opens into its steps: the one it takes now runs.
    const toggle = scout.locator('.w-tr__tool-line')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const steps = scout.getByTestId('transcript-subagent-steps')
    await expect(steps.getByTestId('transcript-subagent-step-text')).toHaveText(['Reading fold.ts'])
    await expect(steps.getByTestId('transcript-subagent-step')).toHaveAttribute('data-outcome', 'running')
    await view.getByTestId('transcript').screenshot({ path: test.info().outputPath('09-agent-activity-steps.png') })

    // The next steps: both lines change, and the open row shows the new step live after the finished one.
    await release()
    await expect(scout.getByTestId('transcript-subagent-line-text')).toHaveText('Editing store.ts')
    await expect(reviewer.getByTestId('transcript-subagent-line-text')).toHaveText('Searching the files for “subagentSteps”')
    await expect(steps.getByTestId('transcript-subagent-step-text')).toHaveText(['Reading fold.ts', 'Editing store.ts'])
    await expect(steps.getByTestId('transcript-subagent-step')).toHaveCount(2)
    await expect(steps.getByTestId('transcript-subagent-step').nth(0)).toHaveAttribute('data-outcome', 'done')
    await expect(steps.getByTestId('transcript-subagent-step').nth(1)).toHaveAttribute('data-outcome', 'running')
    await expect(sessionLine.getByTestId('session-status-line-text')).toHaveText('Scout is working on: Map the code')

    // The turn ends: no status line is left, the Subagents' rows are closed rows again.
    await release()
    await expect(view.getByTestId('transcript-turn-done')).toHaveCount(1)
    await expect(view.getByTestId('session-status-line')).toHaveCount(0)
    await expect(view.getByTestId('transcript-subagent-line')).toHaveCount(0)
    await expect(view.getByTestId('transcript-subagent-steps')).toHaveCount(0)

    // The ring of the context meter opens the Context Map of the turn, once the meter read it.
    await expect(animatedText(view.getByTestId('context-meter-value'))).toHaveText('10%')
    await view.getByTestId('context-map-trigger').click()
    const map = window.getByRole('dialog', { name: 'Context Map' })
    await expect(map).toBeVisible()
    await expect(map.getByTestId('context-map-total')).toHaveText('16.7K used · 150.3K left before autocompact · 10% · window 200K')
    await window.keyboard.press('Escape')
    await expect(map).toBeHidden()
  } finally {
    await launched.close()
  }
})

// worfy-agent-turn ticket 06: the live turn in the Sequence view, on the fake agent (test/fixtures/agent-scripts/
// sequence-live.jsonl). The turn starts a background Subagent (Explore, «Map the parser»), whose step comes live; then
// three calls of one answer run together, the third waits for permission, and their answers come out of order; the
// turn of Claude Code ends while Explore still works, its steps still come, and its report starts the next section.
// The script holds at each `sequence` release, so every state of the turn is seen. The fake agent writes no transcript:
// all of the turn comes from the stream.
test('Session view → Sequence: a live turn grows with a background Subagent, calls that run together and a wait for permission (worfy-agent-turn ticket 06)', async () => {
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'sequence-live' } })
  try {
    const { app, window } = launched
    const release = () => app.evaluate(() => (globalThis as unknown as { worfyFakeRelease: (name: string) => void }).worfyFakeRelease('sequence'))
    const node = window.getByTestId('orchestrator-node')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    await node.locator('.w-orchestrator__header').dblclick()
    const view = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
    await expect(view.getByTestId('session-state')).toHaveText('idle')
    const mode = (name: 'Transcript' | 'Sequence') => view.getByTestId('session-mode').getByRole('button', { name }).click()
    const field = view.getByRole('textbox', { name: 'Message Orchestrator' })
    await field.fill('map the parser, lint and push')
    await field.press('Enter')
    await mode('Sequence')
    const sequence = view.getByTestId('sequence-view')
    const row = (id: string): Locator => sequence.getByTestId(`sequence-row-${id}`)
    const statusRow = (who: string): Locator => sequence.getByTestId('sequence-status-row').filter({ has: window.locator('.w-seq__status-who', { hasText: who }) })

    // The Agent call goes to the Subagent's lane; the Subagent's first step comes live and runs.
    await expect(row('toolu_sl_agent')).toHaveAttribute('data-to', /^sub:/u)
    await expect(row('toolu_sl_sub_read')).toHaveAttribute('data-by', /^sub:/u)
    await expect(row('toolu_sl_sub_read').getByTestId('sequence-answer')).toHaveText('running')
    await expect(statusRow('Explore').getByTestId('sequence-status-line-text')).toHaveText('Reading parse.ts')

    // Three calls of one answer run together; the third waits for permission, and the wait grows.
    await release()
    await expect(sequence.getByTestId('sequence-frame')).toHaveText('parallel ×3')
    await expect(view.getByTestId('session-state')).toHaveText('needs permission')
    const wait = sequence.getByTestId('sequence-wait')
    await expect(wait).toContainText(/waiting for you · \d+ s/u)
    await view.getByTestId('sequence-view').screenshot({ path: test.info().outputPath('06-sequence-live-wait.png') })
    await mode('Transcript')
    await view.getByTestId('permission-card').getByTestId('permission-allow').click()
    await mode('Sequence')
    // Answered: the wait has its length, the calls their answers, out of order — on the call's row, or on a row of its
    // own when it took 10 s or more (a slow machine).
    const answered = (id: string): Locator => row(id).getByTestId('sequence-answer').or(sequence.getByTestId(`sequence-reply-${id}`))
    await expect(wait).toContainText(/waiting for you · (\d+\.\d s|\d+ m \d+ s)/u)
    for (const id of ['toolu_sl_lint', 'toolu_sl_grep', 'toolu_sl_push']) {
      await expect(row(id)).toHaveAttribute('data-frame', 'parallel')
      await expect(answered(id)).toContainText('✓')
    }
    // Claude Code's turn ended; Explore still works: its line alone stands at the end.
    await expect(sequence.getByTestId('sequence-status-row')).toHaveCount(1)
    await expect(statusRow('Explore').getByTestId('sequence-status-line-text')).toHaveText('Reading parse.ts')

    // Its steps still come after the turn's `result`.
    await release()
    await expect(row('toolu_sl_sub_grep')).toHaveAttribute('data-by', /^sub:/u)
    await expect(answered('toolu_sl_sub_read')).toContainText('✓')

    // Its report starts the next section of the turn; nothing runs any more, and its steps stay in the view.
    await release()
    await expect(sequence.getByTestId('sequence-section')).toHaveCount(2)
    await expect(sequence.getByTestId('sequence-section').nth(1)).toContainText('Turn 2 · report from Explore')
    await expect(sequence.getByTestId('sequence-picker-label')).toHaveText('Prompt 1 of 1 · 2 turns')
    await expect(sequence.getByTestId('sequence-status')).toHaveCount(0)
    await expect(row('toolu_sl_sub_grep')).toHaveCount(1)
    await view.getByTestId('sequence-view').screenshot({ path: test.info().outputPath('06-sequence-live-report.png') })
  } finally {
    await launched.close()
  }
})

/** Screenshots of the window in both themes, in the test's output folder. */
async function shots(window: Page, name: string): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await window.emulateMedia({ colorScheme: scheme })
    await window.screenshot({ path: test.info().outputPath(`${name}-${scheme}.png`) })
  }
  await window.emulateMedia({ colorScheme: null })
}
