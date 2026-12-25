// A Session whose transcript lies in two Claude Code folders of the Machine (worfy-polish ticket 453, ADR-0124 point 3): the
// person copied ~/.claude, named the copy in CLAUDE_CONFIG_DIR and went on there. The list of Sessions shows the newer
// copy; its conversation, its Subagents, its live push, the search and the Flight Recorder read the newer copy too. The
// folders are fixtures of the test, and nothing in them is written by worfy.
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import * as fsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newestFirst } from '../../src/main/claude-home/newest-copy'
import { ClaudeHomeRegistry, projectDirName } from '../../src/main/claude-home/registry'
import { TranscriptSearch } from '../../src/main/claude-home/search'
import { SubagentReader } from '../../src/main/claude-home/subagents'
import { readRunTranscripts, type TranscriptRun } from '../../src/main/flight-recorder/transcripts'
import { ClaudeHomeSubscriptions, claudeHomeHandlers } from '../../src/main/ipc/claude-home'
import { registerIpc, type IpcMainLike } from '../../src/main/ipc/index'
import { pushedTranscript } from '../../src/main/push/transcripts'
import { RunReads } from '../../src/main/usage/run-reads'
import { runFile } from '../../src/main/usage/transcript-index/protocol'
import type { AgentEvent } from '../../src/shared/agent/events'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import { removeTestTree } from '../remove'

vi.mock('node:fs/promises', { spy: true })

const SESSION = 'abababab-abab-4bab-8bab-abababababab'
const OLD_AT = new Date('2026-12-01T10:00:00.000Z')
const NEW_AT = new Date('2026-12-08T11:00:00.000Z')
const PROMPT = 'Run the first Wave'

let scratch: string
let repo: string
/** The folder the list names first, and the copy the person went on in. */
let first: string
let second: string

const fileIn = (home: string): string => join(home, 'projects', projectDirName(repo), `${SESSION}.jsonl`)

const record = (type: 'user' | 'assistant', text: string, at: string, more: object = {}): string =>
  `${JSON.stringify({
    type,
    cwd: repo,
    sessionId: SESSION,
    isSidechain: false,
    timestamp: at,
    message:
      type === 'user'
        ? { role: 'user', content: text }
        : { id: `msg-${at}`, model: 'claude-sonnet-5', role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 5 } },
    ...more,
  })}\n`

/** One Subagent of the Session: its file and its .meta.json beside the transcript in `home`. */
function subagentIn(home: string, agentId: string): void {
  const folder = join(home, 'projects', projectDirName(repo), SESSION, 'subagents')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `agent-${agentId}.jsonl`), record('user', 'Look for the wombat', '2026-12-08T10:30:00.000Z', { isSidechain: true, agentId }))
  writeFileSync(join(folder, `agent-${agentId}.meta.json`), JSON.stringify({ agentType: 'general-purpose', description: 'Look' }))
}

/** The Session's transcript in the folder of `<repo>/sub` too, in the same Claude Code folder, with `text` as its last message. */
function secondFolderIn(home: string, text: string, at: Date): string {
  const dir = join(home, 'projects', projectDirName(join(repo, 'sub')))
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${SESSION}.jsonl`)
  writeFileSync(file, record('user', PROMPT, '2026-12-01T09:59:00.000Z') + record('assistant', text, at.toISOString()))
  utimesSync(file, at, at)
  return file
}

/** The system refuses to list every folder `refused` names, as with no rights on it; put back by the test's end. */
async function refuseList(refused: (path: string) => boolean): Promise<void> {
  const real = await vi.importActual<typeof fsPromises>('node:fs/promises')
  const list = real.readdir as (path: string, options?: unknown) => Promise<never>
  vi.mocked(fsPromises.readdir).mockImplementation(((path: string, options?: unknown) =>
    refused(path) ? Promise.reject(Object.assign(new Error(`EACCES: permission denied, scandir '${path}'`), { code: 'EACCES' })) : list(path, options)) as never)
}

const touch = (home: string, at: Date): void => utimesSync(fileIn(home), at, at)

const registryOver = (...homes: string[]): ClaudeHomeRegistry => new ClaudeHomeRegistry({ homes: async () => homes, listWorktrees: async () => [], isAlive: async () => false })

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-two-copies-')))
  repo = join(scratch, 'repo')
  first = join(scratch, 'claude')
  second = join(scratch, 'claude-work')
  mkdirSync(repo)
  mkdirSync(join(first, 'projects', projectDirName(repo)), { recursive: true })
  writeFileSync(fileIn(first), record('user', PROMPT, '2026-12-01T09:59:00.000Z') + record('assistant', 'Done with the quokka.', '2026-12-01T10:00:00.000Z'))
  subagentIn(first, 'a1')
  cpSync(first, second, { recursive: true })
  // One message more in the copy, and a Subagent of it.
  appendFileSync(fileIn(second), record('assistant', 'Went on with the wombat.', '2026-12-08T11:00:00.000Z'))
  subagentIn(second, 'a2')
  touch(first, OLD_AT)
  touch(second, NEW_AT)
})

const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
  vi.mocked(fsPromises.readdir).mockReset()
  vi.clearAllMocks()
  removeTestTree(scratch)
})

/** The app's own handlers over `registry`, called as a window calls them. */
async function ipcOver(registry: ClaudeHomeRegistry): Promise<<T>(channel: string, input: object) => Promise<T>> {
  const listeners = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
  const ipc: IpcMainLike = { handle: (channel, listener) => void listeners.set(channel, listener) }
  const subscriptions = new ClaudeHomeSubscriptions(registry)
  closers.push(() => subscriptions.closeAll())
  const reader = new SubagentReader({ processState: async () => 'gone' })
  await registerIpc(ipc, { modules: { './claude-home.ts': async () => claudeHomeHandlers(registry, subscriptions, reader, () => []) }, isTrustedSender: () => true })
  return async <T>(channel: string, input: object): Promise<T> => {
    const answer = (await listeners.get(IPC_CHANNEL_PREFIX + channel)!({ senderFrame: { url: 'app://worfy/index.html' } } as unknown as IpcMainInvokeEvent, { projectRoot: repo, sessionId: SESSION, ...input })) as IpcResult<T>
    if (!answer.ok) throw new Error(answer.error)
    return answer.value
  }
}

describe('a Session with a transcript in two Claude Code folders', () => {
  it.each([
    ['the second folder', () => [first, second]],
    ['the first folder', () => [second, first]],
  ])('opens from its newest file when that lies in %s, as the list shows it', async (_where, homes) => {
    const registry = registryOver(...homes())
    expect((await registry.sessions({ path: repo, local: true })).history.map((session) => session.modifiedAt)).toEqual([NEW_AT.getTime()])
    expect(await registry.transcriptPath({ path: repo, local: true }, SESSION)).toBe(fileIn(second))
  })

  it('opens from the first folder of the list when both files are of one time, as the list keeps the first', async () => {
    touch(second, OLD_AT)
    expect(await registryOver(first, second).transcriptPath({ path: repo, local: true }, SESSION)).toBe(fileIn(first))
    expect(await registryOver(second, first).transcriptPath({ path: repo, local: true }, SESSION)).toBe(fileIn(second))
  })

  it('opens from the newest of all its files when one Claude Code folder holds it twice, and the search reads that file', async () => {
    touch(second, new Date('2026-12-05T10:00:00.000Z'))
    const newest = secondFolderIn(first, 'Ended with the numbat.', NEW_AT)
    for (const registry of [registryOver(first, second), registryOver(second, first)]) {
      const root = { path: repo, local: true } as const
      expect((await registry.sessions(root)).history.map((session) => session.modifiedAt)).toEqual([NEW_AT.getTime()])
      expect(await registry.transcriptPath(root, SESSION)).toBe(newest)
      expect((await new TranscriptSearch(registry).search(root, 'numbat')).hits).toHaveLength(1)
    }
  })

  it('with one Claude Code folder that holds it twice, the search reads the file the conversation opens', async () => {
    secondFolderIn(first, 'Ended with the numbat.', NEW_AT)
    const registry = registryOver(first)
    const root = { path: repo, local: true } as const
    expect(await registry.transcriptPath(root, SESSION)).toBe(fileIn(first))
    const search = async (query: string) => (await new TranscriptSearch(registry).search(root, query)).hits.map((hit) => hit.sessionId)
    expect(await search('quokka')).toEqual([SESSION])
    expect(await search('numbat')).toEqual([])
  })

  it('opens though another folder of the list cannot be read; the error is given when no folder has it', async () => {
    const root = { path: repo, local: true } as const
    await refuseList((path) => path === join(second, 'projects'))
    expect(await registryOver(first, second).transcriptPath(root, SESSION)).toBe(fileIn(first))
    expect(await registryOver(second, first).transcriptPath(root, SESSION)).toBe(fileIn(first))
    rmSync(fileIn(first))
    await expect(registryOver(first, second).transcriptPath(root, SESSION)).rejects.toMatchObject({ code: 'EACCES' })
    await expect(registryOver(second).transcriptPath(root, SESSION)).rejects.toMatchObject({ code: 'EACCES' })
  })

  it('opens though a project folder after the one that has it cannot be read; before it the error is given', async () => {
    const root = { path: repo, local: true } as const
    const other = dirname(secondFolderIn(first, 'Ended with the numbat.', OLD_AT))
    removeTestTree(join(second, 'projects'))
    await refuseList((path) => path === other)
    expect(await registryOver(first, second).transcriptPath(root, SESSION)).toBe(fileIn(first))
    await refuseList((path) => path === dirname(fileIn(first)))
    await expect(registryOver(first, second).transcriptPath(root, SESSION)).rejects.toMatchObject({ code: 'EACCES' })
  })

  it('a file that is gone is no copy', async () => {
    expect(await newestFirst([join(scratch, 'gone.jsonl'), fileIn(first), fileIn(second)])).toEqual([fileIn(second), fileIn(first)])
    expect(await newestFirst([join(scratch, 'gone.jsonl'), join(scratch, 'gone-too.jsonl')])).toEqual([])
  })

  it('is found by the search in the last message of its newest file', async () => {
    const search = async (...homes: string[]) => (await new TranscriptSearch(registryOver(...homes)).search({ path: repo, local: true }, 'wombat')).hits
    expect(await search(first, second)).toMatchObject([{ sessionId: SESSION, snippet: 'Went on with the wombat.', at: NEW_AT.getTime() }])
    expect(await search(second, first)).toMatchObject([{ sessionId: SESSION, snippet: 'Went on with the wombat.' }])
  })

  it('shows the Subagents beside its newest file', async () => {
    const call = await ipcOver(registryOver(first, second))
    const { files } = await call<{ files: { agentId: string }[] }>('claudeHome.subagents', {})
    expect(files.map((file) => file.agentId).sort()).toEqual(['a1', 'a2'])
    expect(await call('claudeHome.subagentTranscript', { agentId: 'a2' })).toMatchObject({ found: true })
  })

  it('an open conversation is read again from the copy that became the newest', async () => {
    touch(second, new Date('2026-11-30T10:00:00.000Z'))
    const call = await ipcOver(registryOver(first, second))
    type Answer = { events: AgentEvent[]; cursor: unknown; reset: boolean }
    const texts = ({ events }: Answer): string[] => events.flatMap((event) => (event.type === 'text' ? [event.text] : []))
    const opened = await call<Answer>('claudeHome.transcript', {})
    expect(texts(opened)).toEqual(['Done with the quokka.'])
    touch(second, NEW_AT)
    const next = await call<Answer>('claudeHome.transcript', { cursor: opened.cursor })
    expect(next.reset).toBe(true)
    expect(texts(next)).toEqual(['Done with the quokka.', 'Went on with the wombat.'])
  })

  it('a push of an open view goes over to the copy that became the newest at its first change, not at the safety tick', async () => {
    touch(second, new Date('2026-11-30T10:00:00.000Z'))
    const registry = registryOver(first, second)
    const root = { path: repo, local: true } as const
    const find = vi.fn(() => registry.transcriptPath(root, SESSION))
    const transcript = pushedTranscript(find, () => registry.severalFolders())
    expect(await transcript.path(root, false)).toBe(fileIn(first))
    // The file read goes on: it is not looked for again.
    touch(first, new Date('2026-12-02T10:00:00.000Z'))
    expect(await transcript.path(root, false)).toBe(fileIn(first))
    expect(find).toHaveBeenCalledTimes(1)
    // The Session changed and that file did not: the other copy did.
    touch(second, NEW_AT)
    expect(await transcript.path(root, false)).toBe(fileIn(second))
  })

  it('one folder in the list: a push does not look for the transcript again, and no file is asked its time to open one', async () => {
    const registry = registryOver(second)
    const root = { path: repo, local: true } as const
    const find = vi.fn(() => registry.transcriptPath(root, SESSION))
    const transcript = pushedTranscript(find, () => registry.severalFolders())
    vi.mocked(fsPromises.stat).mockClear()
    expect(await find()).toBe(fileIn(second))
    expect(fsPromises.stat).not.toHaveBeenCalled()
    find.mockClear()
    for (let look = 0; look < 3; look++) expect(await transcript.path(root, false)).toBe(fileIn(second))
    expect(find).toHaveBeenCalledTimes(1)
  })
})

describe('a Run whose Session has a transcript in two Claude Code folders', () => {
  /** The Run went on in the second folder; `wave` names its Session or is found by its prompt. */
  const run = (wave: { session: string } | { text: string }): TranscriptRun => ({
    epic: 'e',
    root: repo,
    startedAt: '2026-12-01T09:59:00.000Z',
    stoppedAt: '2026-12-08T12:00:00.000Z',
    waves: [{ number: 1, startedAt: '2026-12-01T09:59:00.000Z', finishedAt: '2026-12-08T12:00:00.000Z', tickets: ['e/01'], ...wave }],
  })
  const TIMES = [Date.parse('2026-12-01T10:00:00.000Z'), Date.parse('2026-12-08T11:00:00.000Z')]

  it.each([
    ['its Session', () => run({ session: SESSION })],
    ['its prompt', () => run({ text: PROMPT })],
  ])('is read from the newest file, a Wave known by %s', async (_how, of) => {
    for (const homes of [
      [first, second],
      [second, first],
    ]) {
      expect((await readRunTranscripts(of(), { homes })).usage.map((each) => each.ts)).toEqual(TIMES)
      expect((await new RunReads({ env: {}, homes: () => homes }).whole(of(), process.platform)).usage.map((each) => each.ts)).toEqual(TIMES)
    }
  })

  it('a Wave sent after the folder was copied is found by its prompt in the newest file, and nowhere in the older one', async () => {
    const [prompt, at] = ['Run the second Wave', '2026-12-08T10:00:00.000Z']
    appendFileSync(fileIn(second), record('user', prompt, at) + record('assistant', 'Sent.', '2026-12-08T10:00:01.000Z'))
    const late = { ...run({ text: prompt }), startedAt: at, waves: [{ number: 2, startedAt: at, finishedAt: '2026-12-08T10:10:00.000Z', tickets: ['e/02'], text: prompt }] }
    const read = async () => [await readRunTranscripts(late, { homes: [first, second] }), await new RunReads({ env: {}, homes: () => [first, second] }).whole(late, process.platform)]
    touch(second, NEW_AT)
    for (const { usage, lost } of await read()) {
      expect(usage.map((each) => each.ts)).toEqual([Date.parse('2026-12-08T10:00:01.000Z')])
      expect(lost).toEqual([])
    }
    // The older file is not read for its prompts either.
    touch(second, new Date('2026-11-30T10:00:00.000Z'))
    for (const { usage, lost } of await read()) {
      expect(usage).toEqual([])
      expect(lost).not.toEqual([])
    }
  })

  it('a live Run is read on from the copy that became the newest', async () => {
    touch(second, new Date('2026-11-30T10:00:00.000Z'))
    const reads = new RunReads({ env: {}, homes: () => [first, second] })
    const live = async () => (await reads.facts('journal', run({ session: SESSION }), process.platform)).transcripts.usage.map((each) => each.ts)
    expect(await live()).toEqual(TIMES.slice(0, 1))
    touch(second, NEW_AT)
    expect(await live()).toEqual(TIMES)
  })

  it('names the newest file to the ledger, and the first folder when none has it', async () => {
    expect(await runFile([first, second], repo, SESSION)).toBe(fileIn(second))
    expect(await runFile([second, first], repo, SESSION)).toBe(fileIn(second))
    rmSync(fileIn(first))
    rmSync(fileIn(second))
    expect(await runFile([first, second], repo, SESSION)).toBe(fileIn(first))
  })
})
