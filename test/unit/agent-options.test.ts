// sessionOptions for an ordinary Session and for one launched unattended (Autopilot, worfy-daily
// ticket 02): the permission mode Claude Code starts in, the flag that lets it skip permissions, and
// the canUseTool the Session hands over. And the MCP servers of a Session (worfy-daily ticket 06,
// ADR-0021): in a Project only those on the Profile's list, outside a Project the user's own set.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  ASKED_ALLOW_REASON,
  draftSessionOptions,
  productWriteDeniedMessage,
  sessionHarnessPlugin,
  productGuard,
  sessionOptions,
  TOOL_USE_HOOK_TIMEOUT_S,
  toolUseHooks,
  userExtensions,
  SCHEDULED_RUN_INSTRUCTIONS,
  waveInstructions,
  withBrowserServer,
  type BrowserAttachment,
  type CanvasAttachment,
  type ProductWrites,
  type RuntimeInfo,
  type SessionOptionsInput,
} from '../../src/main/vendors/claude/options'
import * as bundled from '../../src/main/harness/bundled'
import type { CanUseToolHandler } from '../../src/main/agent/permissions'
import type { ProductWriteAnswer, ProductWriteAsker, ProductWriteList, ProductWriteQuestion } from '../../src/main/agent/product-guard'
import { DEFAULT_MCP_SERVERS, readSkillsAllowlist } from '../../src/main/workflow/profile'
import { PERMISSION_MODES, type SessionSettings } from '../../src/shared/agent/settings'
import { BROWSER_SERVER_NAME } from '../../src/shared/browser/tools'
import { CANVAS_SERVER_NAME } from '../../src/shared/canvas/tools'
import { guardVariables } from '../../src/main/vendors/session'
import { removeTestTree } from '../remove'

/** The Harness copy of the build, as bundled.ts (worfy-harness ticket 04) would give it. */
const BUNDLED = '/Applications/worfy.app/Contents/Resources/harness'
vi.mock('../../src/main/harness/bundled', () => ({ bundledHarnessDir: vi.fn(() => '/Applications/worfy.app/Contents/Resources/harness') }))

const runtime: RuntimeInfo ={ packaged: false, resourcesPath: '/nowhere', platform: 'darwin', arch: 'arm64' }
const env = { PATH: '/usr/bin', HOME: '/Users/someone' }
const canUseTool: CanUseToolHandler = () => Promise.resolve({ behavior: 'deny', message: 'no' })
const input = (more: Partial<SessionOptionsInput>): SessionOptionsInput => ({ cwd: '/repo', env, runtime, ...more })
const settings = (permissionMode: SessionSettings['permissionMode']): SessionSettings => ({ model: null, effort: null, permissionMode })

describe('sessionOptions of an ordinary Session', () => {
  it.each(PERMISSION_MODES)('starts in the mode the Session carries: %s', (mode) => {
    const options = sessionOptions(input({ settings: settings(mode), canUseTool }))
    expect(options.permissionMode).toBe(mode)
    expect(options.allowDangerouslySkipPermissions).toBe(true)
    expect(options.canUseTool).toBe(canUseTool)
  })

  it('is the same when `unattended` is false', () => {
    expect(sessionOptions(input({ settings: settings('plan'), unattended: false })).permissionMode).toBe('plan')
  })
})

describe('sessionOptions of an unattended Session', () => {
  it.each(PERMISSION_MODES)('starts in bypassPermissions whatever the settings carry: %s', (mode) => {
    const options = sessionOptions(input({ settings: settings(mode), canUseTool, unattended: true }))
    expect(options.permissionMode).toBe('bypassPermissions')
    expect(options.allowDangerouslySkipPermissions).toBe(true)
    // The Session's own handler, which refuses at once (permissions.ts, unattendedCanUseTool).
    expect(options.canUseTool).toBe(canUseTool)
  })

  it('keeps the model and effort it was given', () => {
    const options = sessionOptions(input({ settings: { model: 'opus', effort: 'low', permissionMode: 'default' }, unattended: true }))
    expect(options).toMatchObject({ model: 'opus', effort: 'low', permissionMode: 'bypassPermissions' })
  })

  it('starts in bypassPermissions without settings too', () => {
    expect(sessionOptions(input({ unattended: true })).permissionMode).toBe('bypassPermissions')
  })
})

describe('the variables of the Harness guard in the environment of a Session (worfy-harness-guarantees ticket 06)', () => {
  it('an unattended Session carries WORFY_UNATTENDED=1, over the Run variables; a manual one has none and keeps its environment', () => {
    expect(sessionOptions(input({ unattended: true })).env).toEqual({ ...env, WORFY_UNATTENDED: '1' })
    expect(sessionOptions(input({ unattended: true, environment: { TMPDIR: '/t', WORFY_UNATTENDED: '0' } })).env).toEqual({ ...env, TMPDIR: '/t', WORFY_UNATTENDED: '1' })
    expect(sessionOptions(input({ unattended: false })).env).toBe(env)
    expect(sessionOptions(input({})).env).not.toHaveProperty('WORFY_UNATTENDED')
  })

  it('names worfy\'s data folder for the guard only when WORFY_DATA_DIR moved it off the default', () => {
    expect(guardVariables(false, { WORFY_DATA_DIR: '/tmp/worfy-data' })).toEqual({ WORFY_GUARD_DATA_DIR: resolve('/tmp/worfy-data') })
    expect(guardVariables(true, { WORFY_DATA_DIR: '/tmp/worfy-data' })).toEqual({ WORFY_UNATTENDED: '1', WORFY_GUARD_DATA_DIR: resolve('/tmp/worfy-data') })
    expect(guardVariables(false, {})).toEqual({})
    expect(guardVariables(false, { WORFY_DATA_DIR: '' })).toEqual({})
  })
})

// worfy-daily ticket 24: a new Session names its SDK session (`--session-id`), so its id is known
// before system/init. Claude Code 0.3.289 refuses --session-id with --resume unless --fork-session.
describe('the SDK session id of a Session', () => {
  const ID = 'f0000000-0000-4000-8000-000000000024'

  it('is passed as `sessionId` to a new Session', () => {
    const options = sessionOptions(input({ sessionId: ID }))
    expect(options.sessionId).toBe(ID)
    expect(options.resume).toBeUndefined()
  })

  it('is not passed with `resume`: the resumed session keeps its own', () => {
    const options = sessionOptions(input({ resume: 'f0000000-0000-4000-8000-000000000001', sessionId: ID }))
    expect(options.resume).toBe('f0000000-0000-4000-8000-000000000001')
    expect(options).not.toHaveProperty('sessionId')
    expect(options).not.toHaveProperty('forkSession')
    expect(options).not.toHaveProperty('continue')
  })

  it('is left to Claude Code when none is given', () => {
    expect(sessionOptions(input({}))).not.toHaveProperty('sessionId')
  })
})

const canvasServer = { type: 'sdk', name: CANVAS_SERVER_NAME } as unknown as CanvasAttachment['server']
const canvas: CanvasAttachment = { server: canvasServer, cardsDir: '/data/project/cards', instructions: 'Use the worfy-canvas tools.' }

describe('MCP servers of a Session in a Project', () => {
  it('with the list [qmd], allows only qmd: the user servers outside the list and worfy-canvas are left out', () => {
    const options = sessionOptions(input({ canvas, mcpAllowlist: ['qmd'] }))
    // The allowlist is the policy tier Claude Code applies to every server the user's settings bring
    // (user, project and local config, plugins, claude.ai connectors); only the Profile's names pass.
    expect(options.managedSettings).toEqual({ allowManagedMcpServersOnly: true, allowedMcpServers: [{ serverName: 'qmd' }] })
    // An SDK server is not covered by that policy, so worfy-canvas is only passed when it is listed.
    expect(options).not.toHaveProperty('mcpServers')
    expect(options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' })
    // The user's CLAUDE.md, hooks and skills still come from their settings (ADR-0002).
    expect(options.settingSources).toEqual(['user', 'project', 'local'])
    expect(options).not.toHaveProperty('strictMcpConfig')
  })

  // worfy-harness ticket 17 (ADR-0048, item 4): the qmd of the Harness plugin, registered by worfy
  // under the name its tools carry; the user's own `qmd` from ~/.claude.json is no longer let in.
  it('with the default list, gets the plugin qmd and worfy-canvas with the canvas instructions, not the user qmd', () => {
    const options = sessionOptions(input({ canvas, mcpAllowlist: DEFAULT_MCP_SERVERS }))
    expect(options.managedSettings).toEqual({
      allowManagedMcpServersOnly: true,
      allowedMcpServers: [{ serverName: 'plugin_worfy_qmd' }, { serverName: CANVAS_SERVER_NAME }],
    })
    expect(options.mcpServers).toEqual({ [CANVAS_SERVER_NAME]: canvasServer })
    expect(options.additionalDirectories).toEqual([canvas.cardsDir])
    expect(options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: canvas.instructions })
  })

  it('with an empty list, allows no MCP server at all', () => {
    const options = sessionOptions(input({ canvas, mcpAllowlist: [] }))
    expect(options.managedSettings).toEqual({ allowManagedMcpServersOnly: true, allowedMcpServers: [] })
    expect(options).not.toHaveProperty('mcpServers')
  })

  // worfy-mcp-live ticket 12 (the spike of ticket 11): Claude Code drops a serverName with a dot or a space,
  // and with any serverUrl entry matches a remote server by its address only.
  describe('with the addresses of the inventory’s last answer', () => {
    const addresses = new Map([
      ['acme-remote', 'https://remote.acme.example/mcp'],
      ['claude.ai Acme Docs', 'https://docs.acme.example/mcp?token=acme-secret'],
    ])

    it('stdio servers by name, remote ones by address, a query cut to origin and path with `?*`', () => {
      const options = sessionOptions(input({ canvas, mcpAllowlist: ['acme-notes', 'acme-remote', 'claude.ai Acme Docs', CANVAS_SERVER_NAME], mcpAddresses: addresses }))
      expect(options.managedSettings).toEqual({
        allowManagedMcpServersOnly: true,
        allowedMcpServers: [
          { serverName: 'acme-notes' },
          { serverUrl: 'https://remote.acme.example/mcp' },
          { serverUrl: 'https://docs.acme.example/mcp?*' },
          { serverName: CANVAS_SERVER_NAME },
        ],
      })
      expect(JSON.stringify(options.managedSettings)).not.toContain('acme-secret')
      expect(options.mcpServers).toEqual({ [CANVAS_SERVER_NAME]: canvasServer })
    })

    it('a list left empty by the filtering is sent as an empty list, never left out', () => {
      const options = sessionOptions(input({ canvas, mcpAllowlist: ['claude.ai Acme Wiki', 'acme-remote'], mcpOff: ['acme-remote'], mcpAddresses: addresses }))
      expect(options.managedSettings).toEqual({ allowManagedMcpServersOnly: true, allowedMcpServers: [], deniedMcpServers: [{ serverName: 'acme-remote' }] })
      expect(options.managedSettings).toHaveProperty('allowedMcpServers')
    })

    it('a remote server turned off for this Session is neither by address nor by name, and denied by its name', () => {
      const options = sessionOptions(input({ canvas, mcpAllowlist: ['acme-notes', 'acme-remote'], mcpOff: ['acme-remote'], mcpAddresses: addresses }))
      expect(options.managedSettings?.allowedMcpServers).toEqual([{ serverName: 'acme-notes' }])
      expect(options.managedSettings?.deniedMcpServers).toEqual([{ serverName: 'acme-remote' }])
    })

    // Review of #1847: another allowed server's pattern may cover the address of the one turned off (two connectors
    // behind one address). Claude Code checks the deny list first and compares its names verbatim, dots and spaces too.
    it('a connector turned off while another pattern covers its address is still denied by its name, verbatim', () => {
      const shared = new Map([...addresses, ['claude.ai Acme Docs (2)', 'https://docs.acme.example/mcp?token=other']])
      const options = sessionOptions(input({ canvas, mcpAllowlist: ['claude.ai Acme Docs', 'claude.ai Acme Docs (2)'], mcpOff: ['claude.ai Acme Docs (2)'], mcpAddresses: shared }))
      expect(options.managedSettings).toEqual({
        allowManagedMcpServersOnly: true,
        allowedMcpServers: [{ serverUrl: 'https://docs.acme.example/mcp?*' }],
        deniedMcpServers: [{ serverName: 'claude.ai Acme Docs (2)' }],
      })
    })

    it('nothing turned off: no deny list next to the list', () => {
      expect(sessionOptions(input({ canvas, mcpAllowlist: ['acme-notes'], mcpAddresses: addresses })).managedSettings).not.toHaveProperty('deniedMcpServers')
    })

    it('outside a Project the addresses change nothing', () => {
      expect(sessionOptions(input({ canvas, mcpAddresses: addresses }))).not.toHaveProperty('managedSettings')
    })
  })

  it('without a list, works as before: the user servers plus worfy-canvas', () => {
    const options = sessionOptions(input({ canvas }))
    expect(options).not.toHaveProperty('managedSettings')
    expect(options.mcpServers).toEqual({ [CANVAS_SERVER_NAME]: canvasServer })
  })
})

// worfy-browser ticket 04 (ADR-0021, ADR-0078 item 4): the Browser server goes through the same
// allowlist as worfy-canvas, and its instructions follow the canvas ones in the system prompt.
describe('the worfy-browser server of a Session in a Project', () => {
  const browserServer = { type: 'sdk', name: BROWSER_SERVER_NAME } as unknown as BrowserAttachment['server']
  const browser: BrowserAttachment = { server: browserServer, instructions: 'Use the worfy-browser tools.' }

  it('without a list (null) is there: nothing is filtered', () => {
    const options = sessionOptions(input({ canvas, browser, mcpAllowlist: null }))
    expect(options.mcpServers).toEqual({ [CANVAS_SERVER_NAME]: canvasServer, [BROWSER_SERVER_NAME]: browserServer })
    expect(options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: `${canvas.instructions}\n${browser.instructions}` })
  })

  it('with an empty list is not there: every server is refused', () => {
    const options = sessionOptions(input({ canvas, browser, mcpAllowlist: [] }))
    expect(options).not.toHaveProperty('mcpServers')
    expect(options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' })
  })

  it('is there when the list names it, alone or next to worfy-canvas', () => {
    expect(sessionOptions(input({ canvas, browser, mcpAllowlist: [BROWSER_SERVER_NAME] })).mcpServers).toEqual({ [BROWSER_SERVER_NAME]: browserServer })
    const both = sessionOptions(input({ canvas, browser, mcpAllowlist: ['qmd', CANVAS_SERVER_NAME, BROWSER_SERVER_NAME] }))
    expect(both.mcpServers).toEqual({ [CANVAS_SERVER_NAME]: canvasServer, [BROWSER_SERVER_NAME]: browserServer })
    expect(both.managedSettings?.allowedMcpServers).toContainEqual({ serverName: BROWSER_SERVER_NAME })
  })

  it('is not there when the list does not name it, worfy-canvas listed or not', () => {
    const canvasOnly = sessionOptions(input({ canvas, browser, mcpAllowlist: ['qmd', CANVAS_SERVER_NAME] }))
    expect(canvasOnly.mcpServers).toEqual({ [CANVAS_SERVER_NAME]: canvasServer })
    expect(canvasOnly.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: canvas.instructions })
    expect(sessionOptions(input({ canvas, browser, mcpAllowlist: ['qmd'] }))).not.toHaveProperty('mcpServers')
  })

  it('is never there without a Browser attachment (a Session outside a Project)', () => {
    expect(sessionOptions(input({ canvas: null, browser: null, mcpAllowlist: null }))).not.toHaveProperty('mcpServers')
  })
})

// The owner's decision 6 of worfy-browser ticket 04: the lists Profiles already have get
// worfy-browser without an edit, next to worfy-canvas.
describe('withBrowserServer', () => {
  it('adds worfy-browser to a list that names worfy-canvas, once', () => {
    expect(withBrowserServer(DEFAULT_MCP_SERVERS)).toEqual([...DEFAULT_MCP_SERVERS, BROWSER_SERVER_NAME])
    expect(withBrowserServer(['qmd', CANVAS_SERVER_NAME, BROWSER_SERVER_NAME])).toEqual(['qmd', CANVAS_SERVER_NAME, BROWSER_SERVER_NAME])
  })

  it('leaves a list without worfy-canvas as it is: the empty list allows nothing still', () => {
    expect(withBrowserServer([])).toEqual([])
    expect(withBrowserServer(['qmd', 'github'])).toEqual(['qmd', 'github'])
  })
})

describe('MCP servers of a Session outside a Project', () => {
  it('are the user servers as they are: no allowlist, no worfy-canvas', () => {
    const options = sessionOptions(input({ canvas: null, mcpAllowlist: null }))
    expect(options).not.toHaveProperty('managedSettings')
    expect(options).not.toHaveProperty('mcpServers')
    expect(options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' })
  })
})

// worfy-throughput ticket 45: the draft Session of "Add project" may use only Read, Glob and Grep,
// so every MCP tool it was offered was refused by canUseTool and only filled its first request: the
// user's servers and the claude.ai connectors, about 900 tools on the owner's Mac.
describe('MCP servers of the draft Session of a Project connection', () => {
  const draft = (harnessPlugin: string | null) =>
    draftSessionOptions({
      cwd: '/repo',
      env,
      runtime,
      settings: settings('default'),
      canUseTool,
      outputFormat: { type: 'json_schema', schema: { type: 'object' } },
      allowedTools: ['Read', 'Glob', 'Grep'],
      disallowedTools: ['Bash'],
      harnessPlugin,
    })

  it('allows no MCP server: not the user servers, not the claude.ai connectors', () => {
    const options = draft(null)
    expect(options.managedSettings).toEqual({ allowManagedMcpServersOnly: true, allowedMcpServers: [], allowManagedPermissionRulesOnly: true })
    expect(options).not.toHaveProperty('mcpServers')
  })

  it('does not register the servers of the Harness plugin either', () => {
    const dir = mkdtempSync(join(tmpdir(), 'worfy-plugin-'))
    try {
      writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { qmd: { command: 'qmd-mcp' } } }))
      const options = draft(dir)
      expect(options.plugins).toEqual([{ type: 'local', path: dir, skipMcpDiscovery: true }])
      expect(options).not.toHaveProperty('mcpServers')
    } finally {
      removeTestTree(dir)
    }
  })
})

// worfy-harness ticket 12 (ADR-0040 item 2, ADR-0049): a Session carries worfy's own Harness inline
// unless the old Harness is on the machine. The path is that of bundled.ts (ticket 04), replaced
// here; the shape is the one the spike passed (scripts/spikes/harness-plugin/probe.ts), and the
// spike's system/init shows Claude Code taking it over the installed plugin of the same name.
describe('the Harness plugin of a Session', () => {
  it('passes the Harness folder it is given as the one local plugin, without its own MCP discovery', () => {
    const options = sessionOptions(input({ harnessPlugin: '/Applications/worfy.app/Contents/Resources/harness', warn: () => {} }))
    expect(options.plugins).toEqual([{ type: 'local', path: '/Applications/worfy.app/Contents/Resources/harness', skipMcpDiscovery: true }])
  })

  it('passes no plugins field without one', () => {
    expect(sessionOptions(input({}))).not.toHaveProperty('plugins')
    expect(sessionOptions(input({ harnessPlugin: null }))).not.toHaveProperty('plugins')
  })

  it('takes the folder from bundled.ts for the plugin and for no Harness, and none for the old Harness', () => {
    expect(bundled.bundledHarnessDir).not.toHaveBeenCalled()
    expect(sessionHarnessPlugin('plugin')).toBe(BUNDLED)
    expect(sessionHarnessPlugin('none')).toBe(BUNDLED)
    expect(bundled.bundledHarnessDir).toHaveBeenCalledTimes(2)
    expect(sessionHarnessPlugin('legacy')).toBeNull()
    expect(bundled.bundledHarnessDir).toHaveBeenCalledTimes(2)
  })

  it('end to end: the old Harness gives a Session without plugins, the plugin gives it the bundled copy', () => {
    expect(sessionOptions(input({ harnessPlugin: sessionHarnessPlugin('legacy') }))).not.toHaveProperty('plugins')
    expect(sessionOptions(input({ harnessPlugin: sessionHarnessPlugin('plugin'), warn: () => {} })).plugins).toEqual([
      { type: 'local', path: BUNDLED, skipMcpDiscovery: true },
    ])
  })

  it('matches what Claude Code reported for an inline plugin over an installed one (fixture of worfy-harness ticket 01)', () => {
    const fixture = join(import.meta.dirname, '..', 'fixtures', 'sdk-messages', 'plugin-known-inline-over-installed.jsonl')
    const init = readFileSync(fixture, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { type?: string; subtype?: string; plugins?: { name: string; source: string; path: string }[] })
      .find((message) => message.type === 'system' && message.subtype === 'init')
    const worfy = (init?.plugins ?? []).filter((plugin) => plugin.name === 'worfy')
    // One plugin named worfy, the inline one: the installed copy of the same name is replaced.
    expect(worfy).toHaveLength(1)
    expect(worfy[0]).toMatchObject({ source: 'worfy@inline', path: '<tmp>/inline-known/worfy' })
  })
})

// worfy-harness ticket 17 (ADR-0048, item 4): with the plugin inline, Claude Code is told not to
// read its .mcp.json (`skipMcpDiscovery`), and worfy registers those servers itself as
// `plugin_worfy_<server>`, with ${CLAUDE_PLUGIN_ROOT} replaced by the inline folder. A server named
// that way is filtered by the allowlist like the user's own, and its tools keep the names they have
// in a terminal session (`mcp__plugin_worfy_qmd__…`).
describe('the MCP servers of the Harness plugin', () => {
  const plugin = (mcpJson: string | null): string => {
    const dir = mkdtempSync(join(tmpdir(), 'worfy-plugin-'))
    if (mcpJson !== null) writeFileSync(join(dir, '.mcp.json'), mcpJson)
    return dir
  }
  const dirs: string[] = []
  const made = (mcpJson: string | null): string => {
    const dir = plugin(mcpJson)
    dirs.push(dir)
    return dir
  }
  afterEach(() => {
    for (const dir of dirs.splice(0)) removeTestTree(dir)
  })
  const QMD_JSON = JSON.stringify({
    mcpServers: {
      qmd: { command: '${CLAUDE_PLUGIN_ROOT}/bin/qmd-mcp', args: ['--root', '${CLAUDE_PLUGIN_ROOT}'], env: { WHERE: '${CLAUDE_PLUGIN_ROOT}/x' } },
    },
  })

  it('registers each server as plugin_worfy_<name> with the plugin path put in, next to worfy-canvas', () => {
    const dir = made(QMD_JSON)
    const warn = vi.fn()
    const options = sessionOptions(input({ canvas, mcpAllowlist: DEFAULT_MCP_SERVERS, harnessPlugin: dir, warn }))
    expect(options.plugins).toEqual([{ type: 'local', path: dir, skipMcpDiscovery: true }])
    expect(options.mcpServers).toEqual({
      [CANVAS_SERVER_NAME]: canvasServer,
      plugin_worfy_qmd: { type: 'stdio', command: `${dir}/bin/qmd-mcp`, args: ['--root', dir], env: { WHERE: `${dir}/x` } },
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it('leaves out a server the allowlist does not name', () => {
    const dir = made(QMD_JSON)
    expect(sessionOptions(input({ canvas, mcpAllowlist: [CANVAS_SERVER_NAME], harnessPlugin: dir })).mcpServers).toEqual({
      [CANVAS_SERVER_NAME]: canvasServer,
    })
    expect(sessionOptions(input({ canvas, mcpAllowlist: ['qmd'], harnessPlugin: dir }))).not.toHaveProperty('mcpServers')
    expect(sessionOptions(input({ canvas, mcpAllowlist: [], harnessPlugin: dir }))).not.toHaveProperty('mcpServers')
  })

  it('leaves out a server turned off for this Session (Turn off, worfy-mcp-live ticket 03): passed here, the policy tier would not stop it', () => {
    const dir = made(QMD_JSON)
    const inside = sessionOptions(input({ canvas, mcpAllowlist: DEFAULT_MCP_SERVERS, mcpOff: ['plugin_worfy_qmd'], harnessPlugin: dir }))
    expect(Object.keys(inside.mcpServers ?? {})).toEqual([CANVAS_SERVER_NAME])
    const outside = sessionOptions(input({ canvas: null, mcpAllowlist: null, mcpOff: ['plugin_worfy_qmd'], harnessPlugin: dir }))
    expect(outside).not.toHaveProperty('mcpServers')
    expect(outside.managedSettings).toEqual({ deniedMcpServers: [{ serverName: 'plugin_worfy_qmd' }] })
  })

  it('registers them outside a Project too, where there is no allowlist', () => {
    const dir = made(QMD_JSON)
    const options = sessionOptions(input({ canvas: null, mcpAllowlist: null, harnessPlugin: dir }))
    expect(options).not.toHaveProperty('managedSettings')
    expect(Object.keys(options.mcpServers ?? {})).toEqual(['plugin_worfy_qmd'])
  })

  it.each([
    ['no .mcp.json', null],
    ['broken JSON', '{"mcpServers": {'],
    ['no mcpServers object', '{"qmd": 1}'],
  ])('%s: the Session starts without the plugin servers and says why', (_case, mcpJson) => {
    const dir = made(mcpJson)
    const warn = vi.fn()
    const options = sessionOptions(input({ canvas, mcpAllowlist: DEFAULT_MCP_SERVERS, harnessPlugin: dir, warn }))
    expect(options.plugins).toEqual([{ type: 'local', path: dir, skipMcpDiscovery: true }])
    expect(options.mcpServers).toEqual({ [CANVAS_SERVER_NAME]: canvasServer })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toMatch(/\.mcp\.json/)
  })

  it('skips a server without a command and keeps the others', () => {
    const dir = made(JSON.stringify({ mcpServers: { broken: { args: [] }, qmd: { command: '${CLAUDE_PLUGIN_ROOT}/bin/qmd-mcp' } } }))
    const warn = vi.fn()
    const options = sessionOptions(input({ canvas: null, harnessPlugin: dir, warn }))
    expect(options.mcpServers).toEqual({ plugin_worfy_qmd: { type: 'stdio', command: `${dir}/bin/qmd-mcp` } })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toMatch(/broken/)
  })

  it('gives the qmd server of this repository Harness the name the plugin tools carry in a terminal (fixture of ticket 01)', () => {
    const harness = join(import.meta.dirname, '..', '..', 'harness')
    const options = sessionOptions(input({ canvas: null, harnessPlugin: harness }))
    // .mcp.json says node ${CLAUDE_PLUGIN_ROOT}/bin/qmd-mcp; the root is substituted as text, so the tail keeps its "/".
    expect(options.mcpServers).toEqual({ plugin_worfy_qmd: { type: 'stdio', command: 'node', args: [`${harness}/bin/qmd-mcp`] } })
    const fixture = join(import.meta.dirname, '..', 'fixtures', 'sdk-messages', 'plugin-known-installed.jsonl')
    expect(readFileSync(fixture, 'utf8')).toContain('"mcp__plugin_worfy_qmd__')
  })
})

// worfy-throughput ticket 38 (ADR-0084): a Session in a Project whose Profile has `skills.allowed`
// gets, of the user's plugins and own skills, only those on the list. The list goes to Claude Code as
// flag settings (`--settings`): above the user's, the project's and the local settings, and below
// the policy tier, where `syncClaudeAiSkills: false` would move the synced skills to the trash.
// settingSources stay as they are, so CLAUDE.md and hooks still come from the user (ADR-0002).
describe('the plugins and skills of a Session in a Project', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) removeTestTree(dir)
  })
  const tmp = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'worfy-skills-'))
    dirs.push(dir)
    return dir
  }
  /** A Claude home and a project folder as the owner's Mac has them (the measurement of ticket 38). */
  const world = (): { home: string; cwd: string } => {
    const home = tmp()
    const cwd = tmp()
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ enabledPlugins: { 'figma@claude-plugins-official': true, 'mattpocock-skills@claude-plugins-official': true, 'worfy@worfy-harness': true, 'old@claude-plugins-official': false } }))
    for (const skill of ['wrangler', 'cloudflare']) {
      mkdirSync(join(home, 'skills', skill), { recursive: true })
      writeFileSync(join(home, 'skills', skill, 'SKILL.md'), `---\nname: ${skill}\ndescription: d\n---\n`)
    }
    mkdirSync(join(home, 'skills', 'notes'), { recursive: true })
    mkdirSync(join(home, 'skills', 'synced', 'org_user', 'pdf'), { recursive: true })
    writeFileSync(join(home, 'skills', 'synced', 'org_user', 'pdf', 'SKILL.md'), '---\nname: pdf\n---\n')
    mkdirSync(join(cwd, '.claude'), { recursive: true })
    writeFileSync(join(cwd, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'team-tools@acme': true } }))
    writeFileSync(join(cwd, '.claude', 'settings.local.json'), JSON.stringify({ enabledPlugins: { 'local-only@acme': true } }))
    return { home, cwd }
  }

  it('reads the plugins the settings enable and the skills of <claude home>/skills, and only reads', () => {
    const { home, cwd } = world()
    const tree = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).map((entry) => `${join(entry.parentPath, entry.name)}:${entry.isFile() ? readFileSync(join(entry.parentPath, entry.name), 'utf8') : 'dir'}`).sort()
    const before = { home: tree(home), cwd: tree(cwd) }
    const extensions = userExtensions(home, cwd)
    expect([...extensions.plugins].sort()).toEqual(['figma@claude-plugins-official', 'local-only@acme', 'mattpocock-skills@claude-plugins-official', 'team-tools@acme', 'worfy@worfy-harness'])
    // A folder without SKILL.md is no skill; the skills synced from claude.ai go by the `claude.ai` entry.
    expect([...extensions.skills].sort()).toEqual(['cloudflare', 'wrangler'])
    sessionOptions(input({ cwd, skillsAllowlist: ['figma'], userExtensions: extensions }))
    expect({ home: tree(home), cwd: tree(cwd) }).toEqual(before)
  })

  it('reads nothing from a Claude home without settings or skills, and from settings that are not JSON', () => {
    const home = tmp()
    const cwd = tmp()
    expect(userExtensions(home, cwd)).toEqual({ plugins: [], skills: [] })
    writeFileSync(join(home, 'settings.json'), '{ not json')
    expect(userExtensions(home, cwd)).toEqual({ plugins: [], skills: [] })
  })

  it('with a list, turns off every plugin and skill of the user outside it, worfy kept', () => {
    const { home, cwd } = world()
    const options = sessionOptions(input({ cwd, skillsAllowlist: ['figma', 'cloudflare'], userExtensions: userExtensions(home, cwd) }))
    expect(options.settings).toEqual({
      enabledPlugins: { 'mattpocock-skills@claude-plugins-official': false, 'team-tools@acme': false, 'local-only@acme': false },
      skillOverrides: { wrangler: 'off' },
      syncClaudeAiSkills: false,
      syncClaudeAiPlugins: false,
    })
    // CLAUDE.md and hooks still come from the user (ADR-0002); nothing of this is in the policy tier.
    expect(options.settingSources).toEqual(['user', 'project', 'local'])
    expect(options).not.toHaveProperty('managedSettings')
  })

  it('with an empty list, keeps only worfy, and names a plugin by its id too', () => {
    const { home, cwd } = world()
    const extensions = userExtensions(home, cwd)
    const none = sessionOptions(input({ cwd, skillsAllowlist: [], userExtensions: extensions })).settings as Record<string, Record<string, unknown>>
    expect(Object.keys(none.enabledPlugins ?? {}).sort()).toEqual(['figma@claude-plugins-official', 'local-only@acme', 'mattpocock-skills@claude-plugins-official', 'team-tools@acme'])
    expect(none.skillOverrides).toEqual({ cloudflare: 'off', wrangler: 'off' })
    const byId = sessionOptions(input({ cwd, skillsAllowlist: ['team-tools@acme'], userExtensions: extensions })).settings as Record<string, Record<string, unknown>>
    expect(byId.enabledPlugins).not.toHaveProperty('team-tools@acme')
  })

  it('keeps the skills and plugins synced from claude.ai when the list names claude.ai', () => {
    const { home, cwd } = world()
    const options = sessionOptions(input({ cwd, skillsAllowlist: ['claude.ai'], userExtensions: userExtensions(home, cwd) }))
    expect(options.settings).not.toHaveProperty('syncClaudeAiSkills')
    expect(options.settings).not.toHaveProperty('syncClaudeAiPlugins')
  })

  // worfy-polish ticket 579.
  it('the summaries of the thinking go beside the other flag settings, and nothing turns thinking on for who turned it off', () => {
    const { home, cwd } = world()
    const options = sessionOptions(input({ cwd, skillsAllowlist: ['figma', 'claude.ai', 'cloudflare', 'team-tools', 'local-only', 'wrangler'], userExtensions: userExtensions(home, cwd), autoCompactWindow: 200_000, thinkingSummaries: true }))
    expect(options.settings).toEqual({ autoCompactWindow: 200_000, enabledPlugins: { 'mattpocock-skills@claude-plugins-official': false }, showThinkingSummaries: true })
    for (const key of ['thinking', 'maxThinkingTokens']) expect(options).not.toHaveProperty(key)
  })

  it('goes next to the autocompact window in the same flag settings', () => {
    const { home, cwd } = world()
    const options = sessionOptions(input({ cwd, skillsAllowlist: ['figma', 'mattpocock-skills', 'claude.ai', 'wrangler', 'cloudflare', 'team-tools', 'local-only'], userExtensions: userExtensions(home, cwd), autoCompactWindow: 200_000 }))
    expect(options.settings).toEqual({ autoCompactWindow: 200_000 })
  })

  it('never puts the synced-skills switch into the policy tier, where it would move them to the trash', () => {
    const { home, cwd } = world()
    const options = sessionOptions(input({ cwd, skillsAllowlist: [], userExtensions: userExtensions(home, cwd), mcpAllowlist: ['qmd'], permissionRulesFromPolicyOnly: true }))
    expect(Object.keys(options.managedSettings ?? {}).sort()).toEqual(['allowManagedMcpServersOnly', 'allowManagedPermissionRulesOnly', 'allowedMcpServers'])
    expect(options.settings).toMatchObject({ syncClaudeAiSkills: false, syncClaudeAiPlugins: false })
  })

  it('without a list (a Profile without the field, or a Session outside a Project) works as before', () => {
    const { home, cwd } = world()
    const extensions = userExtensions(home, cwd)
    expect(sessionOptions(input({ cwd, skillsAllowlist: null, userExtensions: extensions }))).not.toHaveProperty('settings')
    expect(sessionOptions(input({ cwd, userExtensions: extensions }))).not.toHaveProperty('settings')
    expect(sessionOptions(input({ cwd }))).not.toHaveProperty('settings')
    expect(sessionOptions(input({ cwd, skillsAllowlist: null, userExtensions: extensions, autoCompactWindow: 100_000 })).settings).toEqual({ autoCompactWindow: 100_000 })
  })

  it('turns off by the ids Claude Code reports in system/init, never a built-in or the inline plugin (fixture of worfy-harness ticket 01)', () => {
    const fixture = join(import.meta.dirname, '..', 'fixtures', 'sdk-messages', 'plugin-known-user-settings.jsonl')
    const init = readFileSync(fixture, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { type?: string; subtype?: string; plugins?: { name: string; source: string }[] })
      .find((message) => message.type === 'system' && message.subtype === 'init')
    const reported = (init?.plugins ?? []).map((plugin) => plugin.source)
    // The settings enable the marketplace plugins of that run; the built-in, inline and synced ones come from elsewhere.
    const enabled = reported.filter((source) => !/@(builtin|inline|synced)$/u.test(source))
    expect(enabled).toEqual(['plugin-1@claude-plugins-official'])
    // The 2026-11-10 capture has one marketplace plugin; a second one, added here, is the one the allowlist keeps or not.
    const ids = [...enabled, 'plugin-9@claude-plugins-official']
    const home = tmp()
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ enabledPlugins: Object.fromEntries(ids.map((id) => [id, true])) }))
    const offWith = (allowed: string[]) => (sessionOptions(input({ skillsAllowlist: allowed, userExtensions: userExtensions(home, tmp()) })).settings as Record<string, Record<string, unknown>>).enabledPlugins
    expect(offWith(['plugin-9'])).toEqual({ 'plugin-1@claude-plugins-official': false })
    expect(offWith(['plugin-1'])).toEqual({ 'plugin-9@claude-plugins-official': false })
    for (const source of reported.filter((id) => /@(builtin|inline|synced)$/u.test(id))) expect(offWith(['plugin-9'])).not.toHaveProperty(source)
  })
})

describe("the Profile's skills.allowed", () => {
  const read = (code: number, stdout: string) => readSkillsAllowlist({ root: '/repo', claudeHome: '/nowhere', env: {}, run: () => Promise.resolve({ code, stdout, stderr: '' }), log: () => undefined })

  it('is the list the Profile names, each name once', async () => {
    expect(await read(0, '["figma", "claude.ai", "figma"]\n')).toEqual({ names: ['figma', 'claude.ai'], reason: null })
    expect(await read(0, '[]\n')).toEqual({ names: [], reason: null })
  })

  it('is no list — everything as before — without the field, outside a Project, or with a value of the wrong shape', async () => {
    expect((await read(4, '')).names).toBeNull()
    expect((await read(3, '')).names).toBeNull()
    expect((await read(0, 'null\n')).names).toBeNull()
    expect((await read(0, '"figma"\n')).names).toBeNull()
    expect((await read(0, '[1]\n')).names).toBeNull()
    expect((await read(0, '{ nope\n')).names).toBeNull()
  })
})

// worfy-product-session ticket 02: a Product Session's PreToolUse hook refuses what it may not do, its
// environment names its kind, and the place of its rules in the system prompt is kept.
describe('sessionOptions of a Product Session', () => {
  type Hook = (input: unknown, id: string, extra: { signal: AbortSignal }) => Promise<unknown>
  const hookOf = (options: ReturnType<typeof sessionOptions>): Hook => {
    const hook = options.hooks?.PreToolUse?.[0]?.hooks[0] as Hook | undefined
    expect(hook).toBeDefined()
    return hook as Hook
  }
  const call = (hook: Hook, tool_name: string, tool_input: unknown, cwd: string) =>
    hook({ hook_event_name: 'PreToolUse', session_id: 's', transcript_path: '', cwd, tool_name, tool_input, tool_use_id: 'toolu_1' }, 'toolu_1', { signal: new AbortController().signal })
  const deny = expect.objectContaining({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: expect.any(String) as unknown },
  })
  let root: string
  let product: string
  const hostRuntime: RuntimeInfo = { ...runtime, platform: process.platform }
  const productInput = (more: Partial<SessionOptionsInput> = {}) => input({ cwd: root, runtime: hostRuntime, kind: 'product', productFolder: product, ...more })

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-product-options-')))
    product = join(root, 'docs', 'product')
    mkdirSync(join(product, 'x'), { recursive: true })
  })
  afterEach(() => removeTestTree(root))

  it('refuses Write src/a.ts in PreToolUse with a reason, and lets docs/product/x/map.md and Read through with {}', async () => {
    const hook = hookOf(sessionOptions(productInput()))
    const refused = (await call(hook, 'Write', { file_path: join(root, 'src', 'a.ts'), content: 'x' }, root)) as { hookSpecificOutput: { permissionDecisionReason: string } }
    expect(refused).toEqual(deny)
    expect(refused.hookSpecificOutput.permissionDecisionReason).toContain(product)
    expect(await call(hook, 'Write', { file_path: join(product, 'x', 'map.md'), content: 'x' }, root)).toEqual({})
    expect(await call(hook, 'Read', { file_path: join(root, 'src', 'a.ts') }, root)).toEqual({})
    expect(await call(hook, 'Bash', { command: 'git commit -m x' }, root)).toEqual(deny)
    expect(await call(hook, 'Bash', { command: 'git log -1' }, root)).toEqual({})
  })

  it('reads a relative path against the folder of the call', async () => {
    const hook = hookOf(sessionOptions(productInput()))
    expect(await call(hook, 'Write', { file_path: 'map.md' }, join(product, 'x'))).toEqual({})
    expect(await call(hook, 'Write', { file_path: 'map.md' }, root)).toEqual(deny)
  })

  it('refuses in every permission mode, bypassPermissions too: the hook answers before the mode is asked', async () => {
    for (const mode of PERMISSION_MODES) {
      const hook = hookOf(sessionOptions(productInput({ settings: settings(mode) })))
      expect(await call(hook, 'Edit', { file_path: join(root, 'src', 'a.ts') }, root)).toEqual(deny)
    }
  })

  it('refuses every file write when the folder could not be found', async () => {
    const hook = hookOf(sessionOptions(productInput({ productFolder: null })))
    expect(await call(hook, 'Write', { file_path: join(product, 'x', 'map.md') }, root)).toEqual(deny)
  })

  it('still tells `toolUse` where the shell stands, next to the guard', async () => {
    const seen: unknown[] = []
    const hook = hookOf(sessionOptions(productInput({ toolUse: (use) => seen.push(use) })))
    expect(await call(hook, 'Write', { file_path: join(root, 'src', 'a.ts') }, root)).toEqual(deny)
    expect(seen).toEqual([{ toolUseId: 'toolu_1', cwd: root, scratchpad: null }])
  })

  // A write outside the folder (worfy-polish ticket 82): the hook asks the person through `productWrites.ask`,
  // and answers Claude Code by the answer — `allow` (so canUseTool is not asked again) or `deny` with the reason.
  describe('a write outside the folder', () => {
    const allow = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: ASKED_ALLOW_REASON } }
    const reasonOf = (answer: unknown): string => (answer as { hookSpecificOutput: { permissionDecisionReason: string } }).hookSpecificOutput.permissionDecisionReason
    let strong: string
    let listed: string[]
    let questions: ProductWriteQuestion[]
    const list: ProductWriteList = { read: () => listed, add: (folder) => void listed.push(folder) }
    const answering = (answer: ProductWriteAnswer): ProductWriteAsker => (question) => (questions.push(question), Promise.resolve(answer))
    const hookWith = (ask: ProductWriteAsker | undefined, more: Partial<ProductWrites> = {}) =>
      hookOf(sessionOptions(productInput({ settings: settings('bypassPermissions'), productWrites: { list, closed: [join(root, 'closed')], ask, ...more } })))
    const writeIn = (hook: Hook, file: string) => call(hook, 'Write', { file_path: file, content: 'x' }, root)

    beforeEach(() => {
      strong = join(root, 'context', 'strong')
      mkdirSync(strong, { recursive: true })
      mkdirSync(join(root, '.git'), { recursive: true })
      listed = []
      questions = []
    })

    it('«Allow once»: asks with the file and its folder, lets this write through with allow, and asks again next time', async () => {
      const hook = hookWith(answering('once'))
      expect(await writeIn(hook, join(strong, 'brief.md'))).toEqual(allow)
      expect(questions).toEqual([expect.objectContaining({ toolName: 'Write', toolUseId: 'toolu_1', target: { path: join(strong, 'brief.md'), folder: strong }, alwaysOffered: true })])
      expect(listed).toEqual([])
      expect(await writeIn(hook, join(strong, 'second.md'))).toEqual(allow)
      expect(questions).toHaveLength(2)
    })

    it('«Deny»: refuses with a reason that says the user denied it', async () => {
      const answer = await writeIn(hookWith(answering('deny')), join(strong, 'brief.md'))
      expect(answer).toEqual(deny)
      expect(reasonOf(answer)).toBe(productWriteDeniedMessage(join(strong, 'brief.md')))
    })

    it('«Always allow in <folder>»: adds the folder; the next write there goes without a question, the folder next to it is asked about', async () => {
      const hook = hookWith(answering('always'))
      expect(await writeIn(hook, join(strong, 'brief.md'))).toEqual(allow)
      expect(listed).toEqual([strong])
      expect(questions).toHaveLength(1)
      expect(await writeIn(hook, join(strong, 'deeper', 'next.md'))).toEqual({})
      expect(questions).toHaveLength(1)
      expect(await writeIn(hook, join(root, 'context', 'weak', 'x.md'))).toEqual(allow)
      expect(questions).toHaveLength(2)
      expect(listed).toEqual([strong, join(root, 'context', 'weak')])
    })

    it('reads the list afresh at each write: a folder Project settings removed is asked about again, one added elsewhere is not', async () => {
      // The saved list as settings.json holds it: each read is a new copy, as readProjectSettings gives.
      let saved: string[] = [strong]
      const fresh: ProductWriteList = { read: () => [...saved], add: (folder) => void (saved = [...saved, folder]) }
      const hook = hookWith(answering('once'), { list: fresh })
      expect(await writeIn(hook, join(strong, 'a.md'))).toEqual({})
      saved = []
      expect(await writeIn(hook, join(strong, 'b.md'))).toEqual(allow)
      expect(questions).toHaveLength(1)
      saved = [join(root, 'context', 'weak')]
      expect(await writeIn(hook, join(root, 'context', 'weak', 'c.md'))).toEqual({})
      expect(questions).toHaveLength(1)
    })

    it('allows the write a person allowed even when the list cannot be saved', async () => {
      const broken: ProductWriteList = { read: () => [], add: () => { throw new Error('disk full') } }
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      expect(await writeIn(hookWith(answering('always'), { list: broken }), join(strong, 'brief.md'))).toEqual(allow)
      warn.mockRestore()
    })

    it('outside a Project offers no «Always allow»', async () => {
      await writeIn(hookWith(answering('once'), { list: null }), join(strong, 'brief.md'))
      expect(questions.map((question) => question.alwaysOffered)).toEqual([false])
    })

    it('a file in the Project\'s folder itself: only this write may be allowed, from whatever folder the shell stands in', async () => {
      const hook = hookWith(answering('once'))
      expect(await writeIn(hook, join(root, 'README.md'))).toEqual(allow)
      expect(await call(hook, 'Write', { file_path: join(root, 'README.md'), content: 'x' }, strong)).toEqual(allow)
      expect(await call(hook, 'Write', { file_path: join(root, '..', 'notes.md'), content: 'x' }, strong)).toEqual(allow)
      expect(questions.map((question) => question.alwaysOffered)).toEqual([false, false, false])
      expect(await writeIn(hook, join(strong, 'brief.md'))).toEqual(allow)
      expect(questions.at(-1)?.alwaysOffered).toBe(true)
    })

    it('a Project that is no repository: its folder is known wherever the shell stands, outside the Project too', async () => {
      rmdirSync(join(root, '.git'))
      expect(await call(hookWith(answering('once')), 'Write', { file_path: join(root, 'README.md'), content: 'x' }, join(root, '..'))).toEqual(allow)
      expect(questions.map((question) => question.alwaysOffered)).toEqual([false])
    })

    it('.git and the closed folders are refused without a question, and «Always allow» never lists them', async () => {
      const hook = hookWith(answering('always'))
      for (const file of [join(root, '.git', 'config'), join(root, 'closed', 'settings.json')]) {
        expect(await writeIn(hook, file)).toEqual(deny)
      }
      expect(questions).toEqual([])
      expect(listed).toEqual([])
    })

    it('an unattended Session (no one to ask) refuses without a question and says why', async () => {
      const asker = answering('unattended')
      for (const hook of [hookWith(undefined), hookWith(asker)]) {
        const answer = await writeIn(hook, join(strong, 'brief.md'))
        expect(answer).toEqual(deny)
        expect(reasonOf(answer)).toContain('No one is at this Session')
      }
      expect(listed).toEqual([])
    })

    it('a question cancelled by Interrupt refuses the write; the hook passes Claude Code’s signal to the question', async () => {
      const controller = new AbortController()
      let seen: AbortSignal | null = null
      const hook = hookWith((question) => ((seen = question.signal), Promise.resolve('cancelled')))
      const answer = await hook({ hook_event_name: 'PreToolUse', session_id: 's', transcript_path: '', cwd: root, tool_name: 'Write', tool_input: { file_path: join(strong, 'a.md') }, tool_use_id: 'toolu_1' }, 'toolu_1', { signal: controller.signal })
      expect(answer).toEqual(deny)
      expect(reasonOf(answer)).toContain('cancelled')
      expect(seen).toBe(controller.signal)
    })

    it('waits for the person: the guard’s matcher carries a long timeout, the observing hook of a plain Session none', () => {
      expect(sessionOptions(productInput()).hooks?.PreToolUse?.[0]?.timeout).toBe(TOOL_USE_HOOK_TIMEOUT_S)
      expect(TOOL_USE_HOOK_TIMEOUT_S).toBeGreaterThanOrEqual(60 * 60)
      expect(sessionOptions(input({ toolUse: () => undefined })).hooks?.PreToolUse?.[0]).not.toHaveProperty('timeout')
    })
  })

  it('carries WORFY_SESSION_KIND=product in its environment, over the Run variables', () => {
    expect(sessionOptions(productInput()).env).toEqual({ ...env, WORFY_SESSION_KIND: 'product' })
    expect(sessionOptions(productInput({ environment: { TMPDIR: '/t', WORFY_SESSION_KIND: 'plain' } })).env).toEqual({ ...env, TMPDIR: '/t', WORFY_SESSION_KIND: 'product' })
  })

  it('appends the instructions it is given after the servers\' ones', () => {
    const options = sessionOptions(productInput({ instructions: 'PRODUCT RULES' }))
    expect(options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: 'PRODUCT RULES' })
  })
})

describe('sessionOptions of a Session that runs a Wave (worfy-continuity ticket 12)', () => {
  it('carries WORFY_EPIC in its environment, over the Run variables; a Session without a Wave has none', () => {
    expect(sessionOptions(input({ epic: 'worfy-continuity' })).env).toEqual({ ...env, WORFY_EPIC: 'worfy-continuity' })
    expect(sessionOptions(input({ epic: 'worfy-continuity', environment: { TMPDIR: '/t', WORFY_EPIC: 'other' } })).env).toEqual({ ...env, TMPDIR: '/t', WORFY_EPIC: 'worfy-continuity' })
    expect(sessionOptions(input({})).env).toBe(env)
    expect(sessionOptions(input({ environment: { TMPDIR: '/t' } })).env).not.toHaveProperty('WORFY_EPIC')
    expect(sessionOptions(input({ epic: '' })).env).toBe(env)
  })

  it('carries WORFY_GUARD_LOG, the file of the guard\'s refusals, when given one (worfy-harness-guarantees ticket 10); none without', () => {
    expect(sessionOptions(input({ guardLog: '/data/guard-log/s1.jsonl' })).env).toEqual({ ...env, WORFY_GUARD_LOG: '/data/guard-log/s1.jsonl' })
    expect(sessionOptions(input({ guardLog: '/data/guard-log/s1.jsonl', epic: 'e', environment: { TMPDIR: '/t' } })).env).toEqual({ ...env, TMPDIR: '/t', WORFY_EPIC: 'e', WORFY_GUARD_LOG: '/data/guard-log/s1.jsonl' })
    expect(sessionOptions(input({})).env).toBe(env)
    expect(sessionOptions(input({ guardLog: '' })).env).toBe(env)
    // with the guard's variables of an unattended Session (worfy-harness-guarantees ticket 06), with and without an Epic
    expect(sessionOptions(input({ unattended: true, guardLog: '/data/guard-log/s2.jsonl' })).env).toEqual({ ...env, ...guardVariables(true), WORFY_GUARD_LOG: '/data/guard-log/s2.jsonl' })
    expect(sessionOptions(input({ unattended: true, epic: 'e', guardLog: '/data/guard-log/s3.jsonl' })).env).toEqual({ ...env, ...guardVariables(true), WORFY_EPIC: 'e', WORFY_GUARD_LOG: '/data/guard-log/s3.jsonl' })
  })

  it('names the Epic in a line appended to the system prompt, after the servers\' instructions; without a Wave there is no such line', () => {
    const options = sessionOptions(input({ epic: 'worfy-continuity', canvas }))
    expect(options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: `${canvas.instructions}\n${waveInstructions('worfy-continuity')}` })
    expect(waveInstructions('worfy-continuity')).toContain('Epic worfy-continuity')
    expect(waveInstructions('worfy-continuity')).toContain('wave-brief worfy-continuity')
    expect(sessionOptions(input({})).systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' })
    expect(sessionOptions(input({ epic: '' })).systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' })
  })
})

describe('sessionOptions of a plain Session next to a Product Session', () => {
  it('has no hook, no kind variable and the plain system prompt, as before', () => {
    const options = sessionOptions(input({ productFolder: '/repo/docs/product' }))
    expect(options).not.toHaveProperty('hooks')
    expect(options.env).toBe(env)
    expect(options.env).not.toHaveProperty('WORFY_SESSION_KIND')
    expect(options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' })
  })

  it('answers {} to Write src/a.ts with the observing hook of an unattended run', async () => {
    const options = sessionOptions(input({ unattended: true, toolUse: () => undefined }))
    const hook = options.hooks?.PreToolUse?.[0]?.hooks[0]
    const answer = await hook?.({ hook_event_name: 'PreToolUse', session_id: 's', transcript_path: '', cwd: '/repo', tool_name: 'Write', tool_input: { file_path: '/repo/src/a.ts' }, tool_use_id: 't' } as never, 't', { signal: new AbortController().signal })
    expect(answer).toEqual({})
  })
})

describe('toolUseHooks with a guard', () => {
  const run = (guard: Parameters<typeof toolUseHooks>[1]) =>
    toolUseHooks(undefined, guard).PreToolUse?.[0]?.hooks[0]?.({ hook_event_name: 'PreToolUse', cwd: '/repo', tool_name: 'Write', tool_input: {}, tool_use_id: 't' } as never, 't', { signal: new AbortController().signal })

  it('fails closed: a guard that throws refuses the call', async () => {
    const answer = (await run(() => {
      throw new Error('guard broke')
    })) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } }
    expect(answer.hookSpecificOutput.permissionDecision).toBe('deny')
    expect(answer.hookSpecificOutput.permissionDecisionReason).toContain('guard broke')
  })

  it('passes the tool, its input and the shell folder to the guard', async () => {
    const asked: unknown[] = []
    expect(await run((tool, toolInput, cwd) => (asked.push([tool, toolInput, cwd]), { allow: true }))).toEqual({})
    expect(asked).toEqual([['Write', {}, '/repo']])
  })

  it('tells the guard which Subagent makes the call; none for the main thread (worfy-polish ticket 408)', async () => {
    const agents: unknown[] = []
    const hook = toolUseHooks(undefined, (_tool, _input, _cwd, call) => (agents.push(call.agent), { allow: true })).PreToolUse?.[0]?.hooks[0]
    for (const from of [{ agent_id: 'a1b2' }, {}]) {
      await hook?.({ hook_event_name: 'PreToolUse', cwd: '/repo', tool_name: 'Write', tool_input: {}, tool_use_id: 't', ...from } as never, 't', { signal: new AbortController().signal })
    }
    expect(agents).toEqual(['a1b2', null])
    // A Product Session's guard passes it on with its question.
    const questions: unknown[] = []
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-guard-agent-')))
    onTestFinished(() => removeTestTree(repo))
    const guard = productGuard(join(repo, 'docs', 'product'), repo, process.platform, { list: null, closed: [], ask: (question) => (questions.push(question.agent), Promise.resolve('once' as const)) })
    await guard('Write', { file_path: join(repo, 'src', 'a.ts') }, repo, { toolUseId: 't', agent: 'a1b2', signal: new AbortController().signal })
    expect(questions).toEqual(['a1b2'])
  })
})

// worfy-human-review ticket 05 (ADR-0102): the Project's private skills — the team reviewer the generator
// writes into <Profile folder>/state/human-review/.claude/skills/ — reach a Session as a second extra
// directory, after the Cards folder. Claude Code loads `.claude/skills/` of such a directory (checked on
// Claude Code 2.1.289, the Ticket's summary). A Session without a person at it never gets the folder.
describe('the private skills folder of a Session', () => {
  const PRIVATE = '/harness home/projects/demo/state/human-review'
  const WINDOWS = 'C:\\Users\\someone\\A B\\Harness home\\projects\\demo\\state\\human-review'

  it('comes after the Cards folder, which stays first', () => {
    expect(sessionOptions(input({ canvas, privateSkills: PRIVATE })).additionalDirectories).toEqual([canvas.cardsDir, PRIVATE])
  })

  it('is the only extra directory of a Session without a canvas', () => {
    expect(sessionOptions(input({ privateSkills: PRIVATE })).additionalDirectories).toEqual([PRIVATE])
  })

  it('leaves the options as they were without one: a Project without a Profile, or a Profile without the skill', () => {
    expect(sessionOptions(input({ canvas, privateSkills: null })).additionalDirectories).toEqual([canvas.cardsDir])
    expect(sessionOptions(input({ canvas })).additionalDirectories).toEqual([canvas.cardsDir])
    expect(sessionOptions(input({ privateSkills: null }))).not.toHaveProperty('additionalDirectories')
    expect(sessionOptions(input({}))).not.toHaveProperty('additionalDirectories')
  })

  // worfy-polish ticket 369 (the Amendment of ADR-0102): a scheduled run gets it, with the guard its writes to GitHub wait in.
  it('goes to an unattended Session only with the push guard of a scheduled run', () => {
    const pushGuard = () => ({ allow: true }) as const
    expect(sessionOptions(input({ canvas, privateSkills: PRIVATE, unattended: true, pushGuard })).additionalDirectories).toEqual([canvas.cardsDir, PRIVATE])
    expect(sessionOptions(input({ canvas, privateSkills: null, unattended: true, pushGuard })).additionalDirectories).toEqual([canvas.cardsDir])
  })

  it('a scheduled run is told that its last message holds the full text of what it only drafted; no other Session is', () => {
    const pushGuard = () => ({ allow: true }) as const
    const told = (more: object): string => JSON.stringify(sessionOptions(input({ canvas, ...more })).systemPrompt)
    expect(sessionOptions(input({ canvas, unattended: true, pushGuard })).systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: `${canvas.instructions}\n${SCHEDULED_RUN_INSTRUCTIONS}` })
    expect(SCHEDULED_RUN_INSTRUCTIONS).toMatch(/last message must hold the full text.*pull request.*file.*line.*whole text/)
    // True of a run handed over as well (worfy-polish ticket 372): the text stays in the Session the person goes on in.
    expect(SCHEDULED_RUN_INSTRUCTIONS).toMatch(/nobody answers in it while the run goes on/)
    expect(SCHEDULED_RUN_INSTRUCTIONS).toMatch(/needs the user.*they go on with you in this Session and its worktree.*start no more reviews/)
    expect(SCHEDULED_RUN_INSTRUCTIONS).toMatch(/when the run ends by itself.*cannot be continued/)
    for (const other of [{ unattended: true }, { unattended: false, pushGuard }, {}]) expect(told(other)).not.toContain('worfy Schedule')
  })

  it('is never given to another unattended Session, Autopilot: nobody is there to say "yes"', () => {
    expect(sessionOptions(input({ canvas, privateSkills: PRIVATE, unattended: true })).additionalDirectories).toEqual([canvas.cardsDir])
    expect(sessionOptions(input({ privateSkills: PRIVATE, unattended: true }))).not.toHaveProperty('additionalDirectories')
  })

  it('goes to a Session with a person at it whatever its kind: a Product Session too', () => {
    expect(sessionOptions(input({ canvas, privateSkills: PRIVATE, unattended: false })).additionalDirectories).toEqual([canvas.cardsDir, PRIVATE])
    expect(sessionOptions(input({ canvas, privateSkills: PRIVATE, kind: 'product', productFolder: '/repo/docs/product' })).additionalDirectories).toEqual([canvas.cardsDir, PRIVATE])
  })

  it('is passed as it is spelled: spaces and a Windows drive letter', () => {
    const options = sessionOptions(input({ cwd: 'C:\\repo', runtime: { ...runtime, platform: 'win32' }, canvas: { ...canvas, cardsDir: 'C:\\Users\\someone\\A B\\worfy\\cards' }, privateSkills: WINDOWS }))
    expect(options.additionalDirectories).toEqual(['C:\\Users\\someone\\A B\\worfy\\cards', WINDOWS])
  })

  it('stays with skills.allowed [], and the flag settings never turn off its human-review skill', () => {
    const options = sessionOptions(input({ canvas, privateSkills: PRIVATE, skillsAllowlist: [], userExtensions: { plugins: ['figma@claude-plugins-official'], skills: ['wrangler'] } }))
    expect(options.additionalDirectories).toEqual([canvas.cardsDir, PRIVATE])
    expect(options.settings).toMatchObject({ skillOverrides: { wrangler: 'off' } })
    expect((options.settings as { skillOverrides: Record<string, unknown> }).skillOverrides).not.toHaveProperty('human-review')
  })

  it('is never given to the draft Session of a Project connection', () => {
    const draft = draftSessionOptions({
      cwd: '/repo',
      env,
      runtime,
      settings: settings('default'),
      canUseTool,
      outputFormat: { type: 'json_schema', schema: { type: 'object' } },
      allowedTools: ['Read', 'Glob', 'Grep'],
      disallowedTools: ['Bash'],
      // Not in the draft's input type; a caller that slips it in anyway is ignored.
      ...({ privateSkills: PRIVATE } as object),
    })
    expect(draft).not.toHaveProperty('additionalDirectories')
  })
})

// mutation-2026-12-13-r10 ticket 02: with several guards the first refusal stands (S12-H1), and an
// Integration turned off for this Session never reaches it (S12-M2).
describe('the guards and Integrations of a Session', () => {
  it('a refusal of the memory guard stands: the push guard after it is not asked and cannot allow the write', async () => {
    let pushAsked = 0
    const options = sessionOptions(input({
      memoryGuard: { folders: ['/m'], home: null, attended: () => false },
      pushGuard: async () => (pushAsked++, { allow: true }),
    }))
    const hook = options.hooks?.PreToolUse?.[0]?.hooks[0]
    expect(hook).toBeDefined()
    const answer = (await hook?.({ hook_event_name: 'PreToolUse', session_id: 's', transcript_path: '', cwd: '/w', tool_name: 'Write', tool_input: { file_path: '/m/x.md', content: '' }, tool_use_id: 't' } as never, 't', { signal: new AbortController().signal })) as { hookSpecificOutput?: { permissionDecision?: string } }
    expect(answer.hookSpecificOutput?.permissionDecision).toBe('deny')
    expect(pushAsked).toBe(0)
  })

  it('leaves out an Integration turned off for this Session, and passes it when it is on', () => {
    const server = { type: 'sdk', name: 'slack' } as unknown as CanvasAttachment['server']
    expect(sessionOptions(input({ integrations: [{ name: 'slack', server }], mcpOff: ['slack'] })).mcpServers?.slack).toBeUndefined()
    expect(sessionOptions(input({ integrations: [{ name: 'slack', server }] })).mcpServers?.slack).toEqual(server)
  })
})
