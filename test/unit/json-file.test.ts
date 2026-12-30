import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { readAgain, readJsonFile, setAsidesOf, writeJsonFile } from '../../src/main/storage/json-file'
import { MOVE_RETRIES, MOVE_RETRY_MS, moveWhenFree } from '../../src/main/storage/move'
import { removeTestTree } from '../remove'

// node:fs as it is, except that writeFileSync is a spy: one test makes a write stop halfway.
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return { ...actual, writeFileSync: vi.fn(actual.writeFileSync) }
})

// The real move, wrapped so a test can give it the platform and the renames of Windows.
vi.mock('../../src/main/storage/move', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/storage/move')>()
  return { ...real, moveWhenFree: vi.fn(real.moveWhenFree) }
})

const schema = z.object({ name: z.string(), count: z.number().int() })

let dir: string
let file: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worfy-json-file-'))
  file = join(dir, 'state.json')
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  removeTestTree(dir)
})

const now = () => new Date('2026-10-05T07:08:09.010Z')
const ASIDE = 'state.json.unreadable-2026-10-05T07-08-09-010Z'

describe('readJsonFile', () => {
  it('sets an unparsable file aside as <name>.unreadable-<time> and reports nothing saved', () => {
    writeFileSync(file, '{ "name": "half-written')
    expect(readJsonFile(file, schema, { now })).toBeUndefined()
    expect(existsSync(file)).toBe(false)
    expect(readFileSync(join(dir, ASIDE), 'utf8')).toBe('{ "name": "half-written')
  })

  it('logs the file and "not valid JSON", never what stands in it', () => {
    for (const text of ['swordfish', '{ "name": "swordfish', '{ "name": "a" swordfish, "count": 1 }', '']) {
      vi.mocked(console.warn).mockClear()
      writeFileSync(file, text)
      readJsonFile(file, schema, { now })
      const log = vi.mocked(console.warn).mock.calls.flat().join(' ')
      expect(log, text).toContain(file)
      expect(log, text).toMatch(/not valid JSON$/)
      expect(log, text).not.toContain('swordfish')
    }
  })

  it('sets aside a file that parses but does not match the schema', () => {
    writeFileSync(file, JSON.stringify({ name: 'x', count: 'many' }))
    expect(readJsonFile(file, schema, { now })).toBeUndefined()
    expect(readdirSync(dir)).toEqual([ASIDE])
  })

  it('never overwrites an earlier set-aside file with the same time', () => {
    writeFileSync(file, 'first')
    readJsonFile(file, schema, { now })
    writeFileSync(file, 'second')
    readJsonFile(file, schema, { now })
    expect(readdirSync(dir).sort()).toEqual([ASIDE, `${ASIDE}-1`])
    expect(readFileSync(join(dir, ASIDE), 'utf8')).toBe('first')
    expect(readFileSync(join(dir, `${ASIDE}-1`), 'utf8')).toBe('second')
  })

  it('returns undefined for a missing file and creates nothing', () => {
    expect(readJsonFile(file, schema)).toBeUndefined()
    expect(readdirSync(dir)).toEqual([])
  })

  it('throws on a read error other than a missing file, and neither sets the path aside nor touches it', () => {
    // A directory where the file should be: readFileSync fails with EISDIR.
    mkdirSync(join(file, 'child'), { recursive: true })
    expect(() => readJsonFile(file, schema, { now })).toThrow(/EISDIR/)
    expect(readdirSync(dir)).toEqual(['state.json'])
    expect(readdirSync(file)).toEqual(['child'])
  })

  // Root reads any file; on Windows chmod 0o000 only sets the read-only flag, and the file stays
  // readable, so there is no permission error to provoke. Lifted by no ticket: the premise does not
  // hold on Windows.
  it.skipIf(process.getuid?.() === 0 || process.platform === 'win32')('throws when the file cannot be read for lack of permission, and keeps it', () => {
    writeFileSync(file, JSON.stringify({ name: 'saved', count: 1 }))
    chmodSync(file, 0o000)
    try {
      expect(() => readJsonFile(file, schema, { now })).toThrow(/EACCES/)
    } finally {
      chmodSync(file, 0o644)
    }
    expect(readdirSync(dir)).toEqual(['state.json'])
    expect(readJsonFile(file, schema)).toStrictEqual({ name: 'saved', count: 1 })
  })

  it('returns the parsed value, without keys the schema does not declare', () => {
    writeFileSync(file, JSON.stringify({ name: 'x', count: 2, secret: 'kept-out' }))
    expect(readJsonFile(file, schema)).toStrictEqual({ name: 'x', count: 2 })
  })
})

describe('setAsidesOf', () => {
  it('names the files that were set aside, the last one first, whatever stands in their place by now; none for another file or a missing folder', () => {
    expect(setAsidesOf(file)).toEqual([])
    writeFileSync(file, 'first')
    readJsonFile(file, schema, { now })
    expect(setAsidesOf(file)).toEqual([ASIDE])
    writeFileSync(file, 'second')
    readJsonFile(file, schema, { now: () => new Date('2026-10-06T07:08:09.010Z') })
    writeJsonFile(file, schema, { name: 'x', count: 1 })
    expect(setAsidesOf(file)).toEqual(['state.json.unreadable-2026-10-06T07-08-09-010Z', ASIDE])
    expect(setAsidesOf(join(dir, 'other.json'))).toEqual([])
    expect(setAsidesOf(join(dir, 'gone', 'state.json'))).toEqual([])
  })
})

describe('readAgain (worfy-polish ticket 427)', () => {
  const refused = (code: string): Error => Object.assign(new Error(`${code}: resource busy or locked`), { code })
  /** A read that fails with `error` its first `times` times. */
  const failing = (error: Error, times: number) => {
    let left = times
    return vi.fn(() => {
      if (left-- > 0) throw error
      return 'saved'
    })
  }

  it.each(['EBUSY', 'EPERM', 'EACCES', 'EMFILE'])('a file the system refuses with %s is read again, and a refusal that lasts throws', (code) => {
    for (const wait of [true, false]) {
      expect(readAgain(failing(refused(code), 1), { wait })).toBe('saved')
      const forGood = failing(refused(code), Infinity)
      expect(() => readAgain(forGood, { wait })).toThrow(code)
      expect(forGood).toHaveBeenCalledTimes(5)
    }
  })

  it('an error about what stands in the file, and a missing file, are not asked again', () => {
    for (const error of [new Error('settings.json was damaged'), refused('ENOENT')]) {
      const read = failing(error, 1)
      expect(() => readAgain(read)).toThrow(error)
      expect(read).toHaveBeenCalledTimes(1)
    }
  })
})

describe('writeJsonFile', () => {
  it('writes a value that reads back, creating the directory', () => {
    const nested = join(dir, 'a', 'b', 'state.json')
    writeJsonFile(nested, schema, { name: 'x', count: 1 })
    expect(readJsonFile(nested, schema)).toStrictEqual({ name: 'x', count: 1 })
  })

  it('writes only the keys the schema declares', () => {
    writeJsonFile(file, schema, { name: 'x', count: 1, secret: 'kept-out' } as z.input<typeof schema>)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toStrictEqual({ name: 'x', count: 1 })
  })

  it('indents the file by two spaces, and writes it on one line with `compact`', () => {
    writeJsonFile(file, schema, { name: 'x', count: 1 })
    expect(readFileSync(file, 'utf8')).toBe('{\n  "name": "x",\n  "count": 1\n}\n')
    writeJsonFile(file, schema, { name: 'x', count: 1 }, { compact: true })
    expect(readFileSync(file, 'utf8')).toBe('{"name":"x","count":1}\n')
    expect(readJsonFile(file, schema)).toStrictEqual({ name: 'x', count: 1 })
  })

  it('refuses a value outside the schema and leaves the existing file as it was', () => {
    writeJsonFile(file, schema, { name: 'x', count: 1 })
    const before = readFileSync(file, 'utf8')
    expect(() => writeJsonFile(file, schema, { name: 'x', count: 1.5 })).toThrow(/state\.json/)
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(readdirSync(dir)).toEqual(['state.json'])
  })

  it('replaces the file through a temporary file and a rename, leaving no temporary file behind', () => {
    writeJsonFile(file, schema, { name: 'x', count: 1 })
    writeJsonFile(file, schema, { name: 'y', count: 2 })
    expect(readdirSync(dir)).toEqual(['state.json'])
    expect(readJsonFile(file, schema)).toStrictEqual({ name: 'y', count: 2 })
  })

  it('leaves the old file whole when a write stops halfway', async () => {
    const fs = await import('node:fs')
    const actual = await vi.importActual<typeof import('node:fs')>('node:fs')
    writeJsonFile(file, schema, { name: 'old', count: 1 })
    const before = readFileSync(file, 'utf8')
    // The next write puts half of its text wherever it was asked to, then fails (a full disk).
    vi.mocked(fs.writeFileSync).mockImplementationOnce((path, data) => {
      const text = String(data)
      actual.writeFileSync(path, text.slice(0, text.length >> 1))
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
    })
    expect(() => writeJsonFile(file, schema, { name: 'a much longer new value', count: 2 })).toThrow(/ENOSPC/)
    expect(vi.mocked(fs.writeFileSync).mock.calls.at(-1)?.[0]).not.toBe(file)
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(readdirSync(dir)).toEqual(['state.json'])
  })

  it('removes the temporary file when the final rename fails', () => {
    // A non-empty directory where the file should go: the temporary file is written, then the
    // rename over the directory fails.
    const blocked = join(dir, 'blocked.json')
    mkdirSync(join(blocked, 'child'), { recursive: true })
    expect(() => writeJsonFile(blocked, schema, { name: 'new', count: 1 })).toThrow()
    expect(readdirSync(dir)).toEqual(['blocked.json'])
    expect(readdirSync(blocked)).toEqual(['child'])
  })
})

describe('a state file another program holds open, on Windows', () => {
  /** The next rename is one of Windows, and meets a busy file `times` times; answers the pauses. */
  function busy(times: number): number[] {
    const waits: number[] = []
    let left = times
    const rename = (from: string, to: string): void => {
      if (left-- > 0) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' })
      renameSync(from, to)
    }
    const real = vi.mocked(moveWhenFree).getMockImplementation()!
    vi.mocked(moveWhenFree).mockImplementationOnce((from, to) => real(from, to, { platform: 'win32', rename, wait: (ms) => void waits.push(ms) }))
    return waits
  }

  it('the write waits until it is free', () => {
    writeJsonFile(file, schema, { name: 'old', count: 1 })
    const waits = busy(2)
    writeJsonFile(file, schema, { name: 'new', count: 2 })
    expect(waits).toEqual([MOVE_RETRY_MS, MOVE_RETRY_MS])
    expect(readJsonFile(file, schema)).toEqual({ name: 'new', count: 2 })
  })

  it('held for longer it fails the write after a bounded wait, stays as it was, and no temporary file is left', () => {
    writeJsonFile(file, schema, { name: 'old', count: 1 })
    const waits = busy(Infinity)
    expect(() => writeJsonFile(file, schema, { name: 'new', count: 2 })).toThrow(/EPERM/)
    expect(waits).toHaveLength(MOVE_RETRIES)
    expect(readdirSync(dir)).toEqual(['state.json'])
    expect(readJsonFile(file, schema)).toEqual({ name: 'old', count: 1 })
  })

  it('an unreadable one is set aside once it is free', () => {
    writeFileSync(file, 'not JSON')
    const waits = busy(1)
    expect(readJsonFile(file, schema)).toBeUndefined()
    expect(waits).toEqual([MOVE_RETRY_MS])
    expect(existsSync(file)).toBe(false)
    expect(setAsidesOf(file)).toHaveLength(1)
  })
})
