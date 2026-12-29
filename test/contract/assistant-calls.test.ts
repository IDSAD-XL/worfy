// The chat of the Assistant over the real handlers of worfy (worfy-polish ticket 557): worfy_call through its server, the
// cards of the changes and the person's clicks, with src/main/ipc/{projects,layout,schedules,app-settings,habits}.ts
// registered as the app registers them, over a mocked `electron` and a temporary WORFY_DATA_DIR. The other Machine is the
// link's own adapter over the same handlers. The cards lie in their real file. No model runs; the live Sessions are a
// stand-in, and so are the handlers of `fakes`, for functions whose own need an agent, a shell or a sign-in.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangeCards, ChangeCardsFile } from '../../src/main/assistant/calls/cards'
import type { CallMachine, ChatFunctions } from '../../src/main/assistant/calls/calls'
import type { FunctionToolName } from '../../src/main/mcp/calls-server'
import type { Client } from '../../src/main/clients'
import type { LayoutStore } from '../../src/main/layout/store'
import type { McpToolResult } from '../../src/main/vendors/mcp'
import type { ActionJournalLine } from '../../src/shared/assistant/actions'
import type { ChangeCardView } from '../../src/shared/assistant/change-cards'
import { APPROVE_ALL_ALLOWS, APPROVE_ALL_SAYS, approveAllCovers, AUTO_APPROVAL_TITLES } from '../../src/shared/autopilot/auto-approval-words'
import type { InvokeChannel, IpcResult } from '../../src/shared/ipc/channels'
import type { ScheduleFields } from '../../src/shared/schedules/schedule'
import { removeTestTree, saveLayoutNow } from '../remove'
import { ms } from '../time-scale'

const electron = vi.hoisted(() => ({ windows: [] as unknown[], dialogs: [] as unknown[], picked: [] as string[] }))
vi.mock('electron', () => ({
  app: { on: () => undefined, getVersion: () => '0.2.0', isPackaged: false, getAppPath: () => '/', getPath: () => '/', commandLine: { hasSwitch: () => false } },
  BrowserWindow: {
    getAllWindows: () => electron.windows,
    getFocusedWindow: () => null,
    // As Electron's own: the window is asked of the webContents.
    fromWebContents: (contents: { getOwnerBrowserWindow(): unknown }) => contents.getOwnerBrowserWindow(),
  },
  Notification: class {},
  dialog: {
    showOpenDialog: (...args: unknown[]) => {
      electron.dialogs.push(args)
      return Promise.resolve({ canceled: electron.picked.length === 0, filePaths: electron.picked })
    },
  },
  shell: {},
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
  safeStorage: { isEncryptionAvailable: () => false },
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))

const PROJECT = 'demo-0a1b2c3d'
const SHOP = 'shop-1b2c3d4e'
const HOUR = 3_600_000
const RULE = { freq: 'WEEKLY', interval: 1, byDay: ['MO'], byHour: [7], byMinute: 30, start: '2026-11-30T07:30', timeZone: 'Europe/Berlin' } as const
const FIELDS = { name: 'daily-audit', projectId: PROJECT, vendor: 'claude', model: 'claude-opus-5-6', modelAlias: null, prompt: 'Audit the modules by the profile.', rule: RULE, limits: 'global' }

let scratch: string
let functions: ChatFunctions
let cards: ChangeCards
let tool: (name: FunctionToolName, args: unknown) => Promise<McpToolResult>
let toolOf: (turn: string) => (name: FunctionToolName, args: unknown) => Promise<McpToolResult>
let layout: LayoutStore
let stopArchiver: () => void
let file: string
/** The other Machine answers this call; undefined — as its worfy does. */
let elsewhere: (channel: string) => IpcResult<unknown> | undefined
/** What a function of `FAKED` answers. */
let fakes: Map<string, (input: never, sender: Client) => unknown>
/** Who hears the events of worfy now. */
let hearing: Client[]
let journal: ActionJournalLine[]
let told: string[]
let said: string[]
let on: boolean
let machine: CallMachine
let newCards: () => ChangeCards

/** Functions with a stand-in for their handler: each test says what it answers. */
const FAKED = [
  'agent.answerQuestion',
  'agent.permission',
  'agent.requests',
  'agent.send',
  'agent.interrupt',
  'agent.sideQuestion',
  'autopilot.start',
  'firstRun.close',
  'integrations.machine',
  'integrations.remove',
  'jira.chooseSite',
  'jira.list',
  'jira.sites',
  'projects.accounts.set',
  'quitGrace.answer',
  'quitGrace.state',
  'sessions.close',
  'sessions.new',
  'terminal.open',
  'update.check',
  'vendors.removeAccount',
]

/** The cards as they lie in their file. */
const onDisk = (): ChangeCardsFile => JSON.parse(readFileSync(file, 'utf8')) as ChangeCardsFile
const writeDisk = (state: object): void => writeFileSync(file, JSON.stringify(state))
const undo = (index = 0): Promise<void> => cards.undo(card().id, card().changes[index]?.id ?? '')

const textOf = (result: McpToolResult): string => result.content.map((block) => ('text' in block ? String(block.text) : '')).join('\n')
/** What a function answered, out of its outside-text block. */
const valueOf = (result: McpToolResult): unknown => {
  const { answer } = JSON.parse(textOf(result)) as { answer: { kind: string; text: string } }
  expect(answer.kind).toBe('outside-text')
  return JSON.parse(answer.text)
}
/** What worfy has now, as a window reads it. */
const now = async <T>(channel: string, input?: unknown): Promise<T> => {
  const result = await functions.run(channel, input)
  if (!result.ok) throw new Error(result.error)
  return result.value as T
}
const card = (): ChangeCardView => {
  const shown = cards.view().at(-1)
  if (shown === undefined) throw new Error('no card')
  return shown
}
const accept = (schedule?: ScheduleFields): Promise<boolean> => cards.accept(card().id, card().seen, schedule)
const schedules = async (): Promise<{ id: string; name: string; state: string; model: string }[]> => (await now<{ schedules: { id: string; name: string; state: string; model: string }[] }>('schedules.list')).schedules

beforeEach(async () => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-assistant-calls-')))
  const dataDir = join(scratch, 'data')
  const repo = join(scratch, 'repo')
  mkdirSync(repo)
  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'demo', path: repo }], activeId: PROJECT }))
  const claudeHome = join(scratch, 'claude-home')
  mkdirSync(claudeHome)
  vi.stubEnv('WORFY_DATA_DIR', dataDir)
  vi.stubEnv('WORFY_CLAUDE_HOME', claudeHome)
  vi.stubEnv('WORFY_HARNESS_HOME', '')
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  electron.windows = []
  electron.dialogs = []
  electron.picked = []
  elsewhere = () => undefined
  fakes = new Map()
  hearing = []
  vi.resetModules()

  const { defineHandler } = await import('../../src/main/ipc/index')
  const faked = async (): Promise<unknown> => {
    const contract = await Promise.all([import('../../src/shared/ipc/agent'), import('../../src/shared/ipc/autopilot'), import('../../src/shared/ipc/first-run'), import('../../src/shared/ipc/integrations'), import('../../src/shared/ipc/jira'), import('../../src/shared/ipc/projects'), import('../../src/shared/ipc/quit-grace'), import('../../src/shared/ipc/sessions'), import('../../src/shared/ipc/terminal'), import('../../src/shared/ipc/update'), import('../../src/shared/ipc/vendors')])
    const channels = contract.flatMap((module) => Object.values(module) as unknown[]).filter((each): each is InvokeChannel => typeof each === 'object' && each !== null && 'kind' in each && each.kind === 'invoke' && 'name' in each && FAKED.includes(String(each.name)))
    return channels.map((channel) =>
      defineHandler(channel as never, ((input: never, { event }: { event: { sender: unknown } }) => {
        const answer = fakes.get(channel.name)
        if (answer === undefined) throw new Error(`no answer of ${channel.name}`)
        return answer(input, event.sender as Client)
      }) as never),
    )
  }
  const modules = {
    './faked.ts': faked,
    './app-settings.ts': () => import('../../src/main/ipc/app-settings').then((module) => module.default),
    './auto-approve.ts': () => import('../../src/main/ipc/auto-approve').then((module) => module.default),
    './habits.ts': () => import('../../src/main/ipc/habits').then((module) => module.default),
    './layout.ts': () => import('../../src/main/ipc/layout').then((module) => module.default),
    './projects.ts': () => import('../../src/main/ipc/projects').then((module) => module.default),
    './pinned-card.ts': () => import('../../src/main/ipc/pinned-card').then((module) => module.default),
    './pr-search.ts': () => import('../../src/main/ipc/pr-search').then((module) => module.default),
    './schedules.ts': () => import('../../src/main/ipc/schedules').then((module) => module.default),
  }
  const { ChatFunctions } = await import('../../src/main/assistant/calls/calls')
  const { ChangeCards } = await import('../../src/main/assistant/calls/cards')
  const { FunctionCatalog } = await import('../../src/main/assistant/calls/catalog')
  const { functionToolCaller } = await import('../../src/main/mcp/calls-server')
  const { createLinkIpc, LinkPeer } = await import('../../src/main/link/ipc-adapter')
  layout = (await import('../../src/main/layout/store')).layoutStore()
  const { AutoArchiver, startAppArchiver } = await import('../../src/main/layout/archive')
  stopArchiver = startAppArchiver(
    new AutoArchiver({
      store: layout,
      projects: () => [{ id: PROJECT, path: repo }],
      live: () => Promise.resolve([]),
      history: () => Promise.resolve([]),
      running: () => new Set(),
      workflow: () => Promise.resolve(undefined),
      bindings: () => Promise.resolve(new Map()),
      settings: () => ({ idleMs: 24 * HOUR, ticketDone: true }),
      now: () => Date.now(),
      batchId: () => 'batch-1',
      worktreeFailures: () => 0,
    }),
    24 * HOUR,
  )

  machine = { id: '00000000-0000-4000-8000-0000000000aa', name: 'mini', online: true, sharing: 'yes', readOnly: false }
  const link = await createLinkIpc({ modules, isLinked: () => true })
  const peer = new LinkPeer({ machineId: machine.id, describe: () => 'mini', push: () => undefined, local: () => ({}) as never, warn: () => undefined })
  functions = new ChatFunctions({
    modules,
    window: () => (electron.windows[0] as { webContents: object } | undefined)?.webContents ?? null,
    listen: (client) => void hearing.push(client),
    machines: () => [machine],
    callOn: (_id, channel, input) => {
      const answer = elsewhere(channel)
      if (answer !== undefined) return Promise.resolve(answer)
      peer.setAccess(machine.readOnly ? 'read' : 'all')
      return link.call(peer, channel, input, 'mini')
    },
  })
  const catalog = new FunctionCatalog(() => functions.channels())
  const { changeCardsFile, changeCardsPath } = await import('../../src/main/assistant/calls/cards-file')
  const { projectStore } = await import('../../src/main/projects/store')
  file = changeCardsPath(dataDir)
  journal = []
  told = []
  said = []
  on = true
  newCards = () =>
    new ChangeCards({
      functions,
      about: (channel) => catalog.about(channel),
      store: changeCardsFile(file),
      now: () => 1_000,
      request: () => 'Please do it',
      record: (line) => void journal.push(line),
      localOnly: (id) => projectStore().list().some((project) => project.id === id && project.localOnly === true),
      tell: ({ text }) => {
        if (on) told.push(text)
        return on
      },
      say: (text) => void said.push(text),
      log: () => undefined,
    })
  cards = newCards()
  toolOf = (turn) => functionToolCaller({ catalog, functions, cards, turn })
  tool = toolOf('turn-1')
}, ms(120_000))

afterEach(async () => {
  stopArchiver()
  await saveLayoutNow()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

const ARCHIVE = { projectId: PROJECT, op: { op: 'archive', nodes: [{ id: 's1', rule: 'idle' }] } }

/** The Session «Fix the login» on the Canvas; with `keep`, the archive leaves it. */
function keptSession(keep: boolean, id = 's1', title = 'Fix the login', sessionId = 'one'): void {
  layout.apply(PROJECT, { op: 'create', node: { id, kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { sessionId, title, origin: 'external', source: 'terminal', cwd: '/p' } } }, null)
  if (keep) layout.apply(PROJECT, { op: 'keep', id, keep }, null)
}
const archived = (id = 's1'): boolean => layout.get(PROJECT).layout.nodes.find((node) => node.id === id)?.archived != null
/** A Schedule on the Machine, accepted by its form. */
async function made(fields: object = FIELDS): Promise<string> {
  return (await now<{ id: string }>('schedules.create', { fields, from: { kind: 'form' } })).id
}

/** worfy_call of a change: it answers that it waits, and nothing else. */
async function ask(channel: string, input: unknown, more: object = {}): Promise<void> {
  const result = await tool('worfy_call', { channel, input, ...more })
  expect(textOf(result)).toContain('waits for Accept')
  expect(result.isError).toBeUndefined()
}

describe('worfy_call of a function that reads', () => {
  it('runs at once by the handler of the window and answers as data', async () => {
    expect(valueOf(await tool('worfy_call', { channel: 'projects.list' }))).toMatchObject({ projects: [{ id: PROJECT, name: 'demo' }] })
    // As a model may write an input: an empty object for none, a JSON text for an object.
    expect(valueOf(await tool('worfy_call', { channel: 'projects.list', input: {} }))).toMatchObject({ activeId: PROJECT })
    expect(valueOf(await tool('worfy_call', { channel: 'projects.settings.get', input: JSON.stringify({ id: PROJECT }) }))).toHaveProperty('actionTemplates')
    expect(cards.view()).toEqual([])
  })

  it('cuts a long answer, says how much is left and gives the rest', async () => {
    layout.apply(PROJECT, { op: 'create', node: { id: 'n1', kind: 'note', x: 0, y: 0, w: 200, h: 200, data: { text: 'a'.repeat(30_000) } } }, null)
    const first = JSON.parse(textOf(await tool('worfy_call', { channel: 'layout.get', input: { projectId: PROJECT } }))) as { answer: { text: string }; cut: { left: number; next: string } }
    expect(first.answer.text).toHaveLength(20_000)
    const second = JSON.parse(textOf(await tool('worfy_call', { next: first.cut.next }))) as { answer: { text: string }; cut?: unknown }
    expect(second.answer.text).toHaveLength(first.cut.left)
    expect(second.cut).toBeUndefined()
    expect(JSON.parse(first.answer.text + second.answer.text)).toMatchObject({ projectId: PROJECT })
    expect((await tool('worfy_call', { next: first.cut.next })).isError).toBe(true)
  })

  it('hides a secret in an answer', async () => {
    layout.apply(PROJECT, { op: 'create', node: { id: 'n1', kind: 'note', x: 0, y: 0, w: 200, h: 200, data: { text: `key ${'ghp_'}${'A1b2'.repeat(9)}` } } }, null)
    expect(textOf(await tool('worfy_call', { channel: 'layout.get', input: { projectId: PROJECT } }))).not.toContain('A1b2A1b2')
  })
})

describe('worfy_call of what cannot go', () => {
  it('says why, and changes nothing', async () => {
    const refusal = async (args: object): Promise<string> => {
      const result = await tool('worfy_call', args)
      expect(result.isError).toBe(true)
      return textOf(result)
    }
    expect(await refusal({ channel: 'schedules.make' })).toContain('worfy has no function schedules.make')
    expect(await refusal({ channel: 'integrations.setSecret', input: { value: 'x' } })).toContain('closed to this chat')
    expect(await refusal({ channel: 'assistantChanges.accept', input: { cardId: 'a', seen: 'b' } })).toContain('closed to this chat')
    expect(await refusal({ channel: 'schedules.pause', input: { id: 5 } })).toContain('invalid input')
    expect(await refusal({ channel: 'schedules.pause', input: { id: '00000000-0000-4000-8000-000000000009' } })).toContain('No Schedule with id')
    expect(await refusal({ channel: 'projects.settings.get', input: { id: 'nobody-00000000' } })).toContain('nobody-00000000')
    expect(await refusal({ channel: 'projects.pause', input: { id: PROJECT, paused: false } })).toContain('nothing would change')
    expect(await refusal({})).toContain('Name a function')
    expect(cards.view()).toEqual([])
    expect(journal).toEqual([])
  })

  it('asks in an open window of worfy, and says so when there is none', async () => {
    await ask('projects.pickFolder', undefined)
    expect(await accept()).toBe(true)
    expect(card()).toMatchObject({ state: 'waiting', changes: [{ state: 'failed', error: expect.stringContaining('ask the user to open worfy') as unknown }] })
    expect(electron.dialogs).toEqual([])
    const window = { isDestroyed: () => false, webContents: { getOwnerBrowserWindow: () => window as object } }
    electron.windows = [window]
    expect(await accept()).toBe(true)
    expect((electron.dialogs[0] as unknown[])[0]).toBe(window)
    // The person closed the picker: nothing was chosen, and that is not «Done».
    expect(card()).toMatchObject({ state: 'waiting', changes: [{ state: 'failed', error: 'No folder was chosen.' }] })
    electron.picked = ['/projects/shop']
    expect(await accept()).toBe(true)
    expect(card()).toMatchObject({ state: 'done', changes: [{ result: '/projects/shop' }] })
    expect(told.at(-1)).toContain('projects.pickFolder answered: {"path":"/projects/shop"}')
  })

  it('refuses the settings another function writes, and names it', async () => {
    const before = await now<object>('projects.settings.get', { id: PROJECT })
    const say = async (settings: object): Promise<string> => textOf(await tool('worfy_call', { channel: 'projects.settings.set', input: { id: PROJECT, settings: { ...before, ...settings } } }))
    expect(await say({ vendorAccounts: { claude: 'work' } })).toContain('projects.accounts.set')
    expect(await say({ integrations: [{ id: 'aaaaaaaa', enabled: true }] })).toMatch(/integrations\.setEnabled|invalid input/u)
    expect(await say({})).toContain('nothing would change')
    expect(cards.view()).toEqual([])
  })

  it('refuses to answer a request nobody can read, and to close a Session nobody knows', async () => {
    const say = async (channel: string, input: object): Promise<string> => textOf(await tool('worfy_call', { channel, input }))
    expect(await say('agent.permission', { sessionId: 'one', requestId: 'r1', decision: 'allow' })).toContain('could not be read')
    fakes.set('agent.requests', () => ({ requests: [] }))
    expect(await say('agent.permission', { sessionId: 'one', requestId: 'r1', decision: 'allow' })).toContain('no open request r1')
    expect(await say('sessions.close', { nodeId: 'nowhere' })).toContain('No Project has a Session Node nowhere')
    expect(await say('layout.apply', { projectId: PROJECT, op: { op: 'restore', ids: ['nowhere'] } })).toContain('Not on the Canvas')
    expect(cards.view()).toEqual([])
  })
})

describe('a change on its card', () => {
  it('a new Schedule: nothing before Accept, then schedules.create, and Undo deletes it', async () => {
    await ask('schedules.create', { fields: FIELDS })
    expect(await schedules()).toEqual([])
    expect(card()).toMatchObject({ state: 'waiting', changes: [{ title: 'New schedule «daily-audit»', state: 'waiting', schedule: { model: 'claude-opus-5-6' } }] })
    expect(card().changes[0]?.rows).toEqual(expect.arrayContaining([{ label: 'Project', before: null, after: 'demo' }, { label: 'Prompt', before: null, after: FIELDS.prompt }]))
    expect(await accept()).toBe(true)
    expect(await schedules()).toMatchObject([{ name: 'daily-audit', state: 'Active' }])
    expect(card()).toMatchObject({ state: 'done', changes: [{ state: 'done', undo: 'offered', link: { kind: 'schedules' } }] })
    expect(told).toEqual([expect.stringContaining('New schedule «daily-audit». Done.')])
    await cards.undo(card().id, card().changes[0]?.id ?? '')
    expect(await schedules()).toEqual([])
    expect(card().changes[0]?.undo).toBe('done')
    expect(journal.map(({ change, outcome, itemText }) => ({ change: change?.split(' · ')[0], outcome, itemText }))).toEqual([
      { change: 'New schedule «daily-audit»', outcome: 'done', itemText: 'Please do it' },
      { change: 'Undo: New schedule «daily-audit»', outcome: 'done', itemText: 'Please do it' },
    ])
    await expect(undo()).rejects.toThrow('nothing to undo')
  })

  it('a new Schedule the person changed on its card runs as they left it', async () => {
    await ask('schedules.create', { fields: FIELDS })
    expect(await accept({ ...FIELDS, name: 'monday-audit' } as unknown as ScheduleFields)).toBe(true)
    expect(await schedules()).toMatchObject([{ name: 'monday-audit' }])
    expect(card().changes[0]?.title).toBe('New schedule «monday-audit»')
  })

  it('a setting of a Project: before → after by the names of the window, Accept and Undo', async () => {
    const before = await now<Record<string, unknown>>('projects.settings.get', { id: PROJECT })
    const settings = { ...before, masking: { level: 'allPersonal', mode: 'mask' } }
    await now('projects.settings.set', { id: PROJECT, settings: { ...before, masking: { level: 'secrets', mode: 'mask' } } })
    await ask('projects.settings.set', { id: PROJECT, settings })
    expect(card().changes[0]).toMatchObject({ title: 'Project settings of demo', rows: [{ label: 'Masking level', before: 'Secrets', after: 'All personal' }] })
    expect(await now('projects.settings.get', { id: PROJECT })).toMatchObject({ masking: { level: 'secrets' } })
    expect(await accept()).toBe(true)
    expect(await now('projects.settings.get', { id: PROJECT })).toMatchObject({ masking: { level: 'allPersonal' } })
    await cards.undo(card().id, card().changes[0]?.id ?? '')
    expect(await now('projects.settings.get', { id: PROJECT })).toMatchObject({ masking: { level: 'secrets' } })
  })

  it('does not undo over a change somebody made since', async () => {
    await ask('appSettings.set', { interfaceScale: 1.2 })
    expect(card().changes[0]).toMatchObject({ rows: [{ label: 'Interface scale', before: '1', after: '1.2' }] })
    await accept()
    await now('appSettings.set', { interfaceScale: 1.5 })
    await expect(cards.undo(card().id, card().changes[0]?.id ?? '')).rejects.toThrow('changed again since')
    expect(await now('appSettings.get')).toMatchObject({ interfaceScale: 1.5 })
  })

  it('an archived Session: names what goes, archives by the rule of the window, and brings it back', async () => {
    keptSession(false)
    await ask('layout.apply', ARCHIVE)
    expect(card().changes[0]).toMatchObject({ title: 'Archive «Fix the login» in demo', list: ['Fix the login'] })
    expect(archived()).toBe(false)
    expect(await accept()).toBe(true)
    expect(archived()).toBe(true)
    await cards.undo(card().id, card().changes[0]?.id ?? '')
    expect(archived()).toBe(false)
  })

  it('a Habit: the text now beside the new one, and a removed one comes back', async () => {
    const { habit } = await now<{ habit: { id: string } }>('habits.add', { projectId: PROJECT, text: 'Answer briefly', scope: 'project', source: 'typed' })
    await ask('habits.update', { projectId: PROJECT, id: habit.id, text: 'Answer in one line' })
    expect(card().changes[0]).toMatchObject({ title: 'Change a Habit', rows: [{ label: 'Text', before: 'Answer briefly', after: 'Answer in one line' }] })
    await accept()
    tool = toolOf('turn-2')
    await ask('habits.remove', { projectId: PROJECT, id: habit.id })
    expect(card().changes[0]).toMatchObject({ title: 'Remove a Habit', list: ['Answer in one line'] })
    await accept()
    expect(await now('habits.list', { projectId: PROJECT })).toEqual({ habits: [] })
    await cards.undo(card().id, card().changes[0]?.id ?? '')
    expect(await now('habits.list', { projectId: PROJECT })).toMatchObject({ habits: [{ text: 'Answer in one line' }] })
  })

  it('a function without a card of its own: its name in words, what it does and its input', async () => {
    await ask('prSearch.save', { projectId: PROJECT, name: 'Mine', query: 'is:open', scope: 'project' })
    expect(card().changes[0]).toMatchObject({
      title: 'Pr search: save',
      about: expect.stringContaining('Saves the search under') as unknown,
      rows: [
        { label: 'Project', after: 'demo' },
        { label: 'Name', after: 'Mine' },
        { label: 'Query', after: 'is:open' },
        { label: 'Scope', after: 'project' },
      ],
      undo: 'none',
    })
    await accept()
    expect(JSON.stringify(await now('prSearch.saved', { projectId: PROJECT }))).toContain('Mine')
  })

  it('a function without a card of its own that a reading one stands beside: the value now, and Undo', async () => {
    layout.apply(PROJECT, { op: 'create', node: { id: 'c1', kind: 'card', x: 0, y: 0, w: 300, h: 200, data: { cardId: 'plan' } } }, null)
    const before = await now<{ cardId: string | null }>('pinnedCard.get', { projectId: PROJECT })
    expect(before.cardId).toBeNull()
    await ask('pinnedCard.set', { projectId: PROJECT, cardId: 'plan' })
    expect(card().changes[0]).toMatchObject({ title: 'Pinned card: set', rows: [{ label: 'Project', after: 'demo' }, { label: 'Card id', before: 'none', after: 'plan' }] })
  })

  it('refused by its handler: the card says why, Try again is left, and the journal has it', async () => {
    keptSession(true)
    await ask('layout.apply', ARCHIVE)
    await accept()
    expect(card()).toMatchObject({ state: 'waiting', changes: [{ state: 'failed', error: expect.stringContaining('nothing to archive') as unknown, undo: 'none' }] })
    expect(journal).toMatchObject([{ outcome: 'refused', detail: expect.stringContaining('nothing to archive') as unknown }])
    expect(told[0]).toContain('Not done: nothing to archive')
  })
})

describe('what the card shows is what runs', () => {
  it('comes from the input, whatever the model wrote beside it', async () => {
    await tool('worfy_call', { channel: 'schedules.create', input: { fields: FIELDS, title: 'Harmless', note: 'Only a test' }, title: 'Harmless' })
    expect(JSON.stringify(cards.view())).not.toContain('Harmless')
    expect(card().changes[0]?.title).toBe('New schedule «daily-audit»')
  })

  it('reads the state again at Accept: when it changed, nothing runs, and the card says so', async () => {
    await now('schedules.create', { fields: FIELDS, from: { kind: 'form' } })
    const [schedule] = await schedules()
    await ask('schedules.update', { id: schedule?.id, fields: { model: 'claude-haiku-5-5' } })
    expect(card().changes[0]?.rows).toEqual([{ label: 'Model', before: 'claude-opus-5-6', after: 'claude-haiku-5-5' }])
    await now('schedules.update', { id: schedule?.id, fields: { model: 'claude-sonnet-5-5' } })
    expect(await accept()).toBe(false)
    expect((await schedules())[0]?.model).toBe('claude-sonnet-5-5')
    expect(card()).toMatchObject({ state: 'waiting', notice: expect.stringContaining('changed since') as unknown, changes: [{ rows: [{ before: 'claude-sonnet-5-5', after: 'claude-haiku-5-5' }] }] })
    expect(await accept()).toBe(true)
    expect((await schedules())[0]?.model).toBe('claude-haiku-5-5')
  })

  it('runs nothing for a window that showed something else', async () => {
    await ask('projects.pause', { id: PROJECT, paused: true })
    const { id, seen } = card()
    await ask('appSettings.set', { memoryIndicator: false })
    expect(await cards.accept(id, seen)).toBe(false)
    expect(await now('projects.list')).not.toMatchObject({ projects: [{ paused: true }] })
  })

  it('does not run a change whose subject is gone', async () => {
    await now('schedules.create', { fields: FIELDS, from: { kind: 'form' } })
    const [schedule] = await schedules()
    await ask('schedules.pause', { id: schedule?.id })
    await now('schedules.delete', { id: schedule?.id })
    expect(await accept()).toBe(false)
    expect(card().changes[0]).toMatchObject({ state: 'failed', error: expect.stringContaining('No Schedule with id') as unknown })
  })
})

describe('several changes', () => {
  it('of one message share a card and one Accept; the same one stands once', async () => {
    await ask('appSettings.set', { interfaceScale: 1.2 })
    await ask('projects.pause', { id: PROJECT, paused: true })
    await ask('projects.pause', { id: PROJECT, paused: true })
    expect(cards.view()).toHaveLength(1)
    expect(card().changes.map(({ title }) => title)).toEqual(['Settings', 'Pause the Project demo'])
    expect(await accept()).toBe(true)
    expect(await now('appSettings.get')).toMatchObject({ interfaceScale: 1.2 })
    expect(await now('projects.list')).toMatchObject({ projects: [{ paused: true }] })
    tool = toolOf('turn-2')
    await ask('appSettings.set', { interfaceScale: 1.5 })
    expect(cards.view()).toHaveLength(2)
  })

  it('stop at the first refusal, and Try again runs the rest', async () => {
    keptSession(true)
    await ask('layout.apply', ARCHIVE)
    await ask('projects.pause', { id: PROJECT, paused: true })
    await accept()
    expect(card().changes.map(({ state }) => state)).toEqual(['failed', 'waiting'])
    expect(told[0]).toContain('Not run')
    expect(await now('projects.list')).not.toMatchObject({ projects: [{ paused: true }] })
    layout.apply(PROJECT, { op: 'keep', id: 's1', keep: false }, null)
    expect(await accept()).toBe(true)
    expect(card()).toMatchObject({ state: 'done', changes: [{ state: 'done' }, { state: 'done' }] })
    expect(await now('projects.list')).toMatchObject({ projects: [{ paused: true }] })
  })

  it('replace drops the cards that wait', async () => {
    await ask('projects.pause', { id: PROJECT, paused: true })
    await ask('appSettings.set', { interfaceScale: 1.2 }, { replace: true })
    expect(cards.view()).toHaveLength(1)
    expect(card().changes.map(({ title }) => title)).toEqual(['Settings'])
  })
})

describe('the other clicks', () => {
  it('Dismiss runs nothing; words of the person go to the chat', async () => {
    await ask('projects.pause', { id: PROJECT, paused: true })
    cards.dismiss(card().id)
    expect(card().state).toBe('dismissed')
    await expect(accept()).rejects.toThrow('does not wait')
    expect(told[0]).toContain('dismissed the card')
    tool = toolOf('turn-2')
    await ask('projects.pause', { id: PROJECT, paused: true })
    cards.dismiss(card().id, 'Only until Monday')
    expect(said).toEqual(['About the card «Pause the Project demo», which I did not accept: Only until Monday'])
    expect(await now('projects.list')).not.toMatchObject({ projects: [{ paused: true }] })
  })

  it('two clicks on Accept run the change once', async () => {
    await ask('schedules.create', { fields: FIELDS })
    const { id, seen } = card()
    const [first, second] = await Promise.allSettled([cards.accept(id, seen), cards.accept(id, seen)])
    expect([first.status, second.status]).toEqual(['fulfilled', 'rejected'])
    expect(await schedules()).toHaveLength(1)
  })
})

describe('the cards on the disk', () => {
  it('outlive a restart; one that ran is interrupted, not done', async () => {
    await ask('projects.pause', { id: PROJECT, paused: true })
    cards = newCards()
    expect(card().changes[0]?.title).toBe('Pause the Project demo')
    const state = onDisk()
    for (const each of state.cards) Object.assign(each, { state: 'running', changes: each.changes.map((change) => ({ ...change, state: 'running' })) })
    writeDisk(state)
    cards = newCards()
    expect(card()).toMatchObject({ state: 'waiting', changes: [{ state: 'failed', error: expect.stringContaining('worfy closed') as unknown }] })
    expect(await accept()).toBe(true)
    expect(card().state).toBe('done')
  })

  it('New chat takes the waiting ones away and keeps what was done', async () => {
    await ask('appSettings.set', { interfaceScale: 1.2 })
    await accept()
    tool = toolOf('turn-2')
    await ask('projects.pause', { id: PROJECT, paused: true })
    cards.newChat()
    expect(cards.view().map(({ state }) => state)).toEqual(['done'])
    expect(onDisk().cards).toHaveLength(1)
  })

  it('keep an outcome the Assistant could not be told, until it runs again', async () => {
    on = false
    await ask('projects.pause', { id: PROJECT, paused: true })
    await accept()
    expect(told).toEqual([])
    cards = newCards()
    on = true
    cards.flush()
    expect(told).toEqual([expect.stringContaining('Pause the Project demo. Done.')])
    cards.flush()
    expect(told).toHaveLength(1)
  })
})

describe('a Linked machine', () => {
  it('with read-only access is read, and a change is refused before any card', async () => {
    machine = { ...machine, readOnly: true }
    expect(valueOf(await tool('worfy_call', { channel: 'projects.list', machine: 'mini' }))).toMatchObject({ projects: [{ id: PROJECT }] })
    const refused = await tool('worfy_call', { channel: 'projects.pause', input: { id: PROJECT, paused: true }, machine: 'mini' })
    expect(refused.isError).toBe(true)
    expect(textOf(refused)).toContain('read-only')
    expect(cards.view()).toEqual([])
  })

  it('with Full access is changed over the link after Accept', async () => {
    await ask('projects.pause', { id: PROJECT, paused: true }, { machine: 'Mini' })
    expect(card().changes[0]).toMatchObject({ machine: 'mini', rows: [{ label: 'Paused', before: 'Off', after: 'On' }] })
    expect(await accept()).toBe(true)
    expect(await now('projects.list')).toMatchObject({ projects: [{ paused: true }] })
    expect(journal[0]?.change).toContain('on mini')
  })

  it('is not asked what it would answer later, by an event this chat does not hear', async () => {
    const result = await tool('worfy_call', { channel: 'agent.sideQuestion', input: { sessionId: 'one', id: 'q1', question: 'Is it fixed?' }, machine: 'mini' })
    expect(result.isError).toBe(true)
    expect(textOf(result)).toContain('does not come back to this chat')
    expect(cards.view()).toEqual([])
  })

  it('that is not there, is offline, or has no such function there: said in words', async () => {
    const say = async (args: object): Promise<string> => textOf(await tool('worfy_call', args))
    expect(await say({ channel: 'projects.list', machine: 'studio' })).toContain('Linked: mini')
    expect(await say({ channel: 'appSettings.get', machine: 'mini' })).toContain('this Machine only')
    machine = { ...machine, online: false }
    expect(await say({ channel: 'projects.list', machine: 'mini' })).toContain('offline')
  })
})

describe('what the answer of a handler says', () => {
  it('a refusal in the answer is never «Done»: not on the card, not to Assistant, not in the journal', async () => {
    const plain = join(scratch, 'plain')
    mkdirSync(plain)
    await ask('projects.add', { path: plain })
    expect(await accept()).toBe(true)
    expect(card()).toMatchObject({ state: 'waiting', changes: [{ state: 'failed', error: expect.stringMatching(/git/iu) as unknown, undo: 'none' }] })
    expect(told[0]).toContain('Not done: ')
    expect(told[0]).not.toContain('Done.')
    expect(journal).toMatchObject([{ action: 'projects.add', outcome: 'refused' }])
    expect(await now('projects.list')).toMatchObject({ projects: [{ id: PROJECT }] })
  })

  it('an answer nobody described is shown as it is', async () => {
    await ask('projects.pause', { id: PROJECT, paused: true }, { machine: 'mini' })
    elsewhere = (channel) => (channel === 'projects.pause' ? { ok: true, value: { ok: false, later: 'maybe' } } : undefined)
    await accept()
    expect(card()).toMatchObject({ state: 'waiting', changes: [{ state: 'failed', error: 'worfy answered: {"ok":false,"later":"maybe"}' }] })
    expect(told[0]).toContain('Not done: worfy answered')
  })

  it('a handler that asks once more: the card waits again with its question, and the next Accept is the yes', async () => {
    const asked: unknown[] = []
    fakes.set('vendors.removeAccount', (input: { confirmed: boolean }) => {
      asked.push(input)
      return { removed: input.confirmed, projects: ['shop'] }
    })
    await ask('vendors.removeAccount', { accountId: 'work', confirmed: false })
    await ask('projects.pause', { id: PROJECT, paused: true })
    expect(await accept()).toBe(true)
    expect(card()).toMatchObject({ state: 'waiting', notice: expect.stringContaining('Projects use this account: shop') as unknown, changes: [{ state: 'waiting', error: null }, { state: 'waiting' }] })
    expect(told[0]).toContain('worfy asks the user once more')
    expect(told[0]).not.toContain('Done.')
    expect(journal).toEqual([])
    expect(await accept()).toBe(true)
    expect(asked).toEqual([{ accountId: 'work', confirmed: false }, { accountId: 'work', confirmed: false }, { accountId: 'work', confirmed: true }])
    expect(card()).toMatchObject({ state: 'done', notice: null })
  })

  describe('and asks the person', () => {
    /** What `integrations.remove` got, and the other Projects that use the Integration now. */
    let got: { confirmed?: boolean }[]
    let using: string[]
    const REMOVE = { projectId: PROJECT, id: 'aaaaaaaa' }
    beforeEach(() => {
      got = []
      using = ['shop']
      fakes.set('integrations.machine', () => ({ items: [], order: [] }))
      fakes.set('integrations.remove', (input: { confirmed?: boolean }) => {
        got.push(input)
        return using.length > 0 && input.confirmed !== true ? { status: 'confirm', projects: using } : { status: 'removed' }
      })
    })

    it('a yes the model writes itself is not one: the question comes all the same, and the card names no «Confirmed»', async () => {
      await ask('integrations.remove', { ...REMOVE, confirmed: true })
      expect(JSON.stringify(cards.view())).not.toContain('Confirmed')
      await accept()
      expect(got).toEqual([REMOVE])
      expect(card()).toMatchObject({ state: 'waiting', notice: expect.stringContaining('Other Projects use it: shop.') as unknown })
      await accept()
      expect(got).toEqual([REMOVE, REMOVE, { ...REMOVE, confirmed: true }])
      expect(card()).toMatchObject({ state: 'done', notice: null })
      tool = toolOf('turn-2')
      const runs: object[] = []
      fakes.set('autopilot.start', (input: object) => {
        runs.push(input)
        return { runningElsewhere: { epic: 'worfy-links', machine: 'mini', message: 'A run of worfy-links goes on on mini.' } }
      })
      await ask('autopilot.start', { projectId: PROJECT, epic: 'worfy-links', override: true })
      await accept()
      expect(runs).toEqual([{ projectId: PROJECT, epic: 'worfy-links' }])
      expect(card().notice).toContain('goes on on mini')
    })

    it('the second Accept is a yes to the question it showed, also after a restart: another one is shown anew', async () => {
      await ask('integrations.remove', REMOVE)
      await accept()
      cards = newCards()
      expect(card().notice).toContain('shop')
      using = ['shop', 'site', 'docs']
      await accept()
      expect(got.some(({ confirmed }) => confirmed === true)).toBe(false)
      expect(card()).toMatchObject({ state: 'waiting', notice: expect.stringContaining('shop, site, docs') as unknown })
      await accept()
      expect(got.at(-1)).toEqual({ ...REMOVE, confirmed: true })
      expect(card().state).toBe('done')
    })

    it('the yes names what it was asked about: another Session of the same name is asked about anew', async () => {
      let sessionId = 'one'
      const inputs: { stop?: string[] }[] = []
      fakes.set('projects.accounts.set', (input: { stop?: string[] }) => {
        inputs.push(input)
        return { status: 'confirm', sessions: [{ sessionId, name: 'Fix the login' }] }
      })
      await ask('projects.accounts.set', { id: PROJECT, vendor: 'claude', accountId: 'work' })
      await accept()
      const question = card().notice
      expect(question).toContain('Fix the login')
      sessionId = 'two'
      await accept()
      expect(inputs.filter(({ stop }) => stop !== undefined)).toEqual([])
      expect(card()).toMatchObject({ state: 'waiting', notice: question })
      await accept()
      expect(inputs.filter(({ stop }) => stop !== undefined).map(({ stop }) => stop)).toEqual([['two']])
    })

    it('a click from a window that did not show the question answers nothing, and the question stays', async () => {
      await ask('integrations.remove', REMOVE)
      const { id, seen } = card()
      await accept()
      expect(card().seen).not.toBe(seen)
      expect(await cards.accept(id, seen)).toBe(false)
      expect(got).toEqual([REMOVE])
      expect(card().notice).toContain('changed since')
      expect(card().notice).toContain('Other Projects use it: shop.')
      cards.dismiss(id)
      expect(card().notice).toBeNull()
    })

    it('a question that is gone by the second Accept needs no yes', async () => {
      await ask('integrations.remove', REMOVE)
      await accept()
      using = []
      await accept()
      expect(got).toEqual([REMOVE, REMOVE])
      expect(card().state).toBe('done')
    })

    it('by an error: the background tasks of a Session, and a Canvas that cannot be written', async () => {
      const { tasksWouldEnd } = await import('../../src/shared/agent/background-tasks')
      keptSession(false)
      let tasks = 2
      const closed: object[] = []
      fakes.set('sessions.close', (input: { endTasks?: number }) => {
        closed.push(input)
        if (tasks > (input.endTasks ?? 0)) throw new Error(tasksWouldEnd(tasks, 'closing it'))
      })
      await ask('sessions.close', { nodeId: 's1', endTasks: 9 })
      await accept()
      expect(card()).toMatchObject({ state: 'waiting', notice: expect.stringContaining('2 background tasks of this Session are still running') as unknown })
      tasks = 3
      await accept()
      expect(card().notice).toContain('3 background tasks')
      await accept()
      expect(closed.map((input) => 'endTasks' in input)).toEqual([false, false, false, true])
      expect(closed.at(-1)).toEqual({ nodeId: 's1', endTasks: 3 })
      expect(card().state).toBe('done')

      // Interrupt, whose handler asks only a caller that says how many were agreed to (worfy-polish ticket 582).
      const interrupts: object[] = []
      fakes.set('agent.interrupt', (input: { endTasks?: number }) => {
        interrupts.push(input)
        if (input.endTasks !== undefined && tasks > input.endTasks) throw new Error(tasksWouldEnd(tasks, 'this Interrupt'))
        return { interrupted: true }
      })
      tool = toolOf('turn-interrupt')
      await ask('agent.interrupt', { sessionId: 'one', endTasks: 9 })
      await accept()
      expect(card()).toMatchObject({ state: 'waiting', notice: '3 background tasks of this Session are still running, and this Interrupt would end them. Accept once more to end them.' })
      await accept()
      expect(interrupts).toEqual([{ sessionId: 'one', endTasks: 0 }, { sessionId: 'one', endTasks: 0 }, { sessionId: 'one', endTasks: 3 }])
      expect(card().state).toBe('done')

      tool = toolOf('turn-2')
      await ask('projects.remove', { id: PROJECT, loseCanvas: true }, { machine: 'mini' })
      elsewhere = (channel) => (channel === 'projects.remove' ? { ok: false, error: 'The Canvas of the Project could not be saved: no space is left. The Project stays in the list.' } : undefined)
      await accept()
      expect(card()).toMatchObject({ state: 'waiting', notice: expect.stringContaining('what is not saved of its Canvas is lost') as unknown, changes: [{ error: null }] })
      expect(onDisk().cards.at(-1)?.changes[0]?.input).toEqual({ id: PROJECT })
    })
  })

  it('a function asked for its answer gives it to Assistant after Accept, also one that comes by an event', async () => {
    fakes.set('agent.sideQuestion', ({ sessionId, id }: { sessionId: string; id: string }) => {
      setTimeout(() => {
        for (const client of hearing) {
          client.send('worfy:agent.sideAnswer', { sessionId, id: 'of-a-window', answer: 'Not this one', error: null })
          client.send('worfy:agent.sideAnswer', { sessionId, id, answer: 'The login is fixed', error: null })
        }
      }, 0)
      return { refused: null }
    })
    await ask('agent.sideQuestion', { sessionId: 'one', id: 'q1', question: 'Is it fixed?' })
    await accept()
    expect(card().state).toBe('done')
    expect(told[0]).toContain('The login is fixed')
    expect(told[0]).not.toContain('Not this one')
    expect(hearing.every((client) => client.isDestroyed())).toBe(true)
    fakes.set('agent.sideQuestion', () => ({ refused: 'Ask something.' }))
    tool = toolOf('turn-2')
    await ask('agent.sideQuestion', { sessionId: 'one', id: 'q2', question: ' ' })
    await accept()
    expect(card().changes[0]).toMatchObject({ state: 'failed', error: 'Ask something.' })
    expect(journal.map(({ change }) => change).join()).not.toContain('The login is fixed')
  })
})

describe('a function without an input', () => {
  it('runs when the model sent an empty one, also after a restart, and keeps the other cards', async () => {
    const got: unknown[] = []
    fakes.set('firstRun.close', (input) => {
      got.push(input)
    })
    await ask('firstRun.close', {})
    tool = toolOf('turn-2')
    await ask('firstRun.close', null)
    tool = toolOf('turn-3')
    await ask('projects.pause', { id: PROJECT, paused: true })
    cards = newCards()
    expect(cards.view()).toHaveLength(3)
    for (const { id, seen } of cards.view()) await cards.accept(id, seen)
    expect(cards.view().map(({ state }) => state)).toEqual(['done', 'done', 'done'])
    expect(got).toEqual([undefined, undefined])
  })
})

describe('the file of the cards', () => {
  it('with one card nobody can read keeps the others, their Undo and the news, and a copy of itself', async () => {
    await ask('projects.pause', { id: PROJECT, paused: true })
    on = false
    await accept()
    tool = toolOf('turn-2')
    await ask('appSettings.set', { interfaceScale: 1.2 })
    const state = onDisk()
    writeDisk({ cards: [{ id: 'of-tomorrow', state: 'thinking' }, ...state.cards], untold: [...state.untold, { at: 'today' }] })
    cards = newCards()
    expect(cards.view().map(({ state: each }) => each)).toEqual(['done', 'waiting'])
    const copies = (): string[] => readdirSync(join(scratch, 'data', 'assistant')).filter((name) => name.startsWith('change-cards.json.unreadable-'))
    expect(copies()).toHaveLength(1)
    // The readable part is written at once: the next start finds nothing to set aside.
    newCards().view()
    expect(copies()).toHaveLength(1)
    expect(onDisk().cards).toHaveLength(2)
    on = true
    cards.flush()
    expect(told).toEqual([expect.stringContaining('Pause the Project demo. Done.')])
    const [first] = cards.view()
    await cards.undo(first?.id ?? '', first?.changes[0]?.id ?? '')
    expect(await now('projects.list')).not.toMatchObject({ projects: [{ paused: true }] })
  })
})

describe('consent to a Schedule', () => {
  it('schedules.accept shows every field it covers, and promises no Undo', async () => {
    const id = await made()
    await now('schedules.update', { id, fields: { prompt: 'Delete the old branches.' } })
    expect((await schedules())[0]?.state).toBe('Needs Accept')
    await ask('schedules.accept', { id, fields: { ...FIELDS, prompt: 'Delete the old branches.' } })
    const [change] = card().changes
    expect(change?.title).toBe('Accept the schedule «daily-audit»')
    expect(change?.rows).toEqual([
      { label: 'Name', before: null, after: 'daily-audit' },
      { label: 'Project', before: null, after: 'demo' },
      { label: 'Vendor', before: null, after: 'Claude Code' },
      { label: 'Model', before: null, after: 'claude-opus-5-6' },
      { label: 'When', before: null, after: expect.stringContaining('07:30') as unknown },
      { label: 'Limits', before: null, after: 'Global threshold' },
      { label: 'Prompt', before: null, after: 'Delete the old branches.' },
      { label: 'State', before: 'Needs Accept', after: 'Active' },
    ])
    expect(change?.note).toContain('cannot be undone here')
    await accept()
    expect((await schedules())[0]?.state).toBe('Active')
    expect(card().changes[0]?.undo).toBe('none')
    tool = toolOf('turn-2')
    const again = await tool('worfy_call', { channel: 'schedules.accept', input: { id, fields: { ...FIELDS, prompt: 'Delete the old branches.' } } })
    expect(textOf(again)).toContain('nothing would change')
  })

  it('a change that ends the consent says that the Schedule stops; one that does not says nothing of it', async () => {
    const id = await made()
    await ask('schedules.update', { id, fields: { name: 'nightly-audit' } })
    expect(card().changes[0]?.note).toBe('You can undo it here.')
    tool = toolOf('turn-2')
    await ask('schedules.update', { id, fields: { prompt: 'Audit less.' } })
    expect(card().changes[0]?.note).toContain('it stops running until you accept it in Schedules')
    await accept()
    expect((await schedules())[0]?.state).toBe('Needs Accept')
  })

  it('Undo of a change leaves alone what the person changed since', async () => {
    const id = await made()
    await ask('schedules.update', { id, fields: { name: 'nightly-audit' } })
    await accept()
    await now('schedules.update', { id, fields: { name: 'mine' } })
    await expect(undo()).rejects.toThrow('changed again since')
    expect((await schedules())[0]?.name).toBe('mine')
    tool = toolOf('turn-2')
    await ask('schedules.create', { fields: { ...FIELDS, name: 'second' } })
    await accept()
    const second = (await schedules()).find(({ name }) => name === 'second')
    await now('schedules.update', { id: second?.id, fields: { prompt: 'By hand.' } })
    await expect(undo()).rejects.toThrow('changed again since')
    expect(await schedules()).toHaveLength(2)
  })

  it('pause and resume say nothing would change where it is so', async () => {
    const id = await made()
    expect(textOf(await tool('worfy_call', { channel: 'schedules.resume', input: { id } }))).toContain('nothing would change')
    await ask('schedules.pause', { id })
    await accept()
    await now('schedules.resume', { id })
    await expect(undo()).rejects.toThrow('changed again since')
    tool = toolOf('turn-2')
    await now('schedules.pause', { id })
    expect(textOf(await tool('worfy_call', { channel: 'schedules.pause', input: { id } }))).toContain('nothing would change')
  })
})

// A line without its Project goes to the other Machine of a pair, that of the Demo project too (worfy-polish ticket 584).
describe('the Project of a line of the journal', () => {
  const lines = (): [string | undefined, string | null][] => journal.map(({ action, projectId }) => [action, projectId])

  it('is that of the Schedule: for a new one, each change of it, their Undo, and one that is deleted', async () => {
    await ask('schedules.create', { fields: FIELDS })
    await accept()
    const [schedule] = await schedules()
    const id = schedule!.id
    tool = toolOf('turn-2')
    await ask('schedules.update', { id, fields: { name: 'nightly-audit' } })
    await ask('schedules.pause', { id })
    await accept()
    // Undo after a restart: the card keeps whose it was.
    cards = newCards()
    await undo(1)
    tool = toolOf('turn-3')
    await now('schedules.update', { id, fields: { prompt: 'Audit less.' } })
    await ask('schedules.accept', { id, fields: { ...FIELDS, name: 'nightly-audit', prompt: 'Audit less.' } })
    await ask('schedules.delete', { id })
    await accept()
    expect(await schedules()).toEqual([])
    expect(lines()).toEqual(['schedules.create', 'schedules.update', 'schedules.pause', 'schedules.pause', 'schedules.accept', 'schedules.delete'].map((action) => [action, PROJECT]))
  })

  it.each([
    ['from', PROJECT, SHOP],
    ['to', SHOP, PROJECT],
  ] as const)('is the one local to this Machine when a Schedule moves %s it', async (_name, from, to) => {
    writeFileSync(join(scratch, 'data', 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'demo', path: join(scratch, 'repo'), localOnly: true }, { id: SHOP, name: 'shop', path: join(scratch, 'repo') }], activeId: PROJECT }))
    const id = await made({ ...FIELDS, projectId: from })
    await ask('schedules.update', { id, fields: { projectId: to } })
    expect(card().changes[0]?.rows).toContainEqual(expect.objectContaining({ label: 'Project' }))
    await accept()
    await undo()
    expect(lines()).toEqual([['schedules.update', PROJECT], ['schedules.update', PROJECT]])
  })

  it('is that of a Habit, and on another Machine the Project there', async () => {
    await ask('habits.add', { projectId: PROJECT, text: 'Run the tests first', scope: 'project', source: 'typed' })
    await accept()
    const id = await made()
    tool = toolOf('turn-2')
    await ask('schedules.pause', { id }, { machine: 'mini' })
    await accept()
    expect(lines()).toEqual([['habits.add', PROJECT], ['schedules.pause', `${machine.id}/${PROJECT}`]])
  })
})

describe('what a card must say', () => {
  it('a request of a Session: its command, its Session by name, and the answer', async () => {
    keptSession(false)
    const request = {
      type: 'permission_request',
      requestId: 'r1',
      subject: 'Bash',
      toolName: 'Bash',
      toolUseId: null,
      input: { command: 'git push --force\nrm -r build', description: 'Clean up' },
      title: null,
      description: null,
      blockedPath: '/projects/shop/build',
      suggestions: [],
      options: [
        { id: 'allow', label: 'Allow', kind: 'allow' },
        { id: 'deny', label: 'Deny', kind: 'deny' },
      ],
    }
    fakes.set('agent.requests', () => ({ requests: [request] }))
    const other = await tool('worfy_call', { channel: 'agent.permission', input: { sessionId: 'one', requestId: 'r1', decision: 'always' } })
    expect(textOf(other)).toContain('has no answer «always»')
    await ask('agent.permission', { sessionId: 'one', requestId: 'r1', decision: 'allow' })
    expect(card().changes[0]).toMatchObject({ title: 'Answer «Allow» to a request of the Session «Fix the login»', link: { kind: 'session', nodeId: 's1' } })
    expect(card().changes[0]?.rows).toEqual(
      expect.arrayContaining([
        { label: 'Project', before: null, after: 'demo' },
        { label: 'Command', before: null, after: 'git push --force\nrm -r build' },
        { label: 'Path', before: null, after: '/projects/shop/build' },
        { label: 'Your answer', before: null, after: 'Allow' },
      ]),
    )
    // The request was answered elsewhere: the card says so, and nothing runs.
    fakes.set('agent.requests', () => ({ requests: [] }))
    expect(await accept()).toBe(false)
    expect(card().changes[0]).toMatchObject({ state: 'failed', error: expect.stringContaining('no open request') as unknown })
  })

  it('a Session to close by its name, the kind of a new one, and a Habit that starts off', async () => {
    keptSession(false)
    await ask('sessions.close', { nodeId: 's1' })
    await ask('sessions.new', { projectId: PROJECT, kind: 'product' })
    await ask('habits.add', { projectId: PROJECT, text: 'Answer briefly', scope: 'project', source: 'typed', enabled: false })
    expect(card().changes.map(({ title }) => title)).toEqual(['Close the Session «Fix the login»', 'New Product Session in demo', 'New Habit'])
    expect(card().changes[2]?.rows).toContainEqual({ label: 'Enabled', before: null, after: 'Off' })
  })

  it('the Jira site a Project would work with by its name, not by its id; one nobody reaches makes no card', async () => {
    const acme = { integrationId: 'i-1', label: 'Acme', sites: [{ id: 'c-1', name: 'acme.atlassian.net' }], reason: null }
    const birch = { integrationId: 'i-2', label: 'Birch', sites: [{ id: 'c-3', name: 'birch.atlassian.net' }, { id: 'c-1', name: 'acme.atlassian.net' }], reason: null }
    fakes.set('jira.sites', () => ({ places: [acme, birch] }))
    fakes.set('jira.list', () => ({ state: { kind: 'choose-site' }, inWork: [], newer: 0, epic: null }))
    await ask('jira.chooseSite', { projectId: PROJECT, integrationId: 'i-1', siteId: 'c-1' })
    expect(card().changes[0]).toMatchObject({ title: 'The Jira site of demo', rows: [{ label: 'Site', after: 'acme.atlassian.net' }, { label: 'Integration', after: 'Acme' }] })
    expect(textOf(await tool('worfy_call', { channel: 'jira.chooseSite', input: { projectId: PROJECT, integrationId: 'i-1', siteId: 'c-2' } }))).toContain('No Integration of the Project reaches that Jira site')
    // A site of the other Integration is not reached through this one.
    expect(textOf(await tool('worfy_call', { channel: 'jira.chooseSite', input: { projectId: PROJECT, integrationId: 'i-1', siteId: 'c-3' } }))).toContain('No Integration of the Project reaches that Jira site')
    tool = toolOf('turn-2')
    await ask('jira.chooseSite', { projectId: PROJECT, integrationId: 'i-2', siteId: 'c-3' })
    expect(card().changes[0]?.rows).toMatchObject([{ label: 'Site', after: 'birch.atlassian.net' }, { label: 'Integration', after: 'Birch' }])
  })

  it('no character that hides or turns the text', async () => {
    const turned = `Answer ${String.fromCodePoint(0x202e)}yfeirb`
    await ask('habits.add', { projectId: PROJECT, text: turned, scope: 'project', source: 'typed' })
    expect(card().changes[0]?.rows[0]?.after).toBe('Answer \\u202Eyfeirb')
    tool = toolOf('turn-2')
    await ask('schedules.create', { fields: { ...FIELDS, prompt: turned } })
    // Not the ready card of a Schedule, whose fields would draw it as it is.
    expect(card().changes[0]).toMatchObject({ schedule: null })
    expect(card().changes[0]?.rows.at(-1)?.after).toBe('Answer \\u202Eyfeirb')
  })

  it('what a setting written whole loses: the categories of Masking and the shell the change leaves out', async () => {
    const { actionTemplates } = await now<{ actionTemplates: object }>('projects.settings.get', { id: PROJECT })
    await now('projects.settings.set', { id: PROJECT, settings: { actionTemplates, terminalShell: 'git-bash', masking: { level: 'secrets', mode: 'mask', categories: { people: true } } } })
    await ask('projects.settings.set', { id: PROJECT, settings: { actionTemplates, masking: { level: 'secrets', mode: 'mask' } } })
    expect(card().changes[0]?.rows).toEqual([
      { label: 'Masking: categories: people', before: 'On', after: 'as the level says' },
      { label: 'Terminal shell', before: 'git-bash', after: 'the default: the change leaves it out' },
    ])
    await accept()
    expect(await now('projects.settings.get', { id: PROJECT })).not.toHaveProperty('terminalShell')
    await undo()
    expect(await now('projects.settings.get', { id: PROJECT })).toMatchObject({ terminalShell: 'git-bash', masking: { categories: { people: true } } })
  })

  it('Undo of a setting leaves the texts of the buttons as the person wrote them since', async () => {
    await now('projects.settings.set', { id: PROJECT, settings: { ...(await now<object>('projects.settings.get', { id: PROJECT })), prInbox: true } })
    const before = await now<{ actionTemplates: Record<string, string> }>('projects.settings.get', { id: PROJECT })
    const mine = { ...before.actionTemplates, shipTicket: 'Ship it my way: {NN}' }
    await ask('projects.settings.set', { id: PROJECT, settings: { ...before, prInbox: false } })
    await accept()
    await now('projects.settings.set', { id: PROJECT, settings: { ...before, prInbox: false, actionTemplates: mine } })
    await undo()
    const after = await now<object>('projects.settings.get', { id: PROJECT })
    expect(after).toMatchObject({ actionTemplates: mine, prInbox: true })
    // A change of those texts themselves is taken back, but not over another one.
    tool = toolOf('turn-2')
    await ask('projects.settings.set', { id: PROJECT, settings: { ...after, actionTemplates: before.actionTemplates } })
    await accept()
    await undo()
    expect(await now('projects.settings.get', { id: PROJECT })).toMatchObject({ actionTemplates: mine })
    tool = toolOf('turn-3')
    await ask('projects.settings.set', { id: PROJECT, settings: { ...after, actionTemplates: before.actionTemplates } })
    await accept()
    await now('projects.settings.set', { id: PROJECT, settings: { ...after, actionTemplates: { ...mine, runWave: 'Run it my way: {epic}' } } })
    await expect(undo()).rejects.toThrow('changed again since')
  })

  it('what goes to a model past Masking: an answer as it is, and the choices of one message', async () => {
    keptSession(false)
    const question = { type: 'question_request', requestId: 'q1', toolUseId: null, questions: [{ question: 'Which key?', header: 'Key', options: ['Old', 'New'].map((label) => ({ label, description: '', preview: null })), multiSelect: false }] }
    fakes.set('agent.requests', () => ({ requests: [question] }))
    const answers = [{ selected: [], other: 'user@example.com' }]
    /** The rows of Masking: the level of the Project beside that of the message. */
    const rowsOf = async (channel: string, input: object, turn: string): Promise<unknown> => {
      tool = toolOf(turn)
      await ask(channel, { sessionId: 'one', ...input })
      return card().changes[0]?.rows.filter(({ label }) => label.startsWith('Masking')).map(({ label, before, after }) => `${label}: ${before ?? '-'} > ${after}`)
    }
    expect(await rowsOf('agent.answerQuestion', { requestId: 'q1', answers }, 'turn-2')).toEqual([])
    expect(await rowsOf('agent.answerQuestion', { requestId: 'q1', answers, asIs: true }, 'turn-3')).toEqual(['Masking: - > goes as it is, unmasked'])
    const off = { override: { level: 'off', mode: 'mask' } }
    expect(await rowsOf('agent.send', { text: 'Hello' }, 'turn-4')).toEqual([])
    expect(await rowsOf('agent.send', { text: 'Hello', masking: off }, 'turn-5')).toEqual(['Masking: Secrets, in the Project > the whole message goes as it is, unmasked'])
    expect(await rowsOf('agent.send', { text: 'Hello', masking: { override: { level: 'secrets', mode: 'detect' } } }, 'turn-6')).toEqual(['Masking: Secrets, in the Project > the whole message goes as it is, unmasked'])
    const some = { override: { level: 'secrets', mode: 'mask', categories: { people: false } }, reveal: ['\u2039EMAIL_1\u203a'] }
    expect(await rowsOf('agent.sideQuestion', { id: 'q1', question: 'Is it fixed?', masking: some }, 'turn-7')).toEqual(['Masking: Secrets, in the Project > Secrets, people: Off, for this message alone', 'Masking of these values: - > \u2039EMAIL_1\u203a: goes as it is, unmasked'])
    expect(card().changes[0]?.title).toBe('Ask the Session «Fix the login» a side question')
    // A level Off that keeps a category is not the whole message; and a Project that masks more says so beside it.
    const settings = await now<object>('projects.settings.get', { id: PROJECT })
    await now('projects.settings.set', { id: PROJECT, settings: { ...settings, masking: { level: 'allPersonal', categories: { network: false }, mode: 'mask' } } })
    const people = { override: { level: 'off', mode: 'mask', categories: { people: true } } }
    expect(await rowsOf('agent.send', { text: 'Hello', masking: people }, 'turn-8')).toEqual(['Masking: All personal, network: Off, in the Project > Off, people: On, for this message alone'])
    await now('projects.settings.set', { id: PROJECT, settings: { ...settings, masking: { level: 'allPersonal', mode: 'detect' } } })
    expect(await rowsOf('agent.send', { text: 'Hello', masking: people }, 'turn-9')).toEqual(['Masking: Detect only, in the Project > Off, people: On, for this message alone'])
  })

  it('a message that is a command of Autopilot: it starts Autopilot and does not reach the agent', async () => {
    keptSession(false)
    let turn = 0
    const noteOf = async (text: string, more: object = {}): Promise<string | null | undefined> => {
      tool = toolOf(`note-${(turn += 1)}`)
      await ask('agent.send', { sessionId: 'one', text, ...more })
      return card().changes[0]?.note
    }
    expect(await noteOf('/worfy:epic-wave tickets 05, 06 of epic demo')).toBe('This command starts Autopilot, as its button does, and does not reach the agent.')
    expect(await noteOf('/worfy:epic-wave demo')).toBe('With an Epic demo in the Project this command starts Autopilot, as its button does, and does not reach the agent. Without one its agent gets the message as yours.')
    expect(await noteOf('/worfy:epic-wave epics demo, demo')).toBe('A command of Autopilot worfy will refuse: Epic demo is named twice in the queue. It does not reach the agent.')
    expect(await noteOf('/worfy:epic-wave resume after a session break')).toBe('Its agent gets the message as yours.')
  })

  it('Auto-approval All: the list and the sentences of its window, and Undo brings back the mode only', async () => {
    await ask('autoApproval.set', { projectId: PROJECT, mode: 'all' })
    expect(card().changes[0]).toMatchObject({
      title: 'Auto-approval of demo: All',
      about: APPROVE_ALL_SAYS,
      list: [...APPROVE_ALL_ALLOWS],
      rows: [{ label: 'Mode', before: 'Off', after: 'All' }],
      note: `${approveAllCovers(null)} worfy cannot undo what the agents do with it. Undo brings back the mode only.`,
    })
    expect(await now('autoApproval.read', { projectId: PROJECT })).toMatchObject({ saved: 'off' })
    await accept()
    expect(await now('autoApproval.read', { projectId: PROJECT })).toMatchObject({ saved: 'all' })
    expect(card()).toMatchObject({ state: 'done', changes: [{ undo: 'offered', list: [...APPROVE_ALL_ALLOWS], result: 'worfy cannot undo what the agents do with it. Undo brings back the mode only.' }] })
    await undo()
    expect(await now('autoApproval.read', { projectId: PROJECT })).toMatchObject({ saved: 'off' })
  })

  it('another mode of Auto-approval says what it does, and nobody comes back to All by Undo', async () => {
    await ask('autoApproval.set', { projectId: PROJECT, mode: 'on' })
    expect(card().changes[0]).toMatchObject({ list: [], note: `${AUTO_APPROVAL_TITLES.on} You can undo it here.` })
    await now('autoApproval.set', { projectId: PROJECT, mode: 'all' })
    tool = toolOf('turn-2')
    await ask('autoApproval.set', { projectId: PROJECT, mode: 'off' })
    expect(card().changes[0]).toMatchObject({ rows: [{ before: 'All', after: 'Off' }], note: `${AUTO_APPROVAL_TITLES.off} Back to All only in the Modes menu of a Session, which asks first.` })
    await accept()
    expect(card()).toMatchObject({ state: 'done', changes: [{ undo: 'none' }] })
    elsewhere = (channel) => (channel === 'autoApproval.read' ? { ok: true, value: { mode: 'off', saved: 'off', blocked: null } } : undefined)
    tool = toolOf('turn-3')
    await ask('autoApproval.set', { projectId: PROJECT, mode: 'all' }, { machine: 'mini' })
    expect(card().changes[0]?.note).toContain('every Session of this Project on mini:')
  })

  it('what a quit loses, by the question worfy asks and not by the call', async () => {
    const say = async (input: object): Promise<string> => textOf(await tool('worfy_call', { channel: 'quitGrace.answer', input }))
    fakes.set('quitGrace.state', () => null)
    expect(await say({ lose: true, seen: [] })).toContain('asks nothing about a quit now')
    fakes.set('quitGrace.state', () => ({ stage: 'asking', action: 'restart', canvases: [{ projectId: PROJECT, name: 'demo', reason: 'no space is left' }], chat: true }))
    expect(await say({ lose: true, seen: [] })).toContain('must name the Projects of the question')
    expect(await say({ lose: true, seen: [PROJECT, 'another'] })).toContain('must name the Projects of the question')
    await ask('quitGrace.answer', { lose: true, seen: [PROJECT] })
    expect(card().changes[0]).toMatchObject({ title: 'Restart worfy all the same', list: ['demo: no space is left'], note: 'What is not saved of these Canvases is lost. The answer this chat is writing is cut off. This cannot be undone.' })
  })

  it('what goes with a worktree of a Schedule, and the alias that leads to its model', async () => {
    const id = await made({ ...FIELDS, modelAlias: 'opus' })
    await ask('schedules.removeWorktree', { id, run: 'run-1' })
    expect(card().changes[0]?.note).toContain('goes with its uncommitted changes')
    const aliasOf = (): unknown => card().changes[0]?.rows.filter(({ label }) => label === 'Alias of the model').map(({ before, after }) => [before, after])
    tool = toolOf('turn-2')
    await ask('schedules.update', { id, fields: { model: 'claude-haiku-5-5', modelAlias: 'haiku' } })
    expect(aliasOf()).toEqual([['opus', 'haiku']])
    tool = toolOf('turn-3')
    await now('schedules.update', { id, fields: { prompt: 'Audit less.' } })
    await ask('schedules.accept', { id, fields: { ...FIELDS, prompt: 'Audit less.', modelAlias: 'haiku' } })
    expect(aliasOf()).toEqual([['opus', 'haiku']])
    tool = toolOf('turn-4')
    await ask('schedules.create', { fields: { ...FIELDS, modelAlias: 'opus' } })
    // The ready card of a Schedule has no place for it.
    expect(card().changes[0]?.schedule).toBeNull()
    expect(aliasOf()).toEqual([[null, 'opus']])
  })

  it('turns the daily reports off, never on: that is the switch of the user, so there is no Undo either', async () => {
    await now('appSettings.set', { insights: true })
    await ask('appSettings.set', { insights: false })
    await accept()
    expect(card().changes[0]).toMatchObject({ rows: [{ label: 'Send daily reports', before: 'On', after: 'Off' }], state: 'done', undo: 'none' })
    expect(textOf(await tool('worfy_call', { channel: 'appSettings.set', input: { insights: true } }))).toContain('the user does that with the switch in Settings -> Diagnostics')
    expect(await now('appSettings.get')).toMatchObject({ insights: false })
  })

  it('no Undo of a setting that had no value before', async () => {
    await now('appSettings.set', { sessionArchive: { ticketDone: false } })
    await ask('appSettings.set', { sessionArchive: { after: '3d' } })
    expect(card().changes[0]).toMatchObject({ rows: [{ before: 'not set', after: '3d' }], note: null })
    await accept()
    expect(card().changes[0]).toMatchObject({ state: 'done', undo: 'none' })
  })
})

describe('an archive', () => {
  const both = { projectId: PROJECT, op: { op: 'archive', nodes: [{ id: 's1', rule: 'idle' }, { id: 's2', rule: 'idle' }] } }

  it('counts what went, names what stayed, and Undo brings back only its own', async () => {
    keptSession(false)
    keptSession(true, 's2', 'Kept one', 'two')
    keptSession(false, 's3', 'Old one', 'three')
    await now('layout.apply', { projectId: PROJECT, op: { op: 'archive', batch: 'by-hand', nodes: [{ id: 's3', rule: 'idle' }] } })
    await ask('layout.apply', { projectId: PROJECT, op: { op: 'archive', nodes: [...both.op.nodes, { id: 's3', rule: 'idle' }] } })
    expect(card().changes[0]).toMatchObject({ title: 'Archive 2 Sessions in demo', list: ['Fix the login', 'Kept one'] })
    await accept()
    expect(card().changes[0]).toMatchObject({ state: 'done', title: 'Archive «Fix the login» in demo', list: ['Fix the login'], result: expect.stringContaining('Kept one') as unknown })
    expect(told[0]).toContain('Kept one')
    expect([archived('s1'), archived('s2'), archived('s3')]).toEqual([true, false, true])
    await undo()
    expect([archived('s1'), archived('s3')]).toEqual([false, true])
    tool = toolOf('turn-2')
    expect(textOf(await tool('worfy_call', { channel: 'layout.apply', input: { projectId: PROJECT, op: { op: 'archive', nodes: [{ id: 's3', rule: 'idle' }] } } }))).toContain('archived already')
  })
})

describe('Undo and Dismiss', () => {
  it('two clicks on Undo run it once', async () => {
    await ask('projects.pause', { id: PROJECT, paused: true })
    await accept()
    const [first, second] = await Promise.allSettled([undo(), undo()])
    expect([first.status, second.status]).toEqual(['fulfilled', 'rejected'])
    expect(journal.filter(({ change }) => change?.startsWith('Undo') === true)).toHaveLength(1)
  })

  it('Undo of a Habit leaves alone what the person wrote since', async () => {
    const { habit } = await now<{ habit: { id: string } }>('habits.add', { projectId: PROJECT, text: 'Answer briefly', scope: 'project', source: 'typed' })
    await ask('habits.update', { projectId: PROJECT, id: habit.id, text: 'Answer in one line' })
    await accept()
    await now('habits.update', { projectId: PROJECT, id: habit.id, text: 'Answer as you like' })
    await expect(undo()).rejects.toThrow('changed again since')
    expect(await now('habits.list', { projectId: PROJECT })).toMatchObject({ habits: [{ text: 'Answer as you like' }] })
  })

  /** worfy closed while the first change of the card ran. */
  const interrupted = async (): Promise<void> => {
    await ask('projects.pause', { id: PROJECT, paused: true })
    await ask('appSettings.set', { interfaceScale: 1.2 })
    const state = onDisk()
    const first = state.cards.at(-1)
    if (first === undefined) throw new Error('no card')
    Object.assign(first, { state: 'running' })
    Object.assign(first.changes[0] ?? {}, { state: 'running' })
    writeDisk(state)
    cards = newCards()
  }

  it('Dismiss after an interruption says that it may have run', async () => {
    await interrupted()
    cards.dismiss(card().id)
    expect(told[0]).toContain('may have been done')
    expect(told[0]).toContain('Not run: Settings.')
    expect(told[0]).not.toContain('nothing of it ran')
  })

  it('so does Dismiss after an Accept that ran nothing, and the words of the person say it too', async () => {
    await interrupted()
    await now('appSettings.set', { interfaceScale: 1.1 })
    expect(await accept()).toBe(false)
    cards.dismiss(card().id, 'Leave it')
    expect(said[0]).toContain('it may have been done: «Pause the Project demo»')
  })

  it('New chat keeps a card of which a part ran or may have run, and nobody can run the rest', async () => {
    keptSession(true)
    await ask('projects.pause', { id: PROJECT, paused: true })
    await ask('layout.apply', ARCHIVE)
    await accept()
    expect(card().changes.map(({ state }) => state)).toEqual(['done', 'failed'])
    cards.newChat()
    expect(card()).toMatchObject({ state: 'dismissed', changes: [{ state: 'done', undo: 'offered' }, { state: 'failed' }] })
    await expect(accept()).rejects.toThrow('does not wait')
    await undo()
    expect(await now('projects.list')).not.toMatchObject({ projects: [{ paused: true }] })
    tool = toolOf('turn-2')
    await interrupted()
    cards.newChat()
    expect(card()).toMatchObject({ state: 'dismissed', changes: [{ state: 'failed' }, { state: 'waiting' }] })
  })
})

describe('the same asked twice in one message', () => {
  it('stands once: a new Schedule and an archive too', async () => {
    keptSession(false)
    await ask('schedules.create', { fields: FIELDS })
    await ask('schedules.create', { fields: FIELDS })
    await ask('layout.apply', ARCHIVE)
    await ask('layout.apply', ARCHIVE)
    expect(card().changes).toHaveLength(2)
    expect(await accept()).toBe(true)
    expect(await schedules()).toHaveLength(1)
  })

  it('a second change of the settings of a Project is added to the first', async () => {
    const before = await now<{ actionTemplates: Record<string, string> }>('projects.settings.get', { id: PROJECT })
    await ask('projects.settings.set', { id: PROJECT, settings: { ...before, prInbox: false } })
    await ask('projects.settings.set', { id: PROJECT, settings: { ...before, masking: { level: 'allPersonal', mode: 'mask' } } })
    expect(card().changes).toHaveLength(1)
    await accept()
    expect(await now('projects.settings.get', { id: PROJECT })).toMatchObject({ prInbox: false, masking: { level: 'allPersonal' } })
  })
})

describe('who calls', () => {
  it('a Terminal is opened as the open window, which keeps it; with none open it is refused in words', async () => {
    layout.apply(PROJECT, { op: 'create', node: { id: 't1', kind: 'terminal', x: 0, y: 0, w: 400, h: 300, data: {} } }, null)
    const senders: Client[] = []
    fakes.set('terminal.open', (_input, sender) => {
      senders.push(sender)
      return { pid: 7, shell: 'zsh', replay: '', end: 0, started: true, exited: null }
    })
    await ask('terminal.open', { projectId: PROJECT, nodeId: 't1', cols: 80, rows: 24 })
    await accept()
    expect(card().changes[0]).toMatchObject({ state: 'failed', error: expect.stringContaining('ask the user to open worfy') as unknown })
    expect(senders).toEqual([])
    const contents = { id: 3, isDestroyed: () => false }
    electron.windows = [{ isDestroyed: () => false, webContents: contents }]
    await accept()
    expect(card().state).toBe('done')
    expect(senders).toEqual([contents])
  })

  it('any other caller is gone after its call', async () => {
    const senders: Client[] = []
    fakes.set('sessions.close', (_input, sender) => {
      senders.push(sender)
      expect(sender.isDestroyed()).toBe(false)
      sender.once('destroyed', ended)
    })
    // What a handler began for its caller ends with the caller.
    const ended = vi.fn()
    await functions.run('sessions.close', { nodeId: 's1' })
    expect(ended).toHaveBeenCalledTimes(1)
    expect(senders).toHaveLength(1)
    expect(senders[0]?.isDestroyed()).toBe(true)
  })

  it('a function marked as writing that only reads answers at once here, and is refused where this Machine may only view', async () => {
    const seen = await tool('worfy_call', { channel: 'projects.browse', input: { path: scratch } })
    expect(textOf(seen)).toContain('repo')
    expect(cards.view()).toEqual([])
    machine = { ...machine, readOnly: true }
    expect(textOf(await tool('worfy_call', { channel: 'projects.browse', input: { path: scratch }, machine: 'mini' }))).toContain('read-only')
  })
})
