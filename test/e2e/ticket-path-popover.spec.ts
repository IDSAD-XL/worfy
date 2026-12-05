import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { canvasReady, innerSize, launchApp, parkPointer, type LaunchedApp } from './helpers'
import { catScript, profileJsonScript } from '../harness-node'
import { ms } from '../time-scale'

// The popover «path» of a Ticket in the built app (worfy-ticket-path ticket 05, Seam 4 of the spec), as the e2e of the
// popover «N sessions» (test/e2e/layers-popover.spec.ts): the Stepper's `↺` on a Card opens it, a popover of the kit in
// the Node. It stands over the Nodes next to it and inside the window, the focus goes in, its Stages are text, and Esc
// closes it and gives the focus back to the flag. It opens from the keyboard too.
//
// The Project is a temporary git repository with three Tickets in work of Epic `demo`; a stand-in `bin/profile` gives
// its Pipeline, `gh` is test/fixtures/gh/gh over a prs.json where the PR of Ticket 02 has a failed review: Ticket 02 is
// in rework, so its Card has the flag. main's reader builds the path from the history of the Status: line in git and
// from what the stand-in gh answers. Nothing reaches GitHub.

const PROJECT = 'path-00000005'
const WINDOW = { width: 1400, height: 900 }

const PIPELINE = [{ kind: 'queued' }, { kind: 'implementing' }, { kind: 'ci' }, { kind: 'agent-review' }, { kind: 'gate-merge' }, { kind: 'done' }]

let scratch: string
let launched: LaunchedApp | undefined

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

/** git for the fixture, without GIT_* variables of a surrounding hook. */
function git(cwd: string, ...args: string[]): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env })
}

const nn = (num: number): string => String(num).padStart(2, '0')

function ticketFile(num: number): string {
  return [`# ${nn(num)} — Ticket ${num}`, '', 'Type: task', 'Status: claimed 2026-10-17T09:00Z', 'Blocked by: —', '', '## Что делаем', '', 'text', ''].join('\n')
}

const ticketJson = (num: number) => ({ epic: 'demo', num, slug: `ticket-${num}`, title: `${nn(num)} — Ticket ${num}`, statusRaw: 'claimed 2026-10-17T09:00Z', state: 'work', blockedRaw: '—', blockedNums: [], blockedParsed: true })

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-ticket-path-')))
})

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
  await removeDir(scratch)
})

async function start(): Promise<LaunchedApp> {
  const dataDir = join(scratch, 'data')
  const claudeHome = join(scratch, 'claude-home')
  const ghDir = join(scratch, 'gh')
  const repo = join(scratch, 'demo')
  const issues = join(repo, '.scratch', 'demo', 'issues')
  for (const dir of [issues, join(claudeHome, 'bin'), ghDir, join(dataDir, PROJECT)]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(repo, '.scratch', 'demo', 'spec.md'), '# Demo\n')
  const nums = [2, 3, 4]
  for (const num of nums) writeFileSync(join(issues, `${nn(num)}-ticket-${num}.md`), ticketFile(num))
  writeFileSync(join(repo, '.gitignore'), '.claude/\n')
  git(repo, 'init', '-q')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')

  const answer = join(claudeHome, 'epic-status.json')
  writeFileSync(answer, JSON.stringify({ ref: 'main', epics: [{ epic: 'demo', hasSpec: true, hasMap: false }], tickets: nums.map(ticketJson) }))
  writeFileSync(join(claudeHome, 'bin', 'epic-status'), catScript(answer))
  const profile = { _resolved: { name: 'worfy', mode: 'full', workflow_folder: repo, workspace: repo, repos: [{ name: 'demo', path: repo }], pipeline: PIPELINE }, workflow: { e2e_lock: join(scratch, 'no-lock') } }
  writeFileSync(join(claudeHome, 'bin', 'profile'), profileJsonScript(JSON.stringify(profile)))
  for (const script of ['epic-status', 'profile']) chmodSync(join(claudeHome, 'bin', script), 0o755)
  // Ticket 02's PR: lint green, the review failed — rework.
  const head = '2'.repeat(40)
  const pull = { number: 42, headRefName: 'demo/02', state: 'OPEN', url: 'https://github.com/o/r/pull/42', headRefOid: head, statusCheckRollup: [{ __typename: 'CheckRun', name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' }, { __typename: 'StatusContext', context: 'review', state: 'FAILURE' }], comments: [] }
  writeFileSync(join(ghDir, 'prs.json'), JSON.stringify([pull]))
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'demo', path: repo }], activeId: PROJECT }))
  writeFileSync(join(dataDir, PROJECT, 'layout.json'), JSON.stringify({ nodes: [], viewport: { x: 40, y: 40, zoom: 1 } }))

  launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_HARNESS_HOME: join(scratch, 'no-harness-home'), GH_STUB_DIR: ghDir, GH_STUB_LOG: join(ghDir, 'calls.jsonl') } })
  await expect(launched.window.getByTestId('canvas')).toHaveAttribute('data-project-id', PROJECT)
  await canvasReady(launched, { size: WINDOW, frames: 20, timeout: ms(20_000) })
  await parkPointer(launched.window)
  return launched
}

const ticketCard = (window: Page, num: number): Locator => window.locator(`[data-testid="ticket-node"][data-epic="demo"][data-ticket="${num}"]`)

async function box(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const found = await locator.boundingBox()
  if (!found) throw new Error('the element has no box')
  return found
}

/** Whether `locator` lies wholly inside the page. */
async function insideWindow(window: Page, locator: Locator): Promise<boolean> {
  const at = await box(locator)
  const page = await innerSize(window)
  return at.x >= 0 && at.y >= 0 && at.x + at.width <= page.width && at.y + at.height <= page.height
}

/** Whether the keyboard focus is inside `locator`. */
const focusInside = (locator: Locator): Promise<boolean> => locator.evaluate((element) => element.contains(element.ownerDocument.activeElement))

/**
 * The Nodes of the Canvas, other than the one of `own`, that the popover covers in part, each with whether the
 * popover is what the window shows at the middle of that part: the popover stands over them.
 */
const coveredNodes = async (popover: Locator, own: Locator): Promise<{ id: string; onTop: boolean }[]> =>
  own.evaluate((ownCard, popup) => {
    type Rect = { left: number; right: number; top: number; bottom: number }
    type El = { getBoundingClientRect(): Rect; contains(other: unknown): boolean; getAttribute(name: string): string | null; closest(selector: string): El | null; ownerDocument: { querySelectorAll(selector: string): ArrayLike<El>; elementFromPoint(x: number, y: number): unknown } }
    const card = ownCard as unknown as El
    const pop = popup as unknown as El
    const ownNode = card.closest('.react-flow__node')
    const p = pop.getBoundingClientRect()
    const out: { id: string; onTop: boolean }[] = []
    for (const node of Array.from(card.ownerDocument.querySelectorAll('.react-flow__node'))) {
      if (node === ownNode) continue
      const r = node.getBoundingClientRect()
      const left = Math.max(p.left, r.left)
      const right = Math.min(p.right, r.right)
      const top = Math.max(p.top, r.top)
      const bottom = Math.min(p.bottom, r.bottom)
      if (right - left < 4 || bottom - top < 4) continue
      const hit = card.ownerDocument.elementFromPoint((left + right) / 2, (top + bottom) / 2)
      out.push({ id: node.getAttribute('data-id') ?? '?', onTop: hit !== null && pop.contains(hit) })
    }
    return out
  }, await popover.elementHandle())

test("a click on the Card's ↺ opens the Ticket's path in the Node, over the Nodes next to it and inside the window; Esc closes it and gives the focus back", async () => {
  const { window } = await start()
  const card = ticketCard(window, 2)
  await expect(card).toHaveAttribute('aria-label', 'Ticket 02, Implementing', { timeout: ms(20_000) })
  const flag = card.getByTestId('stepper-rework')
  await expect(flag).toBeVisible()
  await expect(flag).toHaveAttribute('aria-label', /: show the path$/u)

  await flag.click()
  const popover = window.getByRole('dialog', { name: 'Path of demo/02' })
  await expect(popover).toBeVisible()
  await expect(popover).toHaveAttribute('data-testid', 'ticket-path')
  await expect(flag).toHaveAttribute('aria-expanded', 'true')
  // The path main read: the Stages as text, the attempts under them.
  await expect(popover.getByRole('list', { name: 'Stages' })).toBeVisible({ timeout: ms(20_000) })
  await expect(popover.getByRole('list', { name: 'Stages' }).getByTestId('stage-row-stage').first()).toBeVisible()
  await expect(popover.getByRole('list', { name: 'Attempts' })).toBeVisible()
  await expect.poll(() => insideWindow(window, popover)).toBe(true)
  await expect.poll(() => focusInside(popover)).toBe(true)
  // Over the Nodes next to it: at least one other Node lies under it, and the popover is what shows there.
  await expect
    .poll(async () => {
      const covered = await coveredNodes(popover, card)
      return covered.length > 0 && covered.every((each) => each.onTop)
    })
    .toBe(true)
  // Opening it neither selected the Node nor opened focus mode.
  await expect(window.locator('.react-flow__node', { has: card })).not.toHaveClass(/\bselected\b/u)
  await expect(card).not.toHaveAttribute('data-focused', 'true')

  await window.keyboard.press('Escape')
  await expect(popover).toHaveCount(0)
  await expect(flag).toBeFocused()
})

test("the Card's ↺ opens the path from the keyboard: Enter on the focused flag", async () => {
  const { window } = await start()
  const card = ticketCard(window, 2)
  await expect(card).toHaveAttribute('aria-label', 'Ticket 02, Implementing', { timeout: ms(20_000) })
  const flag = card.getByTestId('stepper-rework')
  await flag.focus()
  await window.keyboard.press('Enter')
  const popover = window.getByRole('dialog', { name: 'Path of demo/02' })
  await expect(popover).toBeVisible()
  await expect.poll(() => focusInside(popover)).toBe(true)
  // Enter was the popover's, not React Flow's: the Node is not selected.
  await expect(window.locator('.react-flow__node', { has: card })).not.toHaveClass(/\bselected\b/u)
  await window.keyboard.press('Escape')
  await expect(popover).toHaveCount(0)
  await expect(flag).toBeFocused()
})
