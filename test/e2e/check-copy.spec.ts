import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { itemTextHash } from '../../src/main/acceptance/sent-store'
import { stableMetadataPath } from '../../src/main/update/stable-copy'
import { PLUGIN_HARNESS_TEMPLATES } from '../../src/shared/projects/action-templates'
import { catScript } from '../harness-node'
import { ms } from '../time-scale'
import { startUpdateStub } from '../update-stub'
import { copyProcesses, copyWindow, followCheckCopies, startedCopies, type StartedCopy } from './check-copies'
import { inspectableBuild } from './fuses'
import { launchApp, packagedExecutable, repoRoot, type LaunchedApp } from './helpers'
import { snapshotThemes } from './snapshots'

// The Check copy (worfy-guided-acceptance ticket 06) as a person gets it: a check of a screen in the Acceptance view of one worfy
// opens a second worfy on made-up data, answers given there reach the first one, and the second one goes with everything it
// had. Two real processes; the agent of both is the stand-in, and no model is called. test/e2e/check-copies.ts says how the
// test reaches the second one.
//
// - over the built out/, on macOS and Windows: the whole way, a window closed by hand, and a first worfy that was killed;
// - over the packaged app (@packaged), as the Stable copy: beside it nothing of the first worfy has changed;
// - with WORFY_APP_RECIPES=1: each `app` recipe of this repository opens, with its pictures in
//   test-results/worfy-guided-acceptance-06-recipes. For whoever writes a recipe; every other run leaves it out. With
//   WORFY_APP_RECIPES=look (and WORFY_QUIET_WINDOWS=0) each window waits for you to go through its steps: an answer in its
//   strip opens the next one.
// Every name and text is invented.

const PROJECT = 'shop-0000000c'
const EPIC = 'shop'
const SCREENS = join(repoRoot, 'test-results', 'worfy-guided-acceptance-06-screens')
const RECIPES = join(repoRoot, 'test-results', 'worfy-guided-acceptance-06-recipes')
const PLATFORM = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux'
const WORDS = 'The last message is cut at the edge'

type Bridge = { invoke(channel: string, input?: unknown): Promise<{ ok: boolean; value?: unknown; error?: string }> }

interface Item {
  text: string
  /** Its Check recipe, without the fields every recipe has. */
  recipe: object
}

const TALK = {
  text: '(manual) The Session shows its last message whole',
  recipe: {
    title: 'The last message is whole',
    place: 'app',
    open: { view: 'session', session: 'Cart talk' },
    data: 'data/cart-talk',
    look: [{ do: 'Look at the last message', see: 'No word of it is cut' }, { do: 'Look at the field below', see: 'It is empty' }],
    not_real: 'The agent is a stand-in.',
  },
}
/** A second check over the made-up data of the first one. */
const AGAIN = {
  text: '(manual) The Session shows its first message whole',
  recipe: { ...TALK.recipe, title: 'The first message is whole', look: [{ do: 'Look at the first message', see: 'No word of it is cut' }] },
}
const CANVAS = {
  text: '(manual) The Canvas of a new Project is empty',
  recipe: { title: 'The Canvas is empty', place: 'app', open: { view: 'canvas' }, look: [{ do: 'Look at the Canvas', see: 'It has the Orchestrator alone' }], not_real: 'The agent is a stand-in.' },
}

let scratch: string

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-check-copy-')))
})

test.afterEach(async () => {
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

function git(cwd: string, ...args: string[]): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, encoding: 'utf8' })
}

const bridgeCall = (window: Page, channel: string, input?: unknown) =>
  window.evaluate(([name, value]) => (globalThis as unknown as { worfy: Bridge }).worfy.invoke(name as string, value), [channel, input] as const)

/** The Project with one Ticket that has these items, and the folders of a worfy over it. `data`: folders of made-up data, by their name in `checks/data`. */
function makeShop(items: readonly Item[], data: Readonly<Record<string, string>> = {}): { dataDir: string; claudeHome: string; projectDataDir: string; log: string; env: Record<string, string> } {
  const repo = join(scratch, 'shop')
  const epic = join(repo, '.scratch', EPIC)
  for (const folder of ['issues', 'checks']) mkdirSync(join(epic, folder), { recursive: true })
  const lines = items.flatMap(({ text }, at) => [`- [ ] ${text}`, `  - check: ../checks/03-${at + 1}.json`])
  writeFileSync(join(epic, 'spec.md'), '# Shop\n')
  writeFileSync(join(epic, 'issues', '03-screens.md'), ['# 03 - Screens', '', 'Type: task', 'Status: done', '', '## Done when', '', ...lines, ''].join('\n'))
  for (const [at, { text, recipe }] of items.entries()) writeFileSync(join(epic, 'checks', `03-${at + 1}.json`), JSON.stringify({ version: 1, ...recipe, item: itemTextHash(text), written_for: 'abcdef1' }))
  for (const [name, from] of Object.entries(data)) cpSync(from, join(epic, 'checks', 'data', name), { recursive: true })
  writeFileSync(join(repo, '.gitignore'), '.claude/\n')
  git(repo, 'init', '-q')
  git(repo, 'remote', 'add', 'origin', 'https://github.com/example/shop.git')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')

  const claudeHome = join(scratch, 'claude-home')
  mkdirSync(claudeHome)
  writeFileSync(join(claudeHome, 'settings.json'), '{}\n')
  // The plugin Harness, as src/main/harness/locate.ts knows it: with the old one, in the Claude home, the template "Record owner
  // check" is empty and no answer can be sent.
  const harnessHome = join(scratch, 'harness-home')
  const plugin = join(harnessHome, 'plugin')
  for (const folder of ['bin', '.claude-plugin']) mkdirSync(join(plugin, folder), { recursive: true })
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), `${JSON.stringify({ name: 'worfy', version: '1.0.0' })}\n`)
  const answer = join(scratch, 'epic-status.json')
  const ticket = { epic: EPIC, num: 3, slug: 'screens', title: '03 - Screens', statusRaw: 'done', state: 'done', blockedRaw: '', blockedNums: [], blockedParsed: true }
  writeFileSync(answer, JSON.stringify({ ref: 'main', epics: [{ epic: EPIC, hasSpec: true, hasMap: false }], tickets: [ticket] }))
  writeFileSync(join(plugin, 'bin', 'epic-status'), catScript(answer))
  chmodSync(join(plugin, 'bin', 'epic-status'), 0o755)
  const dataDir = join(scratch, 'data')
  const projectDataDir = join(dataDir, PROJECT)
  mkdirSync(projectDataDir, { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'shop', path: repo }], activeId: PROJECT }))
  writeFileSync(join(projectDataDir, 'layout.json'), JSON.stringify({ nodes: [], viewport: { x: 40, y: 40, zoom: 1 } }))
  const log = join(scratch, 'agent.jsonl')
  const env = {
    WORFY_DATA_DIR: dataDir,
    WORFY_CLAUDE_HOME: claudeHome,
    WORFY_HARNESS_HOME: harnessHome,
    HARNESS_HOME: harnessHome,
    WORFY_AGENT_SCRIPT: 'turn',
    WORFY_AGENT_LOG: log,
    WORFY_UPDATE_STABLE: join(scratch, 'stable', process.platform === 'win32' ? 'worfy-stable' : 'worfy-stable.app'),
  }
  return { dataDir, claudeHome, projectDataDir, log, env }
}

/** The folder of made-up data TALK names: one Session with two messages. */
function cartTalk(): Record<string, string> {
  const folder = join(scratch, 'cart-talk')
  for (const name of ['project', 'talks']) mkdirSync(join(folder, name), { recursive: true })
  writeFileSync(join(folder, 'project', 'README.md'), '# Sample shop\n')
  writeFileSync(join(folder, 'sessions.json'), JSON.stringify({ version: 1, sessions: [{ title: 'Cart talk', kind: 'session', talk: 'talks/cart.jsonl' }] }))
  const lines = [{ type: 'user', at: 0, content: 'How long is a cart kept?' }, { type: 'assistant', at: 4, content: [{ type: 'text', text: 'A cart is kept for thirty days.' }] }]
  writeFileSync(join(folder, 'talks', 'cart.jsonl'), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`)
  return { 'cart-talk': folder }
}

/** Opens the Acceptance view of a worfy that was just started, and follows the copies it starts. */
async function toAcceptance({ app, window }: LaunchedApp): Promise<void> {
  await followCheckCopies(app)
  await window.setViewportSize({ width: 1280, height: 800 })
  // What the answers are sent by: the default of the plugin Harness.
  const settings = (await bridgeCall(window, 'projects.settings.get', { id: PROJECT })).value as { actionTemplates: Record<string, string> }
  expect(settings.actionTemplates.ownerCheck).toBe(PLUGIN_HARNESS_TEMPLATES.ownerCheck)
  const moved = await bridgeCall(window, 'appSettings.set', { viewButtons: { header: ['canvas', 'session'], rail: ['pull-requests'], footer: ['pipeline', 'history', 'acceptance'] } })
  expect(moved.ok, moved.error).toBe(true)
  await window.getByTestId('acceptance-tab').click()
}

/** Starts the Sitting and opens the first check in its own window. */
async function openFirst({ app, window }: LaunchedApp, checks: number): Promise<Page> {
  const start = window.getByTestId('sitting-start')
  await expect(start).toHaveText(`Start checking, ${checks} ${checks === 1 ? 'check' : 'checks'}`, { timeout: ms(30_000) })
  await start.click()
  await expect(window.getByTestId('sitting-window')).toHaveAttribute('data-state', 'none')
  await window.getByTestId('sitting-open-window').click()
  return copyWindow(app, 0)
}

const shown = (copy: Page) => expect(copy.getByTestId('check-state')).toHaveAttribute('data-state', 'shown', { timeout: ms(45_000) })

/** Nothing of the copies is left: no process, and no folder below the data folder of the Project. */
async function gone(copies: readonly StartedCopy[], projectDataDir: string, within = 20_000): Promise<void> {
  await expect.poll(() => copyProcesses(copies, projectDataDir), { timeout: ms(within), intervals: [500], message: 'no process of a copy is left' }).toEqual([])
  const folder = join(projectDataDir, 'check-copy')
  await expect.poll(() => (existsSync(folder) ? readdirSync(folder) : []), { timeout: ms(20_000), message: 'no folder of a copy is left' }).toEqual([])
}

/** The copy as it stands, at both widths in both themes. */
async function shoot(window: Page, state: string, folder = SCREENS): Promise<void> {
  mkdirSync(folder, { recursive: true })
  for (const width of [1280, 700]) {
    await window.setViewportSize({ width, height: 800 })
    const shots = await snapshotThemes(window, `check-copy-${state}-${width}`)
    for (const scheme of ['light', 'dark'] as const) copyFileSync(shots[scheme], join(folder, `${state}-${width}-${scheme}.png`))
  }
  await window.setViewportSize({ width: 1280, height: 800 })
}

/** The messages the stand-in agent of the first worfy got. */
function messages(log: string): string[] {
  if (!existsSync(log)) return []
  return readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { kind: string; text?: string }).flatMap(({ kind, text }) => (kind === 'message' && text !== undefined ? [text] : []))
}

const viewButtons = async (copy: Page): Promise<unknown> => ((await bridgeCall(copy, 'appSettings.get')).value as { viewButtons?: unknown }).viewButtons

/** Answers the checks TALK, AGAIN and CANVAS in windows of their own, the first one with words and a picture. */
async function answerAll(launched: LaunchedApp, shop: ReturnType<typeof makeShop>, look: (copy: Page, at: string) => Promise<void>): Promise<void> {
  const { app, window } = launched
  const copy = await openFirst(launched, 3)
  await expect(copy.getByTestId('check-title')).toHaveText('The last message is whole')
  await shown(copy)
  await expect(copy.getByText('A cart is kept for thirty days.')).toBeVisible()
  await expect(window.getByTestId('sitting-window')).toHaveAttribute('data-state', 'shown')
  await expect(window.getByTestId('sitting-yes')).toHaveAttribute('aria-disabled', 'false')
  await look(copy, 'steps')

  await copy.getByTestId('check-wrong').click()
  await copy.getByTestId('check-words').fill(WORDS)
  await copy.getByRole('button', { name: 'Step 1' }).click()
  await expect(copy.getByRole('checkbox', { name: 'Attach this picture' })).toHaveAttribute('aria-checked', 'true')
  await look(copy, 'wrong')
  // "Bring it to the front" in the first window leaves what is typed in the second one.
  await window.getByTestId('sitting-open-window').click()
  await expect(copy.getByTestId('check-words')).toHaveValue(WORDS)
  expect(await startedCopies(app)).toHaveLength(1)
  // The person leaves the made-up worfy another than it was.
  const before = await viewButtons(copy)
  const changed = await bridgeCall(copy, 'appSettings.set', { viewButtons: { header: ['canvas'], rail: [], footer: ['session'] } })
  expect(changed.ok, changed.error).toBe(true)
  expect(await viewButtons(copy)).not.toEqual(before)
  await copy.getByTestId('check-save').click()

  // The answer is in the first worfy, and it has gone on: the same data, and nothing of what was done in them.
  const answered = Date.now()
  await expect(window.getByTestId('sitting-title')).toHaveText('The first message is whole', { timeout: ms(20_000) })
  const again = await copyWindow(app, 1)
  await expect(again.getByTestId('check-title')).toHaveText('The first message is whole')
  await shown(again)
  // What the person waits between two checks: the end of one window and the start of the next.
  console.log(`check copy: the next check was shown ${((Date.now() - answered) / 1000).toFixed(1)} s after the answer`)
  await expect(again.getByText('How long is a cart kept?')).toBeVisible()
  expect(await viewButtons(again)).toEqual(before)
  await again.getByTestId('check-yes').click()

  await expect(window.getByTestId('sitting-title')).toHaveText('The Canvas is empty', { timeout: ms(20_000) })
  const next = await copyWindow(app, 2)
  await expect(next.getByTestId('check-title')).toHaveText('The Canvas is empty')
  await shown(next)
  const pictures = join(shop.projectDataDir, 'acceptance-pictures')
  const [picture, ...others] = readdirSync(pictures).filter((name) => name.endsWith('.png'))
  expect(others).toEqual([])
  expect(readFileSync(join(pictures, picture!)).subarray(1, 4).toString('latin1')).toBe('PNG')
  if (process.platform !== 'win32') expect(statSync(join(pictures, picture!)).mode & 0o777).toBe(0o600)
  await look(next, 'canvas')
  await next.getByTestId('check-yes').click()

  // The end of the Sitting is the end of the window.
  const summary = window.getByTestId('sitting-summary')
  await expect(summary).toBeVisible({ timeout: ms(20_000) })
  await expect(summary).toContainText('With a picture of the check window')
  const copies = await startedCopies(app)
  expect(copies).toHaveLength(3)
  await gone(copies, shop.projectDataDir)
}

async function send({ window }: LaunchedApp, { log, projectDataDir }: ReturnType<typeof makeShop>, copy: string): Promise<void> {
  await window.getByTestId('sitting-send').click()
  await expect(window.getByTestId('sitting-summary')).toHaveAttribute('data-sent', 'true', { timeout: ms(30_000) })
  const sent = () => messages(log).filter((text) => text.startsWith('/worfy:owner-check list 3'))
  await expect.poll(() => sent().length, { timeout: ms(30_000) }).toBe(1)
  const json = JSON.parse(/^\{.*\}$/m.exec(sent()[0]!)![0]) as { decisions: { item: number; verdict: string; platform: string; copy: string; words: string; state?: { picture?: string } }[] }
  expect(json.decisions).toMatchObject([
    { item: 1, verdict: 'fail', platform: PLATFORM, copy, words: expect.stringContaining(WORDS) },
    { item: 2, verdict: 'pass', platform: PLATFORM, copy, words: expect.stringContaining('yes (prepared data: ') },
    { item: 3, verdict: 'pass', platform: PLATFORM, copy, words: expect.stringContaining('yes (prepared data: ') },
  ])
  // The picture: its name for the Ticket, its path for the agent alone.
  const name = json.decisions[0]!.state!.picture!
  expect(sent()[0]).toContain(`\nThe picture of ${EPIC} 03 item 1: ${join(projectDataDir, 'acceptance-pictures', name)}`)
  expect(JSON.stringify(json)).not.toContain('acceptance-pictures')
}

test('a check of a screen opens in a second worfy; the answers given there reach the first one, and nothing of the second is left', async () => {
  test.setTimeout(ms(240_000))
  const shop = makeShop([TALK, AGAIN, CANVAS], cartTalk())
  const launched = await launchApp({ env: shop.env })
  try {
    await toAcceptance(launched)
    await answerAll(launched, shop, shoot)
    await send(launched, shop, 'dev')
  } finally {
    await launched.close()
  }
})

test('a window closed by hand leaves the check open; a first worfy that is killed takes the second with it, and the next start removes its folder', async () => {
  test.setTimeout(ms(240_000))
  const shop = makeShop([CANVAS])
  const launched = await launchApp({ env: shop.env })
  let killed = false
  try {
    await toAcceptance(launched)
    const { app, window } = launched
    const copy = await openFirst(launched, 1)
    await shown(copy)
    // As the button of the window does; the page is gone before it can answer.
    await copy.evaluate(() => (globalThis as unknown as { close(): void }).close()).catch(() => undefined)
    await expect(window.getByTestId('sitting-window')).toHaveAttribute('data-state', 'closed', { timeout: ms(20_000) })
    await expect(window.getByTestId('sitting-open-window')).toHaveText('Open it again')
    await gone(await startedCopies(app), shop.projectDataDir)

    await window.getByTestId('sitting-open-window').click()
    await shown(await copyWindow(app, 1))
    const copies = await startedCopies(app)
    const pid = await app.evaluate(() => process.pid)
    killed = true
    process.kill(pid, 'SIGKILL')
    // Ten seconds are what the copy has to notice it and to leave.
    await expect.poll(() => copyProcesses(copies, shop.projectDataDir), { timeout: ms(10_000), intervals: [500], message: 'the copy left after its worfy' }).toEqual([])
  } finally {
    await launched.close({ windowGone: killed })
  }
  expect(readdirSync(join(shop.projectDataDir, 'check-copy'))).toHaveLength(1)
  const again = await launchApp({ env: shop.env })
  try {
    await gone([], shop.projectDataDir)
  } finally {
    await again.close()
  }
})

/** Every file below `folder` by its path and content; `skip` leaves paths out. */
function filesOf(folder: string, skip: (path: string) => boolean = () => false): Record<string, string> {
  const found = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
  const kept = found.map((file) => ({ file, path: relative(folder, file).split(sep).join('/') })).filter(({ path }) => !skip(path))
  return Object.fromEntries(kept.map(({ file, path }) => [path, createHash('sha256').update(readFileSync(file)).digest('hex')]))
}

test('beside the Stable copy the check leaves its data folder, its Claude home and the file next to it as they were', { tag: '@packaged' }, async () => {
  test.setTimeout(ms(360_000))
  const shop = makeShop([TALK, AGAIN, CANVAS], cartTalk())
  // The packaged build in the place of the Stable copy, so the first worfy is one: it looks for an Update and keeps the days it is used on.
  const stable = await inspectableBuild(join(scratch, 'stable'))
  const commit = 'c'.repeat(40)
  const beside = stableMetadataPath(process.platform, stable)
  writeFileSync(beside, `${JSON.stringify({ commit })}\n`)
  const stub = await startUpdateStub({ head: commit }, { stable })
  // A packaged build holds no scripts of the stand-in agent.
  const scripts = join(repoRoot, 'test', 'fixtures', 'agent-scripts')
  const launched = await launchApp({ executablePath: packagedExecutable(stable), env: { ...shop.env, WORFY_AGENT_SCRIPTS: scripts, WORFY_UPDATE_STABLE: stable, WORFY_UPDATE_API: stub.url } })
  try {
    await toAcceptance(launched)
    await expect(launched.window.getByTestId('sitting-start')).toBeVisible({ timeout: ms(30_000) })
    // What worfy itself keeps, in its data folder and in that of the Project. Out of the comparison: the answers and the pictures,
    // which are what a check is for, the logs, and what Chromium keeps in folders of its own.
    const own = () => filesOf(shop.dataDir, (path) => !/^(?:shop-0000000c\/)?[^/]+\.jsonl?$/.test(path) || /(?:^|\/)acceptance-|log/.test(path))
    const before = { data: own(), claude: filesOf(shop.claudeHome), beside: filesOf(dirname(beside), (path) => path.includes('/')) }
    expect(Object.keys(before.data)).toContain('projects.json')
    expect(Object.keys(before.beside)).toHaveLength(1)
    await answerAll(launched, shop, () => Promise.resolve())
    expect({ data: own(), claude: filesOf(shop.claudeHome), beside: filesOf(dirname(beside), (path) => path.includes('/')) }).toEqual(before)
    await send(launched, shop, 'stable')
  } finally {
    await launched.close()
    await stub.close()
  }
})

interface AppRecipe {
  name: string
  data: string | null
  recipe: { title: string; place?: string; data?: string }
}

/** The `app` recipes of this repository. */
function appRecipes(): AppRecipe[] {
  const root = join(repoRoot, '.scratch')
  return readdirSync(root).flatMap((epic) => {
    const checks = join(root, epic, 'checks')
    if (!existsSync(checks)) return []
    return readdirSync(checks).filter((name) => name.endsWith('.json')).flatMap((name) => {
      const recipe = JSON.parse(readFileSync(join(checks, name), 'utf8')) as AppRecipe['recipe']
      return recipe.place === 'app' ? [{ name: `${epic}-${name.replace('.json', '')}`, data: recipe.data === undefined ? null : join(checks, recipe.data), recipe }] : []
    })
  })
}

test('each `app` recipe of this repository opens', async () => {
  const byHand = process.env.WORFY_APP_RECIPES === 'look'
  test.skip(process.env.WORFY_APP_RECIPES !== '1' && !byHand, 'for whoever writes a recipe: WORFY_APP_RECIPES=1')
  const recipes = appRecipes()
  const lookMs = 15 * 60_000
  test.setTimeout(ms(60_000 + (byHand ? lookMs : 60_000) * recipes.length))
  // The data under the name of its recipe, as two Epics may have one name; a recipe that names none gets a file nobody looks at.
  const none = join(scratch, 'no-data')
  mkdirSync(join(none, 'project'), { recursive: true })
  writeFileSync(join(none, 'project', 'README.md'), '# Sample\n')
  const items = recipes.map(({ name, recipe }) => ({ text: `(manual) ${name}`, recipe: { ...recipe, data: `data/${name}` } }))
  const shop = makeShop(items, Object.fromEntries(recipes.map(({ name, data }) => [name, data ?? none])))
  const launched = await launchApp({ env: shop.env })
  try {
    await toAcceptance(launched)
    let copy = await openFirst(launched, recipes.length)
    for (let at = 0; at < recipes.length; at += 1) {
      if (at > 0) copy = await copyWindow(launched.app, at)
      const title = await copy.getByTestId('check-title').textContent()
      const { name } = recipes.find(({ recipe }) => recipe.title === title)!
      await shown(copy)
      await shoot(copy, name, RECIPES)
      // Each check has a window of its own, so an answer ends this one.
      if (byHand) await copy.waitForEvent('close', { timeout: lookMs })
      else await copy.getByTestId('check-skip').click()
    }
    await expect(launched.window.getByTestId('sitting-summary')).toBeVisible({ timeout: ms(20_000) })
    await gone(await startedCopies(launched.app), shop.projectDataDir)
  } finally {
    await launched.close()
  }
})
