// One update of a Session's Subagents after one of its files changed costs that file, not all of them (worfy-polish
// ticket 247): the read for a Linked machine reads that Subagent's transcript alone and masks that Subagent's texts
// alone; every other one is what it masked before, while the masker's table and settings are the same. The answer is
// the one a read from scratch gives, also when the detectors add to the table in the middle of it. Everything runs on a
// generated long Session (test/contract/perf/long-session.ts) in the test's own folder; its Claude home is only read.
import { appendFile, mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { HistoryMasker, type HistoryMasking } from '../../src/main/agent/session/masking'
import { ClaudeHomeRegistry } from '../../src/main/claude-home/registry'
import { readNewLines } from '../../src/main/claude-home/tail'
import { SubagentReader } from '../../src/main/claude-home/subagents'
import { ClaudeHomeSubscriptions, claudeHomeHandlers, fitSubagentsAnswer, type SubagentsAnswer } from '../../src/main/ipc/claude-home'
import { PushScheduler } from '../../src/main/push/scheduler'
import { AgentFiles, localAgentIndex } from '../../src/main/usage/transcript-index/agents'
import type { Tail } from '../../src/main/work-track/transcripts'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { removeTestTree } from '../remove'
import { appendToSubagent, writeLongSession, type LongSession } from './perf/long-session'

let base: string
const closers: (() => void)[] = []
beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-247-per-file-')))
})
afterEach(() => {
  for (const close of closers.splice(0)) close()
  vi.restoreAllMocks()
})
afterAll(() => removeTestTree(base))

let sessions = 0
function longSession(): LongSession {
  sessions += 1
  return writeLongSession(join(base, `session-${sessions}`), { seed: 247 + sessions, agents: 40, running: 3, bulkBytes: 64 * 1024 })
}

/** A Masking of the Project at level `secrets`, its tables kept in memory as the app's store keeps them on disk. */
function maskingOf(): HistoryMasking {
  const tables = new Map<string, PlaceholderTable>()
  return {
    settings: () => ({ level: 'secrets' }),
    store: {
      table: ({ vendor, id }) => PlaceholderTable.restore((tables.get(`${vendor}:${id}`) ?? new PlaceholderTable()).snapshot()),
      saveTable: ({ vendor, id }, table) => void tables.set(`${vendor}:${id}`, PlaceholderTable.restore(table.snapshot())),
    },
  }
}

/**
 * `claudeHome.subagents` as a Linked machine calls it, over a reader of its own whose index reads in this thread; the
 * files the index read, in order.
 */
function linkedCall(session: LongSession, masking: HistoryMasking): { call: () => Promise<SubagentsAnswer>; tails: string[] } {
  const tails: string[] = []
  const tail: Tail = (file, cursor, options) => {
    tails.push(file)
    return readNewLines(file, cursor, options)
  }
  const reader = new SubagentReader({ index: localAgentIndex(new AgentFiles({ tail })), processState: async () => 'alive' })
  const registry = new ClaudeHomeRegistry({ home: session.claudeHome, listWorktrees: async (root) => [root], isAlive: async () => true })
  const push = new PushScheduler()
  closers.push(() => push.dispose())
  const handlers = claudeHomeHandlers(registry, new ClaudeHomeSubscriptions(registry, new Set(), push), reader, () => [{ path: session.projectRoot }], undefined, undefined, undefined, undefined, push, async () => masking)
  const handler = handlers.find((each) => each.channel.name === 'claudeHome.subagents')!
  const sender = { id: 'link:247' }
  return { call: async () => (await handler.handle({ projectRoot: session.projectRoot, sessionId: session.sessionId }, { event: { sender } as never })) as SubagentsAnswer, tails }
}

/** Every string of `value` and every key of its objects, at any depth: what a masker may be given of it. */
function textsOf(value: unknown, into = new Set<string>()): Set<string> {
  if (typeof value === 'string') into.add(value)
  else if (Array.isArray(value)) value.forEach((item) => textsOf(item, into))
  else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      into.add(key)
      textsOf(item, into)
    }
  }
  return into
}

/** The texts the maskers of the call `run` masked. */
async function maskedBy<T>(run: () => Promise<T>): Promise<{ value: T; texts: string[] }> {
  const texts: string[] = []
  const text = HistoryMasker.prototype.text
  const spy = vi.spyOn(HistoryMasker.prototype, 'text').mockImplementation(function (this: HistoryMasker, each: string) {
    texts.push(each)
    return text.call(this, each)
  })
  try {
    return { value: await run(), texts }
  } finally {
    spy.mockRestore()
  }
}

/** The Subagent file `agentId` of the reader's answer as it is before masking. */
async function rawFile(session: LongSession, agentId: string): Promise<unknown> {
  const { files } = await new SubagentReader({ index: localAgentIndex(), processState: async () => 'alive' }).session(session.transcript)
  return files.find((file) => file.agentId === agentId)
}

/** A key the `secrets` detectors find: made up, of a GitHub token's form. */
const KEY = `gh${'p'}_${'k2L3m4N5'.repeat(5).slice(0, 36)}`

describe('an update of the Subagents for a Linked machine after one Subagent file changed', () => {
  it('reads and masks that Subagent alone, and answers what a read from scratch answers', async () => {
    const session = longSession()
    const masking = maskingOf()
    const { call, tails } = linkedCall(session, masking)
    const first = await maskedBy(call)
    expect(first.value.files).toHaveLength(40)

    const writer = session.running[0]!
    await appendToSubagent(session, writer, 1)
    const tailsBefore = tails.length
    const second = await maskedBy(call)
    // The index read the file that changed, and nothing else.
    expect(tails.slice(tailsBefore)).toEqual([join(session.subagents, `agent-${writer}.jsonl`)])
    // The maskers were given the texts of that Subagent's file and nothing else: a few, of the thousands of the first read.
    const ofWriter = textsOf(await rawFile(session, writer))
    expect(second.texts.length).toBeGreaterThan(0)
    expect(second.texts.filter((text) => !ofWriter.has(text))).toEqual([])
    expect(second.texts.length).toBeLessThan(first.texts.length / 20)
    // Every other Subagent is the object the first read gave.
    second.value.files.forEach((file, n) => {
      if (file.agentId === writer) expect(file).not.toBe(first.value.files[n])
      else expect(file).toBe(first.value.files[n])
    })
    second.value.signals.forEach((signal, n) => expect(signal).toBe(first.value.signals[n]))
    expect(second.value).toEqual(await linkedCall(session, masking).call())
  })

  it('masks everything again once the detectors added to the table, and answers what a read from scratch answers', async () => {
    const session = longSession()
    const masking = maskingOf()
    const { call } = linkedCall(session, masking)
    const first = await maskedBy(call)

    // A running Subagent writes a key: the detectors put it in the table while this read masks.
    const writer = session.running[1]!
    await appendToSubagent(session, writer, 2)
    await appendFile(
      join(session.subagents, `agent-${writer}.jsonl`),
      `${JSON.stringify({ isSidechain: true, sessionId: session.sessionId, agentId: writer, type: 'assistant', timestamp: '2026-12-18T08:00:00.000Z', message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: `Deploy with ${KEY} now` }] } })}\n`,
    )
    const second = await maskedBy(call)
    expect(second.value.files.find((file) => file.agentId === writer)?.finalText).toBe('Deploy with ‹API_KEY_1› now')
    expect(second.value).toEqual(await linkedCall(session, masking).call())

    // The next read masks under the grown table: nothing kept from before it grew.
    const third = await maskedBy(call)
    expect(third.texts.length).toBeGreaterThan(first.texts.length / 2)
    expect(third.value).toEqual(await linkedCall(session, masking).call())
  })
})

describe('a read for a Linked machine whose masking grows the table', () => {
  it('gives a kept Subagent the value the table gained from the next read on, as a read from scratch does', async () => {
    const session = longSession()
    // Later in the answer, a Subagent's last answer holds the key glued into a word: the detectors do not find it there
    // (a key is a whole word), so it is kept as it is.
    const [first, , later] = session.running as [string, string, string]
    await appendFile(
      join(session.subagents, `agent-${later}.jsonl`),
      `${JSON.stringify({ isSidechain: true, sessionId: session.sessionId, agentId: later, type: 'assistant', timestamp: '2026-12-18T08:00:00.000Z', message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: `Seen zz${KEY}zz` }] } })}\n`,
    )
    const masking = maskingOf()
    const { call } = linkedCall(session, masking)
    expect((await call()).files.find((file) => file.agentId === later)?.finalText).toBe(`Seen zz${KEY}zz`)

    // An earlier Subagent writes the key as a word: the detectors put it in the table in the middle of this read. A masker
    // replaces the values its table had when it was made (HistoryMasker), so this read leaves the glued key as it was,
    // with or without what was kept.
    await appendFile(
      join(session.subagents, `agent-${first}.jsonl`),
      `${JSON.stringify({ isSidechain: true, sessionId: session.sessionId, agentId: first, type: 'assistant', timestamp: '2026-12-18T08:00:01.000Z', message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: `Deploy with ${KEY} now` }] } })}\n`,
    )
    const grown = await call()
    expect(grown.files.find((file) => file.agentId === first)?.finalText).toBe('Deploy with ‹API_KEY_1› now')
    expect(grown.files.find((file) => file.agentId === later)?.finalText).toBe(`Seen zz${KEY}zz`)

    // The next read: the later Subagent, which did not change, is not given as it was kept, but with the table's
    // placeholder, as a read from scratch gives it.
    const next = await call()
    expect(next.files.find((file) => file.agentId === later)?.finalText).toBe('Seen zz‹API_KEY_1›zz')
    expect(next).toEqual(await linkedCall(session, masking).call())
  })
})

describe('what a Linked machine was given masked under other settings or another table', () => {
  it('is masked anew after the Project turns Masking off, and after the Session masks a value of its own', async () => {
    const session = longSession()
    const writer = session.running[2]!
    // A word of the Subagent's last answer that only the Session's table knows (masked by hand), not the detectors.
    await appendToSubagent(session, writer, 3)
    let level: 'secrets' | 'off' = 'secrets'
    const masking = { ...maskingOf(), settings: () => ({ level }) }
    const { call } = linkedCall(session, masking)
    const first = await maskedBy(call)
    expect(first.value.files.find((file) => file.agentId === writer)?.finalText).toBe('Working 3')

    level = 'off'
    const off = await maskedBy(call)
    expect(off.texts.length).toBeGreaterThan(first.texts.length / 2)
    expect(off.value).toEqual(await linkedCall(session, masking).call())

    const table = masking.store.table({ vendor: 'claude', id: session.sessionId })
    table.placeholderFor('NAME', 'Working')
    masking.store.saveTable({ vendor: 'claude', id: session.sessionId }, table)
    const named = await maskedBy(call)
    expect(named.texts.length).toBeGreaterThan(first.texts.length / 2)
    expect(named.value.files.find((file) => file.agentId === writer)?.finalText).toBe('‹NAME_1› 3')
    expect(named.value).toEqual(await linkedCall(session, masking).call())
  })
})

describe('the size of an answer for a link connection (fitSubagentsAnswer)', () => {
  it('counts the bytes of the JSON of the answer exactly, its Subagents counted once each', async () => {
    const session = longSession()
    const answer = await linkedCall(session, maskingOf()).call()
    // A text of two bytes a character, and one of four (a surrogate pair), in an answer that has them.
    const wide = { ...answer, files: answer.files.map((file, n) => (n === 0 ? { ...file, finalText: `Готово 🟢 ${file.finalText ?? ''}` } : file)) }
    for (const whole of [answer, wide, { ...answer, signals: [], files: [] }]) {
      const bytes = Buffer.byteLength(JSON.stringify(whole))
      expect(fitSubagentsAnswer(whole, bytes)).toBe(whole)
      expect(fitSubagentsAnswer(whole, bytes - 1)).toMatchObject({ truncated: true })
      // Asked again with its Subagents counted before: the same.
      expect(fitSubagentsAnswer(whole, bytes)).toBe(whole)
      expect(fitSubagentsAnswer(whole, bytes - 1)).toEqual(fitSubagentsAnswer(structuredClone(whole), bytes - 1))
    }
  })
})
