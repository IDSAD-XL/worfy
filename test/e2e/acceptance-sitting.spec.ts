import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { itemTextHash } from '../../src/main/acceptance/sent-store'
import { catScript } from '../harness-node'
import { ms } from '../time-scale'
import { launchApp, repoRoot } from './helpers'
import { snapshotThemes } from './snapshots'

// A Sitting (worfy-guided-acceptance ticket 03) in the built app on the fake agent (launch-env.ts), which records every message it
// gets and never calls a model. One Project in a temporary folder with three manual items, each with its Check recipe: a
// section of the spec, two pictures, and the Epic as a whole.
// - the strip offers three checks; Start checking opens the section, the pictures and the Epic one after another;
// - Yes, "Something is wrong" with words, Finish later, Continue, Skip; until Send no message has gone;
// - the summary sends the two answers, each as one "Record owner check", and the words are gone from the disk;
// - screenshots of each state at 1280 and 700 px in both themes (test-results/worfy-guided-acceptance-03-screens), to compare
//   with .scratch/worfy-guided-acceptance/prototype/index.html.
// The second test (ticket 05): a decision, the Epic as a whole, a check worfy cannot open and two without a recipe stand each
// where they belong, and "Prepare older checks" asks the Orchestrator for the two from the keyboard; its screenshots are in
// test-results/worfy-guided-acceptance-05-screens.
// Every name and text is invented.

const PROJECT = 'shop-0000000b'
const EPIC = 'shop'
const PICTURE = join(repoRoot, 'test', 'fixtures', 'evidence-clip', 'clip.sheet.png')
const SCREENS = join(repoRoot, 'test-results', 'worfy-guided-acceptance-03-screens')
const PREPARE_SCREENS = join(repoRoot, 'test-results', 'worfy-guided-acceptance-05-screens')
const TEMPLATE = '/owner-check {epic} {NN} {item} {verdict} {platform} {copy} {sha}'
const PLATFORM = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux'
const WORDS = 'A guest needs 7 days'

type Bridge = { invoke(channel: string, input?: unknown): Promise<{ ok: boolean; value?: unknown; error?: string }> }

let scratch: string

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-sitting-')))
})

test.afterEach(async () => {
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

function git(cwd: string, ...args: string[]): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, encoding: 'utf8' })
}

const nn = (num: number): string => String(num).padStart(2, '0')
interface Ticket {
  num: number
  title: string
  /** `recipe`: its Check recipe, without the fields every recipe has. */
  items: readonly { text: string; recipe?: object }[]
}
const ticketFile = ({ num, title, items }: Ticket): string =>
  [`# ${nn(num)} — ${title}`, '', 'Type: task', 'Status: done', 'Blocked by: —', '', '## Done when', '', ...items.flatMap(({ text, recipe }, at) => [`- [ ] ${text}`, ...(recipe === undefined ? [] : [`  - check: ../checks/${nn(num)}-${at + 1}.json`])]), '', '## Result', '', 'text', ''].join('\n')
const ticketJson = ({ num, title }: Ticket) => ({ epic: EPIC, num, slug: `ticket-${num}`, title: `${nn(num)} — ${title}`, statusRaw: 'done', state: 'done', blockedRaw: '—', blockedNums: [], blockedParsed: true })

/** The messages the fake agent got, in order. */
function messages(log: string): string[] {
  if (!existsSync(log)) return []
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((each) => JSON.parse(each) as { kind: string; text?: string })
    .filter((call) => call.kind === 'message')
    .map((call) => call.text ?? '')
}

const bridgeCall = (window: Page, channel: string, input?: unknown) =>
  window.evaluate(([name, value]) => (globalThis as unknown as { worfy: Bridge }).worfy.invoke(name as string, value), [channel, input] as const)

/** The buttons of the view whose words are wider than they are. */
const wordsOutside = (window: Page): Promise<(string | null)[]> =>
  window.locator('.w-acc .w-button').evaluateAll((buttons) =>
    buttons
      .filter((button) => {
        const words = button.ownerDocument.createRange()
        words.selectNodeContents(button)
        return words.getBoundingClientRect().width > button.getBoundingClientRect().width + 1
      })
      .map(({ textContent }) => textContent),
  )

/** The state on the screen at both widths in both themes, each button with its words inside it. */
async function shoot(window: Page, state: string, folder = SCREENS): Promise<void> {
  mkdirSync(folder, { recursive: true })
  for (const width of [1280, 700]) {
    await window.setViewportSize({ width, height: 800 })
    const shots = await snapshotThemes(window, `sitting-${state}-${width}`)
    expect(await wordsOutside(window), `${state} at ${width} px`).toEqual([])
    for (const scheme of ['light', 'dark'] as const) copyFileSync(shots[scheme], join(folder, `${state}-${width}-${scheme}.png`))
  }
  await window.setViewportSize({ width: 1280, height: 800 })
}

const CARTS = {
  text: '(manual) Carts are kept for 30 days',
  recipe: { title: 'Carts are kept for 30 days', place: 'text', open: { from: 'spec', section: '## Carts' }, look: [{ do: 'Read the number', see: 'You agree with it' }, { do: 'Think of a guest', see: 'The number fits a guest too' }] },
}
const WHOLE = {
  text: '(manual) The owner accepted the Epic',
  recipe: { title: 'The Epic as a whole', place: 'text', open: { from: 'epic' }, look: [{ do: 'Read the list', see: 'Every other check is accepted' }] },
}

/** The app with the Acceptance view open on one Project with these Tickets. */
async function launchShop(tickets: readonly Ticket[]) {
  const repo = join(scratch, 'shop')
  const epic = join(repo, '.scratch', EPIC)
  for (const folder of ['issues', 'evidence', 'checks']) mkdirSync(join(epic, folder), { recursive: true })
  writeFileSync(join(epic, 'spec.md'), '# Shop\n\n## Carts\n\nA cart is kept for **30 days** after the last change.\n\n## Search\n\nNot a part of this check.\n')
  for (const name of ['03-light.png', '03-dark.png']) copyFileSync(PICTURE, join(epic, 'evidence', name))
  for (const ticket of tickets) {
    writeFileSync(join(epic, 'issues', `${nn(ticket.num)}-ticket-${ticket.num}.md`), ticketFile(ticket))
    for (const [at, { text, recipe }] of ticket.items.entries()) {
      if (recipe !== undefined) writeFileSync(join(epic, 'checks', `${nn(ticket.num)}-${at + 1}.json`), JSON.stringify({ version: 1, item: itemTextHash(text), written_for: 'abcdef1', ...recipe }))
    }
  }
  writeFileSync(join(repo, '.gitignore'), '.claude/\n')
  git(repo, 'init', '-q')
  git(repo, 'remote', 'add', 'origin', 'https://github.com/example/shop.git')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')

  const claudeHome = join(scratch, 'claude-home')
  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  writeFileSync(join(claudeHome, 'settings.json'), '{}\n')
  const answer = join(claudeHome, 'epic-status.json')
  writeFileSync(answer, JSON.stringify({ ref: 'main', epics: [{ epic: EPIC, hasSpec: true, hasMap: false }], tickets: tickets.map(ticketJson) }))
  writeFileSync(join(claudeHome, 'bin', 'epic-status'), catScript(answer))
  chmodSync(join(claudeHome, 'bin', 'epic-status'), 0o755)
  const dataDir = join(scratch, 'data')
  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'shop', path: repo }], activeId: PROJECT }))
  writeFileSync(join(dataDir, PROJECT, 'layout.json'), JSON.stringify({ nodes: [], viewport: { x: 40, y: 40, zoom: 1 } }))
  const harnessHome = join(scratch, 'no-harness-home')
  const log = join(scratch, 'agent.jsonl')
  const kept = join(dataDir, PROJECT, 'acceptance-sitting.json')

  const launched = await launchApp({
    env: {
      WORFY_DATA_DIR: dataDir,
      WORFY_CLAUDE_HOME: claudeHome,
      WORFY_HARNESS_HOME: harnessHome,
      HARNESS_HOME: harnessHome,
      // Ends each turn: `orchestrator` holds its first one, and the second answer would wait in its queue.
      WORFY_AGENT_SCRIPT: 'turn',
      WORFY_AGENT_LOG: log,
      // No Stable copy on this test's Machine, whatever the machine running the test has installed.
      WORFY_UPDATE_STABLE: join(scratch, 'stable', process.platform === 'win32' ? 'worfy-stable' : 'worfy-stable.app'),
    },
  })
  try {
    const { window } = launched
    await window.setViewportSize({ width: 1280, height: 800 })
    // The Project's template "Record owner check" set: without the plugin Harness its default is empty.
    const settings = (await bridgeCall(window, 'projects.settings.get', { id: PROJECT })).value as { actionTemplates: Record<string, string> }
    const set = await bridgeCall(window, 'projects.settings.set', { id: PROJECT, settings: { ...settings, actionTemplates: { ...settings.actionTemplates, ownerCheck: TEMPLATE } } })
    expect(set.ok, set.error).toBe(true)
    const moved = await bridgeCall(window, 'appSettings.set', { viewButtons: { header: ['canvas', 'session'], rail: ['pull-requests'], footer: ['pipeline', 'history', 'acceptance'] } })
    expect(moved.ok, moved.error).toBe(true)
    await window.getByTestId('acceptance-tab').click()
  } catch (error) {
    await launched.close()
    throw error
  }
  return { launched, log, kept }
}

test('a Sitting from Start checking to Send: a decision, pictures and the Epic as a whole, one after another; nothing goes before Send', async () => {
  test.setTimeout(ms(120_000))
  const mail = {
    text: '(manual) The mail about an order reads well',
    recipe: {
      title: 'The mail about an order reads well',
      place: 'pictures',
      open: { files: [{ path: '../evidence/03-light.png', theme: 'light' }, { path: '../evidence/03-dark.png', theme: 'dark' }] },
      look: [{ do: 'Compare the two themes', see: 'Every word is easy to read' }],
      not_real: 'These are pictures of a made-up order.',
    },
  }
  const { launched, log, kept } = await launchShop([
    { num: 3, title: 'Carts and mail', items: [CARTS, mail] },
    { num: 9, title: 'The owner tries it', items: [WHOLE] },
  ])
  try {
    const { window } = launched
    const start = window.getByTestId('sitting-start')
    await expect(start).toHaveText('Start checking, 3 checks', { timeout: ms(30_000) })
    await shoot(window, 'queue')
    await start.click()

    // The decision: the section alone, and an answer with words.
    const title = window.getByTestId('sitting-title')
    const yes = window.getByTestId('sitting-yes')
    await expect(title).toHaveText('Carts are kept for 30 days')
    await expect(window.getByTestId('sitting-document')).toContainText('A cart is kept for 30 days after the last change.')
    await expect(window.getByTestId('sitting-document')).not.toContainText('Not a part of this check')
    await expect(yes).toHaveAttribute('aria-disabled', 'false')
    await shoot(window, 'decision')
    await window.getByTestId('sitting-wrong').click()
    await window.getByTestId('sitting-words').fill(WORDS)
    await window.getByRole('button', { name: 'Step 2' }).click()
    await shoot(window, 'wrong')
    await window.getByTestId('sitting-save').click()

    // The pictures: both load; Enter right after the change answers nothing.
    await expect(title).toHaveText('The mail about an order reads well')
    await expect(title).toBeFocused()
    await window.keyboard.press('Enter')
    await expect(window.getByTestId('sitting-picture')).toHaveCount(2)
    await expect(yes).toHaveAttribute('aria-disabled', 'false', { timeout: ms(10_000) })
    await expect(title).toHaveText('The mail about an order reads well')
    await shoot(window, 'pictures')

    // Finish later and Continue: the answer stays on this computer, and nothing has gone.
    await window.getByTestId('sitting-later').click()
    await expect(window.getByTestId('sitting-hero')).toContainText('You stopped at check 2 of 3')
    await shoot(window, 'paused')
    expect(readFileSync(kept, 'utf8')).toContain(WORDS)
    await window.getByTestId('sitting-continue').click()
    await expect(yes).toHaveAttribute('aria-disabled', 'false', { timeout: ms(10_000) })
    await yes.click()

    // The Epic as a whole comes last and says what is open: the check with a Yes is not, the one with "Something is wrong" is.
    // It takes no Yes then; it is skipped.
    await expect(title).toHaveText('The Epic as a whole')
    await expect(window.getByTestId('sitting-epic').getByRole('heading')).toHaveText('1 other check of this Epic is still open')
    await expect(window.getByTestId('sitting-no-yes')).toHaveText('1 other check of this Epic is still open')
    await expect(yes).toHaveAttribute('aria-disabled', 'true')
    await shoot(window, 'epic')
    await window.getByTestId('sitting-skip').click()

    const summary = window.getByTestId('sitting-summary')
    await expect(summary.getByTestId('sitting-after')).toHaveText('After you send: 1 check is closed, 1 rework Ticket is made from your words, 1 check stays in the list.')
    await shoot(window, 'summary')
    expect(messages(log).filter((text) => text.startsWith('/owner-check'))).toEqual([])
    await summary.getByTestId('sitting-send').click()
    await expect(summary).toHaveAttribute('data-sent', 'true', { timeout: ms(30_000) })

    const decisions = () => messages(log).filter((text) => text.startsWith('/owner-check'))
    await expect.poll(() => decisions().length, { timeout: ms(30_000) }).toBe(2)
    expect(decisions()[0]).toContain(`/owner-check ${EPIC} 03 1 fail ${PLATFORM} installed -`)
    expect(decisions()[0]).toContain(WORDS)
    expect(decisions()[0]).toContain('(worfy showed: spec.md, "Carts", step 2, commit ')
    expect(decisions()[1]).toContain(`/owner-check ${EPIC} 03 2 pass ${PLATFORM} installed -`)
    expect(decisions()[1]).toContain('yes (prepared data: ')
    expect(existsSync(kept), 'the words lie on the disk only until they are sent').toBe(false)
    await window.getByTestId('sitting-back').click()
    await expect(window.getByTestId('sitting-start')).toHaveText('Start checking, 1 check')
  } finally {
    await launched.close()
  }
})

test('a decision, the Epic as a whole and a check worfy cannot open stand each in its group; "Prepare older checks" asks for the rest from the keyboard', async () => {
  test.setTimeout(ms(120_000))
  const cannot = { text: '(manual) A week of use', recipe: { title: 'A week of use', cannot: 'time', why: 'It takes seven days of normal work' } }
  const looks = '(manual) The shop looks like one app'
  const label = '(manual) The label of the button reads well'
  const { launched, log } = await launchShop([
    { num: 3, title: 'Carts', items: [CARTS] },
    { num: 4, title: 'A week', items: [cannot] },
    { num: 5, title: 'The button', items: [{ text: label }] },
    { num: 9, title: 'The owner tries it', items: [{ text: looks }, WHOLE] },
  ])
  try {
    const { window } = launched
    const group = (title: string) => window.getByTestId('sitting-group').filter({ hasText: title })
    const opened = group('worfy can open these').getByTestId('sitting-row')
    await expect(opened).toHaveCount(2, { timeout: ms(30_000) })
    await expect(opened.nth(0)).toContainText('Carts are kept for 30 days')
    await expect(opened.nth(1)).toContainText('The Epic as a whole')
    const other = group('These need more than a screen').getByTestId('sitting-row')
    await expect(other).toHaveCount(1)
    await expect(other).toContainText('It takes seven days of normal work')
    await expect(window.getByTestId('prepare-bar')).toContainText('2 checks have no place worfy can open yet')
    await shoot(window, 'groups', PREPARE_SCREENS)

    // The keyboard alone from here: the check of the acceptance is ticked, the other one is not yet.
    const prepare = window.getByTestId('prepare-open')
    await prepare.focus()
    await window.keyboard.press('Enter')
    const dialog = window.getByTestId('prepare-window')
    const boxes = dialog.getByRole('checkbox')
    await expect(boxes).toHaveCount(2)
    await expect(boxes.nth(0)).toHaveAttribute('aria-checked', 'true')
    await expect(boxes.nth(1)).toHaveAttribute('aria-checked', 'false')
    await expect(window.getByTestId('prepare-cost')).toHaveText('The agent reads 1 Ticket. This spends Limits.')
    await shoot(window, 'prepare', PREPARE_SCREENS)
    for (let step = 0; step < 5 && !(await boxes.nth(1).evaluate((box) => box === box.ownerDocument.activeElement)); step += 1) await window.keyboard.press('Tab')
    await expect(boxes.nth(1)).toBeFocused()
    await window.keyboard.press('Space')
    await expect(window.getByTestId('prepare-cost')).toHaveText('The agent reads 2 Tickets. This spends Limits.')
    await window.keyboard.press('Tab')
    await expect(window.getByTestId('prepare-cancel')).toBeFocused()
    await window.keyboard.press('Tab')
    await expect(window.getByTestId('prepare-ask')).toBeFocused()
    expect(messages(log), 'nothing goes before the button').toEqual([])
    await window.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0, { timeout: ms(30_000) })
    await expect(prepare).toBeFocused()

    // One message with both, by the hash of the text and without the text.
    const asked = () => messages(log).filter((text) => text.includes('Check recipe'))
    await expect.poll(() => asked().length, { timeout: ms(30_000) }).toBe(1)
    expect(asked()[0]).toContain(`- ${EPIC} 09 item 1, hash ${itemTextHash(looks)}\n- ${EPIC} 05 item 1, hash ${itemTextHash(label)}`)
    expect(asked()[0]).not.toContain('reads well')

    // They are marked until the recipes come.
    await window.keyboard.press('Enter')
    await expect(dialog.getByTestId('prepare-item').filter({ hasText: 'Asked today' })).toHaveCount(2)
    await expect(boxes.nth(0)).toBeDisabled()
    await shoot(window, 'asked', PREPARE_SCREENS)
    await window.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  } finally {
    await launched.close()
  }
})
