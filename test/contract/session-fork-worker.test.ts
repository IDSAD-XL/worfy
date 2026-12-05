// The worker thread «Fork from here» copies a transcript in (worfy-polish ticket 180; ADR-0116, point 7): main's side of
// it (src/main/vendors/claude/fork.ts) over the real worker bundled as electron-vite bundles it, and over workers that
// die, hang or never start — such a fork is refused in words and leaves no half-made file. In the packaged app the
// worker and the Agent SDK lie in app.asar: the copy is made from such an archive too.
import { execFile } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { Worker } from 'node:worker_threads'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { forkTranscript } from '../../src/main/vendors/claude/fork'
import { FORK_REFUSALS } from '../../src/shared/ipc/sessions'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { bundleForkWorker, packAsar, SDK_FOLDER } from './fork-worker-bundle'

const bundle = vi.hoisted(() => ({ file: '' }))
vi.mock('../../src/main/vendors/claude/fork-worker?modulePath', () => ({
  get default() {
    return bundle.file
  },
}))

const SOURCE = 'f0000000-0000-4000-8000-0000000000f1'
const MADE = 'f0000000-0000-4000-8000-0000000000f2'
const FIRST = '10000000-0000-4000-8000-000000000001'
const SECOND = '10000000-0000-4000-8000-000000000002'
const RECORDS = [
  { type: 'user', uuid: FIRST, parentUuid: null, sessionId: SOURCE, timestamp: '2026-12-01T10:00:00.000Z', isSidechain: false, message: { role: 'user', content: 'the question' } },
  { type: 'assistant', uuid: SECOND, parentUuid: FIRST, sessionId: SOURCE, timestamp: '2026-12-01T10:00:01.000Z', isSidechain: false, message: { id: 'm', model: 'claude-opus-5', role: 'assistant', content: [{ type: 'text', text: 'the answer' }] } },
]

// The worker file the app loads is the one electron-vite builds. CI runs the tests with no build: that one is skipped,
// and says so, without an out/ as new as the sources.
const OUT = join(__dirname, '..', '..', 'out', 'main')
const SOURCES = join(__dirname, '..', '..', 'src', 'main', 'vendors', 'claude')
/** The built worker that the built chunk of fork.ts names; null without a build as new as the sources. */
function builtWorker(): string | null {
  if (!existsSync(OUT)) return null
  const chunk = readdirSync(OUT).filter((name) => /^fork-[\w-]+\.js$/.test(name) && !name.startsWith('fork-worker')).map((name) => join(OUT, name)).find((file) => readFileSync(file, 'utf8').includes('worfy fork'))
  if (chunk === undefined || statSync(chunk).mtimeMs < Math.max(...['fork.ts', 'fork-copy.ts', 'fork-worker.ts'].map((name) => statSync(join(SOURCES, name)).mtimeMs))) return null
  return join(OUT, /fork-worker-[\w-]+\.js/.exec(readFileSync(chunk, 'utf8'))?.[0] ?? 'no fork-worker')
}
const built = builtWorker()
if (built === null) console.warn('session-fork-worker.test.ts: the built worker is not tested — run `pnpm build` first')

let base: string
let inputs: string[]
let folder: string
let source: string
let n = 0

beforeAll(async () => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-fork-worker-')))
  bundle.file = join(base, 'fork-worker.mjs')
  inputs = await bundleForkWorker(bundle.file)
}, ms(30_000))
afterAll(() => {
  // Electron's fs shows an archive as a folder of another volume, which the removal refuses.
  process.noAsar = true
  removeTestTree(base)
  process.noAsar = false
})

beforeEach(() => {
  folder = join(base, `project-${(n += 1)}`)
  mkdirSync(folder)
  source = join(folder, `${SOURCE}.jsonl`)
  writeFileSync(source, RECORDS.map((each) => `${JSON.stringify(each)}\n`).join(''))
})

const text = (sessionId: string): string => readFileSync(join(folder, `${sessionId}.jsonl`), 'utf8')

/** A worker whose code is `body`: `parentPort` and `fs` are there, and `half(id)` starts a copy as the real one does. */
const worker = (body: string) => () => {
  const code = `const { parentPort, workerData } = require('node:worker_threads'); const fs = require('node:fs'); const path = require('node:path')
    const half = (id) => { fs.writeFileSync(path.join(path.dirname(workerData.path), id + '.jsonl'), '{"type":"us', { flag: 'wx' }); parentPort.postMessage({ writing: id }) }
    ${body}`
  return new Worker(code, { eval: true, workerData: { path: source, sessionId: SOURCE, messageUuid: SECOND } })
}
/** The fork was refused as one that stopped, and left the source alone, byte for byte. */
async function stopped(asked: Promise<string>): Promise<void> {
  const before = text(SOURCE)
  await expect(asked).rejects.toThrow(FORK_REFUSALS.stopped)
  expect(readdirSync(folder)).toEqual([`${SOURCE}.jsonl`])
  expect(text(SOURCE)).toBe(before)
}

describe('the worker a fork is made in', () => {
  it('loads no module of Electron', () => {
    expect(inputs.some((file) => file.endsWith('src/main/vendors/claude/fork-worker.ts'))).toBe(true)
    expect(inputs.filter((file) => /node_modules\/(?:.*\/)?electron\//.test(file))).toEqual([])
    expect(readFileSync(bundle.file, 'utf8')).not.toMatch(/from ?"electron"|require\("electron"\)/)
  })

  it('makes the copy and answers its id', async () => {
    const forked = await forkTranscript(source, SOURCE, SECOND)
    expect(readdirSync(folder).sort()).toEqual([`${SOURCE}.jsonl`, `${forked}.jsonl`].sort())
    expect(text(forked)).toContain('the answer')
  })

  it("a refusal is the worker's words, and it leaves nothing", async () => {
    await expect(forkTranscript(source, SOURCE, '10000000-0000-4000-8000-000000000009')).rejects.toThrow(FORK_REFUSALS.message)
    expect(readdirSync(folder)).toEqual([`${SOURCE}.jsonl`])
  })

  it('a transcript that is gone is refused as a message that is not there, and nothing is made', async () => {
    await expect(forkTranscript(join(folder, 'none.jsonl'), SOURCE, SECOND)).rejects.toThrow(FORK_REFUSALS.message)
    expect(readdirSync(folder)).toEqual([`${SOURCE}.jsonl`])
  })

  it.each([
    ['exits before it answers', 'process.exit(0)'],
    ['throws', 'throw new Error("boom")'],
    ['exits with the copy half made', `half('${MADE}'); process.exit(1)`],
    ['throws with the copy half made', `half('${MADE}'); throw new Error("boom")`],
  ])('a worker that %s is a refusal, and no half-made file stays', async (_name, body) => {
    await stopped(forkTranscript(source, SOURCE, SECOND, { start: worker(body) }))
  })

  it('a worker that hangs with the copy half made is stopped at the deadline, and its file is gone', async () => {
    let thread: Worker | undefined
    const start = () => (thread = worker(`half('${MADE}'); setInterval(() => undefined, 1000)`)())
    await stopped(forkTranscript(source, SOURCE, SECOND, { start, deadlineMs: ms(500) }))
    // A thread that ended has no id any more.
    expect(thread?.threadId).toBe(-1)
  })

  it('a worker that cannot start is a refusal', async () => {
    const own = bundle.file
    bundle.file = join(base, 'none.mjs')
    try {
      await stopped(forkTranscript(source, SOURCE, SECOND))
      const start = (): Worker => {
        throw new Error('no thread')
      }
      await stopped(forkTranscript(source, SOURCE, SECOND, { start }))
    } finally {
      bundle.file = own
    }
  })

  it('a worker that names the source, or a file elsewhere, has nothing removed', async () => {
    writeFileSync(join(base, 'kept.jsonl'), 'kept')
    for (const id of [SOURCE, '../kept']) await stopped(forkTranscript(source, SOURCE, SECOND, { start: worker(`parentPort.postMessage({ writing: '${id}' }); process.exit(1)`) }))
    expect(readFileSync(join(base, 'kept.jsonl'), 'utf8')).toBe('kept')
  })

  it('a worker that stops after its answer leaves the fork made', async () => {
    const answer = await forkTranscript(source, SOURCE, SECOND, { start: worker(`half('${MADE}'); parentPort.postMessage({ forked: '${MADE}' }); process.exit(1)`) })
    await new Promise((done) => setTimeout(done, 200))
    expect(answer).toBe(MADE)
    expect(readdirSync(folder)).toContain(`${MADE}.jsonl`)
  })

  it.skipIf(built === null)('the file electron-vite builds makes the copy', async () => {
    const start = (workerData: object) => new Worker(built ?? '', { workerData })
    expect(text(await forkTranscript(source, SOURCE, SECOND, { start }))).toContain('the answer')
  })

  it('works from app.asar, where the packaged app has the worker and the Agent SDK', async () => {
    const app = join(base, 'app')
    const archive = join(base, 'app.asar')
    await bundleForkWorker(join(app, 'out', 'main', 'fork-worker.mjs'), { bySdkName: true })
    // The files of the package the copy is loaded from: its modules, without the Claude Code binaries of other packages.
    const sdk = join(app, 'node_modules', '@anthropic-ai', 'claude-agent-sdk')
    mkdirSync(sdk, { recursive: true })
    for (const name of readdirSync(SDK_FOLDER).filter((each) => /\.mjs$|^package\.json$/.test(each))) cpSync(join(SDK_FOLDER, name), join(sdk, name))
    await packAsar(app, archive)
    removeTestTree(app)
    // In a process of its own, as Electron's fs keeps an archive it read open: the worker is started from the archive.
    const main = join(base, 'main.mjs')
    writeFileSync(
      main,
      `import { Worker } from 'node:worker_threads'
      const worker = new Worker(${JSON.stringify(join(archive, 'out', 'main', 'fork-worker.mjs'))}, { workerData: ${JSON.stringify({ path: source, sessionId: SOURCE, messageUuid: SECOND })} })
      worker.on('message', (reply) => console.log(JSON.stringify(reply)))
      worker.on('error', (error) => console.log(JSON.stringify({ error: String(error) })))`,
    )
    const { stdout } = await promisify(execFile)(process.execPath, [main], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
    const replies = stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line) as { writing?: string; forked?: string })
    const forked = replies.at(-1)?.forked ?? ''
    expect(replies).toEqual([{ writing: forked }, { forked }])
    expect(text(forked)).toContain('the answer')
  }, ms(30_000))
})
