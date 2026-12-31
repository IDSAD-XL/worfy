// The open chat of a Codex Session (worfy-polish ticket 529): it shows once the Project's list of Codex threads names the
// Session, follows what a terminal adds to it, and costs no read while it rests. The real handlers of
// src/main/ipc/claude-home.ts and the real CodexSessionsOnCanvas answer the real read-only Session view over a bridge;
// the thread is the one recorded from the pinned Codex (test/fixtures/codex-messages/threads.jsonl).
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { act, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inShownOrder, rereadRule } from '../../src/renderer/claude-home/reread'
import { foldTranscript } from '../../src/shared/chat/fold'
import type { AgentEvent } from '../../src/shared/agent/events'
import { IPC_CHANNEL_PREFIX, type WorfyBridge } from '../../src/shared/ipc/channels'
import { CODEX_LOADING_RETRY_MS, CODEX_SESSIONS_POLL_MS } from '../../src/shared/ipc/claude-home'

vi.mock('@xterm/xterm/css/xterm.css?inline', () => ({ default: '' }))

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- recorded JSON and modules of main, which this program has no types of
type Json = Record<string, any>
type Listener = (event: unknown, input: unknown) => Promise<unknown>

const RECORDED = readFileSync(join(import.meta.dirname, '..', 'fixtures', 'codex-messages', 'threads.jsonl'), 'utf8')
  .split(/\r?\n/)
  .filter((line) => line.trim() !== '')
  .map((line) => JSON.parse(line) as Json)
  .find((step) => step['expect'] === 'thread/read')?.['result'].thread as Json

const PROJECT = 'alpha-0000000a'
const NODE = 'node-codex'
const SESSION = RECORDED['id'] as string
const INDEX_HTML = join(tmpdir(), 'worfy', 'index.html')
/** The recorded answers of the first turn (two) and of the second. */
const [FIRST, SECOND] = (RECORDED['turns'] as Json[]).slice(0, 2) as [Json, Json]
const ANSWER = 'Capture project'
const NEXT_ANSWER = 'Hello!'
const ELSEWHERE = 'Codex looked in ~/codex-work; older conversations are in ~/.codex'

let root: string
/** The thread as Codex has it now, and what its list says. */
let turns: Json[]
let updatedAt: number
/** The list Codex gives waits here while it is set. */
let codexStarts: Promise<void> | null
let readFails: boolean
/** Codex runs in another folder, where the thread is not. */
let looksElsewhere: boolean
let transcriptAsks: number
let codexReads: number
let turnAsks: number

/** Codex's clock: whole seconds. */
const second = (): number => Math.floor(Date.now() / 1000) * 1000

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'], now: Date.parse('2026-11-03T08:00:00.400Z') })
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-codex-chat-')))
  turns = [FIRST]
  updatedAt = (RECORDED['updatedAt'] as number) * 1000
  codexStarts = null
  readFails = false
  looksElsewhere = false
  transcriptAsks = 0
  codexReads = 0
  turnAsks = 0
  // By variables: this program has no types of main.
  const [homePath, ipcPath, canvasPath, historyPath]: string[] = ['../../src/main/ipc/claude-home', '../../src/main/ipc/index', '../../src/main/vendors/codex/sessions-on-canvas', '../../src/main/vendors/codex/history']
  const home = (await import(/* @vite-ignore */ homePath as string)) as Json
  const ipc = (await import(/* @vite-ignore */ ipcPath as string)) as Json
  const canvas = (await import(/* @vite-ignore */ canvasPath as string)) as Json
  const codexHistory = (await import(/* @vite-ignore */ historyPath as string)) as Json
  const thread = () => ({ ...RECORDED, cwd: root, turns })
  const history = {
    list: async () => {
      await codexStarts
      return looksElsewhere ? [] : [{ id: SESSION, cwd: root, title: 'Plan it', updatedAt, origin: 'external' }]
    },
    read: async () => {
      codexReads += 1
      if (readFails) throw new Error('Codex does not answer')
      return codexHistory['codexTranscript'](thread())
    },
  }
  const codex = new canvas['CodexSessionsOnCanvas']({ history, roots: async (at: string) => [at], elsewhere: async () => (looksElsewhere ? ELSEWHERE : null) })
  const registry = {
    watch: async () => ({ ready: Promise.resolve(), close: async () => undefined }),
    sessions: async () => ({ live: [], history: [] }),
    live: async () => [],
    transcriptPath: async () => null,
  }
  const codexTurns = {
    turn: async (_id: string, question: unknown) => {
      turnAsks += 1
      return codexHistory['codexOldTurn'](thread(), question)
    },
  }
  const handlers = new Map<string, Listener>()
  const subscriptions = new home['ClaudeHomeSubscriptions'](registry, new Set())
  await ipc['registerIpc'](
    { handle: (channel: string, listener: Listener) => void handlers.set(channel, listener) },
    {
      modules: { './claude-home.ts': async () => home['claudeHomeHandlers'](registry, subscriptions, undefined, undefined, undefined, undefined, codex, undefined, undefined, undefined, undefined, codexTurns) },
      isTrustedSender: ipc['appUrlMatcher']({ indexHtml: INDEX_HTML }),
    },
  )
  const rest: Json = {
    'projects.list': { projects: [{ id: PROJECT, name: 'alpha', path: root, branch: 'main' }], activeId: PROJECT, revision: 1 },
    'linked.state': { machines: [] },
    'layout.get': { projectId: PROJECT, layout: { nodes: [{ id: NODE, kind: 'session', x: 0, y: 0, w: 340, h: 220, hidden: false, locked: false, pinned: false, data: { get origin() { return looksElsewhere ? 'worfy' : 'external' }, vendor: 'codex', sessionId: SESSION } }], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 },
    'sessions.views': { views: [] },
    'orchestrator.view': { view: null },
  }
  const sender = { id: 1, send: () => undefined, isDestroyed: () => false, once: () => undefined, on: () => undefined }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: async (channel: string, input: unknown) => {
      if (channel === 'claudeHome.transcript') transcriptAsks += 1
      const handler = handlers.get(IPC_CHANNEL_PREFIX + channel)
      if (handler !== undefined) return handler({ sender, senderFrame: { url: pathToFileURL(INDEX_HTML).href } }, input)
      return channel in rest ? { ok: true, value: rest[channel] } : { ok: false, error: `no ${channel}` }
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(async () => {
  vi.useRealTimers()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  // By a variable, as the modules of main above.
  const removePath: string = '../remove'
  ;((await import(/* @vite-ignore */ removePath)) as { removeTestTree(path: string): void }).removeTestTree(root)
})

/** Time goes on by `ms`, and what was asked is answered. */
const pass = async (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
    for (let turn = 0; turn < 40; turn += 1) await new Promise((done) => setImmediate(done))
  })
/** The window's next poll of the list, and the one after it: main answers with the list it had, and asks Codex behind it. */
const polls = async (count = 2) => {
  for (let at = 0; at < count; at += 1) await pass(CODEX_SESSIONS_POLL_MS)
}

async function openChat() {
  const { ExternalSessionPanel } = await import('../../src/renderer/session/ExternalSessionPanel')
  const view = render(<ExternalSessionPanel projectId={PROJECT} nodeId={NODE} sessionId={SESSION} />)
  await pass()
  await pass()
  return view
}

describe('the open chat of a Codex Session', () => {
  it('opened before Codex gave its first list, it shows its conversation once the list came', async () => {
    let started = (): void => undefined
    codexStarts = new Promise((done) => (started = done))
    await openChat()
    expect(screen.getByTestId('session-transcript-missing').textContent).toBe('No transcript of this Session yet')
    expect(codexReads).toBe(0)
    started()
    await pass(CODEX_LOADING_RETRY_MS)
    await pass()
    expect(screen.queryByTestId('session-transcript-missing')).toBeNull()
    expect(screen.getByText(ANSWER, { exact: false })).toBeTruthy()
    expect(codexReads).toBe(1)
  })

  it('of a thread Codex does not have where it looks now says where it looked, and where older ones are', async () => {
    looksElsewhere = true
    await openChat()
    await pass(CODEX_LOADING_RETRY_MS)
    await pass()
    expect(screen.getByTestId('session-transcript-missing').textContent).toBe(`No transcript of this Session. ${ELSEWHERE}`)
  })

  it('shows the turn a terminal added since', async () => {
    await openChat()
    await polls(1)
    expect(screen.getByText(ANSWER, { exact: false })).toBeTruthy()
    expect(screen.queryByText(NEXT_ANSWER)).toBeNull()
    turns = [FIRST, SECOND]
    updatedAt = second()
    await polls()
    expect(screen.getAllByText(NEXT_ANSWER)).toHaveLength(1)
    expect(screen.getAllByText(ANSWER, { exact: false })).toHaveLength(1)
  })

  it('a turn that failed says why, under what it did', async () => {
    turns = [{ ...FIRST, status: 'failed', error: { message: 'The model is overloaded.', codexErrorInfo: null, additionalDetails: null } }]
    await openChat()
    await polls(1)
    expect(screen.getByTestId('transcript-turn-error').textContent).toContain('The model is overloaded.')
  })

  // Read by an app-server that does not run it, a turn at work is `interrupted` with no end time (threads.jsonl).
  it('a turn that works in a terminal does not say it was interrupted, and its command runs until it ends', async () => {
    const working = { ...FIRST, status: 'interrupted', completedAt: null, durationMs: null, items: (FIRST['items'] as Json[]).map((item) => (item['type'] === 'commandExecution' ? { ...item, status: 'inProgress' } : item)) }
    const { useSessionTranscript } = await import('../../src/renderer/claude-home/useClaudeHome')
    const hook = renderHook(() => useSessionTranscript(root, SESSION))
    const ends = () => hook.result.current.events.filter(({ type }) => type === 'tool_result' || type === 'result')
    turns = [working]
    await openChat()
    await polls(1)
    for (let poll = 0; poll < 2; poll += 1) {
      updatedAt = second()
      await polls()
      expect(screen.getByText(ANSWER, { exact: false })).toBeTruthy()
      expect(screen.queryByTestId('transcript-interrupted')).toBeNull()
      expect(ends()).toEqual([])
    }
    // Killed: the next message in the terminal makes it one that was interrupted.
    turns = [working, SECOND]
    updatedAt = second()
    await polls()
    expect(screen.getAllByTestId('transcript-interrupted')).toHaveLength(1)
    expect(ends()).toMatchObject([{ type: 'tool_result', cutOff: true }, { type: 'result', interrupted: true }])
  })

  it('a Session that rests is read once, however long it is open', async () => {
    await openChat()
    await polls(1)
    const reads = codexReads
    await polls(20)
    expect({ first: reads, after: codexReads, asks: transcriptAsks <= 2 }).toEqual({ first: 1, after: 1, asks: true })
  })

  it('a read that fails leaves the text on screen, and the next list tries again', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await openChat()
    await polls(1)
    turns = [FIRST, SECOND]
    updatedAt = second()
    readFails = true
    await polls()
    expect(screen.getByText(ANSWER, { exact: false })).toBeTruthy()
    expect(screen.queryByTestId('session-transcript-missing')).toBeNull()
    readFails = false
    await polls(1)
    expect(screen.getByText(NEXT_ANSWER)).toBeTruthy()
    logged.mockRestore()
  })

  it('a view that shows the Session by its own events takes the turns before them once', async () => {
    const { useSessionTranscript } = await import('../../src/renderer/claude-home/useClaudeHome')
    let started = (): void => undefined
    codexStarts = new Promise((done) => (started = done))
    const hook = renderHook(() => useSessionTranscript(root, SESSION, undefined, true))
    await pass()
    expect(hook.result.current).toMatchObject({ loaded: true, found: false })
    started()
    await pass(CODEX_LOADING_RETRY_MS)
    await pass()
    expect(hook.result.current.found).toBe(true)
    updatedAt = second()
    await polls(3)
    expect(codexReads).toBe(1)
  })

  it('a first read that failed is tried again with the next list, though the thread did not change', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { useSessionTranscript } = await import('../../src/renderer/claude-home/useClaudeHome')
    // Main knows the thread before the transcript is asked for.
    const { useClaudeHome } = await import('../../src/renderer/claude-home/useClaudeHome')
    renderHook(() => useClaudeHome(root))
    await polls(1)
    readFails = true
    const hook = renderHook(() => useSessionTranscript(root, SESSION))
    await pass()
    expect(hook.result.current).toMatchObject({ found: false, error: expect.any(String) })
    await polls(2)
    const failed = codexReads
    expect(failed).toBeGreaterThan(1)
    readFails = false
    await polls(1)
    expect(hook.result.current).toMatchObject({ found: true, error: undefined })
    await polls(3)
    expect(codexReads).toBe(failed + 1)
    logged.mockRestore()
  })

  it('a Session that goes live in the open view is read once more, for what a terminal added before, and then no more', async () => {
    const { useSessionTranscript } = await import('../../src/renderer/claude-home/useClaudeHome')
    const hook = renderHook(({ live }) => useSessionTranscript(root, SESSION, undefined, live), { initialProps: { live: false } })
    await pass()
    await polls(1)
    const reads = codexReads
    const shown = () => hook.result.current.events.some((event) => event.type === 'text' && event.text === NEXT_ANSWER)
    turns = [FIRST, SECOND]
    updatedAt = second()
    expect(shown()).toBe(false)
    hook.rerender({ live: true })
    await pass()
    expect({ shown: shown(), more: codexReads - reads }).toEqual({ shown: true, more: 1 })
    updatedAt = second()
    await polls(3)
    expect(codexReads - reads).toBe(1)
  })

  it('a live Session whose turn before was killed at a call is read until Codex gives that call an end', async () => {
    const { useSessionTranscript } = await import('../../src/renderer/claude-home/useClaudeHome')
    const killed = { ...FIRST, status: 'interrupted', completedAt: null, items: (FIRST['items'] as Json[]).map((item) => (item['type'] === 'commandExecution' ? { ...item, status: 'inProgress' } : item)) }
    turns = [killed]
    const hook = renderHook(() => useSessionTranscript(root, SESSION, undefined, true))
    await pass()
    await polls(1)
    const ends = () => hook.result.current.events.filter(({ type }) => type === 'tool_result')
    expect(ends()).toEqual([])
    turns = [killed, SECOND]
    updatedAt = second()
    await polls()
    expect(ends()).toMatchObject([{ cutOff: true }])
    const reads = codexReads
    updatedAt = second()
    await polls(3)
    expect(codexReads).toBe(reads)
  })

  it('what comes is not a transcript opened anew, which would move the reader to its end, and what was shown stands where it was', async () => {
    const { useSessionTranscript } = await import('../../src/renderer/claude-home/useClaudeHome')
    const command = (FIRST['items'] as Json[]).find((item) => item['type'] === 'commandExecution') as Json
    turns = [{ ...FIRST, status: 'interrupted', completedAt: null, items: (FIRST['items'] as Json[]).map((item) => (item === command ? { ...item, status: 'inProgress' } : item)) }]
    const hook = renderHook(() => useSessionTranscript(root, SESSION))
    await pass()
    await polls(1)
    const before = hook.result.current
    expect(before.events.map(({ type }) => type)).toEqual(['notice', 'text', 'tool_use', 'text'])
    turns = [FIRST, SECOND]
    updatedAt = second()
    await polls()
    const after = hook.result.current
    expect(after.opening).toBe(before.opening)
    expect(after.events.slice(0, 4)).toEqual(before.events)
    expect(after.events.slice(4).map(({ type }) => type)).toEqual(['tool_result', 'notice', 'text'])
  })

  it('a thread longer than the window keeps shows its newest events', async () => {
    const { KEEP_EVENTS, useSessionTranscript } = await import('../../src/renderer/claude-home/useClaudeHome')
    const said = (n: number) => ({ type: 'agentMessage', id: `msg_${n}`, text: `answer ${n}`, startedAtMs: 1793682702912, completedAtMs: 1793682702912 })
    turns = [{ ...FIRST, items: Array.from({ length: KEEP_EVENTS + 3 }, (_, n) => said(n)) }]
    const hook = renderHook(() => useSessionTranscript(root, SESSION))
    await pass()
    await polls(1)
    expect(hook.result.current.events).toHaveLength(KEEP_EVENTS)
    expect(hook.result.current).toMatchObject({ first: 3, earlier: null })
    expect(hook.result.current.events.at(-1)).toMatchObject({ text: `answer ${KEEP_EVENTS + 2}` })
  })
})

describe('the open Sequence of a Codex Session', () => {
  const at = (turn: Json): number => (turn['items'] as Json[])[0]!['startedAtMs'] as number

  const openTurn = async (turn: Json, last: boolean) => {
    const { useAgentTurn } = await import('../../src/renderer/agent-turn/turn-store')
    const key = { projectRoot: root, sessionId: SESSION, codex: true, at: at(turn) }
    const hook = renderHook(() => useAgentTurn(key, last))
    await pass()
    return () => {
      const read = hook.result.current
      return read.status === 'read' ? { found: read.answer.found, next: read.answer.next } : read.status
    }
  }

  it('a turn main did not know yet is asked for again once the list names the Session, and once', async () => {
    let started = (): void => undefined
    codexStarts = new Promise((done) => (started = done))
    const read = await openTurn(FIRST, true)
    expect(read()).toEqual({ found: false, next: null })
    started()
    await pass(CODEX_LOADING_RETRY_MS)
    await pass()
    expect(read()).toEqual({ found: true, next: null })
    await polls(5)
    expect(turnAsks).toBe(1)
  })

  it.each([true, false])('is read again when the thread changed, if no later turn is known (%s)', async (last) => {
    const read = await openTurn(FIRST, last)
    await polls(1)
    const before = turnAsks
    turns = [FIRST, SECOND]
    updatedAt = second()
    await polls(3)
    expect({ more: turnAsks - before, read: read() }).toEqual({ more: last ? 1 : 0, read: { found: true, next: last ? at(SECOND) : null } })
  })
})

describe('a thread read again, in the order it is shown (reread.ts)', () => {
  const use = (id: string): AgentEvent => ({ type: 'tool_use', id, name: 'commandExecution', input: { command: id }, parentToolUseId: null })
  const result = (id: string): AgentEvent => ({ type: 'tool_result', toolUseId: id, content: `out of ${id}`, isError: false, parentToolUseId: null })
  const text = (id: string): AgentEvent => ({ type: 'text', text: id, messageId: id, parentToolUseId: null, synthetic: false })
  const rows = (events: readonly AgentEvent[]) =>
    foldTranscript(events).map((item) => [item.key, item.kind === 'tools' ? item.calls.map((call) => `${call.id}:${call.result?.content ?? 'running'}`).join(' ') : item.kind === 'text' ? item.text : item.kind])

  it('the result of a call that ran beside others joins its call once, and no row shown moves', () => {
    const shown = [use('a'), use('b'), result('b'), text('while a runs'), text('more')]
    const once = inShownOrder(shown, [use('a'), result('a'), use('b'), result('b'), text('while a runs'), text('more'), text('after')])
    expect(rows(shown)).toEqual([['e0', 'a:running b:out of b'], ['e3', 'while a runs'], ['e4', 'more']])
    expect(rows(once)).toEqual([['e0', 'a:out of a b:out of b'], ['e3', 'while a runs'], ['e4', 'more'], ['e6', 'after']])
    // And at the read after that one.
    const twice = inShownOrder(once, [use('a'), result('a'), use('b'), result('b'), text('while a runs'), text('more'), text('after'), use('c')])
    expect(rows(twice)).toEqual([...rows(once), ['e7', 'c:running']])
  })

  it('takes what Codex says now of an event shown before, and a thread cut back as it is', () => {
    const shown = [text('one'), use('a'), result('a'), text('two')]
    expect(inShownOrder(shown, [text('one'), use('a'), { ...result('a'), content: 'more' } as AgentEvent, text('two')])[2]).toMatchObject({ content: 'more' })
    const cut = [text('one')]
    expect(inShownOrder(shown, cut)).toBe(cut)
    const other = [text('zero'), text('one'), use('a'), result('a')]
    expect(inShownOrder(shown, other)).toBe(other)
  })
})

describe('when a thread is read again (reread.ts)', () => {
  const T = Date.parse('2026-11-03T08:00:00.000Z')
  const at = (ms: number) => vi.setSystemTime(T + ms)

  it('the change named in the second the read began is read once more, and only once', () => {
    at(300)
    const rule = rereadRule(undefined)
    rule.reads()
    // Codex tells whole seconds: written at 0.8 s, after the read, reads as 0 s.
    at(2000)
    expect(rule.due(T, 'found')).toBe(true)
    rule.reads()
    at(32_000)
    expect(rule.due(T, 'found')).toBe(false)
    // The clock of a Linked machine ahead of this one: one more read, not one at each poll.
    const ahead = T + 3_600_000
    expect([rule.due(ahead, 'found'), rule.due(ahead, 'found'), rule.due(ahead, 'found')]).toEqual([true, true, false])
  })

  it('a read that failed is tried again with each list until one gets through', () => {
    at(5000)
    const rule = rereadRule(T)
    for (let list = 0; list < 3; list += 1) {
      rule.reads()
      rule.failed()
      expect(rule.due(T, 'failed')).toBe(true)
    }
    rule.reads()
    expect(rule.due(T, 'found')).toBe(false)
  })
})
