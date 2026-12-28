import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { buildVersionTooltip, numberedVersion } from '../../src/shared/version-number'
import { putElectron } from '../fixtures/update/electron.mjs'
import { startUpdateStub, type UpdateStub } from '../update-stub'
import { launchApp, smallestWindow, type LaunchedApp } from './helpers'
import { E2E_SHELL } from './launch-env'

// worfy-update ticket 06: the version chip in the built app — in the footer since worfy-layout ticket 03, its
// Update actions on the first row of its popover — and its "What's new"
// (ticket 10): the PR titles main reads from the stub's comparison. Update is on through
// WORFY_UPDATE=1; GitHub is the local stub of test/update-stub.ts, the repository a bare one in a
// temporary folder, the Stable copy a folder there too (WORFY_UPDATE_STABLE, refused by the stub
// outside the temporary folder). The build of ticket 03 runs in worfy's own clone with a stand-in
// pnpm whose `install --frozen-lockfile` does nothing, and a build in place of `pnpm package` that
// waits for a file of the test, so "Building…" is seen before "Restart now". Both are written by the
// spec into its temporary folder, as test/fixtures/update/ does for the contract tests. The
// repository commits a node_modules/electron as a finished download leaves it, which the build checks
// before `pnpm package` (ticket 15). Nothing is restarted: the press would quit worfy.
//
// Ticket 16: the press changes the chip at once ("Starting update…"), then the chip names each step
// in turn, without a hover; the stand-in pnpm holds `install` until a file of the test, so "2/3
// Installing dependencies" is seen as well as "3/3 Building app". The text of the chip is read for
// its contrast in both themes.
//
// The PATH of the build is the login shell's (src/main/agent/env.ts): the spec's own SHELL is the e2e
// shell of launch-env.ts with the stand-in pnpm first on its PATH. Windows has no login shell, so the
// spec runs off Windows only.

test.skip(process.platform === 'win32', 'the stand-in pnpm reaches the build through the login shell PATH, which Windows does not have (the registry stands in there)')

type Bridge = { invoke: (channel: string, input?: unknown) => Promise<{ ok: boolean; value?: unknown; error?: string }> }

const VERSION = '0.9.0'

let root: string
let stub: UpdateStub | undefined
let launched: LaunchedApp | undefined

/** Electron helper processes may still hold files in a folder for a moment after the app exits. */
const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

/** git with an identity of its own, in `cwd`. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' }).trim()
}

/** The build in place of `pnpm package`: waits for `release`, then leaves the app as build-ok.mjs does. */
function gatedBuild(release: string): string {
  const file = join(root, 'build-gated.mjs')
  writeFileSync(
    file,
    `import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const release = ${JSON.stringify(release)}
// Never left running: a test that does not release it ends it after two minutes.
const deadline = Date.now() + 120000
while (!existsSync(release)) {
  if (Date.now() > deadline) {
    process.stderr.write('gated build: never released\\n')
    process.exit(1)
  }
  await new Promise((done) => setTimeout(done, 50))
}
const app = join('dist', 'mac-arm64', 'worfy.app')
mkdirSync(app, { recursive: true })
writeFileSync(join(app, 'marker.txt'), readFileSync('marker.txt', 'utf8'))
process.stdout.write('gated build done\\n')
`,
  )
  return file
}

/**
 * The contrast of the chip's text against what is painted behind it (WCAG 2 relative luminance).
 * The e2e typecheck has no DOM library: the page's objects are typed by hand.
 */
function textContrast(chip: Locator): Promise<number> {
  return chip.evaluate((element) => {
    interface El {
      parentElement: El | null
    }
    const view = (element as unknown as { ownerDocument: { defaultView: { getComputedStyle(element: unknown): { color: string; backgroundColor: string } } } }).ownerDocument.defaultView
    const parse = (color: string): number[] => {
      const parts = /^rgba?\(([^)]+)\)$/u.exec(color)?.[1]?.split(/[\s,/]+/u).filter((part) => part !== '').map(Number) ?? []
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1]
    }
    const luminance = (rgb: number[]): number => {
      const channel = (value: number): number => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)
      return 0.2126 * channel(rgb[0] ?? 0) + 0.7152 * channel(rgb[1] ?? 0) + 0.0722 * channel(rgb[2] ?? 0)
    }
    let background = [255, 255, 255, 1]
    for (let at: El | null = element as unknown as El; at !== null; at = at.parentElement) {
      const color = parse(view.getComputedStyle(at).backgroundColor)
      if (color[3] === 1) {
        background = color
        break
      }
    }
    const text = parse(view.getComputedStyle(element).color)
    // A text colour with alpha is drawn over the background.
    const alpha = text[3] ?? 1
    const drawn = [0, 1, 2].map((at) => (text[at] ?? 0) * alpha + (background[at] ?? 0) * (1 - alpha))
    const [light, dark] = [luminance(drawn), luminance(background)].sort((a, b) => b - a)
    return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05)
  })
}

const bridgeCall = (window: Page, channel: string, input?: unknown) =>
  window.evaluate(([name, value]) => (globalThis as unknown as { worfy: Bridge }).worfy.invoke(name as string, value), [channel, input] as const)

/** The toolbar, with the chip's menu or "What's new" under it when one is open, in both themes; kept with the test's output. */
async function snapshots(window: Page, toolbar: Locator, name: string): Promise<void> {
  const menu = window.getByRole('dialog', { name: 'worfy version' })
  const whatsNew = window.getByTestId('whats-new')
  for (const scheme of ['light', 'dark'] as const) {
    await window.emulateMedia({ colorScheme: scheme })
    const boxes = [(await toolbar.boundingBox())!]
    if (await menu.isVisible()) boxes.push((await menu.boundingBox())!)
    if (await whatsNew.isVisible()) boxes.push((await whatsNew.boundingBox())!)
    const x = Math.min(...boxes.map((box) => box.x))
    const y = Math.min(...boxes.map((box) => box.y))
    const clip = { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y }
    await window.screenshot({ path: test.info().outputPath(`${name}-${scheme}.png`), clip })
  }
  await window.emulateMedia({ colorScheme: null })
}

test.beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'worfy-update-toolbar-'))
})

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
  await stub?.close()
  stub = undefined
  await removeDir(root)
})

test('an Available update puts a dot on the version chip; "Update worfy" builds it, "Building…", then "Restart now"', async () => {
  // GitHub's worfy: a bare repository whose main is one commit ahead of the copy that runs.
  const origin = join(root, 'origin.git')
  const work = join(root, 'work')
  mkdirSync(work)
  git(root, 'init', '-q', '--bare', origin)
  git(work, 'init', '-q')
  git(work, 'remote', 'add', 'origin', origin)
  writeFileSync(join(work, 'package.json'), `{ "name": "fixture", "version": "${VERSION}" }\n`)
  // The Electron the build checks before `pnpm package` (ticket 15); -f: a global excludes file of the
  // machine may ignore node_modules.
  putElectron(work)
  git(work, 'add', '-f', 'node_modules')
  const commit = (marker: string): string => {
    writeFileSync(join(work, 'marker.txt'), `${marker}\n`)
    git(work, 'add', '-A')
    git(work, 'commit', '-qm', `commit ${marker}`)
    git(work, 'push', '-q', 'origin', 'HEAD:refs/heads/main')
    return git(work, 'rev-parse', 'HEAD')
  }
  const running = commit('A')
  const head = commit('B')

  // The Stable copy of the test and the file next to it that names the commit it runs.
  const stable = join(root, 'Applications', 'worfy-stable.app')
  mkdirSync(stable, { recursive: true })
  writeFileSync(join(root, 'Applications', 'worfy-stable.json'), JSON.stringify({ commit: running }))
  // The comparison's commits, oldest first as GitHub lists them: two squash merges and a push without a PR.
  const commits = [
    { sha: running, message: 'feat(update): sticky Update toasts (worfy-update 07) (#1124)\n\nThe body.' },
    { sha: running, message: 'chore: a push to main without a PR' },
    { sha: head, message: 'feat(update): "What\'s new" after an Update <b>not bold</b> (worfy-update 10) (#1130)' },
  ]
  stub = await startUpdateStub({ head, version: VERSION, compare: { status: 'ahead', files: ['src/main/index.ts'], commits } }, { stable })

  // The login shell of the app: the e2e shell, with the stand-in pnpm first on its PATH.
  const bin = join(root, 'bin')
  mkdirSync(bin)
  // `install` waits for the test's file (two minutes at most), so the step is seen.
  const installRelease = join(root, 'install-release')
  writeFileSync(
    join(bin, 'pnpm'),
    `#!/bin/sh\nif [ "$1 $2" = "install --frozen-lockfile" ]; then\n  n=0\n  while [ ! -e '${installRelease}' ] && [ $n -lt 2400 ]; do sleep 0.05; n=$((n + 1)); done\n  exit 0\nfi\necho "pnpm stand-in: unsupported: $*" >&2\nexit 2\n`,
  )
  chmodSync(join(bin, 'pnpm'), 0o755)
  const shell = join(root, 'shell', 'sh')
  mkdirSync(join(root, 'shell'))
  symlinkSync(E2E_SHELL, shell)
  writeFileSync(`${shell}.path`, `${bin}${delimiter}${process.env.PATH ?? ''}`)
  const release = join(root, 'release')

  launched = await launchApp({
    env: {
      SHELL: shell,
      WORFY_UPDATE: '1',
      WORFY_UPDATE_API: stub.url,
      WORFY_UPDATE_STABLE: stable,
      WORFY_UPDATE_REPO: origin,
      WORFY_UPDATE_BUILD: gatedBuild(release),
    },
  })
  const { window } = launched
  const toolbar = window.locator('.w-toolbar')
  const footer = window.getByTestId('footer')
  const chip = footer.getByTestId('app-version')
  const update = `${VERSION}+${head.slice(0, 7)}`
  // worfy-update ticket 14: while the line shows a build number, the tooltip's second line is this
  // copy's build version with its commit; a build without one (CI's shallow clone) has none.
  const app = (await bridgeCall(window, 'app.version')) as { ok: true; value: { version: string; number?: number } }
  const built = buildVersionTooltip(app.value.version, app.value.number)
  const withBuild = (text: string): string => (built === undefined ? text : `${text}\n${built}`)
  // The chip's tooltip: its name, then the Update's line, then the build version. The Harness of launchApp's sandbox
  // is not installed, so the red dot and its reason come first in the name (shell/footer/version-dot.ts).
  const name = `worfy v${numberedVersion(app.value.version, app.value.number)} — Harness needs Install`
  const titled = (line: string): string => withBuild(`${name}\n${line}`)
  const popover = window.getByRole('dialog', { name: 'worfy version' })
  const actions = popover.getByTestId('version-app-line').getByRole('button')

  // No Update yet: the version alone.
  await expect(chip).toBeVisible()
  await expect(chip).toHaveText(/^v/u)
  await expect(chip).toHaveAttribute('data-dot', 'red')
  // The footer's own height is fixed (shell.css): what could grow is the chip.
  const heights = async (): Promise<{ footer: number; chip: number }> => ({ footer: (await footer.boundingBox())!.height, chip: (await chip.boundingBox())!.height })
  const before = await heights()
  await snapshots(window, footer, 'update-none')

  // Built only when asked: "Update automatically" off, then the check the app would run on its schedule.
  expect((await bridgeCall(window, 'appSettings.set', { autoUpdate: false })).ok).toBe(true)
  expect((await bridgeCall(window, 'update.check')).ok).toBe(true)

  // The tooltip, and the footer and the chip as high as before; the dot stays the red one of the Harness.
  await expect(chip).toHaveAttribute('data-update', 'available')
  await expect(chip.locator('.w-version-dot')).toBeVisible()
  await expect(chip).toHaveAttribute('title', titled(`worfy ${update} is available`))
  expect(await heights()).toEqual(before)
  await snapshots(window, footer, 'update-available')

  // The popover's app row: "Update worfy" and "What's new"; Esc closes it and the dot stays.
  await chip.click()
  await expect(actions).toHaveText(['Update worfy', "What's new"])
  await snapshots(window, footer, 'update-available-menu')
  await window.keyboard.press('Escape')
  await expect(popover).toBeHidden()
  await expect(chip.locator('.w-version-dot')).toBeVisible()

  // "What's new": the PRs of the comparison, newest first, the push without a PR left out; the title is text.
  await chip.click()
  await popover.getByRole('button', { name: "What's new" }).click()
  await expect(popover).toBeHidden()
  const whatsNew = window.getByRole('dialog', { name: `What's new in worfy ${update}` })
  await expect(whatsNew.getByRole('heading')).toHaveText(`What's new in worfy ${update}`)
  await expect(whatsNew.getByRole('listitem')).toHaveText([
    'feat(update): "What\'s new" after an Update <b>not bold</b> (worfy-update 10) #1130',
    'feat(update): sticky Update toasts (worfy-update 07) #1124',
  ])
  await expect(whatsNew.getByRole('link', { name: '#1130' })).toHaveAttribute('href', 'https://github.com/IDSAD-XL/worfy/pull/1130')
  await expect(whatsNew.locator('b')).toHaveCount(0)
  await expect(whatsNew.getByRole('button', { name: 'Update worfy' })).toBeVisible()
  await snapshots(window, footer, 'update-whats-new')
  await window.keyboard.press('Escape')
  await expect(whatsNew).toBeHidden()
  // It lies over the toasts and so over the Command palette: ⌘K closes it rather than open the palette under it.
  await chip.click()
  await popover.getByRole('button', { name: "What's new" }).click()
  await expect(whatsNew).toBeVisible()
  await window.keyboard.press('ControlOrMeta+k')
  const palette = window.getByTestId('command-palette')
  await expect(palette).toBeVisible()
  await expect(whatsNew).toBeHidden()
  await window.keyboard.press('Escape')
  await expect(palette).toBeHidden()
  // One comparison for the check and one for "What's new"; no request per PR.
  expect(stub.requests.filter((request) => /\/pulls?\//u.test(request.path))).toEqual([])

  // "Update worfy": every text the chip shows from the press on is kept, in order.
  await chip.evaluate((element) => {
    const node = element as unknown as { textContent: string | null }
    const seen: string[] = [node.textContent ?? '']
    ;(globalThis as { chipTexts?: string[] }).chipTexts = seen
    const Observer = (globalThis as unknown as { MutationObserver: new (callback: () => void) => { observe(target: unknown, options: unknown): void } }).MutationObserver
    new Observer(() => {
      const text = node.textContent ?? ''
      if (seen.at(-1) !== text) seen.push(text)
    }).observe(element, { childList: true, subtree: true, characterData: true })
  })
  const chipTexts = (): Promise<string[]> => window.evaluate(() => (globalThis as { chipTexts?: string[] }).chipTexts ?? [])
  await chip.click()
  await popover.getByRole('button', { name: 'Update worfy' }).click()
  // The press closes the popover, as it closed the chip's menu.
  await expect(popover).toBeHidden()
  // At once: the version gives way to the spinner and the words, before main has answered.
  await expect(chip).not.toHaveText(/^v/u)
  await expect(chip.locator('.w-update-spinner')).toBeVisible()
  // The build holds at `pnpm install`: the step is on the chip itself, the time in its tooltip.
  await expect(chip).toHaveText('Updating · 2/3 Installing dependencies')
  await expect(chip).toHaveAttribute('data-update', 'building')
  // The whole step is the first line of the tooltip after the chip's name: on the chip it may end with an ellipsis (worfy-polish ticket 48).
  await expect(chip).toHaveAttribute('title', new RegExp(`^[^\\n]+\\nUpdating · 2/3 Installing dependencies\\nBuilding worfy ${update.replace(/[.+]/gu, '\\$&')}… \\d+:\\d\\d`, 'u'))
  expect(
    await chip.locator('.w-footer__chip-step').evaluate((element) => {
      const node = element as unknown as { scrollWidth: number; clientWidth: number }
      return node.scrollWidth > node.clientWidth
    }),
    'the step is cut',
  ).toBe(true)
  for (const scheme of ['light', 'dark'] as const) {
    await window.emulateMedia({ colorScheme: scheme })
    expect(await textContrast(chip), `the chip's text in the ${scheme} theme`).toBeGreaterThanOrEqual(4.5)
  }
  await window.emulateMedia({ colorScheme: null })
  // worfy-polish ticket 48: in the smallest window with the sidebar open, the build does not widen the
  // toolbar past the window, and the chip shows the version alone (worfy-layout ticket 03). The size comes back after.
  const size = await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getSize())
  await expect(window.getByRole('navigation', { name: 'Sidebar' })).toBeVisible()
  await smallestWindow(launched)
  const widths = await toolbar.evaluate((element) => {
    const node = element as unknown as { scrollWidth: number; clientWidth: number; getBoundingClientRect(): { right: number }; ownerDocument: { defaultView: { innerWidth: number } } }
    return { scrollWidth: node.scrollWidth, clientWidth: node.clientWidth, right: node.getBoundingClientRect().right, window: node.ownerDocument.defaultView.innerWidth }
  })
  expect(widths.scrollWidth, 'the toolbar draws no wider than it is').toBeLessThanOrEqual(widths.clientWidth)
  expect(widths.right, 'the toolbar ends inside the window').toBeLessThanOrEqual(widths.window)
  await expect(chip).toHaveAttribute('data-update', 'building')
  await expect(chip.locator('.w-footer__chip-step')).toBeHidden()
  await expect(chip.locator('.w-footer__chip-narrow')).toBeVisible()
  const chipRight = await chip.evaluate((element) => (element as unknown as { getBoundingClientRect(): { right: number } }).getBoundingClientRect().right)
  expect(chipRight, 'the chip ends inside the window').toBeLessThanOrEqual(widths.window)
  await snapshots(window, footer, 'update-building-smallest')
  await launched.app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0]?.setSize(width ?? 1280, height ?? 800), size)
  await snapshots(window, footer, 'update-building-install')
  // Reduced motion: the spinner stands still.
  await window.emulateMedia({ reducedMotion: 'reduce' })
  expect(await chip.locator('.w-update-spinner').evaluate((element) => (element as unknown as { ownerDocument: { defaultView: { getComputedStyle(element: unknown): { animationName: string } } } }).ownerDocument.defaultView.getComputedStyle(element).animationName)).toBe('none')
  await window.emulateMedia({ reducedMotion: null })
  writeFileSync(installRelease, '')
  await expect(chip).toHaveText('Updating · 3/3 Building app')
  // The version line before the press, then each state in turn: none skipped, none out of order.
  const texts = await chipTexts()
  expect(texts[0]).toMatch(/^v/u)
  expect(texts.slice(1)).toEqual([
    'Starting update…',
    'Updating · 1/3 Fetching source',
    'Updating · 2/3 Installing dependencies',
    'Updating · 3/3 Building app',
  ])
  await chip.click()
  const building = popover.getByRole('button', { name: `Building worfy ${update}…` })
  await expect(building).toHaveAttribute('aria-disabled', 'true')
  await snapshots(window, footer, 'update-building-menu')
  await window.keyboard.press('Escape')
  await expect(popover).toBeHidden()
  await snapshots(window, footer, 'update-building')

  // Built: nothing works in this app, so "Restart now"; the chip shows the version again.
  writeFileSync(release, '')
  await expect(chip).toHaveAttribute('data-update', 'ready')
  await expect(chip).toHaveText(/^v/u)
  await expect(chip).toHaveAttribute('title', titled(`worfy ${update} is ready — restart to update`))
  await snapshots(window, footer, 'update-ready')
  await chip.click()
  await expect(actions).toHaveText(['Restart now', "What's new"])
  await snapshots(window, footer, 'update-ready-menu')
  await window.keyboard.press('Escape')
  await expect(popover).toBeHidden()
  expect(await heights()).toEqual(before)

  // worfy-continuity ticket 08: while something works (main's snapshot with `idle: false`, sent as its
  // `update.changed` would send it: no Session works in this app) "Restart now" stands next to "Restart when idle".
  const state = await bridgeCall(window, 'update.state')
  expect(state.ok).toBe(true)
  await launched.app.evaluate(({ BrowserWindow }, payload) => {
    for (const each of BrowserWindow.getAllWindows()) each.webContents.send('worfy:update.changed', payload)
  }, { ...(state.value as Record<string, unknown>), idle: false })
  await chip.click()
  await expect(actions).toHaveText(['Restart when idle', 'Restart now', "What's new"])
  await snapshots(window, footer, 'update-ready-busy-menu')
  await window.keyboard.press('Escape')
  await expect(popover).toBeHidden()
})
