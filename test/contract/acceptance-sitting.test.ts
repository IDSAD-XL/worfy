// The Sitting in main (worfy-guided-acceptance ticket 03): src/main/acceptance/sitting.ts over the real Acceptance service, the real
// files in the Project data folders (sitting-store.ts, sent-store.ts) and the real ActionLauncher before a stand-in Session
// that keeps what it is sent. The Tickets and the Check recipes of two Projects lie on the disk, as in Silent mode. A new
// SittingService over the same folders is worfy after a restart. The clock is given; no gh, no agent.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { itemTextHash } from '../../src/main/acceptance/sent-store'
import { AcceptanceService } from '../../src/main/acceptance/service'
import { SittingService, type SittingSources } from '../../src/main/acceptance/sitting'
import { sittingPath, type SittingFile } from '../../src/main/acceptance/sitting-store'
import { ActionLauncher } from '../../src/main/actions/launch'
import { acceptanceHandlers } from '../../src/main/ipc/acceptance'
import { CHECK_CHANGED, CHECK_GONE, itemRows } from '../../src/shared/acceptance/sitting'
import type { AcceptanceRow, AcceptanceState, SittingCheck, SittingState } from '../../src/shared/ipc/acceptance'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { defaultActionTemplates } from '../../src/shared/projects/action-templates'
import { evidenceItems } from '../../src/shared/workflow/evidence'
import type { Ticket, WorkflowDelta, WorkflowModel } from '../../src/shared/workflow/types'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { on: () => undefined, getPath: () => tmpdir() },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
}))

const SHOP = 'shop-0000000a'
const NOTES = 'notes-0000000b'
const WORDS = 'The second paragraph says the opposite, private words'

let scratch: string
let now: number
/** The items of the one Ticket of each Project: its text after `- [ ] (manual) `. */
let items: Record<string, string[]>
/** Projects whose model cannot be read. */
let unread: Set<string>
let running: Set<string>
/** What each Orchestrator was sent, by Project. */
let texts: { projectId: string; text: string }[]
let beforeSend: () => void
let changed: Map<string, () => void>
let acceptance: AcceptanceService
let sittings: SittingService[]

const projects = () => [
  { id: SHOP, name: 'Shop', path: join(scratch, SHOP) },
  { id: NOTES, name: 'Notes', path: join(scratch, NOTES) },
]
const dataDir = (projectId: string): string => join(scratch, 'data', projectId)
const textOf = (words: string): string => `(manual) ${words}`

/** Writes the recipe of every item: a section of the spec. */
function writeRecipes(): void {
  for (const { id, path } of projects()) {
    const folder = join(path, 'tickets', 'demo', 'checks')
    mkdirSync(folder, { recursive: true })
    items[id]!.forEach((words, at) => {
      const recipe = { version: 1, item: itemTextHash(textOf(words)), title: `Check ${words}`, written_for: 'abcdef1', place: 'text', open: { from: 'spec', section: `## ${words}` }, look: [{ do: 'Read', see: 'One answer' }, { do: 'Compare', see: 'The same' }] }
      writeFileSync(join(folder, `01-${at + 1}.json`), JSON.stringify(recipe))
    })
  }
}

function model(root: string): WorkflowModel {
  const { id } = projects().find(({ path }) => path === root)!
  const lines = items[id]!.flatMap((words, at) => [`- [ ] ${textOf(words)}`, `  - check: ../checks/01-${at + 1}.json`])
  const ticket = {
    epic: 'demo',
    num: 1,
    slug: 't1',
    title: 'Ticket 1',
    statusRaw: 'done',
    state: 'done',
    statusAt: null,
    waits: null,
    blockedReason: null,
    pr: null,
    blockedRaw: null,
    blockedNums: [],
    blockedParsed: true,
    files: [],
    filesListed: true,
    fromBranch: null,
    evidence: evidenceItems(['## Done when', '', ...lines, ''].join('\n'), { doneSection: '## Done when', manualMark: 'manual' }),
  } satisfies Ticket
  return { root, epics: [], tickets: [ticket], error: unread.has(id) ? { message: 'the Tickets do not read', detail: null } as unknown as WorkflowModel['error'] : null, branchErrors: [], repoUrl: null }
}

function makeAcceptance(): AcceptanceService {
  return new AcceptanceService(
    {
      hub: {
        open: async (root, subscriber) => {
          changed.set(root, () => subscriber.send({} as WorkflowDelta))
          return model(root)
        },
        close: async () => true,
        model: async (root) => model(root),
      },
      projects,
      dataDir,
      recipes: { layout: async (root) => ({ root, mode: 'silent', workflowFolder: root, ticketsRoot: join(root, 'tickets'), repos: [], workspace: null, reason: null, failed: false }), platform: 'mac' },
    },
    { now: () => now, tickMs: ms(60_000) },
  )
}

/** The Tickets as they are now reach the service. */
async function publish(): Promise<void> {
  for (const tell of changed.values()) tell()
  await new Promise((resolve) => setImmediate(resolve))
}

const launcher = (): ActionLauncher => {
  const made = new ActionLauncher({
    projectRoot: (projectId: string) => join(scratch, projectId),
    settings: () => ({ actionTemplates: defaultActionTemplates('plugin') }),
    orchestrators: { open: async (projectId: string) => ({ sessionId: projectId }) },
    registry: { get: (projectId: string) => ({ send: (text: string) => (beforeSend(), texts.push({ projectId, text }), 'queued' as const) }) },
    acceptance: { check: acceptance.checkDecision.bind(acceptance), markSent: acceptance.markSent.bind(acceptance) },
  } as unknown as ConstructorParameters<typeof ActionLauncher>[0])
  made.attachAutopilot({ running: (projectId) => running.has(projectId) })
  return made
}

/** The Sitting of worfy as it starts; `released`: the start of the app has taken up the Runs. */
async function worfy({ released = true, over = {} }: { released?: boolean; over?: Partial<SittingSources> } = {}): Promise<SittingService> {
  const service = new SittingService({
    acceptance,
    projects,
    dataDir,
    launcher: async () => launcher(),
    autopilotRuns: (projectId) => running.has(projectId),
    tell: async (projectId, text) => void texts.push({ projectId, text }),
    platform: 'mac',
    now: () => now,
    ...over,
  })
  sittings.push(service)
  if (released) await service.release()
  return service
}

const readyRows = async () => itemRows(await acceptance.get()).filter((row) => row.recipe?.state === 'ready')
/** Waits until every recipe is read. */
const recipesRead = async (): Promise<void> => vi.waitFor(async () => expect(itemRows(await acceptance.get()).every((row) => row.recipe !== undefined)).toBe(true), { timeout: ms(10_000) })

const keyOf = ({ projectId, epic, num, item }: SittingCheck) => ({ projectId, epic, num, item })
/** An answer to the check at `at` as the window gives it. */
async function say(service: SittingService, at: number, kind: 'yes' | 'wrong' | 'skip', version?: number): Promise<SittingState> {
  const state = await service.get()
  const check = state.checks[at]!
  const itemText = textOf(items[check.projectId]![check.item - 1]!)
  const answer = kind === 'skip' ? { kind } : kind === 'yes' ? { kind, itemText, commit: 'abcdef1' } : { kind, itemText, commit: 'abcdef1', words: WORDS, step: 2 }
  return service.answer({ ...keyOf(check), version: version ?? state.version, answer })
}
const send = async (service: SittingService) => service.send((await service.get()).version)
const kept = (projectId: string): SittingFile | null => (existsSync(sittingPath(dataDir(projectId))) ? (JSON.parse(readFileSync(sittingPath(dataDir(projectId)), 'utf8')) as SittingFile) : null)
const sentTo = (projectId: string): string[] => texts.filter((each) => each.projectId === projectId).map(({ text }) => text)
const answers = (state: SittingState): (string | null)[] => state.checks.map(({ answer }) => answer)

beforeEach(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-sitting-')))
  for (const { id } of projects()) mkdirSync(dataDir(id), { recursive: true })
  now = Date.parse('2026-12-31T12:00:00Z')
  items = { [SHOP]: ['first', 'second', 'third'], [NOTES]: ['fourth'] }
  unread = new Set()
  running = new Set()
  texts = []
  beforeSend = () => undefined
  changed = new Map()
  sittings = []
  writeRecipes()
  acceptance = makeAcceptance()
  await recipesRead()
})

afterEach(async () => {
  for (const service of sittings) service.stop()
  await acceptance.stop()
  removeTestTree(scratch)
})

describe('the answers are kept', () => {
  it('in a file of each Project, for its user alone, and a new worfy finds them with their words', async () => {
    const service = await worfy()
    const begun = await service.start()
    expect(begun.checks.map(({ projectName, item }) => `${projectName} ${item}`)).toEqual(['Shop 1', 'Shop 2', 'Shop 3', 'Notes 1'])
    await say(service, 0, 'yes')
    await say(service, 1, 'wrong')
    await say(service, 3, 'skip')
    expect(kept(SHOP)!.sitting).toBe(kept(NOTES)!.sitting)
    expect(kept(SHOP)!.checks.map(({ order, answer }) => [order, answer])).toEqual([[0, 'yes'], [1, 'wrong'], [2, null]])
    expect(kept(NOTES)!.checks.map(({ order, answer }) => [order, answer])).toEqual([[3, 'skip']])
    if (process.platform !== 'win32') expect(statSync(sittingPath(dataDir(SHOP))).mode & 0o777).toBe(0o600)

    const again = await (await worfy()).get()
    expect(answers(again)).toEqual(['yes', 'wrong', null, 'skip'])
    expect(again.checks[1]).toMatchObject({ words: WORDS, step: 2, commit: 'abcdef1' })
    // Begun already: the same Sitting goes on.
    expect(answers(await (await worfy()).start())).toEqual(['yes', 'wrong', null, 'skip'])
  })

  it('an answer for an older version is refused, and changes nothing', async () => {
    const service = await worfy()
    const { version } = await service.start()
    await say(service, 0, 'yes', version)
    await expect(say(service, 0, 'wrong', version)).rejects.toThrow('changed in another window')
    expect(answers(await service.get())).toEqual(['yes', null, null, null])
  })

  it('an answer that cannot be written is refused without its words, and is not taken', async () => {
    const service = await worfy()
    await service.start()
    // A folder in place of the file: no file can be renamed over it.
    removeTestTree(sittingPath(dataDir(SHOP)))
    mkdirSync(join(sittingPath(dataDir(SHOP)), 'taken'), { recursive: true })
    const refused = await say(service, 0, 'wrong').then(() => '', (error: Error) => error.message)
    expect(refused).toContain('could not be kept on this computer')
    expect(refused).not.toContain(WORDS)
    expect(answers(await service.get())).toEqual([null, null, null, null])
  })

  it('takes ten checks at most, and none that waits to be sent already', async () => {
    items[SHOP] = Array.from({ length: 12 }, (_, at) => `item ${at + 1}`)
    writeRecipes()
    await publish()
    await vi.waitFor(async () => expect(await readyRows()).toHaveLength(13), { timeout: ms(10_000) })
    running.add(SHOP)
    const service = await worfy()
    expect((await service.start()).checks).toHaveLength(10)
    await say(service, 0, 'yes')
    await send(service)
    expect((await service.start()).checks.map(({ item }) => item)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  })

  it('with nothing ready there is no Sitting', async () => {
    items = { [SHOP]: [], [NOTES]: [] }
    await publish()
    await expect((await worfy()).start()).rejects.toThrow('No check is ready now')
  })
})

describe('sending', () => {
  it('nothing goes before Send, and Skip, an open check and a closed window send nothing', async () => {
    const service = await worfy()
    await service.start()
    await say(service, 0, 'yes')
    await say(service, 1, 'skip')
    // The window closes, worfy starts again: the answers wait.
    await worfy()
    expect(texts).toEqual([])
    const result = await send(service)
    expect(result).toMatchObject({ sent: 1, held: 0, refused: 0, state: { checks: [], held: [] } })
    expect(texts).toHaveLength(1)
    // What was skipped or not answered waits in the list as before.
    expect((await readyRows()).map((row) => row.item.index)).toEqual([2, 3, 1])
  })

  it('a Sitting without an answer ends with nothing sent and no file', async () => {
    const service = await worfy()
    await service.start()
    await say(service, 0, 'skip')
    expect(await send(service)).toMatchObject({ sent: 0, state: { checks: [] } })
    expect([texts, kept(SHOP), kept(NOTES)]).toEqual([[], null, null])
  })

  it('each answer goes to the Orchestrator of its Project, as a decision on what was shown', async () => {
    const service = await worfy()
    await service.start()
    await say(service, 0, 'yes')
    await say(service, 1, 'wrong')
    await say(service, 3, 'yes')
    await send(service)
    const hash = (words: string): string => itemTextHash(textOf(words))
    expect(sentTo(SHOP)).toEqual([
      `/worfy:owner-check demo 01 1 pass mac installed - ${hash('first')}\n\nOwner's words:\n> yes (prepared data: spec.md, "first")`,
      `/worfy:owner-check demo 01 2 fail mac installed - ${hash('second')}\n\nOwner's words:\n> ${WORDS}\n> (worfy showed: spec.md, "second", step 2, commit abcdef1)`,
    ])
    expect(sentTo(NOTES)).toHaveLength(1)
  })

  it('once an answer has gone, its words are in no file', async () => {
    const service = await worfy()
    await service.start()
    await say(service, 0, 'wrong')
    // Refused by the Session: the second answer stays, and the first is out of the file already.
    let count = 0
    beforeSend = () => {
      count += 1
      if (count === 1) return
      expect(readFileSync(sittingPath(dataDir(SHOP)), 'utf8')).not.toContain(WORDS)
      throw new Error('the Session is closed')
    }
    await say(service, 1, 'yes')
    const result = await send(service)
    expect(result).toMatchObject({ sent: 1, refused: 1 })
    expect(result.state.checks).toMatchObject([{ item: 2, answer: 'yes', problem: 'the Session is closed' }])
    expect(readFileSync(sittingPath(dataDir(SHOP)), 'utf8')).not.toContain(WORDS)
    beforeSend = () => undefined
    await send(service)
    expect(kept(SHOP)).toBeNull()
  })

  it('an item whose words changed does not go, and the others do', async () => {
    const service = await worfy()
    await service.start()
    await say(service, 0, 'yes')
    await say(service, 1, 'yes')
    await say(service, 2, 'yes')
    items[SHOP]![1] = 'second, in other words'
    writeRecipes()
    await publish()
    const result = await send(service)
    expect(result).toMatchObject({ sent: 2, refused: 1 })
    expect(result.state.checks).toMatchObject([{ item: 2, problem: CHECK_CHANGED }])
    expect(sentTo(SHOP).map((text) => text.split(' ').slice(3, 5))).toEqual([['1', 'pass'], ['3', 'pass']])
  })

  it('an item that only moved goes under its new number; one that is gone does not', async () => {
    const service = await worfy()
    await service.start()
    await say(service, 1, 'yes')
    await say(service, 3, 'yes')
    items = { [SHOP]: ['new', 'first', 'second', 'third'], [NOTES]: [] }
    writeRecipes()
    await publish()
    const result = await send(service)
    expect(sentTo(SHOP).map((text) => text.split(' ').slice(3, 5))).toEqual([['3', 'pass']])
    expect(result.state.checks).toMatchObject([{ projectId: NOTES, problem: CHECK_GONE }])
  })

  it('an answer on words that are not the item is refused at once', async () => {
    const service = await worfy()
    const { version, checks } = await service.start()
    await expect(service.answer({ ...keyOf(checks[0]!), version, answer: { kind: 'yes', itemText: textOf('what stood here before'), commit: null } })).rejects.toThrow(CHECK_CHANGED)
  })

  it('a Project whose Tickets are not read now keeps its answers, with the reason', async () => {
    const service = await worfy()
    await service.start()
    await say(service, 0, 'yes')
    await say(service, 3, 'yes')
    unread.add(SHOP)
    await publish()
    const result = await send(service)
    expect(sentTo(SHOP)).toEqual([])
    expect(sentTo(NOTES)).toHaveLength(1)
    expect(result.state.checks).toMatchObject([{ projectId: SHOP, answer: 'yes', problem: 'The Tickets of Shop could not be read: the Tickets do not read' }])
  })
})

describe('while Autopilot runs', () => {
  it('the answers of its Project are held, go once each when the Run ends, and leave no file', async () => {
    const service = await worfy()
    await service.start()
    await say(service, 0, 'yes')
    await say(service, 1, 'wrong')
    await say(service, 3, 'yes')
    running.add(SHOP)
    expect(await send(service)).toMatchObject({ sent: 1, held: 2, refused: 0, state: { checks: [], held: [{ item: 1 }, { item: 2 }] } })
    await service.flush()
    expect(sentTo(SHOP)).toEqual([])
    running.clear()
    await Promise.all([service.flush(), service.flush()])
    await service.flush()
    expect(sentTo(SHOP)).toHaveLength(2)
    expect(kept(SHOP)).toBeNull()
  })

  it('also with a restart of worfy in between: nothing goes before the start knows which Runs go on', async () => {
    const service = await worfy()
    await service.start()
    await say(service, 0, 'yes')
    running.add(SHOP)
    await send(service)
    // The new worfy: the Run is cut off, and what becomes of it is not known yet.
    running.clear()
    const next = await worfy({ released: false })
    await next.flush()
    expect(await next.get()).toMatchObject({ held: [{ item: 1 }] })
    expect(texts).toEqual([])
    // An answer sent before that is held too.
    await next.start()
    await say(next, 0, 'yes')
    expect(await send(next)).toMatchObject({ sent: 0, held: 1 })
    await next.release()
    await next.flush()
    expect(sentTo(SHOP).map((text) => text.split(' ')[3])).toEqual(['1', '2'])
    const last = await worfy()
    await last.flush()
    expect(texts).toHaveLength(2)
  })

  it('a held answer can be taken back and changed', async () => {
    const service = await worfy()
    const [check] = (await service.start()).checks
    await say(service, 0, 'yes')
    running.add(SHOP)
    await send(service)
    expect(await service.takeBack(keyOf(check!))).toMatchObject({ checks: [{ item: 1, answer: 'yes', problem: null }], held: [] })
    running.clear()
    await service.flush()
    expect(texts).toEqual([])
    await expect(service.takeBack(keyOf(check!))).rejects.toThrow('has gone already')
  })

  it('a held answer on an item that changed comes back with the reason', async () => {
    const service = await worfy()
    await service.start()
    await say(service, 0, 'yes')
    running.add(SHOP)
    await send(service)
    items[SHOP]![0] = 'other words'
    await publish()
    running.clear()
    await service.flush()
    expect(texts).toEqual([])
    expect(await service.get()).toMatchObject({ held: [], checks: [{ item: 1, answer: 'yes', problem: CHECK_CHANGED }] })
  })
})

describe('worfy ends while an answer is on its way', () => {
  /** The file of the Project as it stands at the moment of the send. */
  async function cutOff(gone: boolean): Promise<SittingService> {
    const service = await worfy()
    await service.start()
    await say(service, 0, 'yes')
    let atSend = ''
    beforeSend = () => {
      atSend = readFileSync(sittingPath(dataDir(SHOP)), 'utf8')
      if (!gone) throw new Error('never reached the Session')
    }
    await send(service)
    service.stop()
    writeFileSync(sittingPath(dataDir(SHOP)), atSend)
    beforeSend = () => undefined
    texts = []
    return worfy()
  }

  it('it went: the Sent mark says so, and it does not go again', async () => {
    const next = await cutOff(true)
    expect(await next.get()).toMatchObject({ checks: [], held: [] })
    expect(kept(SHOP)).toBeNull()
    expect(texts).toEqual([])
  })

  it('no mark of it: it stays with a word about it, and is not sent by itself', async () => {
    const next = await cutOff(false)
    await next.flush()
    expect(texts).toEqual([])
    expect((await next.get()).checks).toMatchObject([{ item: 1, answer: 'yes', problem: expect.stringContaining('worfy stopped while this answer was on its way') as unknown }])
  })
})

describe('a place that did not open', () => {
  it('leaves the Sitting without an answer, is broken in the queue, and the Orchestrator is asked once to mend it', async () => {
    const service = await worfy()
    const { version, checks } = await service.start()
    const key = keyOf(checks[0]!)
    await service.answer({ ...key, version, answer: { kind: 'broken', step: 'open.section', error: 'no section "## first" in spec.md' } })
    expect((await service.get()).checks[0]).toMatchObject({ answer: 'broken', problem: 'no section "## first" in spec.md' })
    expect(itemRows(await acceptance.get())[0]!.recipe).toMatchObject({ state: 'broken', step: 'open.section' })
    running.add(SHOP)
    await expect(service.askToFix(key)).rejects.toThrow('Autopilot is running')
    running.clear()
    await service.askToFix(key)
    expect(texts).toHaveLength(1)
    for (const part of ['demo 01 · 1', '(manual) first', 'demo/checks/01-1.json', 'open.section', 'no section "## first" in spec.md']) expect(texts[0]!.text).toContain(part)
    await expect(service.askToFix(key)).rejects.toThrow('was asked about this already')
    expect(await send(service)).toMatchObject({ sent: 0, state: { checks: [] } })
  })

  it('an item whose recipe is well has nothing to mend', async () => {
    const service = await worfy()
    const [check] = (await service.start()).checks
    await expect(service.askToFix(keyOf(check!))).rejects.toThrow('no fault to mend')
  })
})

describe('a Linked machine', () => {
  it('gets the queue without recipes, and this Machine gets them', async () => {
    const { registerIpc, appUrlMatcher } = await import('../../src/main/ipc/index')
    const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
    await registerIpc(
      { handle: (channel, listener) => handlers.set(channel, listener as (event: IpcMainInvokeEvent, input: unknown) => unknown) },
      { modules: { './acceptance.ts': async () => acceptanceHandlers(() => acceptance, () => new Set()) }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) },
    )
    const rows = async (id: number | string): Promise<AcceptanceRow[]> => {
      const sender = { id, send: () => undefined, once: () => undefined, isDestroyed: () => false }
      const answer = (await handlers.get(`${IPC_CHANNEL_PREFIX}acceptance.get`)!({ senderFrame: { url: APP_URL }, sender } as unknown as IpcMainInvokeEvent, undefined)) as IpcResult<AcceptanceState>
      if (!answer.ok) throw new Error(answer.error)
      return answer.value.groups.flatMap((group) => group.rows)
    }
    expect((await rows(1)).filter((row) => 'recipe' in row)).toHaveLength(4)
    const linked = await rows('machine-7')
    expect(linked).toHaveLength(4)
    expect(linked.filter((row) => 'recipe' in row)).toEqual([])
  })
})
