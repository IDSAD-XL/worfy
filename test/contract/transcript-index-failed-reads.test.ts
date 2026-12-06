// A read that failed once, and what tells a file's record from a stale one (worfy-perf ticket 15): the records of
// src/main/usage/transcript-index/agents.ts and the names and stamps of index.ts. A read that fails (EMFILE, EBUSY,
// EPERM) fails its question, and the next question reads what was left out, though the file's stamp did not change. The
// files are real ones in a temporary folder; the failures are those of a stand-in for the read.
import { appendFile, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readNewLines } from '../../src/main/claude-home/tail'
import { AgentFiles, KnownAnswers, patched, plainAgentFs, type AgentFs, type SubagentTree, type Versioned, type VersionedTree } from '../../src/main/usage/transcript-index/agents'
import { TranscriptIndex } from '../../src/main/usage/transcript-index/index'
import { indexedAgentFs } from '../../src/main/usage/transcript-index/protocol'
import { listDir, statOf, type Tail } from '../../src/main/work-track/transcripts'

const SESSION = '33333333-3333-4333-8333-333333333333'
const AGENT = 'a1000000000000260'
const IN_RUN = 'a2000000000000260'
const CWD = '/Users/test/projects/agents'
/** A round time, in seconds: what utimes sets is what stat gives back. */
const AT = 1_790_000_000

let home: string
let transcript: string
let agentFile: string
let metaFile: string
let journalFile: string

const line = (fields: Record<string, unknown>): string => `${JSON.stringify({ cwd: CWD, sessionId: SESSION, version: '2.1.286', ...fields })}\n`
const assistant = (content: unknown[], fields: Record<string, unknown> = {}, stop = 'tool_use'): string => line({ type: 'assistant', timestamp: '2026-06-01T09:00:01.000Z', message: { model: 'm', content, stop_reason: stop }, ...fields })
/** A call of the Agent tool: one signal of the Session's own thread, or of the Subagent whose fields are given. */
const call = (n: number, fields: Record<string, unknown> = {}): string => assistant([{ type: 'tool_use', id: `toolu_${n}`, name: 'Agent', input: { subagent_type: 'scout', run_in_background: true } }], fields)
const claim = (num: number): string => assistant([{ type: 'tool_use', id: `toolu_claim_${num}`, name: 'Bash', input: { command: `ticket claim demo ${num}` } }])
const META = { agentType: 'scout', toolUseId: 'toolu_1', description: 'Look around' }

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'worfy-failed-reads-'))
  const project = join(home, 'projects', '-Users-test-projects-agents')
  transcript = join(project, `${SESSION}.jsonl`)
  const folder = join(project, SESSION, 'subagents')
  const run = join(folder, 'workflows', 'wf_0a1b2c3d-4e5')
  agentFile = join(folder, `agent-${AGENT}.jsonl`)
  metaFile = join(folder, `agent-${AGENT}.meta.json`)
  journalFile = join(run, 'journal.jsonl')
  await mkdir(run, { recursive: true })
  await writeFile(transcript, [claim(6), ...[1, 2, 3, 4, 5].map((n) => call(n)), claim(7)].join(''))
  const inAgent = { isSidechain: true, agentId: AGENT }
  const prompt = line({ type: 'user', ...inAgent, timestamp: '2026-06-01T09:01:00.000Z', message: { role: 'user', content: 'Do .scratch/demo/issues/09-synthetic.md.' } })
  await writeFile(agentFile, [prompt, ...[11, 12, 13].map((n) => call(n, inAgent)), assistant([{ type: 'text', text: 'Synthetic answer.' }], inAgent, 'end_turn')].join(''))
  await writeFile(metaFile, JSON.stringify(META))
  const journal = [1, 2, 3].flatMap((n) => [
    { type: 'started', agentId: `${IN_RUN}${n}`, label: `Synthetic label ${n}`, phase: 'x'.repeat(150) },
    { type: 'result', agentId: `${IN_RUN}${n}`, result: `Synthetic result ${n}.` },
  ])
  await writeFile(journalFile, journal.map((record) => `${JSON.stringify(record)}\n`).join(''))
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const emfile = (): Error => Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' })
/** A read of a line or two at a time, so every file takes several. */
const shortTail: Tail = (file, cursor) => readNewLines(file, cursor, { maxBytes: 300 })
/** shortTail that fails at the read number `failing` (from 1; 0 — never), once. */
function tailFailingAt(failing: number): { tail: Tail; files: string[] } {
  const files: string[] = []
  return {
    files,
    tail: async (file, cursor, options) => {
      files.push(file)
      if (files.length === failing) throw emfile()
      return shortTail(file, cursor, options)
    },
  }
}
const QUESTIONS = ['bindingSignals', 'subagents'] as const
type Question = (typeof QUESTIONS)[number]
/** The trees each version answered, as an asker keeps them. */
const seen = new Map<string, SubagentTree>()
/**
 * The answer to a question that names the version `known`: a Subagent tree that comes as a patch against the asker's
 * copy (worfy-polish ticket 216) is made whole here, as the asker makes it (KnownTrees).
 */
const ask = async (files: AgentFiles, question: Question, known: string | null = null): Promise<Versioned<unknown>> => {
  const reply: VersionedTree | Versioned<unknown> = await files[question](transcript, known)
  if (question !== 'subagents') return reply
  const { version, answer, patch } = reply as VersionedTree
  const tree = patch === undefined ? answer : { signals: patched(seen.get(patch.since)!.signals, patch.signals)!, files: patched(seen.get(patch.since)!.files, patch.files)! }
  if (tree !== null) seen.set(version, tree)
  return { version, answer: tree }
}
/** The answer of a reader that has read nothing yet. */
const fresh = async (question: Question): Promise<unknown> => (await ask(new AgentFiles(), question)).answer

describe('a transcript read that failed once', () => {
  it.each(QUESTIONS)('%s: whichever read fails, the next question gives the answer of a reader that never failed', async (question) => {
    const expected = await fresh(question)
    const { tail: never, files: reads } = tailFailingAt(0)
    const whole = new AgentFiles({ tail: never })
    expect((await ask(whole, question)).answer).toEqual(expected)
    // Every file takes several reads, so some of the failures come after a file's first lines were taken.
    for (const file of question === 'subagents' ? [transcript, agentFile, journalFile] : [transcript, agentFile]) expect(reads.filter((read) => read === file).length, file).toBeGreaterThan(2)

    for (let failing = 1; failing <= reads.length; failing++) {
      const files = new AgentFiles({ tail: tailFailingAt(failing).tail })
      await expect(ask(files, question), `read ${failing}`).rejects.toMatchObject({ code: 'EMFILE' })
      expect((await ask(files, question)).answer, `read ${failing}`).toEqual(expected)
      // Read on from the cursor: no byte read twice, none left out.
      expect(files.bytesRead, `read ${failing}`).toBe(whole.bytesRead)
    }
  })

  it('on from a kept answer: the questions fail until the read does not, then the new line is there once', async () => {
    let failing = false
    const files = new AgentFiles({
      tail: async (file, cursor, options) => {
        if (failing && file === transcript) throw emfile()
        return readNewLines(file, cursor, options)
      },
    })
    const first = await ask(files, 'subagents')
    await appendFile(transcript, call(6))
    failing = true
    await expect(ask(files, 'subagents', first.version)).rejects.toMatchObject({ code: 'EMFILE' })
    await expect(ask(files, 'subagents', first.version)).rejects.toMatchObject({ code: 'EMFILE' })
    failing = false
    const after = await ask(files, 'subagents', first.version)
    expect(after.answer).toEqual(await fresh('subagents'))
    // Read to its end: asked again, what the asker has is current.
    expect(await ask(files, 'subagents', after.version)).toEqual({ version: after.version, answer: null })
  })

  it('of a file gone since: nothing is left to read of it', async () => {
    const reads: string[] = []
    const files = new AgentFiles({
      tail: async (file) => {
        reads.push(file)
        throw emfile()
      },
    })
    await expect(ask(files, 'bindingSignals')).rejects.toMatchObject({ code: 'EMFILE' })
    await rm(transcript)
    await rm(agentFile)
    const gone = await ask(files, 'bindingSignals')
    expect(gone.answer).toMatchObject({ session: { claim: null }, subagents: [] })
    // Nothing is read again, and the answer stays current.
    expect(await ask(files, 'bindingSignals', gone.version)).toEqual({ version: gone.version, answer: null })
    expect(reads).toEqual([transcript])
  })

  it('or not, a write between the stat and the end of the read is read by the next question', async () => {
    let late = true
    const files = new AgentFiles({
      tail: async (file, cursor, options) => {
        const chunk = await readNewLines(file, cursor, options)
        if (late) await appendFile(transcript, claim(8))
        late = false
        return chunk
      },
    })
    expect((await files.bindingFile(transcript, false)).claim).toMatchObject({ num: 7 })
    expect((await files.bindingFile(transcript, false)).claim).toMatchObject({ num: 8 })
  })
})

describe('a meta file', () => {
  const metaOf = (answer: unknown): unknown => (answer as { files: { agentId: string; meta: unknown }[] }).files.find((file) => file.agentId === AGENT)?.meta
  /** The reads of meta files, each failing with the next of `errors` while there is one. */
  function metas(...errors: Error[]) {
    const reads: string[] = []
    const readMeta = async (path: string): Promise<string> => {
      reads.push(path)
      const error = errors.shift()
      if (error !== undefined) throw error
      return readFile(path, 'utf8')
    }
    return { reads, errors, readMeta }
  }
  const CHANGED = { ...META, description: 'Look around once more' }

  it('whose read failed is read again at the next question; a failure over again is no new answer', async () => {
    const { readMeta, reads } = metas(emfile(), emfile())
    const files = new AgentFiles({ readMeta })
    const first = await ask(files, 'subagents')
    expect(metaOf(first.answer)).toBeNull()
    expect(await ask(files, 'subagents', first.version)).toEqual({ version: first.version, answer: null })
    const third = await ask(files, 'subagents', first.version)
    expect(metaOf(third.answer)).toEqual(META)
    expect(third.answer).toEqual(await fresh('subagents'))
    expect(reads).toHaveLength(3)
    await ask(files, 'subagents', third.version)
    expect(reads).toHaveLength(3)
  })

  it('that changed and whose read failed keeps what was known of it until it is read', async () => {
    const { readMeta, errors } = metas()
    const files = new AgentFiles({ readMeta })
    await ask(files, 'subagents')
    await writeFile(metaFile, JSON.stringify(CHANGED))
    errors.push(emfile())
    expect(metaOf((await ask(files, 'subagents')).answer)).toEqual(META)
    expect(metaOf((await ask(files, 'subagents')).answer)).toEqual(CHANGED)
  })

  it('gone between its stat and its read is missing: no meta, and no read of it again', async () => {
    const { readMeta, reads, errors } = metas()
    const files = new AgentFiles({ readMeta })
    await ask(files, 'subagents')
    await writeFile(metaFile, JSON.stringify(CHANGED))
    errors.push(Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' }))
    expect(metaOf((await ask(files, 'subagents')).answer)).toBeNull()
    await ask(files, 'subagents')
    expect(reads).toHaveLength(2)
  })

  it('half written is no meta until its stamp changes, and whole it is a new answer', async () => {
    const { readMeta, reads } = metas()
    await writeFile(metaFile, JSON.stringify(META).slice(0, 20))
    const files = new AgentFiles({ readMeta })
    const first = await ask(files, 'subagents')
    expect(metaOf(first.answer)).toBeNull()
    expect((await ask(files, 'subagents', first.version)).answer).toBeNull()
    expect(reads).toHaveLength(1)
    await writeFile(metaFile, JSON.stringify(META))
    const whole = await ask(files, 'subagents', first.version)
    expect(metaOf(whole.answer)).toEqual(META)
    expect(reads).toHaveLength(2)
  })
})

describe('the stamp of a file', () => {
  it('of another mtime and the same size is another: a meta file rewritten with as many bytes is read again', async () => {
    const files = new AgentFiles()
    await utimes(metaFile, AT, AT)
    const first = await ask(files, 'subagents')
    const text = await readFile(metaFile, 'utf8')
    await writeFile(metaFile, text.replace('Look around', 'Look inside'))
    await utimes(metaFile, AT + 2, AT + 2)
    expect((await stat(metaFile)).size).toBe(Buffer.byteLength(text))
    const second = await ask(files, 'subagents', first.version)
    expect(JSON.stringify(second.answer)).toContain('Look inside')
    expect(second.answer).toEqual(await fresh('subagents'))
  })

  it('of another size and the same mtime is another: an appended line is read', async () => {
    const fs: AgentFs = { ...plainAgentFs, stat: async (file) => statOf(file).then((stamp) => (stamp === null ? null : { ...stamp, mtimeMs: AT * 1000 })) }
    const files = new AgentFiles({ fs })
    expect((await files.bindingFile(transcript, false)).claim).toMatchObject({ num: 7 })
    await appendFile(transcript, claim(8))
    expect((await files.bindingFile(transcript, false)).claim).toMatchObject({ num: 8 })
  })
})

describe('the version of an answer', () => {
  it('of one worker is not one of another: after a restart the asker gets the new answer', async () => {
    const known = new KnownAnswers<unknown>()
    let files = new AgentFiles()
    const answer = (): Promise<unknown> => known.get(transcript, (version) => ask(files, 'subagents', version))
    await answer()
    await appendFile(transcript, call(6))
    // The worker started again: its count of versions starts over too.
    files = new AgentFiles()
    expect(await answer()).toEqual(await fresh('subagents'))
  })
})

describe('two questions at once on one file', () => {
  it('read it one after the other: no line is parsed twice, and both have the whole answer', async () => {
    const expected = await fresh('subagents')
    // Every stat and listing known beforehand: up to its first read, a question waits for promises alone.
    const stamps = new Map(await Promise.all([transcript, agentFile, metaFile, journalFile].map(async (file) => [file, await statOf(file)] as const)))
    const runDir = dirname(journalFile)
    const names = new Map(await Promise.all([dirname(agentFile), dirname(runDir), runDir].map(async (dir) => [dir, await listDir(dir)] as const)))
    const reads: string[] = []
    let open: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (open = resolve))
    const files = new AgentFiles({
      fs: { list: async (dir) => names.get(dir) ?? [], stat: async (file) => stamps.get(file) ?? null },
      tail: async (file, cursor, options) => {
        reads.push(file)
        await gate
        return readNewLines(file, cursor, options)
      },
    })
    const asked = [ask(files, 'subagents'), ask(files, 'subagents')]
    // One turn of the event loop: every promise that waits for no read has settled.
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(reads).toEqual([transcript])
    open()
    const answers = await Promise.all(asked)
    expect(answers.map((each) => each.answer)).toEqual([expected, expected])
    expect(reads.filter((file) => file === transcript)).toHaveLength(1)
  })
})

describe('a stat or a listing of the transcript index that failed once', () => {
  /** An index whose watch the test drives, and whose next stat or listing of a path `failing` names fails. */
  function watched() {
    const failing = new Set<string>()
    let told: ((path: string | null) => void) | undefined
    const failOnce = (path: string): void => {
      if (failing.delete(path)) throw emfile()
    }
    const index = new TranscriptIndex({
      home,
      watch: (_root, changed) => {
        told = changed
        return { close: () => undefined }
      },
      list: async (dir) => {
        failOnce(dir)
        return listDir(dir)
      },
      stat: async (file) => {
        failOnce(file)
        return statOf(file)
      },
    })
    return { failing, files: new AgentFiles({ fs: indexedAgentFs(index) }), tell: (path: string) => told!(path) }
  }

  it('a stat is taken again at the next question, though the event that asked for it is spent', async () => {
    const { failing, files, tell } = watched()
    await ask(files, 'bindingSignals')
    await appendFile(transcript, claim(8))
    tell(transcript)
    failing.add(transcript)
    await expect(ask(files, 'bindingSignals')).rejects.toMatchObject({ code: 'EMFILE' })
    const after = (await ask(files, 'bindingSignals')).answer
    expect(after).toMatchObject({ session: { claim: { num: 8 } } })
    expect(after).toEqual(await fresh('bindingSignals'))
  })

  it('a folder is listed again at the next question, though the event that asked for it is spent', async () => {
    const { failing, files, tell } = watched()
    await ask(files, 'bindingSignals')
    const added = join(dirname(agentFile), 'agent-a3000000000000260.jsonl')
    await writeFile(added, await readFile(agentFile, 'utf8'))
    tell(added)
    failing.add(dirname(agentFile))
    await expect(ask(files, 'bindingSignals')).rejects.toMatchObject({ code: 'EMFILE' })
    const after = (await ask(files, 'bindingSignals')).answer as { subagents: unknown[] }
    expect(after.subagents).toHaveLength(2)
    expect(after).toEqual(await fresh('bindingSignals'))
  })
})
