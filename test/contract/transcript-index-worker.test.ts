// The worker thread of the transcript index (worfy-polish ticket 193; src/main/usage/transcript-index/worker.ts),
// bundled here as electron-vite bundles it for the app (one file of its own) and run in a real worker thread of plain
// Node: it loads nothing of Electron, and its answers, cloned across the thread, are those of the readers reading every
// file from its start. The app's own wiring (`?modulePath`) is checked by `pnpm build`.
import { mkdir, mkdtemp, readdir, realpath, stat, utimes } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readOtherProjectsUsage } from '../../src/main/usage/other-projects'
import { inThread, WorkerIndex, withFallback } from '../../src/main/usage/transcript-index/client'
import { TranscriptIndex } from '../../src/main/usage/transcript-index/index'
import { fileLines, readProjectTranscripts, TranscriptCache, type ProjectTranscriptsInput } from '../../src/main/work-track/transcripts'
import { removeTestTree } from '../remove'
import { ledgerHome, LEDGER_ROOT, S5 } from './limits-ledger-fixture'

/** What this test uses of esbuild's API. */
interface Esbuild {
  build(options: { entryPoints: string[]; bundle: true; platform: 'node'; format: 'cjs'; outfile: string; metafile: true; logLevel: 'silent' }): Promise<{ metafile: { inputs: Record<string, unknown> } }>
}
/** esbuild, as vite (a dev dependency) has it: the bundler electron-vite's own builds run on. */
const esbuild = createRequire(createRequire(import.meta.url).resolve('vite/package.json'))('esbuild') as Esbuild

const WORKER = join(__dirname, '..', '..', 'src', 'main', 'usage', 'transcript-index', 'worker.ts')
const midnight = (month: number, day: number): string => new Date(2026, month - 1, day).toISOString()
const INPUT: ProjectTranscriptsInput = { root: LEDGER_ROOT, period: { kind: 'week', start: midnight(3, 2) }, now: '2026-03-06T12:00:00.000Z', canvas: [{ id: S5, title: 'Side quest', hidden: false }] }

let base: string
let bundle: string
let inputs: string[]
let claude: string
beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-index-worker-')))
  bundle = join(base, 'worker.cjs')
  const built = await esbuild.build({ entryPoints: [WORKER], bundle: true, platform: 'node', format: 'cjs', outfile: bundle, metafile: true, logLevel: 'silent' })
  inputs = Object.keys(built.metafile.inputs)
  claude = await ledgerHome(base, 'claude')
})
afterAll(() => {
  removeTestTree(base)
})

/** Every file under a folder with its size and modification time: what a read must leave as it was. */
async function snapshot(folder: string): Promise<string[]> {
  const files = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
  return (await Promise.all(files.map(async (file) => `${file} ${(await stat(file)).size} ${(await stat(file)).mtimeMs}`))).sort()
}

let folders = 0
/** A worker of the bundle over `home`, its index on disk in a folder of its own (`folder`). */
const start = (home = claude, folder = join(base, `index-${++folders}`)) => () => new Worker(bundle, { workerData: { home, folder } })

describe('the worker thread of the transcript index', () => {
  it('loads no module of Electron: what it bundles is its own code, the shared modules and Node', () => {
    expect(inputs.some((input) => input.endsWith('src/main/usage/transcript-index/worker.ts'))).toBe(true)
    expect(inputs.filter((input) => /(^|\/)node_modules\/(electron|chokidar)\//u.test(input) || /(^|\/)src\/(renderer|preload)\//u.test(input))).toEqual([])
    // No import of a module Node does not have is left for the thread to load.
    expect(inputs.filter((input) => input.includes('node_modules') && !input.includes('node_modules/zod/'))).toEqual([])
  })

  it('answers in a thread of plain Node what the readers give from the start', async () => {
    const index = new WorkerIndex(start())
    try {
      const expected = await readProjectTranscripts(INPUT, { env: { WORFY_CLAUDE_HOME: claude }, cache: new TranscriptCache(), platform: 'linux', lines: fileLines })
      const read = await readProjectTranscripts(INPUT, { env: { WORFY_CLAUDE_HOME: claude }, platform: 'linux', claude: (input, platform) => index.projectTranscripts(input, platform) })
      expect(read).toEqual(expected)
      expect(read.usage.length).toBeGreaterThan(3)
      const since = '2026-03-01T00:00:00.000Z'
      const others = await index.otherProjects({ root: LEDGER_ROOT, since, exclude: [] }, 'linux')
      expect(others).toEqual({ usage: await readOtherProjectsUsage({ root: LEDGER_ROOT, since }, { env: { WORFY_CLAUDE_HOME: claude }, platform: 'linux', cache: new TranscriptCache(), lines: fileLines }), unreadable: 0 })
      // The fixture is older than what the index keeps on disk (HORIZON_MS): nothing to save, and the answer comes.
      expect(index.flushSync(5_000)).toBe(true)
    } finally {
      await index.close()
    }
  })

  it('saves its index on the app\'s quit, in its own folder, the Claude home only read', async () => {
    // The fixture written today: within what the index keeps on disk.
    const home = await ledgerHome(base, 'claude-today')
    const today = new Date()
    for (const entry of await readdir(home, { recursive: true, withFileTypes: true })) if (entry.isFile()) await utimes(join(entry.parentPath, entry.name), today, today)
    const before = await snapshot(home)
    const folder = join(base, 'index-saved')
    const index = new WorkerIndex(start(home, folder))
    try {
      const input: ProjectTranscriptsInput = { ...INPUT, period: { kind: 'week', start: new Date(today.getTime() - 3 * 24 * 60 * 60_000).toISOString() }, now: today.toISOString() }
      await index.projectTranscripts(input, 'linux')
      await index.otherProjects({ root: LEDGER_ROOT, since: input.period.start }, 'linux')
      expect(index.flushSync(5_000)).toBe(true)
      expect((await readdir(join(folder, 'files'))).length).toBeGreaterThan(3)
      expect(await snapshot(home)).toEqual(before)
    } finally {
      await index.close()
    }
  })

  it('passes a reader\'s error back with its code', async () => {
    const home = await ledgerHome(base, 'claude-folder')
    await mkdir(join(home, 'projects', '-work-acme-shop', 'ffff0007-0000-4000-8000-000000000007.jsonl'))
    const index = new WorkerIndex(start(home))
    try {
      await expect(index.projectTranscripts(INPUT, 'linux')).rejects.toMatchObject({ code: 'EISDIR' })
    } finally {
      await index.close()
    }
  })

  it('that cannot start leaves the index to this thread, said once', async () => {
    const warnings: string[] = []
    let locals = 0
    const port = withFallback(
      new WorkerIndex(() => new Worker(join(base, 'no-such-worker.cjs'))),
      () => {
        locals++
        return inThread(new TranscriptIndex({ home: claude }))
      },
      (message) => warnings.push(message),
    )
    const expected = await readProjectTranscripts(INPUT, { env: { WORFY_CLAUDE_HOME: claude }, cache: new TranscriptCache(), platform: 'linux', lines: fileLines })
    expect(await readProjectTranscripts(INPUT, { env: { WORFY_CLAUDE_HOME: claude }, platform: 'linux', claude: (input, platform) => port.projectTranscripts(input, platform) })).toEqual(expected)
    await port.otherProjects({ root: LEDGER_ROOT, since: '2026-03-01T00:00:00.000Z' }, 'linux')
    expect(locals).toBe(1)
    expect(warnings).toHaveLength(1)
  })
})
