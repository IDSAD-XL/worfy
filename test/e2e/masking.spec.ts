import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { launchApp } from './helpers'

// Masking in the input field (worfy-prompt-privacy ticket 06; the epic's spec, Seam 3) against the built app, on the
// fake agent (test/fixtures/agent-scripts/turn.jsonl). WORFY_AGENT_LOG makes the fake agent write down each user
// message as the driver gave it. The Project never chose, so its Masking is «Secrets» (ticket 09); a higher level comes
// from the shield's menu, for the message only.
// - A pasted log with a key: the shield counts it, Preview for the model shows the placeholder, and the driver gets
//   the placeholder, never the key.
// - A pasted dump of 300 characters or more opens the review sheet (ticket 07): the original and the text for the
//   model side by side; Insert masked puts the placeholders in, and the driver gets them.
// - Send as is on a masked piece gives the model that piece only; Mask on a selection hides it.
// The values are made up, and the key is put together when the test runs: scripts/check-personal.mjs and GitHub push
// protection would see a whole one in the file.

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

const PROJECT = 'alpha-0000000a'
const KEY = `gh${'p'}_${'e5R6t7Y8'.repeat(5).slice(0, 36)}`
const EMAIL = 'anna.made-up@example.com'
const LOG = `2026-12-01 12:00:01 ERROR sync failed: token ${KEY} rejected for ${EMAIL}`
const FIELD = '.w-shell__view[data-view="session"] textarea[aria-label="Message Orchestrator"]'

type Call = { kind: string; text?: string }

let scratch: string
let dataDir: string
let claudeHome: string
let log: string

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-masking-')))
  dataDir = join(scratch, 'data')
  claudeHome = join(scratch, 'claude-home')
  log = join(scratch, 'agent.log')
  mkdirSync(claudeHome)
  const path = join(scratch, 'alpha')
  mkdirSync(path)
  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'alpha', path }], activeId: PROJECT }))
})

test.afterEach(async () => {
  await removeDir(scratch)
})

/** The user messages the fake agent got, as the driver gave them. */
const messages = (): string[] =>
  existsSync(log)
    ? readFileSync(log, 'utf8')
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line) as Call)
        .filter((call) => call.kind === 'message')
        .map((call) => call.text ?? '')
    : []

/** Opens the Orchestrator's Session view with a double click on its Node, once it is idle. */
async function openOrchestrator(window: Page): Promise<Locator> {
  const node = window.getByTestId('orchestrator-node')
  await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
  await node.locator('.w-orchestrator__header').dblclick()
  const view = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
  await expect(view.getByTestId('session-state')).toHaveText('idle')
  return view
}

/** Pastes `text` into the field as the clipboard would. */
const paste = (window: Page, text: string): Promise<void> =>
  window.evaluate(`(() => {
    const field = document.querySelector(${JSON.stringify(FIELD)})
    field.focus()
    const data = new DataTransfer()
    data.setData('text/plain', ${JSON.stringify(text)})
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })()`)

/** Sets the field's selection from `start` to `end` and tells the field, as a key or a click would. */
const select = (window: Page, start: number, end: number, click: boolean): Promise<void> =>
  window.evaluate(`(() => {
    const field = document.querySelector(${JSON.stringify(FIELD)})
    field.focus()
    field.setSelectionRange(${start}, ${end})
    field.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }))
    if (${click}) field.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })()`)

/** Chooses `level` (0 Off … 3 All personal) in the shield's menu, for this message, and closes the menu. */
async function chooseLevel(window: Page, view: Locator, level: number, name: string): Promise<void> {
  await view.getByTestId('masking-shield').click()
  const menu = window.getByTestId('masking-menu')
  await menu.getByRole('slider', { name: 'Masking level' }).fill(String(level))
  await expect(menu.getByTestId('masking-level')).toHaveText(name)
  await expect(menu.getByTestId('masking-scope')).toHaveText('This message only; the Project keeps Secrets')
  await window.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
}

test('a pasted log with a key: the shield counts it, the preview and the driver get the placeholder (worfy-prompt-privacy 06, 09)', async () => {
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'turn', WORFY_AGENT_LOG: log } })
  try {
    const { window } = launched
    const view = await openOrchestrator(window)
    const field = view.getByLabel('Message Orchestrator', { exact: true })
    // The shield sits on Send with no number while nothing is masked.
    await expect(view.getByTestId('masking-shield')).toBeVisible()
    await expect(view.getByTestId('masking-count')).toHaveCount(0)
    // The Project never chose: it goes by «Secrets» (ticket 09), and the menu says what Masking does not cover.
    await view.getByTestId('masking-shield').click()
    const levelMenu = window.getByTestId('masking-menu')
    await expect(levelMenu.getByTestId('masking-level')).toHaveText('Secrets')
    await expect(levelMenu.getByTestId('masking-scope')).toHaveText('As the Project settings say')
    await expect(levelMenu.getByTestId('masking-limits')).toContainText('Masking does not cover what the agent reads itself')
    await window.keyboard.press('Escape')
    await expect(levelMenu).toHaveCount(0)

    await paste(window, LOG)
    await expect(field).toHaveValue(/‹API_KEY_1›/u)
    await expect(field).not.toHaveValue(new RegExp(KEY, 'u'))
    await expect(view.getByTestId('masking-count')).toHaveText('1')

    await view.getByTestId('masking-shield').click()
    const menu = window.getByTestId('masking-menu')
    await menu.getByRole('checkbox', { name: 'Preview for the model' }).check()
    const preview = view.getByTestId('masking-preview-text')
    await expect(preview).toContainText('token ‹API_KEY_1› rejected')
    await expect(preview).not.toContainText(KEY)
    await window.keyboard.press('Escape')

    await field.press('Enter')
    await expect.poll(() => messages().length).toBe(1)
    const [sent] = messages()
    expect(sent).toContain('token ‹API_KEY_1› rejected')
    expect(sent).not.toContain(KEY)
  } finally {
    await launched.close()
  }
})

test('a pasted dump of 300 characters or more opens the review sheet; Insert masked puts the placeholders in (worfy-prompt-privacy 07)', async () => {
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'turn', WORFY_AGENT_LOG: log } })
  try {
    const { window } = launched
    const view = await openOrchestrator(window)
    const field = view.getByLabel('Message Orchestrator', { exact: true })
    await chooseLevel(window, view, 2, 'Secrets + contacts')

    const dump = [' id | email                     | detail', '----+---------------------------+-------', `  1 | ${EMAIL} | ${KEY}`, '(1 row)', ...Array.from({ length: 8 }, (_, row) => `2026-12-01 12:00:0${row} INFO sync step ${row} done`)].join('\n')
    expect(dump.length).toBeGreaterThanOrEqual(300)
    await paste(window, dump)
    const sheet = window.getByRole('dialog', { name: 'Review the paste' })
    await expect(sheet).toBeVisible()
    await expect(field).toHaveValue('')
    await expect(sheet.getByTestId('masking-sheet-original')).toContainText(KEY)
    await expect(sheet.getByTestId('masking-sheet-model')).toContainText('‹API_KEY_1›')
    await expect(sheet.getByTestId('masking-sheet-model')).toContainText('‹EMAIL_1›')
    await expect(sheet.getByTestId('masking-sheet-model')).not.toContainText(KEY)
    await expect(sheet.getByTestId('masking-sheet-category-secrets')).toContainText('1')
    await sheet.getByRole('button', { name: 'Insert masked' }).click()
    await expect(sheet).toHaveCount(0)
    await expect(field).toHaveValue(/‹EMAIL_1› \| ‹API_KEY_1›/u)
    await expect(field).not.toHaveValue(new RegExp(KEY, 'u'))
    await expect(view.getByTestId('masking-count')).toHaveText('2')

    await field.press('Enter')
    await expect.poll(() => messages().length).toBe(1)
    const [sent] = messages()
    expect(sent).toContain('‹EMAIL_1› | ‹API_KEY_1›')
    expect(sent).not.toContain(KEY)
    expect(sent).not.toContain(EMAIL)
  } finally {
    await launched.close()
  }
})

test('Send as is opens one masked piece to the model; Mask hides a selection (worfy-prompt-privacy 06)', async () => {
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'turn', WORFY_AGENT_LOG: log } })
  try {
    const { window } = launched
    const view = await openOrchestrator(window)
    const field = view.getByLabel('Message Orchestrator', { exact: true })
    await chooseLevel(window, view, 2, 'Secrets + contacts')

    await paste(window, LOG)
    await expect(field).toHaveValue(/‹API_KEY_1›.*‹EMAIL_1›/u)
    await expect(view.getByTestId('masking-count')).toHaveText('2')

    // A click inside the key's placeholder opens its menu: Send as is.
    const text = await field.inputValue()
    const inKey = text.indexOf('‹API_KEY_1›') + 3
    await select(window, inKey, inKey, true)
    const pieceMenu = window.getByTestId('masked-piece-menu')
    await expect(pieceMenu.getByTestId('masked-piece-category')).toHaveText('Category: Secrets')
    await pieceMenu.getByTestId('masked-piece-as-is').click()
    await expect(pieceMenu.getByTestId('masked-piece-as-is')).toHaveText('Mask again')
    await window.keyboard.press('Escape')
    await expect(view.getByTestId('masking-count')).toHaveText('1')

    // A word typed after the paste, selected: Mask hides it.
    const end = (await field.inputValue()).length
    await select(window, end, end, false)
    await field.pressSequentially(' ask Nightjar')
    const typed = await field.inputValue()
    const word = typed.lastIndexOf('Nightjar')
    await select(window, word, word + 'Nightjar'.length, false)
    await view.getByTestId('masking-mask-selection').click()
    await expect(field).toHaveValue(/ask ‹SECRET_1›$/u)

    await field.press('Enter')
    await expect.poll(() => messages().length).toBe(1)
    const [sent] = messages()
    expect(sent).toContain(`token ${KEY} rejected for ‹EMAIL_1›`)
    expect(sent).toContain('ask ‹SECRET_1›')
    expect(sent).not.toContain(EMAIL)
    expect(sent).not.toContain('Nightjar')
  } finally {
    await launched.close()
  }
})
