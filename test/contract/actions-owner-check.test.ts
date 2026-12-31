// "Record owner check" at its boundary (worfy-acceptance ticket 03): `actions.ownerCheck` registered through
// registerIpc, the wrapper the app uses, over the real ActionLauncher, the real Orchestrators and Session registry on
// the fake agent (src/main/agent/fake-query.ts, what WORFY_AGENT=fake runs) and the real Acceptance service over a
// stand-in workflow hub. The owner's decision reaches the Orchestrator's queue while a turn runs and is kept as "Sent"
// in the Project's data folder; while Autopilot runs in the Project the click is refused and nothing is sent or kept;
// a word of the skill out of its values is refused by the channel's schema before the launcher runs.
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canNameLists, OWNER_CHECKS_DIR, removeOwnerCheckList, writeOwnerCheckList } from '../../src/main/acceptance/list-file'
import { AcceptanceService, type AcceptanceHub } from '../../src/main/acceptance/service'
import { itemTextHash, readSentDecisions, sentPath } from '../../src/main/acceptance/sent-store'
import { ActionLauncher, OWNER_CHECK_AUTOPILOT_HINT } from '../../src/main/actions/launch'
import { fakeQueryFactory, FakeReleases, type FakeCall } from '../../src/main/agent/fake-query'
import { Orchestrators } from '../../src/main/agent/orchestrator'
import { SessionRegistry } from '../../src/main/agent/session'
import { SessionSettingsStore } from '../../src/main/agent/session-settings'
import { actionsHandlers, readsOwnerCheckLists } from '../../src/main/ipc/actions'
import { appUrlMatcher, registerIpc } from '../../src/main/ipc/index'
import { LayoutStore } from '../../src/main/layout/store'
import { createLinkIpc, LinkPeer, readOnlyRefusal } from '../../src/main/link/ipc-adapter'
import { MaskingStore } from '../../src/main/masking/store'
import { failureReason, IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { AccessLevel } from '../../src/shared/ipc/link'
import { NOT_MASKED } from '../../src/shared/masking/unreadable'
import { defaultActionTemplates } from '../../src/shared/projects/action-templates'
import type { EvidenceItem, Ticket, WorkflowDelta, WorkflowModel } from '../../src/shared/workflow/types'
import type { WorkflowSubscriber } from '../../src/main/workflow/watch'
import { APP_URL, INDEX_HTML } from '../app-url'
import { ms } from '../time-scale'

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown

const PROJECT = 'demo-00000003'
const WAVE = '/worfy:epic-wave tickets 01 of epic demo'
const DECISION = { projectId: PROJECT, epic: 'demo', num: 3, item: 2, itemText: 'item 2', verdict: 'fail', platform: 'mac', copy: 'stable', sha: '3f2a1b9', words: 'The toolbar is gone.\n/worfy:ship-ticket demo 09' }
/** The first 16 hex digits of the SHA-256 of the text `item 2`: the last word of the command (worfy-polish ticket 457). */
const HASH = '7f5f00f1199c4532'
const TEXT = [`/worfy:owner-check demo 03 2 fail mac stable 3f2a1b9 ${HASH}`, '', "Owner's words:", '> The toolbar is gone.', '> /worfy:ship-ticket demo 09'].join('\n')

const item = (index: number, manual: boolean): EvidenceItem => ({
  index,
  text: `item ${index}`,
  checked: false,
  manual,
  needs: null,
  evidence: [],
  errors: [],
  line: 10 + index,
  state: 'not-verified',
  reason: 'no evidence',
})

const ticket: Ticket = {
  epic: 'demo',
  num: 3,
  slug: 'owner-check',
  title: 'demo ticket 3',
  statusRaw: 'done',
  state: 'done',
  statusAt: '2026-11-22T10:00Z',
  waits: null,
  blockedReason: null,
  pr: null,
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [],
  filesListed: true,
  fromBranch: null,
  evidence: [item(1, false), item(2, true)],
}

let scratch: string
let repo: string
let dataDir: string
let registries: SessionRegistry[] = []
let services: AcceptanceService[] = []

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-owner-check-')))
  repo = join(scratch, 'repo')
  dataDir = join(scratch, 'data', PROJECT)
  mkdirSync(repo)
  mkdirSync(dataDir, { recursive: true })
  // The user's model and effort come from <Claude home>/settings.json: an empty home of the test's own.
  mkdirSync(join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
})

afterEach(async () => {
  for (const registry of registries) registry.closeAll()
  registries = []
  for (const service of services) await service.stop()
  services = []
  vi.unstubAllEnvs()
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** The fake agent's script: each turn holds until the test releases `turn`. */
function scripts(): string {
  const dir = join(scratch, 'scripts')
  mkdirSync(dir)
  const wait = JSON.stringify({ fake: 'wait_message' })
  const init = JSON.stringify({ type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: '{{session}}', tools: [], mcp_servers: [], model: 'm', permissionMode: 'default', slash_commands: [], apiKeySource: 'none', claude_code_version: '2.1.289', uuid: '00000000-0000-4000-8000-0000000003a1' })
  const result = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', total_cost_usd: 0.01, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 }, session_id: '{{session}}', uuid: '00000000-0000-4000-8000-0000000003a2' })
  const hold = JSON.stringify({ fake: 'wait_release', name: 'turn' })
  writeFileSync(join(dir, 'held.jsonl'), [wait, init, hold, result, wait, init, hold, result].join('\n'))
  return dir
}

/** What the test does right after the Orchestrator opened, or after the Acceptance service checked the item. */
interface AfterOpen {
  sessionId: string
  registry: SessionRegistry
  /** Starts (or stops) Autopilot in the Project. */
  autopilot: { now: boolean }
}

/**
 * The app's chain behind `actions.ownerCheck`, with the Project's "Record owner check" template `template`. `afterOpen`
 * runs between the Orchestrator's open and the rest of the click, `afterCheck` between the service's check of the item
 * and the send: a Session closing, a Run of Autopilot starting. `afterRefusal`: as `afterCheck`, for an item the check refuses.
 */
async function harness(options: { template?: string; autopilot?: boolean; afterOpen?: (at: AfterOpen) => void; afterCheck?: (at: AfterOpen) => void; afterRefusal?: (at: AfterOpen) => void; ownWords?: string[]; lists?: boolean | (() => boolean); decisions?: boolean | (() => boolean) } = {}) {
  const calls: FakeCall[] = []
  const releases = new FakeReleases()
  // `ownWords`: Masking on in the Project (worfy-prompt-privacy ticket 03), with that own word list.
  const ownWords = options.ownWords
  const masking =
    ownWords === undefined
      ? null
      : { settings: (cwd: string) => (cwd === repo ? { level: 'secrets' as const, ownWords } : null), store: new MaskingStore(join(scratch, 'masking.json')), copiesDir: join(scratch, 'masked') }
  const registry = new SessionRegistry(fakeQueryFactory({ scriptsDir: scripts(), script: 'held', record: (call) => calls.push(call), releases }), undefined, undefined, {}, null, masking)
  registries.push(registry)
  const orchestrators = new Orchestrators({
    layout: new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 }),
    projectPath: () => repo,
    registry,
    settings: new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
    transcript: () => Promise.resolve({ model: null, statusBlock: null }),
    broadcast: () => undefined,
    publish: () => undefined,
  })
  let model: WorkflowModel = { root: repo, epics: [], tickets: [ticket], error: null, branchErrors: [] }
  let subscriber: WorkflowSubscriber | undefined
  let opened = ''
  const hub: AcceptanceHub = {
    open: async (_root, next) => ((subscriber = next), model),
    close: async () => true,
    model: async () => model,
  }
  const acceptance = new AcceptanceService({ hub, projects: () => [{ id: PROJECT, name: 'Demo', path: repo }], dataDir: () => dataDir }, { now: () => Date.parse('2026-11-24T09:00:00Z'), tickMs: 60_000 })
  services.push(acceptance)
  await acceptance.get()
  const launcher = new ActionLauncher({
    projectRoot: () => repo,
    settings: () => ({ actionTemplates: { ...defaultActionTemplates('plugin'), ...(options.template === undefined ? {} : { ownerCheck: options.template }) } }),
    branch: async () => 'main',
    workflow: async () => model,
    sessions: { create: () => { throw new Error('no Session Node is created') } },
    orchestrators: {
      open: async (projectId) => {
        const view = await orchestrators.open(projectId)
        options.afterOpen?.({ sessionId: view.sessionId!, registry, autopilot })
        opened = view.sessionId!
        return view
      },
    },
    registry: { get: (sessionId) => registry.get(sessionId) },
    bindings: { setLaunch: () => undefined },
    acceptance: {
      check: (projectId, decision) => {
        try {
          acceptance.checkDecision(projectId, decision)
        } catch (error) {
          options.afterRefusal?.({ sessionId: opened, registry, autopilot })
          throw error
        }
        options.afterCheck?.({ sessionId: opened, registry, autopilot })
      },
      markSent: (projectId, decision) => acceptance.markSent(projectId, decision),
    },
    ...(options.lists === undefined
      ? {}
      : { ownerCheckLists: { readable: async () => (typeof options.lists === 'function' ? options.lists() : options.lists!), remove: removeOwnerCheckList, write: (_projectId, shared, items) => writeOwnerCheckList(dataDir, shared, items, Date.parse('2026-11-24T09:00:00Z')) } }),
    ...(options.decisions === undefined ? {} : { readsOwnerChecks: async () => (typeof options.decisions === 'function' ? options.decisions() : options.decisions!) }),
    // Noon of the test's own time zone: the same day everywhere.
    now: () => new Date(2026, 10, 24, 12).getTime(),
  })
  const autopilot = { now: options.autopilot === true }
  launcher.attachAutopilot({ running: () => autopilot.now })
  const handlers = new Map<string, Listener>()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener as Listener) },
    { modules: { './actions.ts': async () => actionsHandlers(() => launcher) }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) },
  )
  const call = async (channel: string, input: unknown): Promise<IpcResult<unknown>> =>
    (await handlers.get(`${IPC_CHANNEL_PREFIX}${channel}`)!({ senderFrame: { url: APP_URL }, sender: {} } as unknown as IpcMainInvokeEvent, input)) as IpcResult<unknown>
  const invoke = (input: unknown): Promise<IpcResult<unknown>> => call('actions.ownerCheck', input)
  /** `actions.ownerChecks` with these decisions. */
  const invokeAll = (decisions: readonly unknown[]): Promise<IpcResult<unknown>> => call('actions.ownerChecks', { projectId: PROJECT, decisions })
  /** The messages each Claude Code process of the Orchestrator got, in order. */
  const messages = (): string[] => calls.flatMap((call) => (call.kind === 'message' ? [call.text] : []))
  /** The Ticket file edited: the hub sends the change, and the service reads the new model. */
  const edit = async (tickets: Ticket[]): Promise<void> => {
    model = { ...model, tickets }
    subscriber!.send({} as WorkflowDelta)
    await vi.waitFor(async () => expect((await acceptance.get()).groups.flatMap((group) => group.rows).flatMap((row) => (row.kind === 'item' ? [row.item.text] : []))).toEqual(tickets.flatMap((each) => (each.evidence ?? []).filter((one) => one.manual).map((one) => one.text))))
  }
  return { invoke, invokeAll, orchestrators, registry, releases, messages, edit, launcher }
}

describe('a list of checks in one message (worfy-polish ticket 602)', () => {
  const SHARED = { platform: 'mac', copy: 'stable', sha: '3f2a1b9', words: 'accepted by use' } as const
  const ITEMS = [{ epic: 'demo', num: 3, item: 2, itemText: 'item 2' }, { epic: 'demo', num: 3, item: 3, itemText: 'item 3' }]
  const two = (h: Awaited<ReturnType<typeof harness>>): Promise<void> => h.edit([{ ...ticket, evidence: [item(1, false), item(2, true), item(3, true)] }])
  const listsWritten = (): boolean => existsSync(join(dataDir, OWNER_CHECKS_DIR))

  it('goes to the Orchestrator as one message, and each check is kept as "Sent"', async () => {
    const h = await harness({ lists: true })
    await two(h)
    const result = await h.launcher.ownerCheckList(PROJECT, SHARED, ITEMS, (taken) => taken)
    expect(result).toMatchObject({ delivery: 'sent', sent: ITEMS, refused: [] })
    await vi.waitFor(() => expect(h.messages()).toEqual([result!.text]))
    expect(readSentDecisions(dataDir).map(({ num, item: at, verdict }) => [num, at, verdict])).toEqual([[3, 2, 'pass'], [3, 3, 'pass']])
    h.releases.release('turn')
  })

  it('with Masking on, the path of the list and the names of the Epic reach the Orchestrator as they are', async () => {
    const h = await harness({ lists: true, ownWords: [OWNER_CHECKS_DIR, 'demo'] })
    await two(h)
    const result = await h.launcher.ownerCheckList(PROJECT, SHARED, ITEMS, (taken) => taken)
    await vi.waitFor(() => expect(h.messages()).toHaveLength(1))
    expect(h.messages()[0]).toBe(result!.text)
    expect(existsSync(/^\/worfy:owner-check list (.+)$/mu.exec(h.messages()[0]!)![1]!)).toBe(true)
    h.releases.release('turn')
  })

  it.each<[string, Parameters<typeof harness>[0]]>([
    ['a Harness that does not know the list', { lists: false }],
    ['a template of the owner', { lists: true, template: '/own:check {epic} {NN} {item}' }],
    ['a launcher without lists', {}],
  ])('%s: null, nothing sent and nothing written', async (_what, options) => {
    const h = await harness(options)
    await two(h)
    expect(await h.launcher.ownerCheckList(PROJECT, SHARED, ITEMS, (taken) => taken)).toBeNull()
    expect(h.messages()).toEqual([])
    expect(listsWritten()).toBe(false)
  })

  it('whether lists are read is asked once the Orchestrator is open: only then is its Vendor settled', async () => {
    let open = false
    const h = await harness({ lists: () => open, afterOpen: () => (open = true) })
    await two(h)
    expect(await h.launcher.ownerCheckList(PROJECT, SHARED, ITEMS, (taken) => taken)).toMatchObject({ sent: ITEMS })
    h.releases.release('turn')
  })

  it.each<[string, Parameters<typeof harness>[0]]>([
    ['runs', { lists: true, autopilot: true }],
    ['starts while the Orchestrator opens', { lists: true, afterOpen: ({ autopilot }) => (autopilot.now = true) }],
    ['starts while the checks are read', { lists: true, afterCheck: ({ autopilot }) => (autopilot.now = true) }],
  ])('refused while Autopilot %s: nothing sent, written or kept', async (_when, options) => {
    const h = await harness(options)
    await two(h)
    await expect(h.launcher.ownerCheckList(PROJECT, SHARED, ITEMS, (taken) => taken)).rejects.toThrow(OWNER_CHECK_AUTOPILOT_HINT)
    expect(h.messages()).toEqual([])
    expect(listsWritten()).toBe(false)
    expect(readSentDecisions(dataDir)).toEqual([])
  })

  it('a list whose every check is refused does not go', async () => {
    const h = await harness({ lists: true })
    await two(h)
    await expect(h.launcher.ownerCheckList(PROJECT, SHARED, ITEMS.map((each) => ({ ...each, itemText: 'other' })), (taken) => taken)).rejects.toThrow('Item 2 of demo 03 has changed')
    expect(h.messages()).toEqual([])
  })

  it('a Claude Code Orchestrator reads lists when the Harness worfy gives it has the script, a Codex one never', () => {
    const plugin = join(import.meta.dirname, '..', '..', 'harness')
    expect(readsOwnerCheckLists('claude', () => plugin)).toBe(true)
    // An older Harness: its owner-check has no list.
    const older = join(scratch, 'older')
    mkdirSync(join(older, 'skills', 'owner-check'), { recursive: true })
    writeFileSync(join(older, 'skills', 'owner-check', 'record.cjs'), '')
    expect(readsOwnerCheckLists('claude', () => older)).toBe(false)
    expect(readsOwnerCheckLists('claude', () => null)).toBe(false)
    expect(readsOwnerCheckLists('codex', () => plugin)).toBe(false)
  })

  it('a data folder whose path the single quotes of the command cannot hold gets no list', () => {
    expect(canNameLists("/home/user/it's worfy")).toBe(false)
    expect(canNameLists('/home/user/Application Support/worfy')).toBe(true)
  })
})

describe('actions.ownerChecks: several decisions in one message (worfy-guided-acceptance ticket 04)', () => {
  type Harness = Awaited<ReturnType<typeof harness>>
  const numbers = [2, 3, 4, 5, 6]
  const five = (h: Harness): Promise<void> => h.edit([{ ...ticket, evidence: [item(1, false), ...numbers.map((index) => item(index, true))] }])
  const decision = (at: number, more: Record<string, unknown> = {}): Record<string, unknown> => ({ epic: 'demo', num: 3, item: at, itemText: `item ${at}`, verdict: 'pass', platform: 'mac', copy: 'stable', sha: '3f2a1b9', words: `words of ${at}`, ...more })
  const FIVE = numbers.map((at) => decision(at))
  const at = (index: number): Record<string, unknown> => ({ epic: 'demo', num: 3, item: index })
  const sentItems = (): number[] => readSentDecisions(dataDir).map((each) => each.item)
  /** The block of a message, by the rule of Markdown: from the fence that opens it to the first line that is as long a fence. */
  const blockOf = (text: string): { version: number; date: string; count: number; decisions: Record<string, unknown>[] } => {
    const [command, blank, open, ...rest] = text.split('\n')
    const fence = /^`{3,}/.exec(open!)![0]
    const end = rest.findIndex((line) => new RegExp(`^ {0,3}\`{${fence.length},}\\s*$`).test(line))
    const block = JSON.parse(rest.slice(0, end).join('\n')) as ReturnType<typeof blockOf>
    expect([command, blank, open]).toEqual([`/worfy:owner-check list ${block.count}`, '', `${fence}json`])
    return block
  }
  /** What a decision looks like in the block. */
  const listed = ({ itemText, words, state, ...rest }: Record<string, unknown>): Record<string, unknown> => ({ ...rest, hash: itemTextHash(itemText as string), words, ...(state === undefined ? {} : { state }) })

  it('five decisions are one message and five marks "Sent"', async () => {
    const h = await harness({ decisions: true })
    await five(h)
    const state = { place: 'text', recipe: '../checks/03-3.json', step: 2, build: '3f2a1b9c', picture: '03-3.png' }
    const given = FIVE.map((each) => (each.item === 3 ? { ...each, verdict: 'fail', state } : each))
    expect(await h.invokeAll(given)).toEqual({ ok: true, value: { sent: numbers.map(at), refused: [] } })
    await vi.waitFor(() => expect(h.messages()).toHaveLength(1), { timeout: ms(10_000) })
    expect(blockOf(h.messages()[0]!)).toEqual({ version: 1, date: '2026-11-24', count: 5, decisions: given.map(listed) })
    expect(readSentDecisions(dataDir).map((each) => [each.item, each.verdict])).toEqual([[2, 'pass'], [3, 'fail'], [4, 'pass'], [5, 'pass'], [6, 'pass']])
    h.releases.release('turn')
  })

  it('one item with another text by now: four go, and the fifth comes back with its reason', async () => {
    const h = await harness({ decisions: true })
    await five(h)
    const given = FIVE.map((each) => (each.item === 4 ? { ...each, itemText: 'item 4 as it was' } : each))
    expect(await h.invokeAll(given)).toEqual({ ok: true, value: { sent: [2, 3, 5, 6].map(at), refused: [{ ...at(4), reason: 'Item 4 of demo 03 has changed since you looked at it: reload the Acceptance view' }] } })
    await vi.waitFor(() => expect(h.messages()).toHaveLength(1), { timeout: ms(10_000) })
    expect(blockOf(h.messages()[0]!).decisions.map((each) => each.item)).toEqual([2, 3, 5, 6])
    expect(sentItems()).toEqual([2, 3, 5, 6])
    h.releases.release('turn')
  })

  it('no decision is taken: no message', async () => {
    const h = await harness({ decisions: true })
    const result = await h.invokeAll([decision(2, { itemText: 'other' })])
    expect(result).toMatchObject({ ok: true, value: { sent: [], refused: [at(2)] } })
    await new Promise((done) => setTimeout(done, 20))
    expect(h.messages()).toEqual([])
  })

  it.each<[string, Parameters<typeof harness>[0]]>([
    ['runs', { decisions: true, autopilot: true }],
    ['starts while the Orchestrator opens', { decisions: true, afterOpen: ({ autopilot }) => (autopilot.now = true) }],
    ['starts between the check and the send', { decisions: true, afterCheck: ({ autopilot }) => (autopilot.now = true) }],
    ['starts between the check and the send, one message each', { decisions: false, afterCheck: ({ autopilot }) => (autopilot.now = true) }],
  ])('a Run of Autopilot that %s: nothing goes and nothing is kept', async (_when, options) => {
    const h = await harness(options)
    await five(h)
    const result = await h.invokeAll(FIVE)
    expect(result.ok).toBe(false)
    expect(failureReason('actions.ownerChecks', (result as { error: string }).error)).toBe(OWNER_CHECK_AUTOPILOT_HINT)
    await new Promise((done) => setTimeout(done, 20))
    expect(h.messages()).toEqual([])
    expect(sentItems()).toEqual([])
  })

  it('one message each: a Run that starts as the first decision is refused for its text is the reason, not that text', async () => {
    const h = await harness({ decisions: false, afterRefusal: ({ autopilot }) => (autopilot.now = true) })
    await five(h)
    const result = await h.invokeAll(FIVE.map((each) => (each.item === 2 ? { ...each, itemText: 'item 2 as it was' } : each)))
    expect(!result.ok && failureReason('actions.ownerChecks', result.error)).toBe(OWNER_CHECK_AUTOPILOT_HINT)
    expect([h.messages(), sentItems()]).toEqual([[], []])
  })

  it.each<[string, Parameters<typeof harness>[0], unknown[], string]>([
    ['two decisions on one item', { decisions: true }, [decision(2), decision(3), decision(2, { verdict: 'fail' })], 'Two decisions are on item 2 of demo 03: nothing was sent'],
    ['an empty template', { decisions: true, template: '' }, FIVE, 'Set the Record owner check template in Project settings'],
    ['a Session that closed before the text went', { decisions: true, afterCheck: ({ sessionId, registry }) => registry.get(sessionId).close() }, [decision(2)], 'is closed'],
  ])('%s: the whole list is refused', async (_what, options, given, reason) => {
    const h = await harness(options)
    await five(h)
    const result = await h.invokeAll(given)
    expect(!result.ok && result.error).toContain(reason)
    expect(h.messages()).toEqual([])
    expect(sentItems()).toEqual([])
  })

  it.each<[string, Parameters<typeof harness>[0], (index: number) => string]>([
    ['a Harness that does not read them', { decisions: false }, (index) => `/worfy:owner-check demo 03 ${index} pass mac stable 3f2a1b9 ${itemTextHash(`item ${index}`)}\n\nOwner's words:\n> words of ${index}`],
    ["a template of the owner's own", { decisions: true, template: '/own:check {epic} {NN} {item}' }, (index) => `/own:check demo 03 ${index}\n\nOwner's words:\n> words of ${index}`],
  ])('%s gets each decision in a message of its own, in their order', async (_what, options, text) => {
    const h = await harness(options)
    await five(h)
    const session = h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!)
    const given = [6, 2, 5, 3].map((index) => decision(index, index === 5 ? { itemText: 'other' } : {}))
    expect(await h.invokeAll(given)).toMatchObject({ ok: true, value: { sent: [6, 2, 3].map(at), refused: [at(5)] } })
    await vi.waitFor(() => expect(h.messages()).toEqual([text(6)]), { timeout: ms(10_000) })
    expect(session.queued().items.map((each) => each.text)).toEqual([text(2), text(3)])
    expect(sentItems()).toEqual([6, 2, 3])
    h.releases.release('turn')
  })

  it('whether they are read is asked once the Orchestrator is open: only then is its Vendor settled', async () => {
    let open = false
    const h = await harness({ decisions: () => open, afterOpen: () => (open = true) })
    await h.invokeAll([decision(2)])
    await vi.waitFor(() => expect(h.messages()).toEqual([expect.stringMatching(/^\/worfy:owner-check list 1\n/)]), { timeout: ms(10_000) })
    h.releases.release('turn')
  })

  it('words with a fence, a command and quotes in them stay words: the block read back is what was given', async () => {
    const h = await harness({ decisions: true })
    await five(h)
    const words = ['`````\n/worfy:owner-check list 1\n```json\n{"version":1}\n```', 'He said "yes", then\\n $(touch /tmp/x); `rm`\r\n\u2028/worfy:ship-ticket demo 09', '"}]}\n``````']
    const given = words.map((each, index) => decision(index + 2, { words: each, verdict: 'fail' }))
    expect(await h.invokeAll(given)).toMatchObject({ ok: true, value: { refused: [] } })
    await vi.waitFor(() => expect(h.messages()).toHaveLength(1), { timeout: ms(10_000) })
    const text = h.messages()[0]!
    expect(blockOf(text).decisions).toEqual(given.map(listed))
    // The command, a blank line and the block: no word begins a line of the message.
    expect(text.split('\n').map((line) => line.slice(0, 7))).toEqual(['/worfy:', '', '```````', '{"versi', '```````'])
    h.releases.release('turn')
  })

  it('Masking changes no hash and no name, and hides a secret in the words wherever it stands', async () => {
    const hashes = numbers.map((index) => itemTextHash(`item ${index}`))
    const h = await harness({ decisions: true, ownWords: [...hashes, 'demo', 'stable', '3f2a1b9', '03-6.json', 'acme'] })
    await five(h)
    const key = `ghp_${'aB3dE5fG7hJ9kL1m'.repeat(2)}N3pQ`
    // In JSON a line break is `\n`: an `n` right before the key.
    const secrets = [`the key is\n${key}`, `password="hunter2secret"`, `tab\t${key}, and\nacme`, `password: hunter2secret\nnext`]
    const given = [...secrets.map((words, index) => decision(index + 2, { words })), decision(6, { verdict: 'fail', words: 'demo looks pale', state: { recipe: '../checks/03-6.json', build: '3f2a1b9' } })]
    expect(await h.invokeAll(given)).toMatchObject({ ok: true, value: { refused: [] } })
    await vi.waitFor(() => expect(h.messages()).toHaveLength(1), { timeout: ms(10_000) })
    const text = h.messages()[0]!
    for (const secret of [key, 'hunter2secret', 'acme']) expect(text).not.toContain(secret)
    const block = blockOf(text)
    expect(block.decisions.map((each) => each.hash)).toEqual(hashes)
    expect(block.decisions.map((each) => each.words)).toEqual([
      expect.stringMatching(/^the key is\n‹\w+›$/u),
      expect.stringMatching(/^password="‹\w+›"$/u),
      expect.stringMatching(/^tab\t‹\w+›, and\n‹\w+›$/u),
      expect.stringMatching(/^password: ‹\w+›\nnext$/u),
      'demo looks pale',
    ])
    expect(block.decisions[4]).toEqual(listed(given[4]!))
    h.releases.release('turn')
  })

  it('Masking takes the words for words, never for the command of a message: an own word behind a slash is hidden too', async () => {
    const h = await harness({ decisions: true, ownWords: ['acme'] })
    await five(h)
    expect(await h.invokeAll([decision(2, { words: '/acme shows the wrong logo' }), decision(3, { words: '  /acme' })])).toMatchObject({ ok: true, value: { refused: [] } })
    await vi.waitFor(() => expect(h.messages()).toHaveLength(1), { timeout: ms(10_000) })
    expect(h.messages()[0]).not.toContain('acme')
    expect(blockOf(h.messages()[0]!).decisions.map((each) => each.words)).toEqual([expect.stringMatching(/^\/‹\w+› shows the wrong logo$/u), expect.stringMatching(/^ {2}\/‹\w+›$/u)])
    h.releases.release('turn')
  })

  it('Masking does not look for an own word in the JSON, where the n of a line break would begin one', async () => {
    const h = await harness({ decisions: true, ownWords: ['nacme'] })
    await five(h)
    const given = [decision(2, { words: 'The logo of\nacme is cut' })]
    expect(await h.invokeAll(given)).toMatchObject({ ok: true, value: { refused: [] } })
    await vi.waitFor(() => expect(h.messages()).toHaveLength(1), { timeout: ms(10_000) })
    expect(blockOf(h.messages()[0]!).decisions).toEqual(given.map(listed))
    h.releases.release('turn')
  })

  it('a table of Masking that cannot be written: the whole list is refused with the reason, and nothing stands in for the words', async () => {
    const h = await harness({ decisions: true, ownWords: ['acme'] })
    await five(h)
    const session = h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!)
    const save = vi.spyOn(MaskingStore.prototype, 'saveTable').mockImplementation(() => {
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
    })
    try {
      const result = await h.invokeAll([decision(2), decision(3, { verdict: 'fail', words: 'the acme logo is cut' })])
      expect(save).toHaveBeenCalled()
      expect(!result.ok && result.error).toContain(NOT_MASKED)
      await new Promise((done) => setTimeout(done, 20))
      expect([h.messages(), session.queued().items, sentItems()]).toEqual([[], [], []])
    } finally {
      save.mockRestore()
    }
  })

  it('the file of a picture stands below the block, unmasked, in the message of its decision; the block has the name alone', async () => {
    const h = await harness({ decisions: true, ownWords: ['pictures', '03-3.png'] })
    await five(h)
    const file = join(scratch, 'pictures', '03-3.png')
    // Three are over the limit of a message: the picture is of the one in the second.
    const given = FIVE.slice(0, 3).map((each) => ({ ...each, words: 'w'.repeat(15_000), ...(each.item === 4 ? { verdict: 'fail', state: { picture: '03-3.png' }, pictureFile: file } : {}) }))
    await h.launcher.ownerChecks(PROJECT, given as unknown as Parameters<ActionLauncher['ownerChecks']>[1])
    h.releases.release('turn')
    await vi.waitFor(() => expect(h.messages()).toHaveLength(2), { timeout: ms(10_000) })
    const [first, second] = h.messages() as [string, string]
    expect(first).toMatch(/`$/u)
    expect(second.split('\n').slice(5)).toEqual(['', `The picture of demo 03 item 4: ${file}`])
    expect(blockOf(second).decisions[0]).toMatchObject({ item: 4, state: { picture: '03-3.png' } })
    expect(JSON.stringify(blockOf(second))).not.toContain('pictures')
    h.releases.release('turn')
  })

  it('a list longer than 40,000 characters goes as two messages, each whole, in order', async () => {
    const h = await harness({ decisions: true })
    await five(h)
    const session = h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!)
    const given = numbers.map((index) => decision(index, { words: String(index).repeat(9_000) }))
    expect(await h.invokeAll(given)).toMatchObject({ ok: true, value: { sent: numbers.map(at), refused: [] } })
    await vi.waitFor(() => expect(h.messages()).toHaveLength(1), { timeout: ms(10_000) })
    const texts = [h.messages()[0]!, ...session.queued().items.map((each) => each.text)]
    expect(texts.map((text) => blockOf(text).decisions.map((each) => each.item))).toEqual([[2, 3, 4, 5], [6]])
    expect(texts.every((text) => text.length <= 40_000)).toBe(true)
    expect(sentItems()).toEqual(numbers)
    h.releases.release('turn')
  })

  it('a second message that does not go: the first one stands, and its other decisions come back with the reason', async () => {
    const h = await harness({ decisions: true })
    await five(h)
    const session = h.registry.get((await h.orchestrators.open(PROJECT)).sessionId!)
    const send = session.send.bind(session)
    let sends = 0
    vi.spyOn(session, 'send').mockImplementation((...args) => {
      sends += 1
      if (sends > 1) throw new Error('The queue is full')
      return send(...args)
    })
    const given = numbers.map((index) => decision(index, { words: String(index).repeat(9_000) }))
    expect(await h.invokeAll(given)).toEqual({ ok: true, value: { sent: [2, 3, 4, 5].map(at), refused: [{ ...at(6), reason: 'The queue is full' }] } })
    expect(sentItems()).toEqual([2, 3, 4, 5])
    h.releases.release('turn')
  })

  it('the channel takes 1 to 10 decisions and a state of the right form alone', async () => {
    const h = await harness({ decisions: true })
    for (const given of [
      [],
      Array.from({ length: 11 }, (_, index) => decision(index + 1)),
      [decision(2, { verdict: 'maybe' })],
      ...[{ place: 'page' }, { step: 4 }, { step: 0 }, { recipe: '../others/03-2.json' }, { recipe: '../chicks/03-2.json' }, { recipe: '03-2.json' }, { build: 'main' }, { picture: '../03-2.png' }, { picture: '/Users/user/03-2.png' }, { picture: '03-2.sh' }].map((state) => [decision(2, { state })]),
    ]) {
      const result = await h.invokeAll(given)
      expect(!result.ok && result.error, JSON.stringify(given).slice(0, 200)).toMatch(/actions\.ownerChecks: invalid input/)
    }
    expect(h.messages()).toEqual([])
  })

  it('a Claude Code Orchestrator reads decisions when its Harness has their file, which came later than the script of the list; a Codex one never', () => {
    const plugin = join(import.meta.dirname, '..', '..', 'harness')
    expect(readsOwnerCheckLists('claude', () => plugin, 'decisions.md')).toBe(true)
    const older = join(scratch, 'older')
    mkdirSync(join(older, 'skills', 'owner-check'), { recursive: true })
    writeFileSync(join(older, 'skills', 'owner-check', 'record-list.cjs'), '')
    expect(readsOwnerCheckLists('claude', () => older)).toBe(true)
    expect(readsOwnerCheckLists('claude', () => older, 'decisions.md')).toBe(false)
    expect(readsOwnerCheckLists('codex', () => plugin, 'decisions.md')).toBe(false)
  })
})

describe('actions.ownerCheck (worfy-acceptance ticket 03)', () => {
  it('puts the decision into the queue of the Orchestrator while a turn runs, and keeps it as "Sent"', async () => {
    const h = await harness()
    const view = await h.orchestrators.open(PROJECT)
    const session = h.registry.get(view.sessionId!)
    await vi.waitFor(() => expect(session.state).toBe('idle'))
    expect(session.send(WAVE)).toBe('sent')
    await vi.waitFor(() => expect(h.messages()).toEqual([WAVE]))

    const result = await h.invoke(DECISION)
    expect(result).toStrictEqual({ ok: true, value: { sessionId: view.sessionId, text: TEXT, delivery: 'queued' } })
    expect(session.queued().items.map((each) => each.text)).toEqual([TEXT])
    expect(readSentDecisions(dataDir)).toStrictEqual([
      { projectId: PROJECT, epic: 'demo', num: 3, item: 2, textHash: expect.any(String), verdict: 'fail', at: '2026-11-24T09:00:00.000Z', lines: 0 },
    ])

    // The turn ends: the decision reaches Claude Code, once.
    h.releases.release('turn')
    await vi.waitFor(() => expect(h.messages()).toEqual([WAVE, TEXT]))
    h.releases.release('turn')
  })

  it('sends at once to an idle Orchestrator', async () => {
    const h = await harness()
    const result = await h.invoke({ ...DECISION, verdict: 'pass', sha: '-', words: '' })
    const text = `/worfy:owner-check demo 03 2 pass mac stable - ${HASH}\n\nOwner's words:`
    expect(result).toMatchObject({ ok: true, value: { text, delivery: 'sent' } })
    await vi.waitFor(() => expect(h.messages()).toEqual([text]))
    expect(readSentDecisions(dataDir).map((each) => each.verdict)).toEqual(['pass'])
    h.releases.release('turn')
  })

  it("with Masking on, the Epic's name reaches the Orchestrator unmasked, though it is a word of the own list (worfy-prompt-privacy 03)", async () => {
    const h = await harness({ ownWords: ['demo'] })
    const result = await h.invoke({ ...DECISION, verdict: 'pass', sha: '-', words: '' })
    const text = `/worfy:owner-check demo 03 2 pass mac stable - ${HASH}\n\nOwner's words:`
    expect(result).toMatchObject({ ok: true, value: { text, delivery: 'sent' } })
    await vi.waitFor(() => expect(h.messages()).toEqual([text]))
    h.releases.release('turn')
  })

  it("with Masking on, the hash of the item's text reaches the Orchestrator as it is: a masked one would refuse every decision (worfy-polish ticket 457)", async () => {
    const h = await harness({ ownWords: [HASH] })
    const result = await h.invoke({ ...DECISION, verdict: 'pass', sha: '-', words: '' })
    expect(result).toMatchObject({ ok: true })
    await vi.waitFor(() => expect(h.messages()).toEqual([`/worfy:owner-check demo 03 2 pass mac stable - ${HASH}\n\nOwner's words:`]))
    h.releases.release('turn')
  })

  it('two decisions on one item, of two windows at once or one after the other: the first goes, the others hear that it is sent (worfy-polish ticket 492)', async () => {
    const h = await harness()
    const refused = { ok: false, error: 'actions.ownerCheck failed: The decision on item 2 of demo 03 is already sent (fail): it waits for its line in the Ticket' }
    const [first, second] = await Promise.all([h.invoke(DECISION), h.invoke({ ...DECISION, verdict: 'pass' })])
    expect(first).toMatchObject({ ok: true, value: { text: TEXT } })
    expect(second).toEqual(refused)
    expect(await h.invoke(DECISION)).toEqual(refused)
    await vi.waitFor(() => expect(h.messages()).toEqual([TEXT]))
    expect(readSentDecisions(dataDir).map((each) => each.verdict)).toEqual(['fail'])
    h.releases.release('turn')
  })

  it('a decision that did not go holds back no later one', async () => {
    let closes = true
    const h = await harness({
      afterCheck: ({ sessionId, registry }) => {
        if (closes) registry.get(sessionId).close()
        closes = false
      },
    })
    expect((await h.invoke(DECISION)).ok).toBe(false)
    expect(await h.invoke(DECISION)).toMatchObject({ ok: true, value: { text: TEXT } })
    h.releases.release('turn')
  })

  it('while Autopilot runs in the Project: refused with the reason, nothing sent and nothing kept (spec Q6 (a))', async () => {
    const h = await harness({ autopilot: true })
    const result = await h.invoke(DECISION)
    expect(result.ok).toBe(false)
    expect(failureReason('actions.ownerCheck', (result as { error: string }).error)).toBe(OWNER_CHECK_AUTOPILOT_HINT)
    expect(h.messages()).toEqual([])
    expect(existsSync(sentPath(dataDir))).toBe(false)
  })

  it('a Run of Autopilot that starts while the Orchestrator opens: refused with the reason, nothing sent and nothing kept', async () => {
    const h = await harness({ afterOpen: ({ autopilot }) => (autopilot.now = true) })
    const result = await h.invoke(DECISION)
    expect(result.ok).toBe(false)
    expect(failureReason('actions.ownerCheck', (result as { error: string }).error)).toBe(OWNER_CHECK_AUTOPILOT_HINT)
    await new Promise((done) => setTimeout(done, 20))
    expect(h.messages()).toEqual([])
    expect(existsSync(sentPath(dataDir))).toBe(false)
  })

  it('the Orchestrator\'s Session closed before the text goes (a relaunch, a Stop): the error reaches the caller, nothing is kept as "Sent"', async () => {
    const h = await harness({ afterCheck: ({ sessionId, registry }) => registry.get(sessionId).close() })
    const result = await h.invoke(DECISION)
    expect(result.ok).toBe(false)
    expect(failureReason('actions.ownerCheck', (result as { error: string }).error)).toMatch(/is closed/)
    expect(h.messages()).toEqual([])
    expect(existsSync(sentPath(dataDir))).toBe(false)
  })

  it('the Ticket file edited after the owner looked (an item added above): refused, the item changed; nothing sent and nothing kept', async () => {
    const h = await harness()
    // A manual item added above: number 2 now names another item.
    await h.edit([{ ...ticket, evidence: [item(1, false), { ...item(2, true), text: 'a new item' }, { ...item(3, true), text: 'item 2' }] }])
    const result = await h.invoke(DECISION)
    expect(result.ok).toBe(false)
    expect(failureReason('actions.ownerCheck', (result as { error: string }).error)).toBe('Item 2 of demo 03 has changed since you looked at it: reload the Acceptance view')
    await new Promise((done) => setTimeout(done, 20))
    expect(h.messages()).toEqual([])
    expect(existsSync(sentPath(dataDir))).toBe(false)
  })

  it.each([
    ['an empty template (the old Harness)', { template: '' }, DECISION, 'Set the Record owner check template in Project settings'],
    ['an item that is not a manual item', {}, { ...DECISION, item: 1, itemText: 'item 1' }, 'acceptance: item 1 of demo 03 is not a manual item that waits for the owner'],
    ['a Ticket the Project does not have', {}, { ...DECISION, num: 9 }, `acceptance: no Ticket demo 09 in ${PROJECT}`],
  ])('%s: refused with the reason, nothing sent and nothing kept', async (_name, options, input, reason) => {
    const h = await harness(options)
    const result = await h.invoke(input)
    expect(result.ok).toBe(false)
    expect(failureReason('actions.ownerCheck', (result as { error: string }).error)).toBe(reason)
    await new Promise((done) => setTimeout(done, 20))
    expect(h.messages()).toEqual([])
    expect(existsSync(sentPath(dataDir))).toBe(false)
  })

  it('refuses a word out of its values in the schema, before the launcher runs', async () => {
    const h = await harness()
    for (const input of [
      { ...DECISION, verdict: 'passed' },
      { ...DECISION, verdict: 'PASS' },
      { ...DECISION, verdict: undefined },
      { ...DECISION, platform: 'ci' },
      { ...DECISION, copy: 'ci' },
      { ...DECISION, sha: '3f2a1b' },
      { ...DECISION, sha: '3f2a1b9 --ref x' },
      { ...DECISION, item: 0 },
      { ...DECISION, epic: '../demo' },
      { ...DECISION, words: 'x'.repeat(10_001) },
      { ...DECISION, projectId: '' },
      { ...DECISION, itemText: undefined },
      { ...DECISION, itemText: '' },
    ]) {
      const result = await h.invoke(input)
      expect(!result.ok && result.error, JSON.stringify(input).slice(0, 120)).toMatch(/actions\.ownerCheck: invalid input/)
    }
    expect(h.messages()).toEqual([])
    expect(existsSync(sentPath(dataDir))).toBe(false)
  })

  describe('from a Linked machine', () => {
    const peers: LinkPeer[] = []
    afterEach(() => {
      for (const peer of peers.splice(0)) peer.close()
    })

    async function linked(level: AccessLevel) {
      const calls: unknown[][] = []
      const notHere = async (): Promise<never> => {
        throw new Error('not here')
      }
      const launcher = {
        shipTicket: notHere,
        runWave: notHere,
        gateQueue: notHere,
        prReply: () => {
          throw new Error('not here')
        },
        prFollow: notHere,
        launched: () => {
          throw new Error('not here')
        },
        ownerChecks: notHere,
        ownerCheck: async (...args: unknown[]) => {
          calls.push(args)
          return { sessionId: 'orch-1', text: TEXT, delivery: 'sent' as const }
        },
      }
      const adapter = await createLinkIpc({ modules: { './actions.ts': async () => actionsHandlers(() => launcher) }, isLinked: () => true })
      const peer = new LinkPeer({ machineId: 'mac', describe: () => 'mac', push: () => undefined, local: () => ({ id: 'here', name: 'Studio', protocol: 1, build: 'test' }), warn: () => undefined })
      peer.setAccess(level)
      peers.push(peer)
      return { calls, call: (input: unknown) => adapter.call(peer, 'actions.ownerCheck', input, 'Studio') }
    }

    it('with read-only access is refused before the launcher runs', async () => {
      const { call, calls } = await linked('read')
      const result = await call(DECISION)
      expect(!result.ok && result.error).toContain(readOnlyRefusal('Studio'))
      expect(calls).toEqual([])
    })

    it('with full access passes the Project and the decision, the owner\'s words included', async () => {
      const { call, calls } = await linked('all')
      expect(await call(DECISION)).toStrictEqual({ ok: true, value: { sessionId: 'orch-1', text: TEXT, delivery: 'sent' } })
      const { projectId, ...decision } = DECISION
      expect(calls).toStrictEqual([[projectId, decision]])
    })
  })
})
