// «Fork from here» (worfy-polish ticket 180) in main: the Claude driver's fork of a transcript over the real Agent
// SDK's forkSession (a function that runs in this process: no Claude Code is started), and NodeSessions.fork over the
// real Layout store and Session registry on the fake agent. Every path is in a temporary folder with a Claude home of
// its own.
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { NodeSessions, type NodeSessionsDeps } from '../../src/main/agent/node-sessions'
import { SessionRegistry, type QueryRequest } from '../../src/main/agent/session'
import { SessionSettingsStore } from '../../src/main/agent/session-settings'
import { projectDirName } from '../../src/main/claude-home/registry'
import { sessionsHandlers } from '../../src/main/ipc/sessions'
import { LayoutStore } from '../../src/main/layout/store'
import { claudeHistory } from '../../src/main/vendors/claude/history'
import type { McpServerRow } from '../../src/shared/agent/mcp-status'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { FORK_REFUSALS, type SessionNodeView } from '../../src/shared/ipc/sessions'
import type { LayoutNode } from '../../src/shared/layout/types'
import { mainThreadEvents, parseTranscriptLines } from '../../src/shared/transcript/parse'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))

const scriptsDir = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'fixtures', 'agent-scripts')
const PROJECT = 'demo-0000000d'
const SOURCE = 'f0000000-0000-4000-8000-0000000000f1'
const NODE = 'node-source'

/** The uuid of record `n` of the source transcript. */
const id = (n: number): string => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`

let scratch: string
let home: string
let repo: string
let registries: SessionRegistry[] = []

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-session-fork-')))
  home = join(scratch, 'claude-home')
  repo = join(scratch, 'repo')
  mkdirSync(repo)
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  mkdirSync(dir(), { recursive: true })
  vi.stubEnv('WORFY_CLAUDE_HOME', home)
  // Where the SDK would look by itself: an empty folder, so a fork that did not go through worfy's home would fail.
  mkdirSync(join(scratch, 'elsewhere'))
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(scratch, 'elsewhere'))
})

afterEach(() => {
  for (const registry of registries) registry.closeAll()
  registries = []
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

type Json = Record<string, unknown>

/** One record of the source, after record `n - 1`. */
const record = (n: number, type: string, rest: Json): Json => ({
  type,
  uuid: id(n),
  parentUuid: n === 1 ? null : id(n - 1),
  sessionId: SOURCE,
  timestamp: `2026-12-01T10:00:${String(n % 60).padStart(2, '0')}.000Z`,
  cwd: repo,
  isSidechain: false,
  ...rest,
})
const user = (n: number, content: unknown, rest: Json = {}): Json => record(n, 'user', { message: { role: 'user', content }, ...rest })
const assistant = (n: number, messageId: string, content: unknown[], rest: Json = {}): Json =>
  record(n, 'assistant', { message: { id: messageId, model: 'claude-opus-5', role: 'assistant', content, usage: { input_tokens: 1, output_tokens: 1 } }, ...rest })
const text = (value: string): Json => ({ type: 'text', text: value })

/** A talk of three turns; record 4 is a tool call and 5 its result. */
const talk = (): Json[] => [
  user(1, 'first question'),
  assistant(2, 'msg_1', [text('first answer')]),
  user(3, 'second question'),
  assistant(4, 'msg_2', [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }]),
  user(5, [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'file' }]),
  assistant(6, 'msg_3', [text('second answer')]),
  user(7, 'third question'),
  assistant(8, 'msg_4', [text('third answer')]),
]
const UP_TO_6 = ['first question', 'first answer', 'second question', 'second answer']

const dir = (): string => join(home, 'projects', projectDirName(repo))
const file = (sessionId: string): string => join(dir(), `${sessionId}.jsonl`)
const files = (): string[] => readdirSync(dir()).sort()
const linesOf = (sessionId: string): string[] =>
  readFileSync(file(sessionId), 'utf8')
    .split('\n')
    .filter((line) => line !== '')

function writeSource(records: readonly Json[], tail = ''): void {
  writeFileSync(file(SOURCE), records.map((each) => `${JSON.stringify(each)}\n`).join('') + tail)
}

/** What the person and the agent said in the transcript of `sessionId`. */
const said = (sessionId: string): string[] =>
  mainThreadEvents(parseTranscriptLines(linesOf(sessionId))).flatMap((event) => (event.type === 'text' || (event.type === 'notice' && event.kind === 'user') ? [event.text] : []))
const digest = (): string => createHash('sha256').update(readFileSync(file(SOURCE))).digest('hex')

const fork = (messageId: string): Promise<string> => {
  if (claudeHistory.fork === undefined) throw new Error('the Claude driver cannot fork')
  return claudeHistory.fork(SOURCE, repo, messageId)
}

describe("the Claude driver's fork of a transcript, over the SDK's forkSession", () => {
  it("writes a new transcript up to the agent's message, that message included, and leaves the source as it was", async () => {
    writeSource(talk())
    const before = digest()
    const stamp = statSync(file(SOURCE)).mtimeMs
    const forked = await fork(id(6))
    expect(forked).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
    expect(forked).not.toBe(SOURCE)
    expect(said(forked)).toEqual(UP_TO_6)
    expect(digest()).toBe(before)
    expect(statSync(file(SOURCE)).mtimeMs).toBe(stamp)
    expect(files()).toEqual([`${SOURCE}.jsonl`, `${forked}.jsonl`].sort())
    // Every record is of the new Session, so Claude Code resumes it as its own; the tool call went with its result.
    const records = linesOf(forked).map((line) => JSON.parse(line) as Json)
    expect(new Set(records.map((each) => each.sessionId))).toEqual(new Set([forked]))
    expect(linesOf(forked).join('\n')).toContain('toolu_1')
    if (process.platform !== 'win32') expect(statSync(file(forked)).mode & 0o777).toBe(0o600)
  })

  it('copies a conversation longer than one read and one write', async () => {
    const long = ['a', 'b', 'c'].map((letter) => letter.repeat(500_000))
    writeSource(long.map((value, at) => (at % 2 === 0 ? user(at + 1, value) : assistant(at + 1, 'm', [text(value)]))))
    expect(said(await fork(id(3)))).toEqual(long)
  })

  it("ends with the person's message when it is that one", async () => {
    writeSource(talk())
    expect(said(await fork(id(3)))).toEqual(['first question', 'first answer', 'second question'])
  })

  it('takes the Claude home of worfy, not the place the SDK would look in', async () => {
    writeSource(talk())
    const forked = await fork(id(2))
    expect(files()).toContain(`${forked}.jsonl`)
    expect(readdirSync(join(scratch, 'elsewhere'))).toEqual([])
  })

  it('forks a Session that runs: the line still being written is left out', async () => {
    writeSource(talk(), 'no record\n{"type":"assistant","uuid":"1000')
    expect(said(await fork(id(8)))).toEqual([...UP_TO_6, 'third question', 'third answer'])
  })

  it("forks from before a compaction and from after it, never from Claude Code's summary", async () => {
    writeSource([
      ...talk(),
      record(9, 'system', { subtype: 'compact_boundary', parentUuid: null, logicalParentUuid: id(8), content: 'Conversation compacted', compactMetadata: { trigger: 'auto', preTokens: 9 } }),
      user(10, 'the summary of the talk', { isCompactSummary: true, isVisibleInTranscriptOnly: true }),
      user(11, 'fourth question'),
      assistant(12, 'msg_5', [text('fourth answer')]),
      user(13, 'fifth question'),
    ])
    const earlier = await fork(id(6))
    expect(said(earlier)).toEqual(UP_TO_6)
    expect(linesOf(earlier).join('\n')).not.toContain('compact_boundary')
    const later = await fork(id(12))
    expect(said(later).slice(-3)).toEqual(['the summary of the talk', 'fourth question', 'fourth answer'])
    expect(linesOf(later).join('\n')).toContain('compact_boundary')
    await expect(fork(id(10))).rejects.toThrow(FORK_REFUSALS.message)
  })

  it('takes a message the person sent during a turn, which the file has only as an attachment', async () => {
    writeSource([...talk(), record(9, 'attachment', { attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'one more thing' } }), assistant(10, 'msg_9', [text('after it')])])
    expect(said(await fork(id(9)))).toEqual([...UP_TO_6, 'third question', 'third answer', 'one more thing'])
  })

  it.each([
    ['a tool result', talk(), 5],
    ['a tool call', talk(), 4],
    ['a text in one record with a tool call', [user(1, 'q'), assistant(2, 'm', [text('I read it'), { type: 'tool_use', id: 't', name: 'Read', input: {} }])], 2],
    ["a Subagent's message", [...talk(), assistant(9, 'msg_s', [text('inside')], { isSidechain: true, parentUuid: null })], 9],
    ['a text Claude Code added', [...talk(), user(9, 'a reminder', { isMeta: true })], 9],
    ["Claude Code's own answer", [...talk(), record(9, 'assistant', { message: { id: 'x', model: '<synthetic>', role: 'assistant', content: [text('API Error')] } })], 9],
    ['the mark of an interrupted turn', [...talk(), user(9, [text('[Request interrupted by user]')])], 9],
    ['a message the transcript does not have', talk(), 99],
  ])('refuses %s in words and writes nothing', async (_name, records, n) => {
    writeSource(records)
    const before = digest()
    await expect(fork(id(n))).rejects.toThrow(FORK_REFUSALS.message)
    expect(files()).toEqual([`${SOURCE}.jsonl`])
    expect(digest()).toBe(before)
  })

  it('refuses a Session without a transcript', async () => {
    await expect(fork(id(6))).rejects.toThrow(FORK_REFUSALS.transcript)
    expect(files()).toEqual([])
  })
})

/** One run of the app on the fake agent. */
function harness(options: { deps?: Partial<NodeSessionsDeps>; cwd?: string; script?: string } = {}) {
  const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
  const requests: QueryRequest[] = []
  const fake = fakeQueryFactory({ scriptsDir, script: options.script ?? 'turn' })
  const registry = new SessionRegistry((request) => {
    requests.push(request)
    return fake(request)
  })
  registries.push(registry)
  const settings = new SessionSettingsStore((projectId) => join(scratch, 'data', projectId))
  const sessions = new NodeSessions({
    layout,
    projectPath: () => repo,
    registry,
    settings,
    claude: () => Promise.resolve({ live: [], history: [{ sessionId: SOURCE, cwd: options.cwd ?? repo }] }),
    isDirectory: async (path) => (await stat(path).catch(() => null))?.isDirectory() === true,
    broadcast: () => undefined,
    publish: () => undefined,
    fork: {
      copier: (vendor) => (vendor === 'claude' ? claudeHistory.fork : undefined),
      live: (sessionId) => registry.find(sessionId),
    },
    ...options.deps,
  })
  const nodes = (): LayoutNode[] => layout.get(PROJECT).layout.nodes
  const view = (nodeId: string): SessionNodeView | undefined => sessions.list(PROJECT).find((each) => each.nodeId === nodeId)
  const until = (nodeId: string, state: SessionNodeView['state']) => vi.waitFor(() => expect(view(nodeId)?.state).toBe(state), { timeout: ms(2000) })
  return { layout, registry, requests, settings, sessions, nodes, until }
}

/** layout.json with the Node of the source. */
function saveNode(data: Json = { origin: 'worfy', vendor: 'claude', sessionId: SOURCE }, rest: Json = {}): void {
  writeFileSync(join(scratch, 'data', PROJECT, 'layout.json'), JSON.stringify({ nodes: [{ id: NODE, kind: 'session', x: 700, y: 80, w: 340, h: 220, data, ...rest }] }))
}

/** The fork left nothing: no Node, no process, no file. */
function nothingMade(h: ReturnType<typeof harness>): void {
  expect(h.nodes().map((each) => each.id)).toEqual([NODE])
  expect(h.requests).toEqual([])
  expect(files()).toEqual([`${SOURCE}.jsonl`])
}

describe('NodeSessions.fork', () => {
  it('opens a new Session Node that resumes the forked transcript in the cwd of the source; the source stays as it was', async () => {
    const worktree = join(repo, '.claude', 'worktrees', '07')
    mkdirSync(worktree, { recursive: true })
    writeSource(talk())
    saveNode()
    const h = harness({ cwd: worktree })
    const source = structuredClone(h.nodes()[0])
    const before = digest()
    const made = await h.sessions.fork(PROJECT, SOURCE, id(6))
    expect(made.nodeId).not.toBe(NODE)
    expect(made.sdkSessionId).not.toBe(SOURCE)
    expect(h.nodes().find((each) => each.id === made.nodeId)?.data).toStrictEqual({ origin: 'worfy', vendor: 'claude', sessionId: made.sdkSessionId })
    // One process, on the new transcript alone: none writes the source's.
    expect(h.requests).toMatchObject([{ cwd: worktree, resume: made.sdkSessionId, unattended: false }])
    expect(said(made.sdkSessionId ?? '')).toEqual(UP_TO_6)
    await h.until(made.nodeId, 'idle')
    expect(h.nodes().find((each) => each.id === NODE)).toEqual(source)
    expect(h.sessions.list(PROJECT).map((each) => each.nodeId)).toEqual([made.nodeId])
    expect(digest()).toBe(before)
  })

  it('forks a Session worfy runs now, in a turn with a queue: its process, its turn and its queue go on', async () => {
    writeSource(talk())
    saveNode()
    const h = harness({ script: 'long-turn' })
    await h.sessions.start(PROJECT, NODE)
    const live = h.registry.find(SOURCE)
    if (live === undefined) throw new Error('the source does not run')
    await h.until(NODE, 'idle')
    live.send('go on')
    live.send('waits')
    const state = live.state
    expect(live.queued().items.map((each) => each.text)).toEqual(['waits'])
    const made = await h.sessions.fork(PROJECT, SOURCE, id(6))
    expect(live.state).toBe(state)
    expect(live.queued().items.map((each) => each.text)).toEqual(['waits'])
    expect(h.requests.map((each) => each.resume)).toEqual([SOURCE, made.sdkSessionId])
    expect(h.registry.find(made.sdkSessionId ?? '')?.queued().items).toEqual([])
  })

  it('starts with the model, effort and permission mode saved for the Node of the source, and keeps them', async () => {
    writeSource(talk())
    saveNode()
    const h = harness()
    const picks = { model: 'sonnet', effort: 'low', permissionMode: 'plan' }
    h.settings.write(PROJECT, NODE, picks)
    const made = await h.sessions.fork(PROJECT, SOURCE, id(6))
    expect(h.requests.at(-1)?.settings).toMatchObject(picks)
    expect(h.settings.read(PROJECT, made.nodeId)).toEqual(picks)
  })

  it('starts with the picks the source runs with now, not with older ones that were saved', async () => {
    writeSource(talk())
    saveNode()
    const h = harness()
    await h.sessions.start(PROJECT, NODE)
    await h.until(NODE, 'idle')
    await h.registry.find(SOURCE)?.configure({ permissionMode: 'default' })
    h.settings.write(PROJECT, NODE, DEFAULT_SETTINGS)
    const made = await h.sessions.fork(PROJECT, SOURCE, id(6))
    expect(h.requests.at(-1)?.settings?.permissionMode).toBe('default')
    expect(h.settings.read(PROJECT, made.nodeId)?.permissionMode).toBe('default')
  })

  it('an unattended source (Autopilot) gives the picks of its Node, not the bypass it runs in', async () => {
    writeSource(talk())
    saveNode()
    const h = harness({ deps: { fork: { copier: () => claudeHistory.fork, live: () => ({ unattended: true, settings: DEFAULT_SETTINGS, mcpTurnedOff: () => [] }) } } })
    h.settings.write(PROJECT, NODE, { ...DEFAULT_SETTINGS, permissionMode: 'default' })
    await h.sessions.fork(PROJECT, SOURCE, id(6))
    expect(h.requests.at(-1)).toMatchObject({ unattended: false, settings: { permissionMode: 'default' } })
  })

  it('a source with no picks runs with the defaults, and so does the fork', async () => {
    writeSource(talk())
    saveNode()
    const h = harness()
    const made = await h.sessions.fork(PROJECT, SOURCE, id(6))
    expect(h.settings.read(PROJECT, made.nodeId)).toEqual(DEFAULT_SETTINGS)
  })

  it.each([['read'], ['write']] as const)('picks it could not %s refuse the fork, rather than fall to the defaults', async (broken) => {
    writeSource(talk())
    saveNode()
    const store = new SessionSettingsStore((projectId) => join(scratch, 'data', projectId))
    const fail = (): never => {
      throw new Error('disk')
    }
    const h = harness({
      deps: {
        settings: {
          read: broken === 'read' ? fail : (project, node) => store.read(project, node),
          write: broken === 'write' ? fail : (project, node, picks) => store.write(project, node, picks),
        },
      },
    })
    await expect(h.sessions.fork(PROJECT, SOURCE, id(6))).rejects.toThrow('disk')
    nothingMade(h)
  })

  it('the MCP servers turned off for the live source stay off in the fork', async () => {
    const row: McpServerRow = { name: 'notes', status: 'disabled', source: 'user', sourceWord: null, tools: null, error: null, actions: ['turn-on'] }
    writeSource(talk())
    saveNode()
    const h = harness({ deps: { fork: { copier: () => claudeHistory.fork, live: () => ({ unattended: false, settings: DEFAULT_SETTINGS, mcpTurnedOff: () => [row] }) } } })
    const made = await h.sessions.fork(PROJECT, SOURCE, id(6))
    expect(h.requests.at(-1)?.mcpOff).toEqual(['notes'])
    const forked = h.registry.find(made.sdkSessionId ?? '')
    expect(forked?.mcpTurnedOff()).toEqual([row])
  })

  it('a fork of the Orchestrator is a plain Session with the picks of its Node', async () => {
    writeSource(talk())
    saveNode({ sessionId: SOURCE, costUsd: 1 }, { kind: 'orchestrator' })
    const h = harness()
    h.settings.write(PROJECT, NODE, { model: null, effort: null, permissionMode: 'acceptEdits' })
    const made = await h.sessions.fork(PROJECT, SOURCE, id(6))
    expect(h.nodes().find((each) => each.id === made.nodeId)).toMatchObject({ kind: 'session', data: { origin: 'worfy', vendor: 'claude' } })
    expect(h.requests.at(-1)).toMatchObject({ orchestrator: false, unattended: false, settings: { permissionMode: 'acceptEdits' } })
  })

  it('an archived source forks and stays archived', async () => {
    writeSource(talk())
    saveNode()
    const h = harness()
    h.layout.apply(PROJECT, { op: 'archive', nodes: [{ id: NODE, rule: 'idle' }], batch: 'b1' })
    const source = structuredClone(h.nodes()[0])
    expect(source?.archived).toBeTruthy()
    await h.sessions.fork(PROJECT, SOURCE, id(6))
    expect(h.nodes().find((each) => each.id === NODE)).toEqual(source)
  })

  it('a second press while the fork is made answers the same fork', async () => {
    writeSource(talk())
    saveNode()
    const h = harness()
    const [first, second] = await Promise.all([h.sessions.fork(PROJECT, SOURCE, id(6)), h.sessions.fork(PROJECT, SOURCE, id(6))])
    expect(second.nodeId).toBe(first.nodeId)
    expect(h.requests).toHaveLength(1)
  })

  it.each([
    ['of Codex', { origin: 'worfy', vendor: 'codex', sessionId: SOURCE }, 'vendor'],
    ['that is a Product Session', { origin: 'worfy', vendor: 'claude', kind: 'product', sessionId: SOURCE }, 'product'],
    ['started in a terminal', { origin: 'external', source: 'terminal', sessionId: SOURCE }, 'notWorfy'],
  ] as const)('refuses a Session %s in words', async (_name, data, words) => {
    writeSource(talk())
    saveNode(data)
    const h = harness()
    await expect(h.sessions.fork(PROJECT, SOURCE, id(6))).rejects.toThrow(FORK_REFUSALS[words])
    nothingMade(h)
  })

  it('refuses when the folder of the source is gone, before a transcript is written', async () => {
    writeSource(talk())
    saveNode()
    const h = harness({ cwd: join(repo, 'gone') })
    await expect(h.sessions.fork(PROJECT, SOURCE, id(6))).rejects.toThrow('Folder no longer exists')
    nothingMade(h)
  })

  it('a message that cannot be forked from makes no Node', async () => {
    writeSource(talk())
    saveNode()
    const h = harness()
    await expect(h.sessions.fork(PROJECT, SOURCE, id(5))).rejects.toThrow(FORK_REFUSALS.message)
    nothingMade(h)
  })

  it('the channel sessions.fork hands the Project, the Session and the message on', async () => {
    const asked: unknown[] = []
    const handlers = sessionsHandlers(() => ({ fork: (...input: unknown[]) => (asked.push(input), Promise.resolve({})) }) as never)
    const handler = handlers.find((each) => each.channel.name === 'sessions.fork')
    if (handler === undefined) throw new Error('no handler of sessions.fork')
    const input = { projectId: PROJECT, sessionId: SOURCE, messageId: id(6) }
    await handler.handle(input, { event: {} } as never)
    expect(asked).toEqual([[PROJECT, SOURCE, id(6)]])
    expect(handler.channel).toMatchObject({ access: 'project', use: 'write' })
    expect(handler.channel.input.safeParse(input).success).toBe(true)
    expect(handler.channel.input.safeParse({ ...input, sessionId: '../x' }).success).toBe(false)
  })
})
