// The transcript index on disk (worfy-polish ticket 193; src/main/usage/transcript-index/store.ts): a start with the
// saved index reads no byte of a file that did not change, reads on a file that only grew, and parses anew a file
// written anew, cut shorter or replaced; a saved file that cannot be trusted is set aside and built again. Every
// answer equals what the readers give from the start. The Claude home is only read.
import fs, { renameSync } from 'node:fs'
import { appendFile, copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, truncate, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readNewLines, type TailCursor } from '../../src/main/claude-home/tail'
import { MOVE_RETRIES } from '../../src/main/storage/move'
import { readOtherProjectsUsage } from '../../src/main/usage/other-projects'
import { indexKey } from '../../src/main/usage/transcript-index/index'
import { HORIZON_MS, INDEX_VERSION, KEEP_ASIDE_MS, SavedIndex, savedName } from '../../src/main/usage/transcript-index/store'
import { fileLines, readProjectTranscripts, TranscriptCache, type ProjectTranscriptsInput } from '../../src/main/work-track/transcripts'
import { TranscriptParse } from '../../src/shared/flight-recorder/from-transcript'
import { removeTestTree } from '../remove'
import { ledgerHome, LEDGER_ROOT, S1, S5 } from './limits-ledger-fixture'

/** The files whose removal fails, by path: permissions alone would not hold on Windows or for root. */
const held = vi.hoisted(() => new Set<string>())
/** Another program holds every file the index removes, on Windows. */
const removal = vi.hoisted(() => ({ busy: false }))
vi.mock('../../src/main/storage/remove', async (original) => {
  const actual = await original<typeof import('../../src/main/storage/remove')>()
  const unlinkSync = (path: string): never => {
    throw Object.assign(new Error(`EBUSY: resource busy or locked, unlink '${path}'`), { code: 'EBUSY' })
  }
  return {
    ...actual,
    removeFile: (path: string, options?: Parameters<typeof actual.removeFile>[1]) => {
      if (removal.busy) return actual.removeFile(path, { ...options, platform: 'win32', fs: { ...fs, unlinkSync } as never })
      if (held.has(path)) throw Object.assign(new Error(`EACCES: permission denied, unlink '${path}'`), { code: 'EACCES' })
      actual.removeFile(path, options)
    },
  }
})
/** How many moves in a row are refused, as Windows refuses a file another program holds. */
const busy = vi.hoisted(() => ({ refusals: 0 }))
vi.mock('../../src/main/storage/move', async (original) => {
  const actual = await original<typeof import('../../src/main/storage/move')>()
  const rename = (from: string, to: string): void => {
    if (busy.refusals-- > 0) throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}'`), { code: 'EPERM' })
    renameSync(from, to)
  }
  return {
    ...actual,
    moveWhenFree: (from: string, to: string, options?: Parameters<typeof actual.moveWhenFree>[2]) => actual.moveWhenFree(from, to, busy.refusals > 0 ? { ...options, platform: 'win32', rename } : options),
  }
})
beforeEach(() => {
  held.clear()
  removal.busy = false
  busy.refusals = 0
})

const midnight = (month: number, day: number): string => new Date(2026, month - 1, day).toISOString()
const NOW = '2026-03-06T12:00:00.000Z'
const INPUT: ProjectTranscriptsInput = { root: LEDGER_ROOT, period: { kind: 'week', start: midnight(3, 2) }, now: NOW, canvas: [{ id: S5, title: 'Side quest', hidden: false }] }
const OTHERS = { root: '/work/other/place', since: '2026-03-01T00:00:00.000Z' }
const WRITTEN = new Date('2026-03-05T18:00:00.000Z')

let base: string
beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-index-store-')))
})
afterAll(() => {
  removeTestTree(base)
})

const S1_FILE = (claude: string) => join(claude, 'projects', '-work-acme-shop', `${S1}.jsonl`)

/** A saved index over `claude`, its reads counted: the file, where each read began, the bytes it read. */
function saved(claude: string, folder: string, warnings: string[] = []) {
  const reads: { file: string; from: number; bytes: number }[] = []
  const index = new SavedIndex({
    home: claude,
    folder,
    now: () => Date.parse(NOW),
    warn: (message) => warnings.push(message),
    tail: async (file: string, cursor: TailCursor | undefined, options: { maxBytes: number }) => {
      const chunk = await readNewLines(file, cursor, options)
      reads.push({ file, from: chunk.reset ? 0 : (cursor?.offset ?? 0), bytes: chunk.bytesRead })
      return chunk
    },
  })
  const ask = async () => ({
    transcripts: await readProjectTranscripts(INPUT, { env: { WORFY_CLAUDE_HOME: claude }, platform: 'linux', claude: (input, platform) => index.projectTranscripts(input, platform) }),
    others: (await index.otherProjects(OTHERS, 'linux')).usage,
  })
  return { index, reads, ask, of: (file: string) => reads.filter((read) => read.file === file) }
}

const fromTheStart = async (claude: string) => ({
  transcripts: await readProjectTranscripts(INPUT, { env: { WORFY_CLAUDE_HOME: claude }, cache: new TranscriptCache(), platform: 'linux', lines: fileLines }),
  others: await readOtherProjectsUsage(OTHERS, { env: { WORFY_CLAUDE_HOME: claude }, platform: 'linux', cache: new TranscriptCache(), lines: fileLines }),
})

/** Every file under a folder with its size and modification time. */
async function snapshot(folder: string): Promise<string[]> {
  const files = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
  return (await Promise.all(files.map(async (file) => `${file} ${(await stat(file)).size} ${(await stat(file)).mtimeMs}`))).sort()
}

let homes = 0
/** A Claude home of the ledger's fixture and an index saved over it by a first run of the app. */
async function savedOnce() {
  const name = `home-${++homes}`
  const claude = await ledgerHome(base, name)
  const folder = join(base, `${name}-index`)
  const first = saved(claude, folder)
  await first.ask()
  first.index.flush()
  first.index.close()
  return { claude, folder }
}

const line = (id: string) =>
  `${JSON.stringify({ type: 'assistant', sessionId: S1, cwd: LEDGER_ROOT, timestamp: '2026-03-05T17:59:00.000Z', message: { id, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'SECRET' }], usage: { input_tokens: 3, output_tokens: 4 } } })}\n`

describe('the transcript index on disk', () => {
  it('a start with it reads 0 bytes of the files that did not change, and answers as from the start', async () => {
    const { claude, folder } = await savedOnce()
    const before = await snapshot(claude)
    expect((await readdir(join(folder, 'files'))).length).toBeGreaterThan(4)
    const next = saved(claude, folder)
    const answer = await next.ask()
    expect(next.reads).toEqual([])
    expect(answer).toEqual(await fromTheStart(claude))
    expect(answer.transcripts.usage.length).toBeGreaterThan(3)
    // The Claude home is only read; what is saved holds no text of a transcript.
    expect(await snapshot(claude)).toEqual(before)
    for (const file of await readdir(join(folder, 'files'))) expect(await readFile(join(folder, 'files', file), 'utf8')).not.toContain('SECRET')
  })

  it('reads on a file that only grew: its new bytes and the byte before them', async () => {
    const { claude, folder } = await savedOnce()
    const appended = line('msg_grown')
    await appendFile(S1_FILE(claude), appended)
    await utimes(S1_FILE(claude), WRITTEN, WRITTEN)
    const next = saved(claude, folder)
    const answer = await next.ask()
    // Work track's parse and the other folders' pass each read the new bytes.
    expect(next.of(S1_FILE(claude)).map((read) => read.bytes)).toEqual([Buffer.byteLength(appended) + 1, Buffer.byteLength(appended) + 1])
    expect(next.reads.filter((read) => read.file !== S1_FILE(claude))).toEqual([])
    expect(answer).toEqual(await fromTheStart(claude))
  })

  it.each([
    [
      'written anew in place at the same size, with a later time',
      async (file: string) => {
        const text = await readFile(file, 'utf8')
        // One id changed at the same length: the size the same, the time later, the same file.
        const rewritten = text.replace(/"msg_([a-z0-9])/u, '"msg_Z')
        expect(Buffer.byteLength(rewritten)).toBe(Buffer.byteLength(text))
        await writeFile(file, rewritten)
        const later = new Date(WRITTEN.getTime() + 60_000)
        await utimes(file, later, later)
      },
    ],
    [
      'written anew with another start, and longer',
      async (file: string) => {
        const text = await readFile(file, 'utf8')
        await writeFile(file, text.replace(LEDGER_ROOT, `${LEDGER_ROOT}/sub`) + line('msg_after'))
        await utimes(file, WRITTEN, WRITTEN)
      },
    ],
    [
      'replaced by another file of the same size and time (another dev:ino)',
      async (file: string) => {
        const info = await stat(file)
        await copyFile(file, `${file}.new`)
        await rename(`${file}.new`, file)
        await utimes(file, info.mtime, info.mtime)
      },
    ],
    [
      'cut shorter',
      async (file: string) => {
        const text = await readFile(file, 'utf8')
        const kept = text.split('\n').slice(0, 2).join('\n') + '\n'
        await truncate(file, Buffer.byteLength(kept))
        await utimes(file, WRITTEN, WRITTEN)
      },
    ],
  ])('parses from its start a file %s', async (_name, change) => {
    const { claude, folder } = await savedOnce()
    await change(S1_FILE(claude))
    const next = saved(claude, folder)
    const answer = await next.ask()
    const reads = next.of(S1_FILE(claude))
    expect(reads.length).toBeGreaterThan(0)
    expect(reads.every((read) => read.from === 0)).toBe(true)
    expect(next.reads.filter((read) => read.file !== S1_FILE(claude))).toEqual([])
    expect(answer).toEqual(await fromTheStart(claude))
  })

  it('sets aside a saved file that does not parse or is of another version, and builds it again', async () => {
    const { claude, folder } = await savedOnce()
    const files = join(folder, 'files')
    const all = await readdir(files)
    const broken = join(files, savedName(S1_FILE(claude), process.platform))
    expect(all).toContain(savedName(S1_FILE(claude), process.platform))
    await writeFile(broken, '{"version": 1, "dir": ')
    const other = join(files, all.find((file) => file !== savedName(S1_FILE(claude), process.platform))!)
    const older = JSON.parse(await readFile(other, 'utf8')) as { version: number; dir: string; name: string }
    await writeFile(other, JSON.stringify({ ...older, version: INDEX_VERSION - 1 }))
    const warnings: string[] = []
    const next = saved(claude, folder, warnings)
    const answer = await next.ask()
    expect(answer).toEqual(await fromTheStart(claude))
    expect(warnings).toHaveLength(2)
    expect(await readdir(join(folder, 'set-aside'))).toHaveLength(2)
    // Only the two set aside are read again, each from its start.
    expect(new Set(next.reads.map((read) => read.file))).toEqual(new Set([S1_FILE(claude), join(older.dir, older.name)]))
    expect(next.reads.every((read) => read.from === 0)).toBe(true)
    next.index.flush()
    expect((await readdir(files)).sort()).toEqual([...all].sort())
    const rebuilt = JSON.parse(await readFile(broken, 'utf8')) as { version: number }
    expect(rebuilt.version).toBe(INDEX_VERSION)
  })

  // audit-2026-12-21 ticket 08: a spread of the saved lines into `push` overflowed the stack from about 150,000 of them.
  it.each([
    ['a Session', 'session', (claude: string) => S1_FILE(claude)],
    ['a Subagent', 'agent', (claude: string) => join(claude, 'projects', '-work-acme-shop', S1, 'subagents', 'agent-u1.jsonl')],
  ])('loads the saved parse of %s with 200,000 lines, and reads its transcript no more', async (_name, kind, fileOf) => {
    const { claude, folder } = await savedOnce()
    const path = join(folder, 'files', savedName(fileOf(claude), process.platform))
    const kept = JSON.parse(await readFile(path, 'utf8')) as { parses: { kind: string; value: { lines: string[] } }[] }
    const { lines } = kept.parses.find((parse) => parse.kind === kind)!.value
    // Lines no fact and no response is made of: the answer stays the one from the transcript.
    while (lines.length < 200_000) lines.push('{"type":"progress"}')
    await writeFile(path, JSON.stringify(kept))
    const warnings: string[] = []
    const next = saved(claude, folder, warnings)
    const answer = await next.ask()
    expect(warnings).toEqual([])
    expect(next.reads).toEqual([])
    expect(answer).toEqual(await fromTheStart(claude))
  })

  it('sets aside a saved file whose load throws, builds it again and answers this question and the next', async () => {
    const { claude, folder } = await savedOnce()
    const files = join(folder, 'files')
    const all = (await readdir(files)).sort()
    const warnings: string[] = []
    const next = saved(claude, folder, warnings)
    // The first parse the load makes again throws, as one too large for the stack did.
    const append = vi.spyOn(TranscriptParse.prototype, 'append').mockImplementationOnce(() => {
      throw new RangeError('Maximum call stack size exceeded')
    })
    try {
      const answer = await next.ask()
      expect(answer).toEqual(await fromTheStart(claude))
      expect(await next.ask()).toEqual(answer)
    } finally {
      append.mockRestore()
    }
    expect(warnings).toEqual([expect.stringContaining('a parse in it does not load')])
    expect(await readdir(join(folder, 'set-aside'))).toHaveLength(1)
    // One transcript alone is read again, from its start; its saved file is built anew.
    expect(new Set(next.reads.map((read) => read.file)).size).toBe(1)
    expect(next.reads.every((read) => read.from === 0)).toBe(true)
    next.index.flush()
    expect((await readdir(files)).sort()).toEqual(all)
    const restarted = saved(claude, folder, warnings)
    expect(await restarted.ask()).toEqual(await fromTheStart(claude))
    expect(restarted.reads).toEqual([])
    expect(warnings).toHaveLength(1)
  })

  // worfy-polish ticket 268: the load is kept once for the whole run, so a removal that threw failed every question.
  it.each([
    ['is gone', (file: string) => rm(file)],
    ['is out of the horizon', (file: string) => utimes(file, new Date(Date.parse(NOW) - HORIZON_MS - 60_000), new Date(Date.parse(NOW) - HORIZON_MS - 60_000))],
  ])('reads the other saved files when that of a transcript that %s cannot be removed, and tries again at the next start', async (_name, retire) => {
    const { claude, folder } = await savedOnce()
    const stale = join(folder, 'files', savedName(S1_FILE(claude), process.platform))
    await retire(S1_FILE(claude))
    const expected = await fromTheStart(claude)
    held.add(stale)
    // Two starts with the file held: it stays, and neither takes it for a transcript's state.
    for (let start = 0; start < 2; start++) {
      const warnings: string[] = []
      const next = saved(claude, folder, warnings)
      const answer = await next.ask()
      expect(answer).toEqual(expected)
      expect(await next.ask()).toEqual(answer)
      expect(next.index.index.sessions.entry(join(claude, 'projects', '-work-acme-shop'), `${S1}.jsonl`)).toBeUndefined()
      // The other files were loaded: none of their transcripts is read.
      expect(next.reads).toEqual([])
      expect(warnings).toEqual([expect.stringMatching(/was not removed, the next start tries again: .*EACCES/u)])
      expect(await readdir(join(folder, 'files'))).toContain(basename(stale))
      next.index.close()
    }
    held.clear()
    const warnings: string[] = []
    expect(await saved(claude, folder, warnings).ask()).toEqual(expected)
    expect(warnings).toEqual([])
    expect(await readdir(join(folder, 'files'))).not.toContain(basename(stale))
  })

  it('reads the other saved files when a broken one can be neither set aside nor removed, and builds it again', async () => {
    const { claude, folder } = await savedOnce()
    const broken = join(folder, 'files', savedName(S1_FILE(claude), process.platform))
    await writeFile(broken, '{"version": 1, "dir": ')
    // A file in the place of the folder: nothing can be set aside.
    await writeFile(join(folder, 'set-aside'), '')
    held.add(broken)
    const warnings: string[] = []
    const next = saved(claude, folder, warnings)
    expect(await next.ask()).toEqual(await fromTheStart(claude))
    expect(warnings).toEqual([expect.stringContaining('was not removed')])
    expect(new Set(next.reads.map((read) => read.file))).toEqual(new Set([S1_FILE(claude)]))
    expect(next.reads.every((read) => read.from === 0)).toBe(true)
    // The new state is written over the one that stayed.
    next.index.flush()
    next.index.close()
    const restarted = saved(claude, folder, warnings)
    expect(await restarted.ask()).toEqual(await fromTheStart(claude))
    expect(restarted.reads).toEqual([])
    expect(warnings).toHaveLength(1)
  })

  // Review of #2482: an index of an older version, set aside whole, is not kept forever.
  it('removes at a start what was set aside, and temporary files left behind, once older than KEEP_ASIDE_MS', async () => {
    const claude = await ledgerHome(base, 'claude-old-aside')
    const folder = join(base, 'index-old-aside')
    const aside = join(folder, 'set-aside')
    const files = join(folder, 'files')
    await mkdir(aside, { recursive: true })
    await mkdir(files, { recursive: true })
    const old = new Date(Date.parse(NOW) - KEEP_ASIDE_MS - 60_000)
    const recent = new Date(Date.parse(NOW) - KEEP_ASIDE_MS + 60_000)
    for (const [file, at] of [
      [join(aside, 'a.2026-02-01T00-00-00-000Z.json'), old],
      [join(aside, 'b.2026-03-04T00-00-00-000Z.json'), recent],
      [join(files, 'c.json.123.tmp'), old],
      [join(files, 'd.json.456.tmp'), recent],
    ] as const) {
      await writeFile(file, '{}')
      await utimes(file, at, at)
    }
    const { ask } = saved(claude, folder)
    expect(await ask()).toEqual(await fromTheStart(claude))
    expect((await readdir(aside)).sort()).toEqual(['b.2026-03-04T00-00-00-000Z.json'])
    expect((await readdir(files)).filter((name) => name.endsWith('.tmp'))).toEqual(['d.json.456.tmp'])
  })

  it('keeps a file id as the tail reads it, a string of 64-bit numbers, and trusts a file only by it', async () => {
    const { claude, folder } = await savedOnce()
    const file = join(folder, 'files', savedName(S1_FILE(claude), process.platform))
    const kept = JSON.parse(await readFile(file, 'utf8')) as { parses: { cursor?: { fileId: string | null } }[] }
    const info = await stat(S1_FILE(claude), { bigint: true })
    expect(kept.parses.map((parse) => parse.cursor?.fileId)).toEqual(kept.parses.map(() => `${info.dev}:${info.ino}`))
    // Another id past 2^53, as NTFS has: written and read back as it is, it is not this file's.
    const far = '18446744073709551615:9007199254740993'
    await writeFile(file, JSON.stringify({ ...kept, parses: kept.parses.map((parse) => ({ ...parse, cursor: { ...parse.cursor, fileId: far } })) }))
    expect(JSON.parse(await readFile(file, 'utf8')).parses[0].cursor.fileId).toBe(far)
    const next = saved(claude, folder)
    expect(await next.ask()).toEqual(await fromTheStart(claude))
    expect(next.of(S1_FILE(claude)).every((read) => read.from === 0)).toBe(true)
    expect(next.of(S1_FILE(claude)).length).toBeGreaterThan(0)
  })

  // worfy-polish ticket 281: the first file that failed ended the save, and the rest were no longer known as unsaved.
  it.each([0, 1, 2])('a saved file that cannot be written (number %i of three) stays unsaved, and the others are saved; the next flush writes it', async (failing) => {
    const { claude, folder } = await savedOnce()
    const files = join(folder, 'files')
    const warnings: string[] = []
    const next = saved(claude, folder, warnings)
    await next.ask()
    const project = join(claude, 'projects', '-work-acme-shop')
    const grown = [S1_FILE(claude), join(project, S1, 'subagents', 'agent-u1.jsonl'), join(`${project}--claude-worktrees-05`, `${S5}.jsonl`)]
    const targets = grown.map((file) => join(files, savedName(file, process.platform)))
    const grow = async (id: string): Promise<void> => {
      for (const file of grown) {
        await appendFile(file, line(id))
        await utimes(file, WRITTEN, WRITTEN)
      }
      await next.ask()
    }
    // A folder in the place of the saved file: no file is renamed over it, on any system.
    const target = targets[failing]!
    await rm(target)
    await mkdir(join(target, 'in the way'), { recursive: true })
    const texts = async (): Promise<string[]> => Promise.all(targets.filter((each) => each !== target).map((each) => readFile(each, 'utf8')))
    const before = await texts()
    await grow('msg_one')
    next.index.flush()
    const after = await texts()
    for (const [index, text] of after.entries()) expect(text).not.toBe(before[index])
    expect(warnings).toEqual([expect.stringMatching(new RegExp(`not saved, the next save tries again: ${basename(grown[failing]!)}: `, 'u'))])
    expect((await readdir(files)).filter((name) => name.endsWith('.tmp'))).toEqual([])
    // Again and again, with changes and without: no second line, and the others are saved still.
    next.index.flush()
    await grow('msg_two')
    next.index.flush()
    for (const [index, text] of (await texts()).entries()) expect(text).not.toBe(after[index])
    expect(warnings).toHaveLength(1)

    // Nothing changed since: the file is written because it was still unsaved.
    removeTestTree(target)
    next.index.flush()
    next.index.close()
    expect(warnings).toHaveLength(1)
    const restarted = saved(claude, folder)
    expect(await restarted.ask()).toEqual(await fromTheStart(claude))
    expect(restarted.reads).toEqual([])
  })

  it('files that cannot be saved are one line in the log, and a file that fails anew after it was saved is another', async () => {
    const name = `home-${++homes}`
    const claude = await ledgerHome(base, name)
    const folder = join(base, `${name}-index`)
    const warnings: string[] = []
    const first = saved(claude, folder, warnings)
    await first.ask()
    // A file in the place of the folder of the index: none of its files can be written.
    await writeFile(folder, '')
    first.index.flush()
    first.index.flush()
    expect(warnings).toEqual([expect.stringMatching(/^worfy: \d+ files of the transcript index were not saved, the next save tries again: /u)])
    await rm(folder)
    first.index.flush()
    expect((await readdir(join(folder, 'files'))).length).toBeGreaterThan(4)
    expect(warnings).toHaveLength(1)

    const target = join(folder, 'files', savedName(S1_FILE(claude), process.platform))
    await rm(target)
    // Saved, it is not written again until it changes.
    first.index.flush()
    expect(await readdir(join(folder, 'files'))).not.toContain(basename(target))
    await mkdir(join(target, 'in the way'), { recursive: true })
    await appendFile(S1_FILE(claude), line('msg_grown'))
    await utimes(S1_FILE(claude), WRITTEN, WRITTEN)
    await first.ask()
    first.index.flush()
    first.index.close()
    expect(warnings).toHaveLength(2)
    expect(warnings[1]).toContain(`${S1}.jsonl`)
  })

  // worfy-polish ticket 611.
  describe('files another program holds on Windows', () => {
    const pauses = () => vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out')

    it('are saved by the same save once they are free, which waits for all of them no longer than for one', async () => {
      const name = `home-${++homes}`
      const claude = await ledgerHome(base, name)
      const folder = join(base, `${name}-index`)
      const warnings: string[] = []
      const first = saved(claude, folder, warnings)
      await first.ask()
      const wait = pauses()
      try {
        // The first two files fail all their tries, the third is free at its third.
        busy.refusals = 2 * (MOVE_RETRIES + 1) + 2
        first.index.flush()
        expect(wait).toHaveBeenCalledTimes(MOVE_RETRIES)
        expect(warnings).toEqual([expect.stringMatching(/^worfy: 2 files of the transcript index were not saved/u)])
        const all = (await readdir(join(folder, 'files'))).length
        first.index.flush()
        expect((await readdir(join(folder, 'files'))).length).toBe(all + 2)
        // The next save has its own wait.
        busy.refusals = 1
        await appendFile(S1_FILE(claude), line('msg_grown'))
        await utimes(S1_FILE(claude), WRITTEN, WRITTEN)
        await first.ask()
        first.index.flush()
        expect(wait).toHaveBeenCalledTimes(MOVE_RETRIES + 1)
        expect(warnings).toHaveLength(1)
      } finally {
        wait.mockRestore()
        first.index.close()
      }
    })

    it('hold a save and a load no longer than one file does, also when the files to remove are held', async () => {
      const { claude, folder } = await savedOnce()
      const broken = savedName(S1_FILE(claude), process.platform)
      await writeFile(join(folder, 'files', broken), '{"version": 1, "dir": ')
      const next = saved(claude, folder)
      const wait = pauses()
      try {
        busy.refusals = MOVE_RETRIES + 1
        removal.busy = true
        await next.ask()
        expect(wait).toHaveBeenCalledTimes(MOVE_RETRIES)
        await appendFile(S1_FILE(claude), line('msg_grown'))
        await utimes(S1_FILE(claude), WRITTEN, WRITTEN)
        await next.ask()
        busy.refusals = MOVE_RETRIES + 1
        next.index.flush()
        expect(wait).toHaveBeenCalledTimes(2 * MOVE_RETRIES)
      } finally {
        wait.mockRestore()
        next.index.close()
      }
    })

    it('are set aside, not removed, when they do not parse', async () => {
      const { claude, folder } = await savedOnce()
      const broken = savedName(S1_FILE(claude), process.platform)
      await writeFile(join(folder, 'files', broken), '{"version": 1, "dir": ')
      const next = saved(claude, folder)
      const wait = pauses()
      try {
        busy.refusals = 2
        await next.ask()
        expect(wait).toHaveBeenCalledTimes(2)
      } finally {
        wait.mockRestore()
        next.index.close()
      }
      expect(await readdir(join(folder, 'set-aside'))).toEqual([expect.stringContaining(basename(broken, '.json'))])
    })
  })

  it('the saved file of a transcript out of the horizon that cannot be removed does not stop the save of the others', async () => {
    const { claude, folder } = await savedOnce()
    const files = join(folder, 'files')
    const warnings: string[] = []
    const next = new SavedIndex({ home: claude, folder, now: () => Date.parse(NOW) + HORIZON_MS, warn: (message) => warnings.push(message) })
    // Every transcript is out of the horizon by now: nothing is loaded, all is read again, and every saved file goes.
    const names = await readdir(files)
    const stale = join(files, savedName(S1_FILE(claude), process.platform))
    held.add(stale)
    await next.otherProjects({ root: LEDGER_ROOT, since: '2026-01-01T00:00:00.000Z' }, 'linux')
    for (const name of names) await writeFile(join(files, name), '{}')
    next.flush()
    const left = await readdir(files)
    expect(left).toContain(basename(stale))
    expect(left.length).toBeLessThan(names.length / 2)
    expect(warnings.filter((text) => text.includes('not saved'))).toHaveLength(1)
    held.clear()
    next.flush()
    next.close()
    expect(await readdir(files)).toEqual(left.filter((name) => name !== basename(stale)))
  })

  it('saves no parse of a file last written before HORIZON_MS', async () => {
    const claude = await ledgerHome(base, 'home-old')
    const folder = join(base, 'home-old-index')
    const index = new SavedIndex({ home: claude, folder, now: () => Date.parse(NOW) + HORIZON_MS })
    await index.otherProjects({ root: LEDGER_ROOT, since: '2026-01-01T00:00:00.000Z' }, 'linux')
    index.flush()
    expect(await readdir(join(folder, 'files'))).toEqual([])
  })
})

describe('the keys of the transcript index', () => {
  it('are one for a path written with either separator and any case on Windows, and keep case elsewhere', () => {
    const windows = 'C:\\Users\\someone\\.claude\\projects\\C--work-shop\\aaaa0001.jsonl'
    const sameOnWindows = 'c:/users/SOMEONE/.claude/projects/c--work-shop/AAAA0001.jsonl'
    expect(indexKey(sameOnWindows, 'win32')).toBe(indexKey(windows, 'win32'))
    expect(savedName(sameOnWindows, 'win32')).toBe(savedName(windows, 'win32'))
    expect(indexKey('/home/someone/.claude/projects/a/B.jsonl', 'linux')).not.toBe(indexKey('/home/someone/.claude/projects/a/b.jsonl', 'linux'))
    // Unicode as the folder names are compared: NFC.
    expect(indexKey('/p/Cafe\u0301/x.jsonl', 'darwin')).toBe(indexKey('/p/Caf\u00e9/x.jsonl', 'darwin'))
  })
})
