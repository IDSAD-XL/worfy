// The worker thread of the transcript index (worfy-polish ticket 193; src/main/usage/transcript-index/worker.ts),
// bundled here as electron-vite bundles it for the app (one file of its own) and run in a real worker thread of plain
// Node: it loads nothing of Electron, and its answers, cloned across the thread, are those of the readers reading every
// file from its start. The app's own wiring (`?modulePath`) is checked by `pnpm build`.
import { mkdir, mkdtemp, realpath } from 'node:fs/promises'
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

/** esbuild, as vite (a dev dependency) has it: the bundler electron-vite's own builds run on. */
const esbuild = createRequire(createRequire(import.meta.url).resolve('vite/package.json'))('esbuild') as typeof import('esbuild')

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

const start = (home = claude) => () => new Worker(bundle, { workerData: { home } })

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
      // Saved at once on the app's quit: here there is nothing to save, and the answer comes.
      expect(index.flushSync(5_000)).toBe(true)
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
