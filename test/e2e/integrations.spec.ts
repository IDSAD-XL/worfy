import { randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { defaultProjectSettings } from '../../src/shared/projects/action-templates'
import { startOAuthStub } from '../fixtures/integrations/oauth-stub'
import { STUB_TOOLS, startServiceStub, type ServiceStub } from '../fixtures/integrations/service-stub'
import { launchApp } from './helpers'

// The Integrations section of Project settings (worfy-integrations ticket 08) against the built app. A stand-in of a
// service's MCP server (test/fixtures/integrations/service-stub.ts) on 127.0.0.1 knows two made-up tokens, each
// opening a dataset of its own. In the Project alpha, Add integration → Custom server on the stub's address with the
// first token: the dialog checks the sign-in and counts the tools, and the row reads signed-in with «6 tools · ~N
// tokens». A Session of alpha (the fake agent, which lists the Project's Integrations as Claude Code lists worfy's
// SDK servers) shows the Integration's row in its chip «MCP n/m». In the Project beta a second Integration on the
// same address with the second token signs in on its own: the stub answered each sign-in from its own dataset, and
// neither token is in the files worfy keeps outside its secret store. The section is shot in the light and the dark
// theme; with WORFY_EVIDENCE_DIR set, the shots are copied there.
//
// worfy-integrations ticket 09: Sign in with OAuth against the OAuth stub
// (test/fixtures/integrations/oauth-stub.ts), an Integration turned on while a Session runs reaching it on Restart, and
// a refused refresh read as «Sign-in needed» in the row and in Settings → Health, and as «Sign in to use it here» in the chip «MCP n/m».
//
// worfy-polish ticket 364: Sign in opens the person's default browser, which a stand-in plays here (browserOf): no
// browser opens. «Use a worfy window» closes the listener of the browser's sign-in and signs in in a worfy window.
//
// worfy-polish ticket 184: a sign-in window worfy destroys gets a late event of macOS, and main goes on.

const EVIDENCE_DIR = process.env.WORFY_EVIDENCE_DIR

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

const ALPHA = 'alpha-0000000a'
const BETA = 'beta-0000000b'

/** As in test/e2e/snapshots.ts: the translucent sidebar gets its opaque token while a shot is taken. */
const VIBRANCY_BACKDROP = 'html { background: var(--sidebar) !important; }'

let scratch: string
let dataDir: string
let claudeHome: string
let stub: ServiceStub
// Made-up tokens, new on every run: the stub knows them and nothing else does.
const tokens = { alpha: `stub-${randomUUID()}`, beta: `stub-${randomUUID()}` }

test.beforeEach(async () => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-integrations-')))
  dataDir = join(scratch, 'data')
  claudeHome = join(scratch, 'claude-home')
  mkdirSync(claudeHome)
  const projects = [
    { id: ALPHA, name: 'alpha', path: join(scratch, 'alpha') },
    { id: BETA, name: 'beta', path: join(scratch, 'beta') },
  ]
  for (const project of projects) {
    mkdirSync(project.path)
    mkdirSync(join(dataDir, project.id), { recursive: true })
  }
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects, activeId: ALPHA }))
  stub = await startServiceStub({ bearer: { [tokens.alpha]: 'alpha', [tokens.beta]: 'beta' } })
})

test.afterEach(async () => {
  await stub.close()
  await removeDir(scratch)
})

interface Bridge {
  invoke(channel: string, input?: unknown): Promise<{ ok: boolean; value?: { integration?: { id: string } }; error?: string }>
}

const bridgeCall = (window: Page, channel: string, input: unknown) =>
  window.evaluate(([name, value]) => (globalThis as unknown as { worfy: Bridge }).worfy.invoke(name as string, value), [channel, input] as const)

/**
 * A stand-in of the person's default browser: main's shell.openExternal only records the page, and `visit` goes through
 * it as the person does there — the service approves at once — up to the page of worfy the browser ends on.
 */
async function browserOf(app: ElectronApplication): Promise<{ pages(): Promise<string[]>; visit(page: string): Promise<{ status: number; text: string }> }> {
  await app.evaluate(({ shell }) => {
    const pages: string[] = []
    Object.assign(globalThis, { browserPages: pages })
    shell.openExternal = async (url: string) => void pages.push(url)
  })
  return {
    pages: () => app.evaluate(() => [...(globalThis as unknown as { browserPages: string[] }).browserPages]),
    visit: async (page) => {
      const answer = await fetch(page)
      return { status: answer.status, text: await answer.text() }
    },
  }
}

/** Project settings of `name`, on its Integrations tab. */
async function openIntegrations(window: Page, name: string): Promise<Locator> {
  await window.getByTestId('project-row').filter({ hasText: name }).click({ button: 'right' })
  await window.getByRole('menuitem', { name: 'Project settings…' }).click()
  const settings = window.getByRole('dialog', { name: 'Project settings' })
  await expect(settings).toBeVisible()
  await settings.getByTestId('project-settings-tab-integrations').click()
  await expect(settings.getByTestId('integrations-section')).toBeVisible()
  return settings
}

/** Add integration → Custom server on the stub's address, signed in with `token`; the result, then Done. */
async function addCustom(window: Page, settings: Locator, label: string, token: string): Promise<void> {
  await settings.getByTestId('integrations-add').click()
  const dialog = window.getByTestId('add-integration')
  await dialog.getByTestId('add-integration-catalogue').getByText('Custom server').click()
  const form = dialog.getByTestId('add-integration-form')
  await form.getByLabel('Label', { exact: true }).fill(label)
  await form.getByLabel('Address', { exact: true }).fill(stub.url)
  await form.getByRole('radio', { name: 'Token', exact: true }).check()
  await form.getByLabel('API token', { exact: true }).fill(token)
  await dialog.getByTestId('add-integration-save').click()
  // The check of the sign-in (ticket 04) and the tools the proxy listed (ticket 06).
  await expect(dialog.getByTestId('add-integration-result-status')).toHaveText(new RegExp(`^Signed in · ${STUB_TOOLS.length} tools · ~\\d+ tokens$`, 'u'))
  await dialog.getByTestId('add-integration-done').click()
  await expect(dialog).toHaveCount(0)
}

/** The section in both themes, as <test output>/integrations/<name>-<scheme>.png, copied to the evidence folder as <ticket>-<name>-<scheme>.png. */
async function shoot(window: Page, section: Locator, name: string, ticket = '08'): Promise<void> {
  const folder = join(test.info().project.outputDir, 'snapshots', 'integrations')
  mkdirSync(folder, { recursive: true })
  try {
    for (const scheme of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme: scheme })
      const path = join(folder, `${name}-${scheme}.png`)
      await section.screenshot({ path, animations: 'disabled', style: VIBRANCY_BACKDROP })
      if (EVIDENCE_DIR !== undefined) {
        mkdirSync(EVIDENCE_DIR, { recursive: true })
        copyFileSync(path, join(EVIDENCE_DIR, `${ticket}-${name}-${scheme}.png`))
      }
    }
  } finally {
    await window.emulateMedia({ colorScheme: null })
  }
}

test('Add integration signs in to a custom server, a second Project signs in to the same address as itself, and a new Session of the Project lists its Integration', async () => {
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'session-mcp' }
  const app = await launchApp({ env })
  try {
    const { window } = app
    const settings = await openIntegrations(window, 'alpha')
    await expect(settings.getByTestId('integrations-empty')).toBeVisible()
    await addCustom(window, settings, 'Builds A', tokens.alpha)

    const row = settings.getByTestId('integration-row')
    await expect(row).toHaveCount(1)
    await expect(row).toHaveAttribute('data-status', 'signed-in')
    await expect(row.getByTestId('integration-status')).toHaveText('Signed in')
    await expect(row.getByTestId('integration-cost')).toHaveText(new RegExp(`^${STUB_TOOLS.length} tools · ~\\d+ tokens$`, 'u'))
    await expect(row.getByRole('checkbox', { name: 'Enabled in this Project: Builds A' })).toBeChecked()
    // Owner's answer Q7: an Integration is not available to Autopilot until the user says so.
    await expect(row.getByRole('checkbox', { name: 'Available to Autopilot: Builds A' })).not.toBeChecked()
    await shoot(window, settings, 'integrations-section')
    await settings.getByRole('button', { name: 'Close' }).click()
    await expect(settings).toHaveCount(0)

    // beta: the Machine's Integration is offered for reuse, but this Project signs in to the same address as itself.
    const other = await openIntegrations(window, 'beta')
    await other.getByTestId('integrations-add').click()
    await expect(window.getByTestId('add-integration').getByTestId('add-integration-reuse')).toContainText('Use in this Project: Builds A')
    await window.getByTestId('add-integration').getByRole('button', { name: 'Cancel' }).click()
    await addCustom(window, other, 'Builds B', tokens.beta)
    const rowB = other.getByTestId('integration-row')
    await expect(rowB).toHaveCount(1)
    await expect(rowB).toHaveAttribute('data-status', 'signed-in')
    await expect(rowB.getByTestId('integration-status')).toHaveText('Signed in')
  } finally {
    await app.close()
  }

  // Each sign-in was answered from its own dataset, and no request reached the stub without a token it knows.
  const listed = (from = 0): string[] => stub.log.slice(from).filter((entry) => entry.method === 'tools/list').map((entry) => entry.dataset)
  expect([...new Set(listed())].sort()).toEqual(['alpha', 'beta'])
  expect(stub.log.filter((entry) => entry.dataset === 'unauthorized')).toEqual([])
  // The tokens live in the secret store only: not in the list of Integrations, not in the Projects' files.
  for (const file of [join(dataDir, 'integrations', 'integrations.json'), join(dataDir, 'projects.json')]) {
    const text = readFileSync(file, 'utf8')
    expect(text.includes(tokens.alpha) || text.includes(tokens.beta)).toBe(false)
  }

  // A new Session of alpha (an Integration turned on while a Session runs reaches it on Restart, ticket 09): the
  // Integration is a row of the chip, under its label, beside the servers of the script, and its tools came from
  // alpha's dataset only.
  const before = stub.log.length
  const again = await launchApp({ env })
  try {
    const { window } = again
    const node = window.getByTestId('orchestrator-node')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    await node.locator('.w-orchestrator__header').dblclick()
    const view = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
    await expect(view.getByTestId('session-state')).toHaveText('idle')
    await view.getByRole('textbox', { name: 'Message Orchestrator' }).fill('check the servers')
    await view.getByRole('textbox', { name: 'Message Orchestrator' }).press('Enter')
    await expect(view.getByTestId('transcript-turn-done')).toHaveCount(1)
    const chip = view.getByTestId('message-input').getByTestId('session-mcp')
    // The script's three servers (one failed) and the Integration.
    await expect(chip.getByTestId('session-mcp-count')).toHaveText('3/4')
    await chip.click()
    const popover = window.getByRole('dialog', { name: 'MCP servers' })
    const builds = popover.locator('[data-testid="mcp-row"][data-name="builds-a"]')
    await expect(builds.getByTestId('mcp-row-name')).toHaveText('Builds A')
    await expect(builds.getByTestId('mcp-row-status')).toHaveText('connected')
    await expect(builds.getByTestId('mcp-row-tools')).toHaveText(`${STUB_TOOLS.length} tools`)
    await expect(popover.locator('[data-testid="mcp-row"][data-name="builds-b"]')).toHaveCount(0)
    await popover.press('Escape')
    await expect(popover).toHaveCount(0)
    expect(new Set(listed(before))).toEqual(new Set(['alpha']))
  } finally {
    await again.close()
  }
})

test('Sign in with OAuth in the default browser; Restart gives the Integration to the running Session; a refused refresh is said in the row, the chip and Settings → Health', async () => {
  const oauth = await startOAuthStub()
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'session-mcp' }
  const app = await launchApp({ env })
  try {
    const { window } = app
    // A Session of alpha runs before the Integration is added.
    const node = window.getByTestId('orchestrator-node')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    await node.locator('.w-orchestrator__header').dblclick()
    const view = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
    await expect(view.getByTestId('session-state')).toHaveText('idle')
    const input = view.getByRole('textbox', { name: 'Message Orchestrator' })
    await input.fill('check the servers')
    await input.press('Enter')
    await expect(view.getByTestId('transcript-turn-done')).toHaveCount(1)

    // Add integration → Custom server → «Sign in with the server»: the service's page in the default browser, which the
    // stub approves at once; then the tools, as after a token.
    const browser = await browserOf(app.app)
    const settings = await openIntegrations(window, 'alpha')
    await settings.getByTestId('integrations-add').click()
    const dialog = window.getByTestId('add-integration')
    await dialog.getByTestId('add-integration-catalogue').getByText('Custom server').click()
    const form = dialog.getByTestId('add-integration-form')
    await form.getByLabel('Label', { exact: true }).fill('Tracker A')
    await form.getByLabel('Address', { exact: true }).fill(oauth.url)
    await form.getByRole('radio', { name: 'Sign in with the server', exact: true }).check()
    await expect(form.getByLabel('API token', { exact: true })).toHaveCount(0)
    await expect(dialog.getByTestId('add-integration-save')).toHaveText('Sign in with the server')
    await dialog.getByTestId('add-integration-save').click()
    await expect(form.getByRole('status')).toHaveText('Finish signing in in your browser')
    await expect.poll(async () => (await browser.pages()).length).toBe(1)
    expect(await browser.visit((await browser.pages())[0]!)).toMatchObject({ status: 200, text: expect.stringContaining('go back to worfy') })
    await expect(dialog.getByTestId('add-integration-result-status')).toHaveText(/^Signed in · \d+ tools? · ~\d+ tokens$/u)
    expect(oauth.registrations).toHaveLength(1)
    expect(oauth.authorizations).toHaveLength(1)
    await dialog.getByTestId('add-integration-done').click()
    const row = settings.getByTestId('integration-row')
    await expect(row).toHaveAttribute('data-status', 'signed-in')
    // The sign-in names no account or site: the row shows where the server is.
    await expect(row.getByTestId('integration-sub')).toContainText(new URL(oauth.url).host)
    await shoot(window, settings, 'oauth-signed-in', '09')
    await settings.getByRole('button', { name: 'Close' }).click()
    await expect(settings).toHaveCount(0)

    // The running Session: the Integration is «not started» until Restart, with the same conversation, gives it.
    const chip = view.getByTestId('message-input').getByTestId('session-mcp')
    await chip.click()
    const popover = window.getByRole('dialog', { name: 'MCP servers' })
    const group = popover.getByTestId('mcp-not-started')
    await expect(group.getByRole('heading')).toHaveText('Enabled in this Project after this Session started.')
    await expect(group.locator('[data-testid="mcp-row"][data-name="tracker-a"]').getByTestId('mcp-row-name')).toHaveText('Tracker A')
    await shoot(window, popover, 'chip-not-started', '09')
    await group.getByTestId('mcp-restart').click()
    const tracker = popover.locator('[data-testid="mcp-row"][data-name="tracker-a"]')
    await expect(tracker.getByTestId('mcp-row-status')).toHaveText('connected')
    await popover.press('Escape')
    await expect(popover).toHaveCount(0)

    // The service ends every token: the next check's refresh is refused.
    oauth.expireAccessTokens()
    oauth.expireRefreshTokens()
    const again = await openIntegrations(window, 'alpha')
    const refused = again.getByTestId('integration-row')
    await expect(refused).toHaveAttribute('data-status', 'needs-sign-in')
    await expect(refused.getByTestId('integration-status')).toHaveText('Sign-in needed')
    await expect(refused.getByTestId('integration-sign-in')).toBeEnabled()
    await shoot(window, again, 'oauth-sign-in-needed', '09')
    await again.getByRole('button', { name: 'Close' }).click()
    await expect(again).toHaveCount(0)

    // The chip says it to the person (the agent's tools get the text for it), and its Sign in is worfy's, not Claude Code's.
    await chip.click()
    await expect(tracker.getByTestId('mcp-row-status')).toHaveText('needs auth')
    await expect(tracker.getByTestId('mcp-row-error')).toHaveText('Sign in to use it here')
    await expect(tracker.getByRole('button', { name: 'Sign in' })).toBeVisible()
    await shoot(window, popover, 'chip-sign-in-needed', '09')
    await popover.press('Escape')

    // Settings → Health: a non-critical row of alpha with Sign in.
    await window.getByRole('navigation', { name: 'Sidebar' }).getByRole('button', { name: 'Health check', exact: true }).click()
    const settingsWindow = window.getByRole('dialog', { name: 'Settings' })
    await expect(settingsWindow.getByRole('heading', { level: 2 })).toHaveText('Health')
    const health = settingsWindow.getByTestId('settings-health').locator('[data-check="integration"]')
    await expect(health).toHaveCount(1)
    await expect(health).toContainText('Tracker A: sign-in needed')
    await expect(health).not.toHaveAttribute('data-status', 'ok')
    await expect(health.getByRole('button', { name: 'Sign in' })).toBeVisible()
    await shoot(window, health, 'health-row', '09')
  } finally {
    await app.close()
    await oauth.close()
  }
})

test('Cancel ends a sign-in in the browser; «Use a worfy window» takes the place of another, and a late answer of the browser finds nobody', async () => {
  const oauth = await startOAuthStub()
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome } })
  try {
    const { window } = launched
    const browser = await browserOf(launched.app)
    const added = await bridgeCall(window, 'integrations.add', { projectId: ALPHA, service: 'custom', label: 'Tracker A', auth: 'oauth', transport: { kind: 'http', url: oauth.url } })
    expect(added.ok, JSON.stringify(added)).toBe(true)
    const settings = await openIntegrations(window, 'alpha')
    const row = settings.getByTestId('integration-row')
    const lines = row.getByTestId('integration-signing-in')

    await row.getByTestId('integration-sign-in').click()
    await expect(lines.getByRole('status')).toHaveText('Finish signing in in your browser')
    await expect.poll(async () => (await browser.pages()).length).toBe(1)
    await lines.getByRole('button', { name: 'Open again' }).click()
    await expect.poll(browser.pages).toEqual([(await browser.pages())[0], (await browser.pages())[0]])
    await lines.getByRole('button', { name: 'Cancel' }).click()
    await expect(lines).toHaveCount(0)
    await expect(row).toHaveAttribute('data-status', 'needs-sign-in')
    await expect(row.getByRole('alert')).toHaveCount(0)
    await expect(browser.visit((await browser.pages())[0]!)).rejects.toThrow()

    // The sign-in window of worfy goes through the stub's page by itself.
    await row.getByTestId('integration-sign-in').click()
    await expect.poll(async () => (await browser.pages()).length).toBe(3)
    await lines.getByRole('button', { name: 'Use a worfy window' }).click()
    await expect(row).toHaveAttribute('data-status', 'signed-in')
    await expect(browser.visit((await browser.pages())[2]!)).rejects.toThrow()
    await expect.poll(() => launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
  } finally {
    await launched.close()
    await oauth.close()
  }
})

test('the sign-in window ends with a refusal, with a success and by the person closing it, and a late event of a destroyed window is no uncaught exception of main', async () => {
  const oauth = await startOAuthStub()
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome }
  const launched = await launchApp({ env })
  try {
    const { window } = launched
    // The sign-in windows, in order: the first one's page is the service's refusal, the second one's is the stub's own,
    // which approves at once, the third one is closed as the person closes it. macOS sends a destroyed window a late
    // event only sometimes, so each destroy() is followed by one of each that Electron's BrowserWindow listens to. An
    // uncaught exception of main ends the app, and close() below says so (uncaughtExit of helpers.ts).
    await launched.app.evaluate(({ app }) => {
      const seen = { opened: 0, destroyed: 0, late: 0 }
      Object.assign(globalThis, { signInWindows: seen })
      app.on('browser-window-created', (_event, signIn) => {
        seen.opened += 1
        const nth = seen.opened
        const load = signIn.loadURL.bind(signIn)
        signIn.loadURL = (url) => {
          if (nth === 1) {
            const asked = new URL(url).searchParams
            return load(asked.get('redirect_uri') + '?error=access_denied&state=' + asked.get('state'))
          }
          if (nth === 2) return load(url)
          setImmediate(() => signIn.close())
          return Promise.resolve()
        }
        const destroy = signIn.destroy.bind(signIn)
        signIn.destroy = () => {
          destroy()
          seen.destroyed += 1
          setImmediate(() => {
            for (const name of ['show', 'hide', 'minimize', 'maximize', 'restore']) (signIn as unknown as NodeJS.EventEmitter).emit(name)
            seen.late += 1
          })
        }
      })
    })
    const added = await bridgeCall(window, 'integrations.add', { projectId: ALPHA, service: 'custom', label: 'Tracker A', auth: 'oauth', transport: { kind: 'http', url: oauth.url } })
    const id = added.value?.integration?.id
    expect(id, JSON.stringify(added)).toBeDefined()
    const signIn = () => bridgeCall(window, 'integrations.signIn', { projectId: ALPHA, id, via: 'window' })
    const counts = () =>
      launched.app.evaluate(({ BrowserWindow }) => ({
        ...(globalThis as unknown as { signInWindows: { opened: number; destroyed: number; late: number } }).signInWindows,
        left: BrowserWindow.getAllWindows().length,
      }))

    const refused = await signIn()
    expect(refused.ok).toBe(false)
    expect(refused.error).toContain('the service did not sign you in: the sign-in was cancelled or refused on its page')
    await expect.poll(counts).toEqual({ opened: 1, destroyed: 1, late: 1, left: 1 })

    expect(await signIn()).toMatchObject({ ok: true })
    await expect.poll(counts).toEqual({ opened: 2, destroyed: 2, late: 2, left: 1 })

    // The person's own close: Electron destroys the window, worfy does not.
    const closed = await signIn()
    expect(closed.ok).toBe(false)
    expect(closed.error).toContain('The sign-in window was closed before the sign-in finished.')
    await expect.poll(counts).toEqual({ opened: 3, destroyed: 2, late: 2, left: 1 })
  } finally {
    await launched.close()
    await oauth.close()
  }
})

/** A port of this computer nothing listens on: one the system gave a listener that is closed again. */
async function closedPort(): Promise<number> {
  const listener = createServer()
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve))
  const { port } = listener.address() as AddressInfo
  await new Promise<void>((resolve) => listener.close(() => resolve()))
  return port
}

// worfy-connector-catalogue ticket 03 (Seam 3): the search of Add integration finds a row from Claude plugins, marked as
// such, and the row opens its sign-in: main asks its server how it signs in. The row on the screen is the app's own;
// main takes its address from WORFY_CLAUDE_PLUGINS_FILE, a data file of the same form whose row points at a port of
// this computer nothing listens on (https://localhost), so the test never reaches a real server: the server does not
// answer, and the token field is the way left.
test('the search of Add integration finds a row «from Claude plugins», and the row opens its sign-in', async () => {
  const bundled = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'src', 'shared', 'integrations', 'claude-plugins.json'), 'utf8')) as {
    source: unknown
    servers: { key: string; name: string; url: string }[]
  }
  const row = bundled.servers.find((each) => each.key === 'claude-plugins:context7')
  if (row === undefined) throw new Error('the data file has no context7 row')
  const address = `https://localhost:${await closedPort()}/mcp`
  const file = join(scratch, 'claude-plugins.json')
  writeFileSync(file, JSON.stringify({ source: bundled.source, servers: [{ ...row, url: address }] }))
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_CLAUDE_PLUGINS_FILE: file } })
  try {
    const { window } = launched
    const settings = await openIntegrations(window, 'alpha')
    await settings.getByTestId('integrations-add').click()
    const dialog = window.getByTestId('add-integration')
    await dialog.getByRole('searchbox', { name: 'Search the catalogue' }).fill('context7')
    const plugins = dialog.getByTestId('add-integration-plugins')
    const found = plugins.locator(`button[data-key="${row.key}"]`)
    await expect(plugins.locator('button')).toHaveCount(1)
    await expect(found).toContainText(row.name)
    await expect(found).toContainText('from Claude plugins')
    // worfy's checked list keeps only Custom server: no checked row is about context7.
    await expect(dialog.getByTestId('add-integration-catalogue').locator('button')).toHaveCount(1)
    await shoot(window, dialog, 'catalogue-search', 'connector-catalogue-03')

    await found.click()
    const form = dialog.getByTestId('add-integration-form')
    await expect(form).toHaveAttribute('data-key', row.key)
    // main asked the stand-in's address, which nothing answers: the reason is shown, and the token is the way left.
    await expect(form.getByTestId('add-integration-way-note')).toContainText('the server did not answer')
    await expect(form.getByTestId('add-integration-way-note')).toContainText(address)
    await expect(form.getByLabel('API token', { exact: true })).toBeVisible()
    await expect(dialog.getByTestId('add-integration-save')).toBeEnabled()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
  } finally {
    await launched.close()
  }
})

// worfy-mcp-accounts ticket 03 (spec, the decisions on tests, Seam 3): Add integration of a Project on the Claude account
// Work shows the row «claude.ai only» Slack with «Add to claude.ai», and the hint names that account — its label,
// e-mail and organisation, made up on example.com; the step of the row names it again before anything runs. A Project
// whose Vendor is Codex has no such button. Nothing is run: what «Add to claude.ai» runs is the contract test's
// (test/contract/integrations-claude-ai.test.ts), against a stand-in of Claude Code; no network.
test('«Add to claude.ai» names the Claude account of the Project, and a Project on Codex has no such button', async () => {
  const work = 'work-0001'
  writeFileSync(
    join(dataDir, 'vendor-accounts.json'),
    JSON.stringify({
      version: 1,
      accounts: [
        { id: 'claude-first', vendor: 'claude', label: 'Personal', folder: null, signIn: null, addedAt: null },
        { id: work, vendor: 'claude', label: 'Work', folder: join(scratch, '.claude-work'), signIn: { email: 'dev@example.com', organization: 'Example Org' }, addedAt: '2026-12-08T10:00:00.000Z' },
      ],
    }),
  )
  writeFileSync(join(dataDir, ALPHA, 'settings.json'), JSON.stringify({ ...defaultProjectSettings('plugin'), vendorAccounts: { claude: work } }))
  writeFileSync(join(dataDir, BETA, 'settings.json'), JSON.stringify({ ...defaultProjectSettings('plugin'), defaultVendor: 'codex' }))
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome } })
  try {
    const { window } = launched
    let settings = await openIntegrations(window, 'alpha')
    await settings.getByTestId('integrations-add').click()
    const dialog = window.getByTestId('add-integration')
    const rows = dialog.getByTestId('add-integration-claude-ai')
    await expect(rows.locator('li[data-key="slack"]')).toContainText('Slack')
    await expect(dialog.getByTestId('add-integration-claude-ai-account')).toContainText('Work · dev@example.com · Example Org')
    await expect(dialog.getByRole('button', { name: 'Browse Claude Marketplace' })).toBeVisible()
    await shoot(window, dialog, 'claude-ai-only', 'mcp-accounts-03')
    await rows.getByRole('button', { name: 'Add to claude.ai' }).click()
    await expect(dialog.getByTestId('add-to-claude-ai-hint')).toContainText('Work · dev@example.com · Example Org')
    await expect(dialog.getByTestId('add-to-claude-ai-run')).toBeEnabled()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    await settings.getByRole('button', { name: 'Close' }).click()
    await expect(settings).toHaveCount(0)

    settings = await openIntegrations(window, 'beta')
    await settings.getByTestId('integrations-add').click()
    // main has answered for beta: the absence below is its answer, not a wait cut short.
    await expect(dialog.getByTestId('add-integration-catalogue-step')).toHaveAttribute('data-claude-ai', 'not-offered')
    await expect(dialog.getByRole('button', { name: 'Add to claude.ai' })).toHaveCount(0)
    await expect(dialog.getByTestId('add-integration-claude-ai-account')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
  } finally {
    await launched.close()
  }
})
