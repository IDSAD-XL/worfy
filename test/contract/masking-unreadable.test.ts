// The Masking settings of a Project that cannot be read (owner's decision, worfy-polish ticket 427): no text goes to the
// agent as it is unless the person says so. Over the app's own wiring (appSessionMasking of
// src/main/agent/app-registry.ts) with the Project list, settings.json and the Masking store in a temporary data folder:
// - a damaged settings.json, one worfy has set aside as damaged before, and one that cannot be opened refuse the
//   message with the reason; «Send as is» sends it; a Project that never saved a choice goes by its default;
// - a Save in Project settings is a choice again, the default left as it stands included;
// - a message queued before waits, held, and the chat says why; so does the chat for a message of worfy's own;
// - a Linked machine reads that the history is not shown, and why its message did not go without the reason, which names
//   a file of this Machine;
// - the own words lost with a damaged masking/store.json refuse the same way, until they are saved again, and so does a
//   level of a later build (worfy-polish ticket 437);
// - a Habit goes with no prompt that Masking could not check, the prompt sent as it is included.
// The refused message of Autopilot is in masking-send.test.ts, of a Schedule in masking-next-session.test.ts, of the
// continuation after the Limits in orchestrator-continue.test.ts, and in the input field in masking-input-field.test.tsx.
// The key is put together when the test runs: scripts/check-personal.mjs would see a whole one in the file.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeCall } from '../../src/main/agent/fake-query'
import type { Session, SessionRegistry } from '../../src/main/agent/session'
import type { StoredProject } from '../../src/main/projects/store'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { ProjectMasking } from '../../src/shared/projects/action-templates'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const electron = vi.hoisted(() => ({ quit: [] as (() => void)[] }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getVersion: () => '1.2.3', on: (event: string, listener: () => void) => void (event === 'will-quit' && electron.quit.push(listener)) },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))

/** A GitHub token of the right shape, made up. */
const KEY = `gh${'p'}_${'a1B2c3D4'.repeat(5).slice(0, 36)}`
const TEXT = `Tell Kestrel the key ${KEY}`
const REFUSED = 'Not sent: worfy could not read the Masking settings of the Project'
const DAMAGED = /^Not sent: worfy could not read the Masking settings of the Project: settings\.json was damaged and is kept as settings\.json\.unreadable-\S+\. Check Masking in Project settings and press Save$/u
const OFF: ProjectMasking = { level: 'off', mode: 'mask' }
const WAIT = { timeout: ms(10_000) }

let root = ''
let repo = ''
let app: typeof import('../../src/main/agent/app-registry')
let project: StoredProject
/** settings.json of the Project. */
let file = ''
let registries: SessionRegistry[] = []

const settingsModule = () => import('../../src/main/projects/settings')
const dataDir = async (): Promise<string> => (await import('../../src/main/projects/store')).projectStore().dataDir(project.id)
/** What a crash of the disk or a hand edit leaves: JSON cut in the middle, the choice in it lost. */
const damage = (): void => writeFileSync(file, '{"masking": {"level": "allPers')
/** Save in Project settings (projects.settings.set, src/main/ipc/projects.ts), of what the window shows or with `masking`. */
async function save(masking?: ProjectMasking): Promise<void> {
  const { readProjectSettings, savedByHand, writeProjectSettings } = await settingsModule()
  const dir = await dataDir()
  writeProjectSettings(dir, savedByHand(dir, { ...readProjectSettings(dir), ...(masking === undefined ? {} : { masking }) }))
}

/** A new start of the app: what its stores keep in memory is read from the disk again. */
async function restart(): Promise<void> {
  for (const quit of electron.quit.splice(0)) quit()
  vi.resetModules()
  app = await import('../../src/main/agent/app-registry')
}

/** The Masking store's file. */
const store = (): string => join(root, 'data', 'masking', 'store.json')
/** The own word list of the Project, as Project settings save it. */
async function saveWords(words: string[]): Promise<void> {
  const { writeProjectWords } = await settingsModule()
  writeProjectWords((await import('../../src/main/masking/store')).appMaskingStore(), project.id, words)
}

/** A Session of Claude Code in the Project, on the fake agent. */
async function running() {
  const { fakeQueryFactory } = await import('../../src/main/agent/fake-query')
  const { habitHooks } = await import('../../src/main/vendors/claude/options')
  const { fakeUserPromptSubmit } = await import('../../src/main/vendors/claude/query')
  const sessions = await import('../../src/main/agent/session')
  const calls: FakeCall[] = []
  const factory = fakeQueryFactory({
    scriptsDir: join(import.meta.dirname, '..', 'fixtures', 'agent-scripts'),
    script: 'masking-three-turns',
    record: (call) => calls.push(call),
    userPromptSubmit: (request) => (request.habits === undefined ? undefined : fakeUserPromptSubmit(habitHooks(request.habits))),
  })
  const registry = new sessions.SessionRegistry(factory, undefined, undefined, {}, null, app.appSessionMasking(), app.appSessionHabits())
  registries.push(registry)
  const events: AgentEvent[] = []
  const session: Session = registry.start(repo, undefined, (_id, event) => events.push(event), undefined, undefined, undefined, 'claude')
  await vi.waitFor(() => expect(session.state).toBe('idle'), WAIT)
  return {
    registry,
    session,
    events,
    /** What the agent was given. */
    sent: () => calls.flatMap((call) => (call.kind === 'message' ? [call.text] : [])),
    /** What the hook of the Habits gave it beside each message. */
    habits: () => calls.flatMap((call) => (call.kind === 'promptHook' ? [call.additionalContext ?? null] : [])),
    results: () => events.filter((event) => event.type === 'result').length,
    notices: () => events.flatMap((event) => (event.type === 'notice' ? [event.text] : [])),
  }
}

/** Why `go` was refused; fails when it was not. */
function refusal(go: () => unknown): string {
  try {
    go()
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  throw new Error('it was not refused')
}

beforeEach(async () => {
  // The app's stores are made once per module instance: new ones for each test and repeat.
  vi.resetModules()
  for (const method of ['warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => undefined)
  registries = []
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-masking-unreadable-')))
  vi.stubEnv('WORFY_DATA_DIR', join(root, 'data'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(root, 'claude-home'))
  vi.stubEnv('CODEX_HOME', join(root, 'codex-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  repo = join(root, 'repo')
  mkdirSync(repo)
  execFileSync('git', ['-C', repo, 'init', '-q'], { stdio: 'pipe' })
  app = await import('../../src/main/agent/app-registry')
  const added = await (await import('../../src/main/projects/store')).projectStore().add(repo)
  if (added.status !== 'added') throw new Error(`rejected: ${added.reason}`)
  project = added.project
  const { settingsPath, writeProjectWords } = await settingsModule()
  file = settingsPath(await dataDir())
  writeProjectWords((await import('../../src/main/masking/store')).appMaskingStore(), project.id, ['Kestrel'])
})

afterEach(async () => {
  for (const quit of electron.quit.splice(0)) quit()
  for (const registry of registries) registry.closeAll()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(root)
})

describe("a person's message", () => {
  it('goes masked by the default in a Project that never saved a choice', async () => {
    const h = await running()
    h.session.send(TEXT)
    await vi.waitFor(() => expect(h.results()).toBe(1), WAIT)
    expect(h.sent()[0]).toContain('Tell ‹WORD_1› the key ‹API_KEY_1›')
  })

  it('does not go while settings.json is damaged, and says why; «Send as is» sends it; a Save makes it go masked again', async () => {
    await save({ level: 'secrets', mode: 'mask' })
    const h = await running()
    damage()
    expect(refusal(() => h.session.send(TEXT))).toMatch(DAMAGED)
    // The first read set the damaged file aside: the next one finds no file, and the choice is as lost as before.
    expect(refusal(() => h.session.send(TEXT))).toMatch(DAMAGED)
    expect(h.sent()).toEqual([])
    expect(h.events.filter((event) => event.type === 'prompt')).toEqual([])

    h.session.send(TEXT, [], { override: OFF })
    await vi.waitFor(() => expect(h.results()).toBe(1), WAIT)
    expect(h.sent()).toEqual([TEXT])
    // «Send as is» is of that message alone.
    expect(refusal(() => h.session.send(TEXT))).toMatch(DAMAGED)

    // The person looks at Project settings, which show the default, and presses Save.
    await save()
    h.session.send(TEXT)
    await vi.waitFor(() => expect(h.results()).toBe(2), WAIT)
    expect(h.sent()[1]).toContain('Tell ‹WORD_1› the key ‹API_KEY_1›')
  })

  it('does not go by the default while the level is one of a later build; «Send as is» sends it (worfy-polish ticket 437)', async () => {
    const h = await running()
    writeFileSync(file, JSON.stringify({ ...(JSON.parse(readFileSync(file, 'utf8')) as object), masking: { level: 'everything', mode: 'mask' } }))
    expect(refusal(() => h.session.send(TEXT))).toBe(`${REFUSED}: settings.json holds a level, a category or a mode this version of worfy does not know. Check Masking in Project settings and press Save`)
    expect(h.sent()).toEqual([])
    h.session.send(TEXT, [], { override: OFF })
    await vi.waitFor(() => expect(h.sent()).toEqual([TEXT]), WAIT)
  })

  it('another setting saved by worfy itself is no choice of Masking: the message still does not go', async () => {
    damage()
    const h = await running()
    expect(refusal(() => h.session.send(TEXT))).toMatch(DAMAGED)
    const { readProjectSettings, writeProjectSettings } = await settingsModule()
    const dir = await dataDir()
    writeProjectSettings(dir, readProjectSettings(dir))
    expect(refusal(() => h.session.send(TEXT))).toMatch(DAMAGED)
    await save(OFF)
    h.session.send(TEXT)
    await vi.waitFor(() => expect(h.sent()).toEqual([TEXT]), WAIT)
  })

  it('does not go while settings.json cannot be opened, and goes once it can; the file stays where it was', async () => {
    const h = await running()
    // A folder in its place: no system opens it as a file, whoever runs the test.
    renameSync(file, `${file}.kept`)
    mkdirSync(file)
    expect(refusal(() => h.session.send(TEXT))).toContain(`${REFUSED}: `)
    expect(readdirSync(await dataDir()).filter((name) => name.startsWith('settings.json')).sort()).toEqual(['settings.json', 'settings.json.kept'])
    expect(h.sent()).toEqual([])
    removeTestTree(file)
    renameSync(`${file}.kept`, file)
    h.session.send(TEXT)
    await vi.waitFor(() => expect(h.sent()).toHaveLength(1), WAIT)
    expect(h.sent()[0]).toContain('Tell ‹WORD_1› the key ‹API_KEY_1›')
  })
})

describe('a message nobody presses «Send as is» for', () => {
  it('one queued before stays in the queue, held, and the chat says why; it goes masked after a Save and «Send queued»', async () => {
    const h = await running()
    h.session.send('first, nothing hidden here')
    expect(h.session.send(TEXT)).toBe('queued')
    damage()
    await vi.waitFor(() => expect(h.session.queued().paused).toBe(true), WAIT)
    expect(h.sent()).toHaveLength(1)
    expect(h.session.queued().items.map((item) => item.text)).toEqual(['Tell ‹WORD_1› the key ‹API_KEY_1›'])
    const held = () => h.notices().filter((text) => text.includes(REFUSED))
    expect(held()).toHaveLength(1)
    expect(held()[0]).toMatch(/^worfy: Not sent: .*settings\.json was damaged.*press Save\. The queue is held$/u)

    h.session.sendQueued()
    expect(h.session.queued().paused).toBe(true)
    expect(held()).toHaveLength(2)

    await save()
    h.session.sendQueued()
    await vi.waitFor(() => expect(h.results()).toBe(2), WAIT)
    expect(h.sent()[1]).toContain('Tell ‹WORD_1› the key ‹API_KEY_1›')
    expect(h.session.queued()).toMatchObject({ items: [], paused: false })
  })

  it('one the person queued with «Send as is» goes: nothing of the settings is asked for it', async () => {
    const h = await running()
    h.session.send('first, nothing hidden here')
    expect(h.session.send(TEXT, [], { override: OFF })).toBe('queued')
    damage()
    await vi.waitFor(() => expect(h.results()).toBe(2), WAIT)
    expect(h.sent()[1]).toBe(TEXT)
    expect(h.notices().filter((text) => text.includes(REFUSED))).toEqual([])
  })

  it("one of worfy's own is refused, and the chat of the Session says why; the text of a person's is not repeated there", async () => {
    damage()
    const h = await running()
    refusal(() => h.session.send(TEXT))
    expect(h.notices().filter((text) => text.includes(REFUSED))).toEqual([])
    const why = refusal(() => h.session.send(TEXT, [], { own: true }))
    expect(why).toMatch(DAMAGED)
    expect(h.notices().filter((text) => text.includes(REFUSED))).toEqual([`worfy: ${why}`])
    expect(h.sent()).toEqual([])
    // What a run writes into its journal of a text that does not go.
    expect(h.session.agentText(TEXT)).toBe('Not shown here: worfy could not mask this text')
  })
})

describe('a Linked machine', () => {
  it('reads that a text of the history is not shown, with the own words the Project had unknown', async () => {
    const { historyMaskers, NOT_SHOWN } = await import('../../src/main/agent/session/masking')
    const read = (text: string): string => historyMaskers(app.appSessionMasking(), repo)({ vendor: 'claude', id: 'conversation-1' }).text(text)
    expect(read(TEXT)).toBe('Tell ‹WORD_1› the key ‹API_KEY_1›')
    damage()
    expect(read(TEXT)).toBe(NOT_SHOWN)
    expect(read('Tell Kestrel')).toBe(NOT_SHOWN)
  })

  it('is told that its message did not go, without the reason; another error of the Project is not shown', async () => {
    const { errorTextForLinked, NOT_SHOWN } = await import('../../src/main/agent/client-events')
    const h = await running()
    damage()
    const why = refusal(() => h.session.send(TEXT))
    const told = (error: string): string => errorTextForLinked(h.registry as never, [{ path: repo }], { sessionId: h.session.id }, error)
    expect(told(why)).toBe(REFUSED)
    expect(told('Kestrel refused')).toBe(NOT_SHOWN)
  })
})

describe('the own words in masking/store.json (worfy-polish ticket 437)', () => {
  const LOST = /^Not sent: worfy could not read the Masking settings of the Project: masking\/store\.json, which keeps the own words, was damaged and is kept as store\.json\.unreadable-\S+\. Check Own words in Project settings and press Save$/u
  /** The file as `text`, at the next start of the app. */
  const damageStore = async (text = '{"version":1,"secrets":{"table:cl'): Promise<void> => {
    writeFileSync(store(), text)
    await restart()
  }

  it('lost with the file: the message does not go, after another start either; «Send as is» sends it; a Save of the words makes it go masked', async () => {
    await damageStore()
    const h = await running()
    expect(refusal(() => h.session.send(TEXT))).toMatch(LOST)
    expect(refusal(() => h.session.send(TEXT))).toMatch(LOST)
    expect(h.sent()).toEqual([])
    h.session.send(TEXT, [], { override: OFF })
    await vi.waitFor(() => expect(h.results()).toBe(1), WAIT)
    expect(h.sent()).toEqual([TEXT])

    await restart()
    const next = await running()
    expect(refusal(() => next.session.send(TEXT))).toMatch(LOST)
    await saveWords(['Kestrel'])
    next.session.send(TEXT)
    await vi.waitFor(() => expect(next.sent()).toHaveLength(1), WAIT)
    expect(next.sent()[0]).toContain('Tell ‹WORD_1› the key ‹API_KEY_1›')
  })

  it('a Save of an empty list is a choice too', async () => {
    await damageStore()
    const h = await running()
    expect(refusal(() => h.session.send(TEXT))).toMatch(LOST)
    await saveWords([])
    await restart()
    const next = await running()
    next.session.send(TEXT)
    await vi.waitFor(() => expect(next.sent()).toHaveLength(1), WAIT)
    expect(next.sent()[0]).toContain('Tell Kestrel the key ‹API_KEY_1›')
  })

  it.each<[string, ProjectMasking, string]>([
    ['Masking off', OFF, TEXT],
    ['Detect only', { level: 'secrets', mode: 'detect' }, TEXT],
    ['Own words off', { level: 'secrets', categories: { ownWords: false }, mode: 'mask' }, 'Tell Kestrel the key ‹API_KEY_1›'],
  ])('hold back nothing in a Project with %s, which hides none of them', async (_name, masking, sent) => {
    await save(masking)
    await damageStore()
    const h = await running()
    h.session.send(TEXT)
    await vi.waitFor(() => expect(h.sent()).toHaveLength(1), WAIT)
    expect(h.sent()[0]).toContain(sent)
    // Its level of one message that does hide them is refused.
    expect(refusal(() => h.session.send(TEXT, [], { override: { level: 'secrets', mode: 'mask' } }))).toMatch(LOST)
  })

  it('hold back no Project the damaged file shows to have had none, nor one added later', async () => {
    // Whole JSON that is no store of this build: what it had is seen in it.
    await damageStore(JSON.stringify({ version: 2, secrets: { [`words:${project.id}x`]: '["Kestrel"]' } }))
    const h = await running()
    h.session.send('hello')
    await vi.waitFor(() => expect(h.sent()).toHaveLength(1), WAIT)

    await damageStore(JSON.stringify({ version: 2, secrets: { [`words:${project.id}`]: '["Kestrel"]' } }))
    const next = await running()
    expect(refusal(() => next.session.send(TEXT))).toMatch(LOST)
    const later = join(root, 'later')
    mkdirSync(later)
    execFileSync('git', ['-C', later, 'init', '-q'], { stdio: 'pipe' })
    expect((await (await import('../../src/main/projects/store')).projectStore().add(later)).status).toBe('added')
    expect(app.appSessionMasking().settings(later)).toEqual({ level: 'secrets', mode: 'mask', ownWords: [] })
  })

  it('a file that cannot be opened refuses the message while it cannot; it stays where it was', async () => {
    renameSync(store(), `${store()}.kept`)
    mkdirSync(store())
    await restart()
    const h = await running()
    expect(refusal(() => h.session.send(TEXT))).toContain(`${REFUSED}: `)
    expect(h.sent()).toEqual([])
    removeTestTree(store())
    renameSync(`${store()}.kept`, store())
    h.session.send(TEXT)
    await vi.waitFor(() => expect(h.sent()).toHaveLength(1), WAIT)
    expect(h.sent()[0]).toContain('Tell ‹WORD_1› the key ‹API_KEY_1›')
  })

  it('«Always mask» starts no new list over the lost one', async () => {
    await damageStore()
    expect(() => app.appSessionMasking().addOwnWord?.(repo, 'Orion')).toThrow('Check Own words in Project settings and press Save')
    expect(refusal(() => app.appSessionMasking().addOwnWord?.(repo, 'Orion'))).toContain('store.json.unreadable-')
  })

  it('a Linked machine reads no text while they are lost, of a Session or of none, and that its message did not go', async () => {
    await damageStore()
    const { errorTextForLinked, NOT_SHOWN, textForLinked } = await import('../../src/main/agent/client-events')
    const { historyMaskers } = await import('../../src/main/agent/session/masking')
    expect(historyMaskers(app.appSessionMasking(), repo)({ vendor: 'claude', id: 'conversation-1' }).text('Tell Kestrel')).toBe(NOT_SHOWN)
    const h = await running()
    expect(textForLinked(h.registry as never, { id: null, cwd: repo }, (mask) => `worfy: ${mask('Tell Kestrel')}`)).toBe(NOT_SHOWN)
    const why = refusal(() => h.session.send(TEXT))
    expect(errorTextForLinked(h.registry as never, [{ path: repo }], { sessionId: h.session.id }, why)).toBe(REFUSED)
    // Their category off, the rest of Masking shows what it can.
    await save({ level: 'secrets', categories: { ownWords: false }, mode: 'mask' })
    expect(historyMaskers(app.appSessionMasking(), repo)({ vendor: 'claude', id: 'conversation-1' }).text(TEXT)).toBe('Tell Kestrel the key ‹API_KEY_1›')
  })
})

describe('a Habit with an own word in it (worfy-polish ticket 437)', () => {
  const HABIT = 'Ask Kestrel before a release.'
  const add = async (): Promise<void> => void (await import('../../src/main/habits/store')).appHabitStore().addHabit(project.id, { text: HABIT, scope: 'project', source: 'typed' })

  it.each<[string, () => void]>([
    ['settings.json is damaged', () => damage()],
    ['masking/store.json is damaged', () => writeFileSync(store(), '{"version":1,"secrets":{"table:cl')],
  ])('goes with no prompt while %s, one sent as it is included; it goes masked with the others', async (_name, broken) => {
    await add()
    const before = await running()
    before.session.send('hello')
    await vi.waitFor(() => expect(before.habits()).toEqual([expect.stringContaining('Ask ‹WORD_1› before a release.')]), WAIT)

    broken()
    await restart()
    const h = await running()
    refusal(() => h.session.send(TEXT))
    h.session.send(TEXT, [], { override: OFF })
    await vi.waitFor(() => expect(h.results()).toBe(1), WAIT)
    expect(h.sent()).toEqual([TEXT])
    expect(h.habits()).toEqual([null])
  })
})
