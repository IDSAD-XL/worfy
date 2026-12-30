// The transcript readers of the Limits ledger read a file that only grew on from where the last read stopped
// (worfy-polish ticket 192): a live Orchestrator transcript of 142 MB was parsed from its first byte on every poll and
// held the main process. The readers: the Work track reader (src/main/work-track/transcripts.ts, a Session's and a
// Subagent's file) and the pass over the other folders (src/main/usage/other-projects.ts), both over TranscriptCache.
//
// - A second read after 1 KB appended reads only those bytes (counted through the injected tail, not timed).
// - What the kept parse gives after a read on equals a read from the start, at chosen split points of a small fixture
//   transcript: inside a line, inside a multi-byte UTF-8 character, at a line end and past it (under 2 s alone).
// - A file replaced (a new inode) or cut shorter is read again from its start.
// - Two reads at once read a file once.
// - A cold read of a large file goes in chunks of TAIL_CHUNK_BYTES at most, the event loop turning between them.
//
// The fixture is synthetic, written into a temporary Claude home: the Project `/work/acme/shop`, one Session with
// prompts and answers in Russian, Chinese and an emoji, Agent calls, a compaction summary, a response split over two
// lines with one id, and a Subagent with its own file.
import { appendFile, mkdir, mkdtemp, readFile, realpath, rename, stat, truncate, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readNewLines, type TailCursor } from '../../src/main/claude-home/tail'
import { readOtherProjectsUsage } from '../../src/main/usage/other-projects'
import { FINAL_MS, fileLines, readProjectTranscripts, TAIL_CHUNK_BYTES, TranscriptCache, type ProjectTranscriptsInput } from '../../src/main/work-track/transcripts'
import { removeTestTree } from '../remove'

const ROOT = '/work/acme/shop'
/** A root of another Project: for the pass over the other folders the fixture's Session is another Project's. */
const OTHER_ROOT = '/work/other/place'
const SESSION = 'aaaa1920-0000-4000-8000-000000000001'
const AGENT = 'x1'
const DIR = join('projects', '-work-acme-shop')
/** A local midnight, as a period starts. */
const midnight = (month: number, day: number): string => new Date(2026, month - 1, day).toISOString()
const WEEK: ProjectTranscriptsInput = { root: ROOT, period: { kind: 'week', start: midnight(3, 2) }, now: '2026-03-06T12:00:00.000Z', canvas: [{ id: SESSION, title: 'Orchestrator', hidden: false }] }
const SINCE = '2026-03-02T00:00:00.000Z'
/** Every file is dated here after each write: within the week, so a read takes it, and long before `now`. */
const WRITTEN = new Date('2026-03-05T18:00:00.000Z')
const TEXT = 'SECRET Привет, 漢字 🎉 — ✓'

let base: string
beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-transcript-grow-')))
})
afterAll(() => {
  removeTestTree(base)
})

const at = (second: number): string => new Date(Date.parse('2026-03-03T09:00:00.000Z') + second * 1000).toISOString()
const usage = (n: number) => ({ input_tokens: n, output_tokens: 2 * n, cache_read_input_tokens: 10 * n, cache_creation_input_tokens: n, cache_creation: { ephemeral_5m_input_tokens: n, ephemeral_1h_input_tokens: 0 } })

/** The lines of the Session's transcript: `turns` turns, each a prompt, an Agent call and its launch, a split response. */
function sessionLines(turns: number, from = 0): string[] {
  const lines: object[] = []
  const common = { sessionId: SESSION, cwd: ROOT }
  for (let turn = from; turn < from + turns; turn++) {
    const t = turn * 20
    lines.push({ type: 'user', ...common, timestamp: at(t), message: { role: 'user', content: `${TEXT} ${turn} ${'и'.repeat(turn % 7)}` } })
    lines.push({ type: 'assistant', ...common, timestamp: at(t + 1), message: { id: `msg_${turn}_a`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: TEXT }, { type: 'tool_use', id: `toolu_${turn}`, name: 'Agent', input: { name: `impl-${turn}`, description: 'Work', subagent_type: 'worfy:implementer', prompt: TEXT } }], usage: usage(turn + 1) } })
    lines.push({ type: 'user', ...common, timestamp: at(t + 2), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_${turn}`, content: [{ type: 'text', text: `Async agent launched successfully. agentId: ${AGENT}` }] }] }, toolUseResult: { agentId: AGENT, status: 'async_launched', description: 'Work' } })
    // One response written as two lines with one id: the second carries the larger counts.
    lines.push({ type: 'assistant', ...common, timestamp: at(t + 3), message: { id: `msg_${turn}_b`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: TEXT }], usage: usage(1) } })
    lines.push({ type: 'assistant', ...common, timestamp: at(t + 4), message: { id: `msg_${turn}_b`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: TEXT }], usage: usage(turn + 3) } })
    if (turn % 5 === 4) lines.push({ type: 'user', ...common, isCompactSummary: true, timestamp: at(t + 5), message: { role: 'user', content: TEXT } })
    lines.push({ type: 'user', ...common, timestamp: at(t + 6), message: { role: 'user', content: `<task-notification><task-id>${AGENT}</task-id><tool-use-id>toolu_${turn}</tool-use-id><status>completed</status><result>VERIFIED ${TEXT}</result></task-notification>` } })
  }
  return lines.map((line) => `${JSON.stringify(line)}\n`)
}

/** The Subagent's own file: its responses. */
function agentLines(count: number): string[] {
  return Array.from({ length: count }, (_, index) =>
    `${JSON.stringify({ type: 'assistant', sessionId: SESSION, isSidechain: true, cwd: `${ROOT}/.claude/worktrees/05`, timestamp: at(index * 20 + 10), message: { id: `msg_agent_${index}`, model: 'claude-sonnet-5', role: 'assistant', content: [{ type: 'text', text: TEXT }], usage: usage(index + 2) } })}\n`,
  )
}

interface Home {
  claude: string
  main: string
  agent: string
}

let homes = 0
/** A new Claude home with the Session's and the Subagent's files as given. */
async function home(main: Buffer, agent: Buffer): Promise<Home> {
  const claude = join(base, `home-${++homes}`)
  const folder = join(claude, DIR, SESSION, 'subagents')
  await mkdir(folder, { recursive: true })
  const files = { claude, main: join(claude, DIR, `${SESSION}.jsonl`), agent: join(folder, `agent-${AGENT}.jsonl`) }
  await put(files.main, main)
  await put(files.agent, agent)
  return files
}

/** Writes the file in place (the same inode), dated WRITTEN. */
async function put(file: string, bytes: Buffer): Promise<void> {
  await writeFile(file, bytes)
  await utimes(file, WRITTEN, WRITTEN)
}

async function add(file: string, bytes: Buffer): Promise<void> {
  await appendFile(file, bytes)
  await utimes(file, WRITTEN, WRITTEN)
}

/**
 * The tail of src/main/claude-home/tail.ts, counting what each call read (`bytes`: a half line at the end of a chunk is
 * read again by the next one) and what it passed over to the parse (`parsed`: from the cursor to the new one).
 */
function counted() {
  const calls: { file: string; from: number; bytes: number; parsed: number; maxBytes: number | undefined; reset: boolean }[] = []
  const tail = async (file: string, cursor: TailCursor | undefined, options?: { maxBytes?: number }) => {
    const chunk = await readNewLines(file, cursor, options)
    const from = chunk.reset ? 0 : (cursor?.offset ?? 0)
    calls.push({ file, from, bytes: chunk.bytesRead, parsed: chunk.cursor.offset - from, maxBytes: options?.maxBytes, reset: chunk.reset })
    return chunk
  }
  const of = (file: string) => calls.filter((call) => call.file === file)
  const bytesOf = (file: string): number => of(file).reduce((all, call) => all + call.bytes, 0)
  const parsedOf = (file: string): number => of(file).reduce((all, call) => all + call.parsed, 0)
  return { calls, tail, bytesOf, parsedOf }
}

const transcripts = (claude: string, cache: TranscriptCache, tail?: ReturnType<typeof counted>['tail']) =>
  readProjectTranscripts(WEEK, { env: { WORFY_CLAUDE_HOME: claude }, cache, platform: 'linux', ...(tail === undefined ? {} : { tail }) })

const others = (claude: string, cache: TranscriptCache, tail?: ReturnType<typeof counted>['tail']) =>
  readOtherProjectsUsage({ root: OTHER_ROOT, since: SINCE }, { env: { WORFY_CLAUDE_HOME: claude }, platform: 'linux', cache, ...(tail === undefined ? {} : { tail }) })

const bytes = (lines: readonly string[]): Buffer => Buffer.from(lines.join(''), 'utf8')

/** A random number generator with a seed: the split points are the same on every run. */
function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31
    return state / 2 ** 31
  }
}

/**
 * The split points, chosen: the ends; inside a multi-byte character (each byte of the emoji, the second of a Cyrillic
 * letter); inside a line, at a line end and just past it; inside a compaction summary; between the two lines of a
 * response with one id. And `count` random ones. Chunk boundaries of the tail are tested by a small `maxBytes` below.
 */
function splitPoints(file: Buffer, count: number): number[] {
  const next = random(192)
  const points = new Set<number>([0, file.length])
  for (let index = 0; index < count; index++) points.add(Math.floor(next() * file.length))
  const emoji = file.indexOf(Buffer.from('🎉', 'utf8'))
  const cyrillic = file.indexOf(Buffer.from('П', 'utf8'))
  const newline = file.indexOf(0x0a)
  const compaction = file.indexOf(Buffer.from('"isCompactSummary"', 'utf8'))
  const split = file.indexOf(Buffer.from('"msg_0_b"', 'utf8'))
  const between = file.indexOf(0x0a, split) + 1
  for (const point of [emoji + 1, emoji + 2, emoji + 3, cyrillic + 1, Math.floor(newline / 2), newline, newline + 1, compaction + 5, between - 1, between]) points.add(point)
  return [...points].sort((a, b) => a - b)
}

describe('a transcript that only grew', () => {
  it('is read on from where the last read stopped: 1 KB appended reads 1 KB', async () => {
    const main = bytes(sessionLines(1500))
    const files = await home(main, bytes(agentLines(40)))
    expect(main.length).toBeGreaterThan(2 * 1024 * 1024)
    const cache = new TranscriptCache()
    const otherCache = new TranscriptCache()
    const cold = counted()
    await transcripts(files.claude, cache, cold.tail)
    await others(files.claude, otherCache, cold.tail)
    // The first read takes the whole file, once for each reader.
    expect(cold.parsedOf(files.main)).toBe(2 * main.length)
    expect(cold.bytesOf(files.main)).toBeGreaterThanOrEqual(2 * main.length)

    const appended = bytes(sessionLines(1, 1500).slice(0, 3))
    expect(appended.length).toBeGreaterThan(1024)
    expect(appended.length).toBeLessThan(4096)
    await add(files.main, appended)
    const warm = counted()
    const grown = await transcripts(files.claude, cache, warm.tail)
    const grownOthers = await others(files.claude, otherCache, warm.tail)
    // Each reader reads the appended bytes and the one byte before them (a line end: the file was not rewritten).
    expect(warm.bytesOf(files.main)).toBe(2 * (appended.length + 1))
    expect(warm.parsedOf(files.main)).toBe(2 * appended.length)
    // The Subagent's file did not change: it is not opened.
    expect(warm.calls.filter((call) => call.file === files.agent)).toEqual([])
    // And the answer is what a read from the start gives.
    expect(grown).toEqual(await transcripts(files.claude, new TranscriptCache()))
    expect(grownOthers).toEqual(await others(files.claude, new TranscriptCache()))
    expect(grown.usage.length).toBeGreaterThan(3000)
  })

  it('gives what a read from the start gives, at any split point: inside a line or a UTF-8 character', async () => {
    // Five turns hold every kind of line the fixture has (the fifth a compaction summary); the reads of each split point are of the whole file.
    const main = bytes(sessionLines(5))
    const agent = bytes(agentLines(5))
    const files = await home(main, agent)
    const points = splitPoints(main, 3)
    expect(points.length).toBeGreaterThanOrEqual(13)
    expect(main.includes(Buffer.from('"isCompactSummary"', 'utf8'))).toBe(true)
    const fresh = await transcripts(files.claude, new TranscriptCache())
    const freshOthers = await others(files.claude, new TranscriptCache())
    expect(fresh.facts.length).toBeGreaterThan(0)
    expect(freshOthers.length).toBeGreaterThan(0)
    const next = random(7)
    for (const point of points) {
      // Two stops before the whole file: the split point, and a point after it; the Subagent's file split as well.
      const second = point + Math.floor(next() * (main.length - point))
      const agentPoint = Math.floor(next() * agent.length)
      await put(files.main, main.subarray(0, point))
      await put(files.agent, agent.subarray(0, agentPoint))
      const cache = new TranscriptCache()
      const otherCache = new TranscriptCache()
      const early = await transcripts(files.claude, cache)
      expect(early).toEqual(await transcripts(files.claude, new TranscriptCache()))
      await others(files.claude, otherCache)
      await add(files.main, main.subarray(point, second))
      await transcripts(files.claude, cache)
      await others(files.claude, otherCache)
      await add(files.main, main.subarray(second))
      await add(files.agent, agent.subarray(agentPoint))
      expect(await readFile(files.main)).toEqual(main)
      expect(await transcripts(files.claude, cache), `split at ${point}, ${second}`).toEqual(fresh)
      expect(await others(files.claude, otherCache), `split at ${point}, ${second}`).toEqual(freshOthers)
    }
  })

  it('is read again from its start when it was replaced or cut shorter', async () => {
    const main = bytes(sessionLines(40))
    const files = await home(main, bytes(agentLines(5)))
    const cache = new TranscriptCache()
    const otherCache = new TranscriptCache()
    await transcripts(files.claude, cache)
    await others(files.claude, otherCache)

    // Replaced: another file (a new inode) under the name, longer than the first.
    const replacement = bytes(sessionLines(45, 100))
    await writeFile(`${files.main}.new`, replacement)
    await utimes(`${files.main}.new`, WRITTEN, WRITTEN)
    await rename(`${files.main}.new`, files.main)
    const replaced = counted()
    const afterReplace = await transcripts(files.claude, cache, replaced.tail)
    const othersAfterReplace = await others(files.claude, otherCache, replaced.tail)
    // Parsed from its start by each reader: the whole new file, nothing on from the old cursor.
    expect(replaced.calls.filter((call) => call.file === files.main).every((call) => call.from === 0)).toBe(true)
    expect(replaced.parsedOf(files.main)).toBe(2 * replacement.length)
    expect(afterReplace).toEqual(await transcripts(files.claude, new TranscriptCache()))
    expect(othersAfterReplace).toEqual(await others(files.claude, new TranscriptCache()))
    expect(afterReplace.usage.some((record) => record.id === 'msg_0_a')).toBe(false)

    // Cut shorter, in place: its first ten turns are left.
    const kept = bytes(sessionLines(10, 100)).length
    await truncate(files.main, kept)
    await utimes(files.main, WRITTEN, WRITTEN)
    const cut = counted()
    const afterCut = await transcripts(files.claude, cache, cut.tail)
    const othersAfterCut = await others(files.claude, otherCache, cut.tail)
    expect(cut.calls.filter((call) => call.file === files.main).every((call) => call.from === 0)).toBe(true)
    expect(cut.parsedOf(files.main)).toBe(2 * kept)
    expect(afterCut).toEqual(await transcripts(files.claude, new TranscriptCache()))
    expect(othersAfterCut).toEqual(await others(files.claude, new TranscriptCache()))
    expect(afterCut.usage.some((record) => record.id === 'msg_110_a')).toBe(false)
  })

  it('is read once by two reads at once', async () => {
    const main = bytes(sessionLines(300))
    const files = await home(main, bytes(agentLines(10)))
    const cache = new TranscriptCache()
    const otherCache = new TranscriptCache()
    const both = counted()
    const [one, two] = await Promise.all([transcripts(files.claude, cache, both.tail), transcripts(files.claude, cache, both.tail)])
    const [three, four] = await Promise.all([others(files.claude, otherCache, both.tail), others(files.claude, otherCache, both.tail)])
    expect(two).toEqual(one)
    expect(four).toEqual(three)
    // Once for the Work track reader, once for the pass over the other folders: each its own parse.
    expect(both.parsedOf(files.main)).toBe(2 * main.length)
    expect(both.parsedOf(files.agent)).toBe(2 * bytes(agentLines(10)).length)
    expect(both.calls.filter((call) => call.file === files.main && call.from === 0)).toHaveLength(2)
  })

  it('read cold goes in chunks of TAIL_CHUNK_BYTES at most, the event loop turning between them', async () => {
    const main = bytes(sessionLines(1500))
    const files = await home(main, bytes(agentLines(3)))
    const cold = counted()
    // A timer of the event loop: it counts while the read goes on, and can only run between two chunks.
    let turns = 0
    let reading = true
    const tick = (): void => {
      turns++
      if (reading) setImmediate(tick)
    }
    setImmediate(tick)
    await transcripts(files.claude, new TranscriptCache(), cold.tail)
    reading = false
    const chunks = cold.calls.filter((call) => call.file === files.main)
    expect(chunks.length).toBeGreaterThanOrEqual(Math.ceil(main.length / TAIL_CHUNK_BYTES))
    expect(chunks.every((call) => call.maxBytes === TAIL_CHUNK_BYTES && call.bytes <= TAIL_CHUNK_BYTES + 1)).toBe(true)
    expect(turns).toBeGreaterThanOrEqual(chunks.length)
  })

  it('is read again from its start when it was written anew in place at the same size', async () => {
    const main = bytes(sessionLines(20))
    const files = await home(main, bytes(agentLines(3)))
    const cache = new TranscriptCache()
    const otherCache = new TranscriptCache()
    await transcripts(files.claude, cache)
    await others(files.claude, otherCache)
    // One id far past the first bytes changed, the size the same, the time later: the same inode.
    const rewritten = Buffer.from(main.toString('utf8').replace('msg_15_a', 'msg_15_z'), 'utf8')
    expect(rewritten.length).toBe(main.length)
    await writeFile(files.main, rewritten)
    const later = new Date(WRITTEN.getTime() + 60_000)
    await utimes(files.main, later, later)
    const read = await transcripts(files.claude, cache)
    expect(read).toEqual(await transcripts(files.claude, new TranscriptCache()))
    expect(read.usage.map((record) => record.id)).toContain('msg_15_z')
    expect(await others(files.claude, otherCache)).toEqual(await others(files.claude, new TranscriptCache()))
  })

  it('is read again from its start when it was written anew in place, longer, its old end still a line end', async () => {
    const main = bytes(sessionLines(20))
    const files = await home(main, bytes(agentLines(3)))
    const cache = new TranscriptCache()
    const otherCache = new TranscriptCache()
    await transcripts(files.claude, cache)
    await others(files.claude, otherCache)
    // Cut to nothing and written again: a first id changed at the same length, then more turns — the byte before the old
    // cursor is a line end again, so only the first bytes tell.
    const start = Buffer.from(main.toString('utf8').replace('msg_0_a', 'msg_0_z'), 'utf8')
    const regrown = Buffer.concat([start, bytes(sessionLines(2, 20))])
    expect(regrown[main.length - 1]).toBe(0x0a)
    await put(files.main, regrown)
    const read = await transcripts(files.claude, cache)
    expect(read).toEqual(await transcripts(files.claude, new TranscriptCache()))
    expect(read.usage.map((record) => record.id)).toContain('msg_0_z')
    expect(read.usage.map((record) => record.id)).not.toContain('msg_0_a')
    expect(await others(files.claude, otherCache)).toEqual(await others(files.claude, new TranscriptCache()))
  })

  it('a folder by a transcript name is unreadable, also where the tail reads a folder as an empty file (Windows)', async () => {
    const files = await home(bytes(sessionLines(3)), bytes(agentLines(1)))
    // As on Windows: opening a folder works, its size is 0, so the tail gives no line and no error.
    const windowsTail = async (file: string, cursor: TailCursor | undefined, options?: { maxBytes?: number }) =>
      (await stat(file)).isDirectory() ? { lines: [], offsets: [], cursor: { offset: 0, fileId: '1:1' }, reset: false, more: false, bytesRead: 0 } : readNewLines(file, cursor, options)
    await mkdir(join(files.claude, 'projects', '-work-other-place', 'ffff0006-0000-4000-8000-000000000006.jsonl'), { recursive: true })
    let unreadable = 0
    await readOtherProjectsUsage({ root: OTHER_ROOT, since: SINCE }, { env: { WORFY_CLAUDE_HOME: files.claude }, platform: 'linux', cache: new TranscriptCache(), tail: windowsTail, onUnreadable: () => void unreadable++ })
    expect(unreadable).toBe(1)
    // The Project's own folder: the read fails, as a streamed read of a folder did.
    await mkdir(join(files.claude, DIR, 'ffff0007-0000-4000-8000-000000000007.jsonl'))
    await expect(transcripts(files.claude, new TranscriptCache(), windowsTail)).rejects.toMatchObject({ code: 'EISDIR' })
  })
})

// Carried over from the tests review of #2477 (worfy-polish ticket 193): the edges of the read on from a cursor.
describe('a read on from a cursor, at its edges', () => {
  type CountedTail = ReturnType<typeof counted>['tail']
  /** A tail with a small step: the file is read in many chunks. */
  const smallSteps =
    (maxBytes: number, inner: CountedTail = (file, cursor, options) => readNewLines(file, cursor, options)) =>
    (file: string, cursor: TailCursor | undefined) =>
      inner(file, cursor, { maxBytes })
  /** The same files read with no cursor at all: each file's lines streamed whole (the `lines` source). */
  const reference = async (claude: string) => ({
    transcripts: await readProjectTranscripts(WEEK, { env: { WORFY_CLAUDE_HOME: claude }, cache: new TranscriptCache(), platform: 'linux', lines: fileLines }),
    others: await readOtherProjectsUsage({ root: OTHER_ROOT, since: SINCE }, { env: { WORFY_CLAUDE_HOME: claude }, platform: 'linux', cache: new TranscriptCache(), lines: fileLines }),
  })

  it('split into chunks gives what a parse with no cursor gives', async () => {
    const files = await home(bytes(sessionLines(30)), bytes(agentLines(12)))
    const chunks = counted()
    const tail = smallSteps(700, chunks.tail)
    const read = await readProjectTranscripts(WEEK, { env: { WORFY_CLAUDE_HOME: files.claude }, cache: new TranscriptCache(), platform: 'linux', tail })
    const readOthers = await readOtherProjectsUsage({ root: OTHER_ROOT, since: SINCE }, { env: { WORFY_CLAUDE_HOME: files.claude }, platform: 'linux', cache: new TranscriptCache(), tail })
    // Many chunks of each file: the first line of each continued chunk is one a wrong read would drop.
    expect(chunks.calls.filter((call) => call.file === files.main).length).toBeGreaterThan(40)
    const whole = await reference(files.claude)
    expect(read).toEqual(whole.transcripts)
    expect(readOthers).toEqual(whole.others)
    expect(read.usage.length).toBeGreaterThan(60)
  })

  it('that fails after its first chunk keeps no half of a parse: the next read gives a read from the start', async () => {
    const files = await home(bytes(sessionLines(10)), bytes(agentLines(3)))
    const cache = new TranscriptCache()
    const otherCache = new TranscriptCache()
    await transcripts(files.claude, cache)
    await others(files.claude, otherCache)
    await add(files.main, bytes(sessionLines(20, 10)))
    // The second call of the tail on the Session's file fails: the first chunk of the new bytes was taken.
    const failing = () => {
      let calls = 0
      return smallSteps(900, async (file, cursor, options) => {
        if (file === files.main && ++calls === 2) throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' })
        return readNewLines(file, cursor, options)
      })
    }
    await expect(readProjectTranscripts(WEEK, { env: { WORFY_CLAUDE_HOME: files.claude }, cache, platform: 'linux', tail: failing() })).rejects.toMatchObject({ code: 'EIO' })
    let unreadable = 0
    await readOtherProjectsUsage({ root: OTHER_ROOT, since: SINCE }, { env: { WORFY_CLAUDE_HOME: files.claude }, platform: 'linux', cache: otherCache, tail: failing(), onUnreadable: () => void unreadable++ })
    expect(unreadable).toBe(1)
    // Nothing of the failed read is kept, nor its lock.
    expect(cache.reading).toBe(0)
    expect(otherCache.reading).toBe(0)
    const whole = await reference(files.claude)
    expect(await transcripts(files.claude, cache)).toEqual(whole.transcripts)
    expect(await others(files.claude, otherCache)).toEqual(whole.others)
  })

  it('lets go of the lock of a file once its read is over', async () => {
    const files = await home(bytes(sessionLines(5)), bytes(agentLines(2)))
    const cache = new TranscriptCache()
    // Looked at from inside the read: from outside, a quick read may be over before anyone looks.
    const held: number[] = []
    await transcripts(files.claude, cache, async (file, cursor, options) => {
      // The entry is made right after the first call of the tail.
      await new Promise((resolve) => setImmediate(resolve))
      held.push(cache.reading)
      return readNewLines(file, cursor, options)
    })
    expect(held.length).toBeGreaterThan(0)
    expect(Math.min(...held)).toBeGreaterThan(0)
    expect(cache.reading).toBe(0)
  })
})

describe('the last line of a file with no line end', () => {
  const last = (claude: string, cache: TranscriptCache) => readProjectTranscripts(WEEK, { env: { WORFY_CLAUDE_HOME: claude }, cache, platform: 'linux' })
  const idsOf = (read: { usage: { id: string | null }[] }) => read.usage.map((record) => record.id)
  /**
   * Ten turns, then a response with no line end. It calls an Agent: counted twice, it would give the Work track facts a
   * second call (the responses alone are merged by id and would not tell).
   */
  const lines = () => {
    const open = JSON.stringify({ type: 'assistant', sessionId: SESSION, cwd: ROOT, timestamp: at(300), message: { id: 'msg_open', model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_open', name: 'Agent', input: { name: 'impl-open', description: 'Work', subagent_type: 'worfy:implementer', prompt: TEXT } }], usage: usage(5) } })
    return { head: bytes(sessionLines(10)), open: Buffer.from(open, 'utf8') }
  }

  it('waits for its line end while the file is being written, then counts once', async () => {
    const { head, open } = lines()
    const files = await home(Buffer.concat([head, open]), bytes(agentLines(1)))
    // A second after the last write: the line may still be being written.
    const cache = new TranscriptCache({ now: () => WRITTEN.getTime() + 1000 })
    expect(idsOf(await last(files.claude, cache))).not.toContain('msg_open')
    await add(files.main, Buffer.from('\n', 'utf8'))
    const read = await last(files.claude, cache)
    expect(idsOf(read).filter((id) => id === 'msg_open')).toHaveLength(1)
    expect(read).toEqual(await last(files.claude, new TranscriptCache()))
  })

  it('is counted once the file has not changed for FINAL_MS, and once only when the file goes on after it', async () => {
    const { head, open } = lines()
    const files = await home(Buffer.concat([head, open]), bytes(agentLines(1)))
    let now = WRITTEN.getTime() + 1000
    const cache = new TranscriptCache({ now: () => now })
    expect(idsOf(await last(files.claude, cache))).not.toContain('msg_open')
    // The same file, a minute later: the writer stopped; the line is a whole JSON object, so it is final.
    now = WRITTEN.getTime() + FINAL_MS
    const final = await last(files.claude, cache)
    expect(idsOf(final).filter((id) => id === 'msg_open')).toHaveLength(1)
    expect(final).toEqual(await readProjectTranscripts(WEEK, { env: { WORFY_CLAUDE_HOME: files.claude }, cache: new TranscriptCache(), platform: 'linux', lines: fileLines }))
    // Resumed: its line end and more turns come. Counted once, as a read from the start counts it.
    await add(files.main, Buffer.concat([Buffer.from('\n', 'utf8'), bytes(sessionLines(2, 20))]))
    const after = await last(files.claude, cache)
    expect(idsOf(after).filter((id) => id === 'msg_open')).toHaveLength(1)
    expect(after).toEqual(await last(files.claude, new TranscriptCache({ now: () => now })))
  })

  it('that is no JSON object is left out, final or not', async () => {
    const { head } = lines()
    const files = await home(Buffer.concat([head, Buffer.from('{"type":"assistant","message":{"id":"msg_cut"', 'utf8')]), bytes(agentLines(1)))
    const read = await last(files.claude, new TranscriptCache({ now: () => WRITTEN.getTime() + FINAL_MS }))
    expect(idsOf(read)).not.toContain('msg_cut')
    expect(read.usage.length).toBeGreaterThan(0)
  })
})
