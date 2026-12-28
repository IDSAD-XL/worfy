// The chat of the Assistant over the real handlers of worfy (worfy-polish ticket 557): worfy_call through its server, the
// cards of the changes and the person's clicks, with src/main/ipc/{projects,layout,schedules,app-settings,habits}.ts
// registered as the app registers them, over a mocked `electron` and a temporary WORFY_DATA_DIR. The other Machine is the
// link's own adapter over the same handlers. No model runs; the live Sessions are a stand-in.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangeCards, ChangeCardsFile } from '../../src/main/assistant/calls/cards'
import type { CallMachine, ChatFunctions } from '../../src/main/assistant/calls/calls'
import type { FunctionToolName } from '../../src/main/mcp/calls-server'
import type { LayoutStore } from '../../src/main/layout/store'
import type { McpToolResult } from '../../src/main/vendors/mcp'
import type { ActionJournalLine } from '../../src/shared/assistant/actions'
import type { ChangeCardView } from '../../src/shared/assistant/change-cards'
import type { ScheduleFields } from '../../src/shared/schedules/schedule'
import { removeTestTree, saveLayoutNow } from '../remove'
import { ms } from '../time-scale'

const electron = vi.hoisted(() => ({ windows: [] as unknown[], dialogs: [] as unknown[] }))
vi.mock('electron', () => ({
  app: { on: () => undefined, getVersion: () => '0.2.0', isPackaged: false, getAppPath: () => '/', getPath: () => '/' },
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
      return Promise.resolve({ canceled: true, filePaths: [] })
    },
  },
  shell: {},
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
  safeStorage: { isEncryptionAvailable: () => false },
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))

const PROJECT = 'demo-0a1b2c3d'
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
let file: ChangeCardsFile
let journal: ActionJournalLine[]
let told: string[]
let said: string[]
let on: boolean
let machine: CallMachine
let newCards: () => ChangeCards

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
  vi.resetModules()

  const modules = {
    './app-settings.ts': () => import('../../src/main/ipc/app-settings').then((module) => module.default),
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
    machines: () => [machine],
    callOn: (_id, channel, input) => {
      peer.setAccess(machine.readOnly ? 'read' : 'all')
      return link.call(peer, channel, input, 'mini')
    },
  })
  const catalog = new FunctionCatalog(() => functions.channels())
  file = { cards: [], untold: [] }
  journal = []
  told = []
  said = []
  on = true
  newCards = () =>
    new ChangeCards({
      functions,
      about: (channel) => catalog.about(channel),
      // As the file on the disk: a copy each way.
      store: { read: () => structuredClone(file), write: (state) => void (file = JSON.parse(JSON.stringify(state)) as ChangeCardsFile) },
      now: () => 1_000,
      request: () => 'Please do it',
      record: (line) => void journal.push(line),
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
function keptSession(keep: boolean): void {
  layout.apply(PROJECT, { op: 'create', node: { id: 's1', kind: 'session', x: 0, y: 0, w: 300, h: 120, data: { sessionId: 'one', title: 'Fix the login', origin: 'external', source: 'terminal', cwd: '/p' } } }, null)
  if (keep) layout.apply(PROJECT, { op: 'keep', id: 's1', keep }, null)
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
    expect(card().state).toBe('done')
    expect((electron.dialogs[0] as unknown[])[0]).toBe(window)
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
    const archived = (): boolean => layout.get(PROJECT).layout.nodes.find(({ id }) => id === 's1')?.archived != null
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
    for (const each of file.cards) Object.assign(each, { state: 'running' })
    for (const each of file.cards[0]?.changes ?? []) each.state = 'running'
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
    expect(file.cards).toHaveLength(1)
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

  it('that is not there, is offline, or has no such function there: said in words', async () => {
    const say = async (args: object): Promise<string> => textOf(await tool('worfy_call', args))
    expect(await say({ channel: 'projects.list', machine: 'studio' })).toContain('Linked: mini')
    expect(await say({ channel: 'appSettings.get', machine: 'mini' })).toContain('this Machine only')
    machine = { ...machine, online: false }
    expect(await say({ channel: 'projects.list', machine: 'mini' })).toContain('offline')
  })
})
