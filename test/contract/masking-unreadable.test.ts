// The Masking settings of a Project that cannot be read (owner's decision, worfy-polish ticket 427): no text goes to the
// agent as it is unless the person says so. Over the app's own wiring (appSessionMasking of
// src/main/agent/app-registry.ts) with the Project list, settings.json and the Masking store in a temporary data folder:
// - a damaged settings.json, one worfy has set aside as damaged before, and one that cannot be opened refuse the
//   message with the reason; «Send as is» sends it; a Project that never saved a choice goes by its default;
// - a Save in Project settings is a choice again, the default left as it stands included;
// - a file set aside with no choice in it loses none: the Project goes by its default;
// - one read the system refuses stops nothing: a message, a queued one and an event for a Linked machine go masked;
// - a message queued before waits, held, and the chat says why; so does the chat for a message of worfy's own;
// - a Linked machine reads that the history is not shown, and why its message did not go without the reason, which names
//   a file of this Machine; an event of every type reaches it all the same, with each text and each free key hidden;
// - what is only shown, there or in the preview of the input field, waits for a refused file once per Project;
// - the own words lost with a damaged masking/store.json refuse the same way, until they are saved again, and so does a
//   level of a later build (worfy-polish ticket 437);
// - a Habit goes with no prompt that Masking could not check, the prompt sent as it is included.
// The refused message of Autopilot is in masking-send.test.ts, of a Schedule in masking-next-session.test.ts, of the
// continuation after the Limits in orchestrator-continue.test.ts, and in the input field in masking-input-field.test.tsx.
// The key is put together when the test runs: scripts/check-personal.mjs would see a whole one in the file.
import { execFileSync } from 'node:child_process'
import type * as NodeFs from 'node:fs'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeCall } from '../../src/main/agent/fake-query'
import type { Session, SessionRegistry } from '../../src/main/agent/session'
import type { StoredProject } from '../../src/main/projects/store'
import type * as Remove from '../../src/main/storage/remove'
import { agentEvent, openRequestEvent, type AgentEvent, type OpenRequestEvent } from '../../src/shared/agent/events'
import { agentControls, agentMcp } from '../../src/shared/ipc/agent'
import { IPC_CHANNEL_PREFIX } from '../../src/shared/ipc/channels'
import { CATEGORIES, exactlyCategories } from '../../src/shared/masking/categories'
import type { MaskingSettings } from '../../src/shared/masking/engine'
import { isNotMasked, type ReadMaskingSettings } from '../../src/shared/masking/unreadable'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import type { ProjectMasking } from '../../src/shared/projects/action-templates'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const electron = vi.hoisted(() => ({ quit: [] as (() => void)[] }))
/**
 * `reading`: called with each file before it is read; one that throws is a read the system refuses. `renaming`: the same
 * with the new name of a file. `waits`: how often main waited for a file.
 */
const disk = vi.hoisted(() => ({ reading: null as ((path: string) => void) | null, renaming: null as ((to: string) => void) | null, waits: 0 }))
vi.mock('../../src/main/storage/remove', async (original) => ({
  ...(await original<typeof Remove>()),
  sleep: () => {
    disk.waits += 1
  },
}))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof NodeFs>()
  const readFileSync = ((...args: Parameters<typeof fs.readFileSync>) => {
    disk.reading?.(String(args[0]))
    return fs.readFileSync(...args)
  }) as typeof fs.readFileSync
  const renameSync = ((...args: Parameters<typeof fs.renameSync>) => {
    disk.renaming?.(String(args[1]))
    fs.renameSync(...args)
  }) as typeof fs.renameSync
  return { ...fs, readFileSync, renameSync, default: { ...fs, readFileSync, renameSync } }
})
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getVersion: () => '1.2.3', on: (event: string, listener: () => void) => void (event === 'will-quit' && electron.quit.push(listener)) },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))

/** A GitHub token of the right shape, made up. */
const KEY = `gh${'p'}_${'a1B2c3D4'.repeat(5).slice(0, 36)}`
const TEXT = `Tell Kestrel the key ${KEY}`
const REFUSED = 'Not sent: worfy could not read the Masking settings of the Project'
/** What a Linked machine reads of it. */
const REFUSED_THERE = `${REFUSED}. In worfy on the Machine of the Project it can be sent as is, or Masking saved again`
/** The notice of a delivery that could not open the values the person opened. */
const LEFT = 'worfy: the values opened in this message could not be read, so the agent gets their placeholders'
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

/** The system refuses to open settings.json, or the file `at`, the next `times` times; how many times it did. */
function refuseReads(times: number, code = 'EBUSY', at = file): () => number {
  let refused = 0
  disk.reading = (path) => {
    if (path !== at || refused >= times) return
    refused += 1
    throw Object.assign(new Error(`${code}: resource busy or locked, open`), { code })
  }
  return () => refused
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
  disk.reading = null
  disk.renaming = null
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

  it.each(['EBUSY', 'EPERM', 'EMFILE'])('goes masked when one read is refused with %s: the next one gives the settings', async (code) => {
    const h = await running()
    const refused = refuseReads(1, code)
    h.session.send(TEXT)
    expect(refused()).toBe(1)
    await vi.waitFor(() => expect(h.results()).toBe(1), WAIT)
    expect(h.sent()[0]).toContain('Tell ‹WORD_1› the key ‹API_KEY_1›')
  })

  it('does not go while the system goes on refusing the file, whatever was read before', async () => {
    const h = await running()
    h.session.send(TEXT)
    await vi.waitFor(() => expect(h.results()).toBe(1), WAIT)
    refuseReads(Infinity)
    expect(refusal(() => h.session.send(TEXT))).toContain(`${REFUSED}: EBUSY`)
    expect(h.sent()).toHaveLength(1)
  })
})

describe('a settings.json set aside long ago, beside a whole one without a choice of Masking', () => {
  /** Leaves `content` set aside; settings.json itself was saved again since, with no choice. */
  const setAside = async (content: string): Promise<void> => {
    const { readProjectSettings, writeProjectSettings } = await settingsModule()
    const dir = await dataDir()
    writeProjectSettings(dir, readProjectSettings(dir))
    writeFileSync(`${file}.unreadable-2026-10-05T01-02-03-004Z`, content)
  }

  it('holds no choice, only a value this version refused: a message goes masked by the default', async () => {
    await setAside(JSON.stringify({ actionTemplates: 5, autoArchive: 'soon' }))
    const h = await running()
    h.session.send(TEXT)
    await vi.waitFor(() => expect(h.results()).toBe(1), WAIT)
    expect(h.sent()[0]).toContain('Tell ‹WORD_1› the key ‹API_KEY_1›')
    // Nor does a Save of another setting write a choice nobody made.
    await save()
    expect((await settingsModule()).readProjectSettings(await dataDir()).masking).toBeUndefined()
  })

  it.each([
    ['holds a choice', JSON.stringify({ masking: { level: 'allPersonal', mode: 'mask' }, actionTemplates: 5 })],
    ['holds a choice this version does not know', JSON.stringify({ masking: 'everything' })],
    ['is no JSON', '{"masking": {"level": "allPers'],
    ['is empty', ''],
    // Whole JSON, but no settings: what stood there is as unknown as in a file cut in the middle.
    ['is null', 'null'],
    ['is a string', '"x"'],
    ['is a list', '[]'],
  ])('%s: a message does not go until a Save, another file set aside later or not', async (_what, content) => {
    await setAside(content)
    writeFileSync(`${file}.unreadable-2026-11-05T01-02-03-004Z`, '{}')
    const h = await running()
    expect(refusal(() => h.session.send(TEXT))).toMatch(DAMAGED)
    expect(refusal(() => h.session.send(TEXT))).toContain('settings.json.unreadable-2026-10-05T01-02-03-004Z')
    await save()
    h.session.send(TEXT)
    await vi.waitFor(() => expect(h.sent()).toHaveLength(1), WAIT)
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

  it('one queued before goes masked when one read is refused as its turn comes: the queue is not held', async () => {
    const h = await running()
    h.session.send('first, nothing hidden here')
    expect(h.session.send(TEXT)).toBe('queued')
    const refused = refuseReads(1)
    await vi.waitFor(() => expect(h.results()).toBe(2), WAIT)
    expect(refused()).toBe(1)
    expect(h.sent()[1]).toContain('Tell ‹WORD_1› the key ‹API_KEY_1›')
    expect(h.session.queued()).toMatchObject({ items: [], paused: false })
    expect(h.notices().filter((text) => text.includes(REFUSED))).toEqual([])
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

  it('is told that its message did not go and where it can be sent, without the reason; another error of the Project is not shown', async () => {
    const { errorTextForLinked, NOT_SHOWN } = await import('../../src/main/agent/client-events')
    const h = await running()
    damage()
    const why = refusal(() => h.session.send(TEXT))
    const told = (error: string): string => errorTextForLinked(h.registry as never, [{ path: repo }], { sessionId: h.session.id }, error)
    expect(told(why)).toBe(REFUSED_THERE)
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
    const { masker, id } = h.session.inputMasking()!
    expect(refusal(() => masker.preview(TEXT, id))).toMatch(LOST)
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

  it('lost with a file nothing can be written over: no message goes, now or after another start, and one copy is kept of it in the end', async () => {
    const copies = () => readdirSync(join(root, 'data', 'masking')).filter((name) => name.includes('.unreadable-'))
    await damageStore()
    disk.renaming = (to) => {
      if (to === store()) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' })
    }
    const h = await running()
    for (let count = 0; count < 3; count += 1) expect(refusal(() => h.session.send(TEXT))).toContain(`${REFUSED}: could not write the masking secrets file`)
    await restart()
    const next = await running()
    expect(refusal(() => next.session.send(TEXT))).toContain(REFUSED)
    expect(copies()).toEqual([])
    disk.renaming = null
    expect(refusal(() => next.session.send(TEXT))).toMatch(LOST)
    expect(copies()).toHaveLength(1)
    expect([h.sent(), next.sent()]).toEqual([[], []])
  })

  it.each(['{}', 'null', '[]', '"words"', '{"version":1,"secrets":null}', '{"version":2,"entries":{"list:a":["Kestrel"]}}'])('lost with a file that is JSON of another shape, %s: it does not say that there were none', async (text) => {
    await damageStore(text)
    const h = await running()
    expect(refusal(() => h.session.send(TEXT))).toMatch(LOST)
  })

  it.each<[string, ProjectMasking]>([
    ['Detect only', { level: 'secrets', mode: 'detect' }],
    ['Own words off', { level: 'secrets', categories: { ownWords: false }, mode: 'mask' }],
  ])('lost, they do not close the review sheet of a long paste in a Project with %s, nor its «Mask»; the shield’s level is still refused at the send', async (_name, masking) => {
    await save(masking)
    await damageStore()
    const h = await running()
    const { masker, id } = h.session.inputMasking()!
    const review = masker.review(TEXT, id, ['secrets', 'ownWords'])
    expect(review.found.map(({ category }) => category)).toEqual(['secrets'])
    expect(review.planned.map(({ placeholder }) => placeholder)).toEqual(['‹API_KEY_1›'])
    // The sheet says that they were not looked for, and why.
    expect(review.ownWordsLost).toMatch(/^masking\/store\.json, which keeps the own words, was damaged and is kept as store\.json\.unreadable-\S+\. Check Own words in Project settings and press Save$/u)
    const every = exactlyCategories(CATEGORIES)
    expect(masker.paste(TEXT, id, every)).toBe('Tell Kestrel the key ‹API_KEY_1›')
    expect(refusal(() => h.session.send(TEXT, [], { override: every }))).toMatch(LOST)
  })

  it('lost, they close the sheet in a Project that hides them, and its paste stays in the field as it is', async () => {
    await damageStore()
    const h = await running()
    const { masker, id } = h.session.inputMasking()!
    expect(refusal(() => masker.review(TEXT, id, ['secrets']))).toMatch(LOST)
    expect(masker.paste(TEXT, id)).toBe(TEXT)
  })

  it('in a file the system goes on refusing hold back nothing in a Project with Masking off', async () => {
    await save(OFF)
    await restart()
    refuseReads(Infinity, 'EACCES', store())
    const h = await running()
    h.session.send(TEXT)
    await vi.waitFor(() => expect(h.sent()).toEqual([TEXT]), WAIT)
    expect(h.session.maskedAnswer('Kestrel')).toBe('Kestrel')
  })

  describe.each<[string, ProjectMasking]>([
    ['Own words off', { level: 'secrets', categories: { ownWords: false }, mode: 'mask' }],
    ['Detect only and Own words off', { level: 'secrets', categories: { ownWords: false }, mode: 'detect' }],
    ['Detect only', { level: 'secrets', mode: 'detect' }],
  ])('a Project with %s, whose placeholders lie in the same file', (_name, masking) => {
    beforeEach(async () => {
      await save(masking)
      await restart()
    })
    const REASON = /^Not sent: worfy could not read the Masking settings of the Project: could not read the masking secrets file .*store\.json: EACCES\. Masking keeps its placeholders there too, so it needs the file on Detect only and with Own words off\. See that worfy can read and write it and send again, or send the message as is$/u

    it('sends nothing while the system refuses the file, and says why in the words of the settings; «Send as is» goes', async () => {
      refuseReads(Infinity, 'EACCES', store())
      const h = await running()
      expect(refusal(() => h.session.send(TEXT))).toMatch(REASON)
      expect(refusal(() => h.session.maskedAnswer('Kestrel'))).toMatch(REASON)
      const { masker, id } = h.session.inputMasking()!
      expect(refusal(() => masker.preview(TEXT, id))).toMatch(REASON)
      expect(masker.preview(TEXT, id, { override: OFF })).toBe(TEXT)
      expect(masker.paste(TEXT, id)).toBe(TEXT)
      // One of worfy's own is told of in the chat.
      expect(h.notices()).toEqual([])
      expect(refusal(() => h.session.send(TEXT, [], { own: true }))).toMatch(REASON)
      expect(h.notices()).toEqual([expect.stringContaining(REFUSED)])
      expect(h.sent()).toEqual([])
      h.session.send(TEXT, [], { override: OFF })
      await vi.waitFor(() => expect(h.results()).toBe(1), WAIT)
      expect(h.sent()).toEqual([TEXT])
    })

    it('goes on when the file is let go within the repeated reads', async () => {
      const h = await running()
      const refused = refuseReads(3, 'EBUSY', store())
      h.session.send('hello')
      expect(refused()).toBe(3)
      await vi.waitFor(() => expect(h.sent()).toEqual(['hello']), WAIT)
    })
  })

  it('«Send as is» with a value the person opened goes while the file cannot be opened, the value left as its placeholder, and says so', async () => {
    await save({ level: 'secrets', categories: { ownWords: false }, mode: 'mask' })
    await restart()
    refuseReads(Infinity, 'EACCES', store())
    const h = await running()
    h.session.send('use ‹API_KEY_1›', [], { override: OFF, reveal: ['‹API_KEY_1›'] })
    await vi.waitFor(() => expect(h.results()).toBe(1), WAIT)
    expect(h.sent()).toEqual(['use ‹API_KEY_1›'])
    expect(h.notices()).toEqual([LEFT])
  })

  describe('a table that cannot be read or written (worfy-polish ticket 459)', () => {
    const OPENED = { override: OFF, reveal: ['‹API_KEY_1›'] }
    const id = (h: Awaited<ReturnType<typeof running>>): string => h.session.inputMasking()!.id!
    /** `values` as the table of the Session `of`, written into the file behind the back of the app's store. */
    const writeTable = (of: string, values: Record<string, string>): void => {
      const all = JSON.parse(readFileSync(store(), 'utf8')) as { secrets: Record<string, string> }
      writeFileSync(store(), JSON.stringify({ ...all, secrets: { ...all.secrets, [`table:claude:${of}`]: JSON.stringify({ version: 1, values, foreign: [] }) } }))
    }

    beforeEach(async () => {
      await save({ level: 'secrets', categories: { ownWords: false }, mode: 'mask' })
      await restart()
    })

    it('a value opened in a queued message is told of when the message goes, not when it is queued', async () => {
      const h = await running()
      refuseReads(Infinity, 'EACCES', store())
      h.session.send('first, nothing hidden here', [], { override: OFF })
      expect(h.session.send('use ‹API_KEY_1›', [], OPENED)).toBe('queued')
      expect(h.notices()).toEqual([])
      await vi.waitFor(() => expect(h.results()).toBe(2), WAIT)
      expect(h.sent()[1]).toBe('use ‹API_KEY_1›')
      expect(h.notices()).toEqual([LEFT])
    })

    it('nothing is told when the file opens before the message goes: the agent gets the value', async () => {
      const h = await running()
      writeTable(id(h), { '‹API_KEY_1›': KEY })
      refuseReads(Infinity, 'EACCES', store())
      h.session.send('first, nothing hidden here', [], { override: OFF })
      expect(h.session.send('use ‹API_KEY_1›', [], OPENED)).toBe('queued')
      disk.reading = null
      await vi.waitFor(() => expect(h.results()).toBe(2), WAIT)
      expect(h.sent()[1]).toBe(`use ${KEY}`)
      expect(h.notices()).toEqual([])
    })

    it('nothing is told of a message sent as is whose placeholders nobody opened, or that has none', async () => {
      const h = await running()
      refuseReads(Infinity, 'EACCES', store())
      h.session.send('use ‹API_KEY_1›', [], { override: OFF })
      await vi.waitFor(() => expect(h.results()).toBe(1), WAIT)
      h.session.send('hello', [], OPENED)
      await vi.waitFor(() => expect(h.results()).toBe(2), WAIT)
      expect(h.sent()).toEqual(['use ‹API_KEY_1›', 'hello'])
      expect(h.notices()).toEqual([])
    })

    it('«Send as is» reads a file the system refuses once again: another spelling goes under the placeholder the agent knows', async () => {
      const h = await running()
      writeTable(id(h), { '‹WORD_1›': 'Zorblax', '‹WORD_2›': 'zorblax' })
      // The table alone: the settings read the same file first, and would take the one refusal.
      const table = vi.spyOn((await import('../../src/main/masking/store')).appMaskingStore(), 'table').mockImplementationOnce(() => {
        throw Object.assign(new Error('EBUSY: resource busy or locked, open'), { code: 'EBUSY' })
      })
      h.session.send('use ‹WORD_2›', [], { override: OFF })
      expect(table.mock.results.slice(0, 2).map((each) => each.type)).toEqual(['throw', 'return'])
      await vi.waitFor(() => expect(h.sent()).toEqual(['use ‹WORD_1›']), WAIT)
    })

    it('a side question sent as is tells of the values it could not open', async () => {
      const h = await running()
      refuseReads(Infinity, 'EACCES', store())
      h.session.askAside('is ‹API_KEY_1› right?', OPENED)
      expect(h.notices()).toEqual([LEFT])
    })

    it('the preview of «Send as is» leaves the placeholder of an opened value; that of a masked message still says why not', async () => {
      const h = await running()
      refuseReads(Infinity, 'EACCES', store())
      const { masker } = h.session.inputMasking()!
      expect(masker.preview('use ‹API_KEY_1›', id(h), OPENED)).toBe('use ‹API_KEY_1›')
      expect(refusal(() => masker.preview('use ‹API_KEY_1›', id(h), { reveal: ['‹API_KEY_1›'] }))).toContain(REFUSED)
    })

    it('one that cannot be written refuses the message in the words of the settings, and «Send as is» sends it', async () => {
      const h = await running()
      disk.renaming = (to) => {
        if (to === store()) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' })
      }
      const UNWRITTEN = /^Not sent: worfy could not read the Masking settings of the Project: could not write the masking secrets file .*store\.json: EPERM\. Masking keeps its placeholders there too, .* or send the message as is$/u
      expect(refusal(() => h.session.send(TEXT))).toMatch(UNWRITTEN)
      expect(refusal(() => h.session.maskedAnswer(TEXT))).toMatch(UNWRITTEN)
      // A paste stays in the field as it is: its send is refused.
      expect(h.session.inputMasking()!.masker.paste(TEXT, id(h))).toBe(TEXT)
      expect(h.sent()).toEqual([])
      h.session.send(TEXT, [], { override: OFF })
      await vi.waitFor(() => expect(h.sent()).toEqual([TEXT]), WAIT)
      disk.renaming = null
      h.session.send(TEXT)
      await vi.waitFor(() => expect(h.sent()[1]).toContain('Tell Kestrel the key ‹API_KEY_1›'), WAIT)
    })

    it('a Session is not resumed while it cannot be read, and the reason says so; one refusal stops nothing', async () => {
      const h = await running()
      const resume = (): Session => h.registry.start(repo, 'conversation-1', () => undefined, undefined, undefined, undefined, 'claude')
      refuseReads(Infinity, 'EACCES', store())
      const why = refusal(resume)
      expect(why).toMatch(/^The Session was not resumed: worfy could not read its Masking table\. could not read the masking secrets file .*store\.json: EACCES\. See that worfy can read and write the file and try again$/u)
      expect(isNotMasked(why)).toBe(false)
      const refused = refuseReads(1, 'EBUSY', store())
      const next = resume()
      expect(refused()).toBe(1)
      await vi.waitFor(() => expect(next.state).toBe('idle'), WAIT)
    })

    it.each<[string, ProjectMasking]>([
      ['Masking off', OFF],
      ['Detect only', { level: 'secrets', categories: { ownWords: false }, mode: 'detect' }],
      ['level Secrets', { level: 'secrets', categories: { ownWords: false }, mode: 'mask' }],
    ])('a Linked machine reads that a text is not shown while it cannot be read, with %s too', async (_name, masking) => {
      await save(masking)
      const { historyMaskers, NOT_SHOWN } = await import('../../src/main/agent/session/masking')
      const read = (text: string): string => historyMaskers(app.appSessionMasking(), repo)({ vendor: 'claude', id: 'conversation-1' }).text(text)
      refuseReads(Infinity, 'EACCES', store())
      expect(read('the job is up')).toBe(NOT_SHOWN)
      // It waits for the file once, not for each text.
      const waits = disk.waits
      expect(read('the job is up')).toBe(NOT_SHOWN)
      expect(disk.waits).toBe(waits)
      disk.reading = null
      expect(read('the job is up')).toBe('the job is up')
    })
  })

  it('the preview of the input field waits for the file at no character typed', async () => {
    await save({ level: 'secrets', categories: { ownWords: false }, mode: 'mask' })
    await restart()
    refuseReads(Infinity, 'EBUSY', store())
    const h = await running()
    const { masker, id } = h.session.inputMasking()!
    const previewed = () => refusal(() => masker.preview(TEXT, id))
    expect(previewed()).toContain(REFUSED)
    const waits = disk.waits
    for (let count = 0; count < 3; count += 1) expect(previewed()).toContain(REFUSED)
    expect(disk.waits).toBe(waits)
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
    const { masker, id } = h.session.inputMasking()!
    expect(masker.preview(TEXT, id)).toContain(sent)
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

  it('a file the system refuses once is read again: the message goes masked', async () => {
    await restart()
    const h = await running()
    const refused = refuseReads(1, 'EBUSY', store())
    h.session.send(TEXT)
    expect(refused()).toBe(1)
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
    const { errorTextForLinked, linkedAnswer, NOT_SHOWN, textForLinked } = await import('../../src/main/agent/client-events')
    const { historyMaskers } = await import('../../src/main/agent/session/masking')
    expect(historyMaskers(app.appSessionMasking(), repo)({ vendor: 'claude', id: 'conversation-1' }).text('Tell Kestrel')).toBe(NOT_SHOWN)
    const h = await running()
    expect(textForLinked(h.registry as never, { id: null, cwd: repo }, (mask) => `worfy: ${mask('Tell Kestrel')}`)).toBe(NOT_SHOWN)
    // The whole text, worfy's words around it too: the words of a live Session say it once.
    const owners = [{ id: null, cwd: repo }, { id: h.session.id, cwd: repo }]
    expect(linkedAnswer(h.registry as never, (textsOf) => owners.map((owner) => textsOf(owner)((mask) => `worfy: ${mask('Tell Kestrel')}`)))).toEqual([NOT_SHOWN, NOT_SHOWN])
    const why = refusal(() => h.session.send(TEXT))
    expect(errorTextForLinked(h.registry as never, [{ path: repo }], { sessionId: h.session.id }, why)).toBe(REFUSED_THERE)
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

/** What a person or the agent wrote: a path, a name, the name of a variable. None of it may stand in what a Linked machine gets. */
const OWN = { path: '/srv/kestrel/plan.md', words: 'Tell Kestrel', variable: 'KESTREL_PIN' }
const REF = '0a'.repeat(32)
/** A tool's input as an MCP server takes it: its keys are the agent's, at any depth. */
const INPUT = { command: OWN.words, env: { [OWN.variable]: '1', PATH: OWN.path }, files: { [OWN.path]: [{ [OWN.words]: true }], '/srv/kestrel/b.md': null } }
const ATTACHMENTS = [
  { kind: 'image' as const, name: 'kestrel.png', mediaType: 'image/png' as const, ref: REF },
  { kind: 'file' as const, name: 'kestrel.md', ext: 'md', size: 3 },
]
/** An event of every type, with every field its schema has: a type or a field added later fails here until it is in. */
const SAMPLES: { [T in AgentEvent['type']]: Extract<AgentEvent, { type: T }> } = {
  prompt: { type: 'prompt', at: 1, text: OWN.words, attachments: ATTACHMENTS, own: true, waited: true, update: '0.8.0', wave: OWN.words, gateQueue: true },
  queue: { type: 'queue', at: 1, items: [{ id: 'q1', text: OWN.words, run: 'r1' }], paused: true, interrupted: true },
  settings: { type: 'settings', at: 1, settings: { model: 'claude-opus-5-6', effort: 'high', permissionMode: 'plan' } },
  context: {
    type: 'context',
    at: 1,
    usage: {
      percentage: 1,
      totalTokens: 1,
      windowTokens: 1,
      autoCompactThreshold: null,
      autoCompactEnabled: true,
      breakdown: { parts: [{ part: 'mcp_tools', name: 'MCP tools', tokens: 1, items: [{ name: OWN.words, tokens: 1, items: [{ name: OWN.path, tokens: 1 }] }] }], freeTokens: 1 },
    },
  },
  cache: { type: 'cache', at: 1, source: 'resume', contextTokens: 1, warm: null, sinceLastResponseMs: 1, lifetime: '5m', model: 'claude-opus-5-6' },
  mcp: { type: 'mcp', at: 1, servers: [{ name: 'kestrel', status: 'failed', tools: 1, error: OWN.words, source: 'integration', sourceWord: OWN.words, label: OWN.words, integrationId: 'i1', note: OWN.words, actions: ['reconnect', 'turn-off'] }] },
  narration: { type: 'narration', at: 1, lines: [OWN.words, OWN.path], first: 0 },
  permission_request: {
    type: 'permission_request',
    at: 1,
    requestId: 'p1',
    subject: OWN.words,
    toolName: 'mcp__kestrel__run',
    toolUseId: 't1',
    input: INPUT,
    title: OWN.words,
    description: OWN.words,
    blockedPath: OWN.path,
    suggestions: [{ type: 'addRules', destination: OWN.path }],
    options: [{ id: 'allow', label: OWN.words, kind: 'allow' }, { id: 'deny', label: 'Deny', kind: 'deny' }],
    parked: { rule: 'push', targets: [OWN.path] },
    productWrite: { path: OWN.path, folder: OWN.path },
    background: true,
    begun: true,
    reason: OWN.words,
  },
  permission_resolved: { type: 'permission_resolved', at: 1, requestId: 'p1', decision: 'allow' },
  question_request: {
    type: 'question_request',
    at: 1,
    requestId: 'u1',
    toolUseId: 't2',
    questions: [{ question: OWN.words, header: 'Kestrel', multiSelect: false, options: [{ label: OWN.words, description: OWN.path, preview: OWN.words }, { label: 'No', description: '', preview: null }] }],
    background: true,
  },
  question_resolved: { type: 'question_resolved', at: 1, requestId: 'u1', outcome: 'answered', answers: { [OWN.words]: OWN.path, [OWN.path]: OWN.words } },
  refused_dialog: { type: 'refused_dialog', at: 1, dialog: 'card_ask', subject: OWN.words, message: OWN.words, agent: OWN.words, reason: OWN.words },
  auto_approval: { type: 'auto_approval', at: 1, mode: 'on', outcome: 'park-answered', rule: 'push', tool: 'Bash', targets: [OWN.path], command: OWN.words, agent: OWN.words, reason: OWN.words, answer: 'allow', toolUseId: 'toolu_1', productWrite: { path: OWN.path, folder: OWN.path } },
  init: {
    type: 'init',
    at: 1,
    sdkSessionId: 'conversation-1',
    model: 'claude-opus-5-6',
    permissionMode: 'plan',
    apiKeySource: 'none',
    cwd: OWN.path,
    claudeCodeVersion: '1',
    slashCommands: ['kestrel'],
    plugins: [{ name: 'kestrel', path: OWN.path }],
    pluginErrors: [{ plugin: 'kestrel', type: 'manifest', message: OWN.words }],
  },
  renamed: { type: 'renamed', at: 1, from: 'pending-0', newConversation: true, after: 'conversation-0' },
  account: { type: 'account', at: 1, loggedIn: true, subscriptionType: 'max', apiProvider: null, tokenSource: OWN.words },
  text: { type: 'text', at: 1, text: OWN.words, messageId: 'm1', parentToolUseId: 't1', synthetic: false, recordUuid: 'u1' },
  thinking: { type: 'thinking', at: 1, text: OWN.words, messageId: 'm1', parentToolUseId: null },
  // Two lines: the last one waits for the rest of the block.
  delta: { type: 'delta', at: 1, kind: 'text', text: `${OWN.words}\n${OWN.path}\n`, parentToolUseId: null },
  tool_use: { type: 'tool_use', at: 1, id: 't1', name: 'mcp__kestrel__run', input: INPUT, parentToolUseId: null, messageId: 'm1', skills: ['kestrel'], cut: 7 },
  tool_result: { type: 'tool_result', at: 1, toolUseId: 't1', content: OWN.words, isError: false, parentToolUseId: null, cutOff: true, cut: 7 },
  hook: { type: 'hook', at: 1, hookEvent: 'Stop', hookName: OWN.path, exitCode: 1, outcome: 'error', stdout: OWN.words, stderr: OWN.words, toolUseId: 't1' },
  notice: { type: 'notice', at: 1, kind: 'notification', text: OWN.words, attachments: ATTACHMENTS, recordUuid: 'u1', action: 'open-health', title: OWN.words, details: OWN.words, quotes: true, own: true, waited: true, skills: ['kestrel'], time: { at: 1, words: OWN.words } },
  subagent: {
    type: 'subagent',
    at: 1,
    phase: 'finished',
    taskId: 'k1',
    toolUseId: 't1',
    description: OWN.words,
    subagentType: OWN.words,
    status: 'completed',
    summary: OWN.words,
    result: OWN.words,
    isBackgrounded: true,
    taskType: 'local_agent',
    ambient: null,
    reason: OWN.words,
  },
  background_tasks_changed: { type: 'background_tasks_changed', at: 1, tasks: [{ taskId: 'k1', taskType: 'local_bash', description: OWN.words, ambient: false }] },
  task_activity: { type: 'task_activity', at: 1, taskId: 'k1', backgrounded: true },
  alive: { type: 'alive', at: 1, hook: { id: 'h1', phase: 'running' } },
  quiet: { type: 'quiet', at: 1, quietSince: 1 },
  background_tasks: { type: 'background_tasks', at: 1, tasks: [{ taskId: 'k1', taskType: null, description: OWN.words }] },
  command: { type: 'command', at: 1, name: '/kestrel', args: OWN.path },
  title: { type: 'title', at: 1, source: 'ai', title: OWN.words },
  limits: {
    type: 'limits',
    at: 1,
    vendor: 'claude',
    windows: [{ vendor: 'claude', provider: 'p1', id: 'five_hour', label: '5-hour', usedPercent: 1, windowMinutes: 300, resetsAt: 1, state: 'ok', receivedAt: 1, source: 'event' }],
    status: { text: OWN.words, state: 'warning', windowId: 'five_hour', resetsAt: 1 },
  },
  limit_reached: { type: 'limit_reached', at: 1, vendor: 'claude', windowId: 'five_hour', resetsAt: 1, reason: 'window' },
  status: { type: 'status', at: 1, status: OWN.words, permissionMode: 'plan' },
  commands: { type: 'commands', at: 1, slashCommands: ['kestrel'] },
  result: {
    type: 'result',
    at: 1,
    subtype: 'success',
    isError: false,
    error: OWN.words,
    text: OWN.words,
    costUsd: 1,
    durationMs: 1,
    numTurns: 1,
    usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 1, cacheReadInputTokens: 1 },
    terminalReason: OWN.words,
    interrupted: false,
    beforeAgent: true,
  },
  state: { type: 'state', at: 1, state: 'busy', error: OWN.words },
  unknown: { type: 'unknown', at: 1, sdkType: 'rate_limit_event' },
}

/**
 * The fields whose keys no schema names: the input of a tool is what the agent wrote (of an MCP server, whatever the
 * server takes: paths, variables of a person), and `answers` goes by the text of each question. Every other key of an
 * event comes from its schema, so from worfy.
 */
const FREE_KEYED: ReadonlySet<string> = new Set(['input', 'answers'])

/** `value` with nothing but its keys, those in a field of FREE_KEYED by the stand-in of their place. */
function keysOf(value: unknown, free = false): unknown {
  if (Array.isArray(value)) return value.map((each) => keysOf(each, free))
  if (typeof value !== 'object' || value === null) return null
  return Object.entries(value).map(([key, each], at) => [free ? `Not shown ${at + 1}` : key, keysOf(each, free || FREE_KEYED.has(key))])
}

/** `value` as a Linked machine got it, with nothing but its keys. */
const shownKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(shownKeys)
  if (typeof value !== 'object' || value === null) return null
  return Object.entries(value).map(([key, each]) => [key, shownKeys(each)])
}

describe('an event for a Linked machine', () => {
  /** What a Linked machine gets of `event` of a new Session; `before` runs once the Session stands. */
  async function heardOf(event: AgentEvent, before: () => void): Promise<unknown[]> {
    const { everyClientSink } = await import('../../src/main/agent/client-events')
    const h = await running()
    const heard: unknown[] = []
    const client = { id: 'link:alpha/1', isDestroyed: () => false, send: (channel: string, payload: unknown) => void heard.push({ channel, payload }) }
    before()
    everyClientSink((send) => send(client as never), () => h.registry)(h.session.id, event)
    return heard.map((each) => {
      const { channel, payload } = each as { channel: string; payload: { sessionId: string; event: unknown } }
      expect({ channel, sessionId: payload.sessionId }).toEqual({ channel: `${IPC_CHANNEL_PREFIX}agent.event`, sessionId: h.session.id })
      return payload.event
    })
  }

  it('has a sample of every type here, with every field of its schema', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual(agentEvent.options.map((option) => option.shape.type.value).sort())
    for (const option of agentEvent.options) {
      const sample = SAMPLES[option.shape.type.value]
      expect(Object.keys(sample).sort()).toEqual(Object.keys(option.shape).sort())
      expect(agentEvent.parse(sample)).toEqual(sample)
    }
  })

  it.each(Object.values(SAMPLES).map((sample) => [sample.type, sample] as const))('%s arrives whole with settings that cannot be read, and nothing a person or the agent wrote is open in it', async (_type, sample) => {
    const [shown, ...more] = await heardOf(sample, damage)
    expect(more).toEqual([])
    // A text being written stands for lines that may go out, and none may: the `text` event that ends it says it is not shown.
    if (sample.type === 'delta') return expect(shown).toBeUndefined()
    // As the window of the Linked machine takes it: an event its schema refuses is dropped.
    expect(agentEvent.parse(shown)).toEqual(shown)
    expect(shownKeys(shown)).toEqual(keysOf(agentEvent.parse(sample)))
    expect(JSON.stringify(shown)).not.toMatch(/kestrel/iu)
  })

  it.each(Object.values(SAMPLES).map((sample) => [sample.type, sample] as const))('%s arrives with its text masked when one read of the settings is refused', async (_type, sample) => {
    const [shown, ...more] = await heardOf(sample, () => void refuseReads(1))
    expect(more).toEqual([])
    expect(agentEvent.parse(shown)).toEqual(shown)
    expect(JSON.stringify(shown)).not.toMatch(/Kestrel|Not shown/u)
  })

  it('the open requests, the controls and the MCP servers it asks for answer too', async () => {
    const { CONTROLS_SHAPE, maskedForLinked, MCP_ANSWER_SHAPE, requestsForLinked } = await import('../../src/main/agent/client-events')
    const h = await running()
    const requests: OpenRequestEvent[] = [SAMPLES.permission_request, SAMPLES.question_request]
    vi.spyOn(h.session, 'openRequests').mockReturnValue(requests)
    const controls = { settings: SAMPLES.settings.settings, queue: { items: SAMPLES.queue.items, paused: true }, quietSince: 1 }
    const servers = { servers: SAMPLES.mcp.servers }
    damage()
    const asked = requestsForLinked(h.registry, h.session)
    expect(asked.map((each) => openRequestEvent.parse(each))).toEqual(asked)
    expect(asked.map(shownKeys)).toEqual(requests.map((each) => keysOf(each)))
    const answers = [maskedForLinked(h.registry, h.session, controls, CONTROLS_SHAPE), maskedForLinked(h.registry, h.session, servers, MCP_ANSWER_SHAPE)] as const
    expect(agentControls.output.parse(answers[0])).toEqual(answers[0])
    expect(agentMcp.output.parse(answers[1])).toEqual(answers[1])
    expect(answers.map(shownKeys)).toEqual([controls, servers].map((each) => keysOf(each)))
    expect(JSON.stringify([asked, answers])).not.toMatch(/kestrel/iu)
  })

  it('the messages Close would give back are refused: the field would get worfy\'s words in the place of the person\'s', async () => {
    const { returnedForLinked } = await import('../../src/main/agent/client-events')
    const h = await running()
    const messages = [{ text: OWN.words, attachments: [] }]
    expect(returnedForLinked(h.registry, h.session, messages)).toHaveLength(1)
    damage()
    expect(() => returnedForLinked(h.registry, h.session, messages)).toThrow('The queued messages cannot be shown on this Machine')
  })

  describe('the wait for a file the system refuses', () => {
    const [A, B] = ['/projects/a', '/projects/b']
    const busy = (): never => {
      throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' })
    }
    const damaged = (): never => {
      throw new Error('settings.json was damaged')
    }
    /** What a Linked machine reads of a text in `cwd`, its settings read by `read`. */
    async function shownIn(cwd: string, read: () => ReadMaskingSettings): Promise<string> {
      const { historyMaskers } = await import('../../src/main/agent/session/masking')
      const store = { table: () => new PlaceholderTable(), saveTable: () => undefined }
      return historyMaskers({ settings: read, store }, cwd)({ vendor: 'claude', id: 'conversation-1' }).text(`key ${KEY}`)
    }
    /** A file let go only while a read of it waits. */
    const letGoInAWait = () => {
      const before = disk.waits
      return (): MaskingSettings => (disk.waits === before ? busy() : { level: 'secrets' })
    }

    it('comes once: refused for good, the file is read again for the next events without one', async () => {
      expect(await shownIn(A, busy)).toMatch(/^Not shown here/u)
      const waits = disk.waits
      expect(waits).toBeGreaterThan(0)
      for (let count = 0; count < 10; count += 1) expect(await shownIn(A, busy)).toMatch(/^Not shown here/u)
      expect(disk.waits).toBe(waits)
    })

    it('comes again once the file was read: the next refusal is a new one', async () => {
      expect(await shownIn(A, busy)).toMatch(/^Not shown here/u)
      expect(await shownIn(A, () => ({ level: 'secrets' }))).toBe('key ‹API_KEY_1›')
      expect(await shownIn(A, letGoInAWait())).toBe('key ‹API_KEY_1›')
    })

    it('is of one Project: a file refused for good in another does not take it from this one', async () => {
      expect(await shownIn(A, busy)).toMatch(/^Not shown here/u)
      expect(await shownIn(B, letGoInAWait())).toBe('key ‹API_KEY_1›')
    })

    it('stays after an error of another kind: a damaged file says nothing about a busy one', async () => {
      expect(await shownIn(A, damaged)).toMatch(/^Not shown here/u)
      expect(await shownIn(A, letGoInAWait())).toBe('key ‹API_KEY_1›')
    })

    it('stays after a text not shown for lost own words (worfy-polish ticket 437)', async () => {
      expect(await shownIn(A, () => ({ level: 'secrets', ownWordsLost: 'the own words were lost' }))).toMatch(/^Not shown here/u)
      expect(await shownIn(A, letGoInAWait())).toBe('key ‹API_KEY_1›')
    })
  })
})

describe('the preview of the input field', () => {
  it.each([
    ['by the Project', {}, TEXT],
    // Nothing of the settings is needed at Off, and the line for the model asks for them once more.
    ['at Off', { override: OFF }, `${TEXT} ‹WORD_1›`],
  ])('%s waits for a refused file once, not at each character typed; the send waits again', async (_what, choice, text) => {
    const h = await running()
    const { masker, id } = h.session.inputMasking()!
    refuseReads(Infinity)
    const previewed = (typed: string): void => {
      try {
        masker.preview(typed, id, choice)
      } catch (error) {
        expect(String(error)).toContain(REFUSED)
      }
    }
    previewed(text)
    const waits = disk.waits
    expect(waits).toBeGreaterThan(0)
    for (const more of ['a', 'ab', 'abc']) previewed(`${text} ${more}`)
    expect(disk.waits).toBe(waits)
    expect(refusal(() => h.session.send(TEXT))).toContain(REFUSED)
    expect(disk.waits).toBeGreaterThan(waits)
  })
})
