// The app's wiring of the transcript index (src/main/usage/transcript-index/app-index.ts) with its real worker thread and
// real events of the file system: the notes of the Sessions that changed reach whoever listens in the main process, a
// worker that stops is told, and the next question starts another that tells again (worfy-perf ticket 05).
import { mkdtempSync, realpathSync } from 'node:fs'
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { onTranscriptChange, refreshTranscript, type TranscriptChange } from '../../src/main/usage/transcript-index/changes'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { copyClaudeHome, projectDir } from './claude-home-fixture'
import { bundleIndexWorker, SILENT_INDEX_WORKER } from './index-worker-bundle'

const bundle = vi.hoisted(() => ({ file: '', workers: [] as { terminate(): Promise<number> }[] }))
vi.mock('../../src/main/usage/transcript-index/worker?modulePath', () => ({
  get default() {
    return bundle.file
  },
}))
vi.mock('electron', () => ({ app: { on: () => undefined } }))
vi.mock('node:worker_threads', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:worker_threads')>()
  return {
    ...original,
    Worker: class extends original.Worker {
      constructor(...args: ConstructorParameters<typeof original.Worker>) {
        super(...args)
        bundle.workers.push(this)
      }
    },
  }
})

const S12 = '12121212-1212-4121-8121-121212121212'
const IMPL = 'a8100000000000260'
let base: string
let home: string
let transcript: string
let implementer: string
const told: TranscriptChange[] = []

beforeAll(async () => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-index-app-')))
  home = await copyClaudeHome(join(base, 'claude'))
  ;({ file: bundle.file } = await bundleIndexWorker(base))
  const folder = join(home, 'projects', projectDir('/Users/test/projects/workflow'))
  transcript = join(folder, `${S12}.jsonl`)
  implementer = join(folder, S12, 'subagents', 'workflows', 'wf_0a1b2c3d-4e5', `agent-${IMPL}.jsonl`)
  vi.stubEnv('WORFY_CLAUDE_HOME', home)
  vi.stubEnv('WORFY_DATA_DIR', join(base, 'data'))
  onTranscriptChange((change) => told.push(change))
}, ms(30_000))
afterAll(async () => {
  for (const worker of bundle.workers) await worker.terminate()
  vi.unstubAllEnvs()
  removeTestTree(base)
})

const line = (text: string): string => `${JSON.stringify({ type: 'assistant', isSidechain: true, agentId: IMPL, timestamp: '2026-09-12T11:00:00.000Z', message: { model: 'claude-sonnet-5', content: [{ type: 'text', text }], stop_reason: 'end_turn' } })}\n`
const wait = { timeout: ms(10_000), interval: 50 }

/** Appends to the Subagent's file until a note names its Session: a watch that has just started may lose the first events. */
async function tellsOfSession(): Promise<void> {
  told.length = 0
  await vi.waitFor(async () => {
    await appendFile(implementer, line('More.'))
    await new Promise((done) => setTimeout(done, 200))
    expect(told.some(({ sessions }) => sessions === null || sessions.includes(S12))).toBe(true)
  }, wait)
}

describe("the app's transcript index", () => {
  it("tells of a Subagent's file that changed; a worker that stops is told, and the one the next question starts tells again", async () => {
    const { appTranscriptIndex } = await import('../../src/main/usage/transcript-index/app-index')
    const index = appTranscriptIndex()
    expect((await index.subagents(transcript, null)).answer?.files).toHaveLength(3)
    await tellsOfSession()

    told.length = 0
    expect(bundle.workers).toHaveLength(1)
    await bundle.workers[0]!.terminate()
    await vi.waitFor(() => expect(told.at(-1)?.sessions).toBeNull(), wait)
    // What the push scheduler does then: it asks, and another worker starts with a watch of its own.
    expect((await index.subagents(transcript, null)).answer?.files).toHaveLength(3)
    expect(bundle.workers).toHaveLength(2)
    await tellsOfSession()
  }, ms(60_000))

  it('a change whose event was lost is in the answer after a refresh, and not before it', async () => {
    // The worker of a build whose watch runs and tells of nothing.
    const quiet = join(base, 'quiet')
    await mkdir(quiet)
    const own = bundle.file
    ;({ file: bundle.file } = await bundleIndexWorker(quiet, SILENT_INDEX_WORKER))
    vi.resetModules()
    try {
      const { appTranscriptIndex } = await import('../../src/main/usage/transcript-index/app-index')
      const changes = await import('../../src/main/usage/transcript-index/changes')
      const index = appTranscriptIndex()
      const answer = async () => (await index.subagents(transcript, null)).answer?.files.find(({ agentId }) => agentId === IMPL)?.finalText
      const before = await answer()
      await appendFile(implementer, line('Nobody told of this.'))
      expect(await answer()).toBe(before)
      changes.refreshTranscript(transcript)
      expect(await answer()).toBe('Nobody told of this.')
    } finally {
      bundle.file = own
      vi.resetModules()
    }
  })

  it('a refresh has no answer and does not hold the questions after it', async () => {
    const { appTranscriptIndex } = await import('../../src/main/usage/transcript-index/app-index')
    const index = appTranscriptIndex()
    const other = join(home, 'projects', projectDir('/Users/test/projects/workflow'), 'aaaaaaaa-0000-4000-8000-000000000000.jsonl')
    await mkdir(join(other, '..'), { recursive: true })
    await writeFile(other, '')
    for (const path of [transcript, other, join(base, 'none.jsonl')]) refreshTranscript(path)
    expect((await index.subagents(transcript, null)).answer?.files).toHaveLength(3)
  })
})
