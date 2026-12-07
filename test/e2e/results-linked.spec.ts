// Results of a Linked machine with their pictures (worfy-results ticket 13; ADR-0120, Amendment of 2026-12-06) on two
// built worfy. B lists Project beta, whose Results are a Card, a prototype of a Product Session topic and an Evidence
// screenshot of a Ticket; B's own window takes the pictures of the Card and the prototype (tickets 07 and 08). A and B
// are linked, and B gives A the level Read only. A opens beta of B and its Library:
//
// - each tile shows its picture, which comes from B over the link (worfy-image://results.<machine label of B>/…, the
//   channel `results.file`), and none shows «Preview on the other Machine»;
// - the Card's details show its picture;
// - the prototype opens in the viewer of ticket 12, its page at worfy-prototype://prototypes-<project label>.<machine
//   label of B>/…; A keeps its copy in <A's data>/linked-prototypes while the viewer is open, and none after it closes.
//
// Bonjour is off and the link server listens on loopback only (launchApp). No request leaves the machine: the Card and
// the prototype ask for nothing on the network.
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { resultFileUrl } from '../../src/shared/images'
import { chooseLevel, closeSettings, launchApp, linkThroughUi, machineIdOf, openMachinesSettings, PROJECTS_ACCESS_LABEL, showSidebarSection, type LaunchedApp } from './helpers'
import { catScript } from '../harness-node'
import { ms } from '../time-scale'

test.setTimeout(ms(240_000))

const ALPHA = 'alpha-0000013a'
const BETA = 'beta-0000013b'
const BETA_LABEL = '0000013b'
const EPIC = 'demo'
const CARD_RESULT = 'card:c1'
const PROTOTYPE_RESULT = 'prototype:look/board.html'
const SHOT_RESULT = `screenshot:${EPIC}/evidence/02-shot.png`
const VIEWER_PARTITION = 'worfy-prototype-viewer'
/** A's copies of the prototypes of a Linked machine (LINKED_PROTOTYPES_DIR of src/main/results/linked-prototypes.ts). */
const LINKED_PROTOTYPES = 'linked-prototypes'

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

const page = (title: string, colour: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>html,body{margin:0;height:100%;font:14px sans-serif}body{background:${colour}}</style></head>` +
  `<body><h1>${title}</h1><script>document.body.dataset.ready = 'yes'</script></body></html>`

/** A PNG of `width` × `height` of one colour. */
function png(width: number, height: number, rgb: readonly [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([head, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from(rgb))])
  const rows = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

function git(cwd: string, ...args: string[]): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, env })
}

/** A data folder whose projects.json lists the one Project `id` at `path`, with `nodes` on its Canvas. */
function dataFolder(dir: string, id: string, path: string, nodes: unknown[]): string {
  mkdirSync(join(dir, id), { recursive: true })
  writeFileSync(join(dir, 'projects.json'), JSON.stringify({ projects: [{ id, name: id.split('-')[0], path }], activeId: id }))
  writeFileSync(join(dir, id, 'layout.json'), JSON.stringify({ nodes, viewport: { x: 20, y: 20, zoom: 0.5 } }))
  return dir
}

/**
 * B: Project beta with Card c1, the prototype look/board.html of its Product Session folder and Ticket 02 of Epic demo
 * whose Evidence line is the screenshot 02-shot.png; the Tickets are listed by a stand-in of epic-status, and read from
 * the folder (the repository has no main branch of origin).
 */
function prepareB(scratch: string): Record<string, string> {
  const repo = join(scratch, 'beta')
  mkdirSync(join(repo, 'docs', 'product', 'look'), { recursive: true })
  writeFileSync(join(repo, 'docs', 'product', 'look', 'board.html'), page('Board', 'rgb(250,200,0)'))
  const issues = join(repo, '.scratch', EPIC, 'issues')
  const evidence = join(repo, '.scratch', EPIC, 'evidence')
  mkdirSync(issues, { recursive: true })
  mkdirSync(evidence, { recursive: true })
  writeFileSync(join(repo, '.scratch', EPIC, 'spec.md'), '# Demo\n')
  writeFileSync(join(evidence, '02-shot.png'), png(320, 200, [0, 80, 200]))
  writeFileSync(
    join(issues, '02-ticket-2.md'),
    ['# 02 — Ticket 2', '', 'Type: task', 'Status: open', 'Blocked by: —', '', '## Done when', '', '- [ ] (manual) The panel shows', '  - evidence: screenshot pass · `../evidence/02-shot.png` · mac dev · bacbbcef · scrub: 2026-11-04', '', '## Result', '', 'text', ''].join('\n'),
  )
  git(repo, 'init', '-q', '-b', 'main')

  const claudeHome = join(scratch, 'b-claude')
  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  writeFileSync(join(claudeHome, 'settings.json'), '{}\n')
  const answer = join(claudeHome, 'epic-status.json')
  writeFileSync(
    answer,
    JSON.stringify({
      ref: 'main',
      epics: [{ epic: EPIC, hasSpec: true, hasMap: false }],
      tickets: [{ epic: EPIC, num: 2, slug: 'ticket-2', title: '02 — Ticket 2', statusRaw: 'open', state: 'open', blockedRaw: '—', blockedNums: [], blockedParsed: true }],
    }),
  )
  writeFileSync(join(claudeHome, 'bin', 'epic-status'), catScript(answer))
  chmodSync(join(claudeHome, 'bin', 'epic-status'), 0o755)

  const base = { hidden: false, locked: false, pinned: false, tags: [], data: {} }
  const dataDir = dataFolder(join(scratch, 'b-data'), BETA, realpathSync.native(repo), [
    { id: 'orch', kind: 'orchestrator', x: 0, y: 0, w: 360, h: 200, ...base, locked: true },
    { id: 'c1', kind: 'card', x: 0, y: 240, w: 300, h: 220, ...base },
  ])
  const card = join(dataDir, BETA, 'cards', 'c1')
  mkdirSync(card, { recursive: true })
  writeFileSync(join(card, 'index.html'), page('Plan', 'rgb(0,160,0)'))
  mkdirSync(join(dataDir, BETA, 'card-data'), { recursive: true })
  writeFileSync(join(dataDir, BETA, 'card-data', 'c1.json'), JSON.stringify({ n: 1 }))
  const harnessHome = join(scratch, 'no-harness-home')
  return { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_HARNESS_HOME: harnessHome, HARNESS_HOME: harnessHome, WORFY_OPEN_ON: 'orchestrator', WORFY_AGENT_SCRIPT: 'session-view' }
}

/** worfy's theme set to light, so each window shows, and B takes, the pictures of the light theme. */
const lightTheme = (app: LaunchedApp): Promise<void> =>
  app.app.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = 'light'
  })

const panel = (window: Page): Locator => window.locator('.w-shell__view[data-view="session"]').getByTestId('project-panel').first()
const panelPicture = (window: Page, id: string): Locator => panel(window).locator(`[data-testid="result-tile"][data-result="${id}"] [data-testid="result-picture"] img`)
const libraryTile = (library: Locator, id: string): Locator => library.locator(`[data-testid="library-tile"][data-result="${id}"]`)

/** The address A's window shows the light file of Result `id` at, up to its query (resultFileUrl). */
function linkedAddress(machine: string, id: string): RegExp {
  const prefix = resultFileUrl(BETA, id, 'light', machine, 'key').split('?')[0]!
  return new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\?`, 'u')
}

/** Waits until `image` has loaded a picture: complete, with pixels. */
async function loaded(image: Locator): Promise<void> {
  await expect(image).toHaveJSProperty('complete', true, { timeout: ms(15_000) })
  await expect.poll(() => image.evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth), { timeout: ms(15_000) }).toBeGreaterThan(0)
}

/** Runs `code` in the viewer's page, as main can; `{ gone: true }` while there is none. */
function inPage(app: LaunchedApp, code: string): Promise<{ value?: unknown; gone?: true }> {
  return app.app.evaluate(
    async ({ webContents, session }, { code, partition }) => {
      const guest = webContents.getAllWebContents().find((each) => !each.isDestroyed() && each.session === session.fromPartition(partition))
      if (guest === undefined) return { gone: true as const }
      return { value: (await guest.executeJavaScript(code, true)) as unknown }
    },
    { code, partition: VIEWER_PARTITION },
  )
}

/** The files below A's folder of copies of the prototypes of a Linked machine. */
function copies(aData: string): string[] {
  const dir = join(aData, LINKED_PROTOTYPES)
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
}

test('A opens Project beta of B at Read only: Library shows the pictures of B, the Card\'s details its picture; the prototype opens in the viewer and leaves no copy on A', async () => {
  const scratch = realpathSync.native(await mkdtemp(join(tmpdir(), 'worfy-results-13-')))
  const alpha = join(scratch, 'alpha')
  mkdirSync(alpha, { recursive: true })
  git(alpha, 'init', '-q', '-b', 'main')
  const aData = dataFolder(join(scratch, 'a-data'), ALPHA, realpathSync.native(alpha), [])
  const bEnv = prepareB(scratch)
  let a: LaunchedApp | undefined
  let b: LaunchedApp | undefined
  try {
    // B first: its own window takes the pictures of the Card and the prototype, as the Results of its Project show.
    b = await launchApp({ env: bEnv })
    await lightTheme(b)
    await expect(panel(b.window)).toBeVisible({ timeout: ms(20_000) })
    await expect(panelPicture(b.window, CARD_RESULT)).toHaveAttribute('src', new RegExp(`^worfy-image://card-pictures-${BETA_LABEL}/c1\\.[0-9a-f]{16}\\.light\\.png$`, 'u'), { timeout: ms(30_000) })
    await expect(panelPicture(b.window, PROTOTYPE_RESULT)).toHaveAttribute('src', /\.light\.png$/u, { timeout: ms(30_000) })
    await expect(b.window.locator('webview[data-testid="card-snapshot-page"]')).toHaveCount(0, { timeout: ms(10_000) })

    a = await launchApp({ env: { WORFY_DATA_DIR: aData } })
    await lightTheme(a)
    await linkThroughUi(a.window, b.window)
    const aId = await machineIdOf(a.window)
    const bId = await machineIdOf(b.window)
    const bLabel = bId.replaceAll('-', '').toLowerCase()

    // On B: access on, and A's level Read only — the pictures and the prototype are reads.
    const settings = await openMachinesSettings(b)
    await settings.getByRole('switch', { name: PROJECTS_ACCESS_LABEL, exact: true }).click()
    await chooseLevel(b.window, settings.getByTestId(`link-machine-access-${aId}`), 'read')
    await closeSettings(b.window)

    // A opens beta of B, then its Library from the palette.
    await showSidebarSection(a.window, 'Projects')
    const betaRow = a.window.locator(`[data-testid="machine-group"][data-machine-id="${bId}"] [data-testid="project-row"][data-project-id="${BETA}"]`)
    await expect(betaRow).toBeVisible({ timeout: ms(20_000) })
    await betaRow.getByRole('button').click()
    await expect(a.window).toHaveURL(new RegExp(`[?&]machine=${bId}`))
    await a.window.keyboard.press('ControlOrMeta+k')
    await a.window.getByTestId('palette-input').fill('Library')
    await a.window.locator('[data-testid="palette-option"][data-command="library"]').click()
    const library = a.window.getByTestId('library')
    await expect(library).toBeVisible({ timeout: ms(10_000) })

    // Each tile: its picture, from B.
    for (const id of [CARD_RESULT, PROTOTYPE_RESULT, SHOT_RESULT]) {
      const image = libraryTile(library, id).locator('[data-testid="result-picture"] img')
      await expect(image, `the picture of ${id}`).toHaveAttribute('src', linkedAddress(bLabel, id), { timeout: ms(20_000) })
      await loaded(image)
    }
    await expect(library.getByTestId('result-elsewhere')).toHaveCount(0)
    // No picture is taken on A: B took them.
    await expect(a.window.locator('webview[data-testid="card-snapshot-page"]')).toHaveCount(0)

    // The Card's details: its picture.
    await libraryTile(library, CARD_RESULT).click()
    const detail = library.getByTestId('result-card-detail')
    await expect(detail).toBeVisible({ timeout: ms(10_000) })
    const detailPicture = detail.locator('[data-testid="result-picture"] img')
    await expect(detailPicture).toHaveAttribute('src', linkedAddress(bLabel, CARD_RESULT))
    await loaded(detailPicture)
    await library.getByRole('button', { name: '← Library' }).click()

    // The prototype: in the viewer of ticket 12, its page from A's copy of B's file.
    expect(copies(aData), 'no copy before the viewer opens').toEqual([])
    await libraryTile(library, PROTOTYPE_RESULT).click()
    const viewer = a.window.getByTestId('prototype-viewer')
    await expect(viewer).toBeVisible({ timeout: ms(10_000) })
    await expect(viewer.locator(`webview[data-testid="prototype-viewer-page"][src^="worfy-prototype://prototypes-${BETA_LABEL}.${bLabel}/look/board.html"]`)).toHaveCount(1, { timeout: ms(15_000) })
    await expect.poll(async () => (await inPage(a!, 'document.body?.dataset.ready ?? null').catch(() => ({ value: null }))).value ?? null, { timeout: ms(15_000) }).toBe('yes')
    expect((await inPage(a, 'document.title')).value, 'the page is B’s prototype').toBe('Board')
    expect(copies(aData), 'A keeps one copy while the viewer is open').toEqual(['board.html'])

    // Closed: the copy goes.
    await viewer.getByRole('button', { name: 'Close' }).click()
    await expect(viewer).toHaveCount(0, { timeout: ms(10_000) })
    await expect.poll(() => copies(aData), { timeout: ms(10_000), message: 'no copy of the prototype on A after the viewer closed' }).toEqual([])
    await expect(library).toBeVisible()
  } finally {
    await a?.close()
    await b?.close()
    await removeDir(scratch)
  }
})
