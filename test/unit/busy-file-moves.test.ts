// A file of worfy's own state that another program holds for a moment, an antivirus on Windows above all (worfy-polish
// ticket 604): each write that ends with a move goes through moveWhenFree (src/main/storage/move.ts), which waits it out.
import { mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { HarnessClaudeCheck, type HarnessClaudeDeps } from '../../src/main/first-run/harness-claude'
import { writePrivate, writePrivateText } from '../../src/main/insights/outbox'
import { FileSecretStore } from '../../src/main/link/secrets'
import { moveWhenFree } from '../../src/main/storage/move'
import { restartFile, Restarts, type RestartsOptions } from '../../src/main/update/restart'
import { removeTestTree } from '../remove'

vi.mock('../../src/main/storage/move', async (original) => {
  const real = await original<typeof import('../../src/main/storage/move')>()
  return { ...real, moveWhenFree: vi.fn(real.moveWhenFree) }
})

const SOURCES = join(import.meta.dirname, '../../src/main')

/**
 * The files of src/main that move a file with `rename` of node themselves, how many times each names it, and why that is
 * right or who has yet to change it. A new one is red here: worfy's own JSON goes through writeJsonFile or moveWhenFree.
 */
const OWN_MOVES: Readonly<Record<string, readonly [times: number, why: string]>> = {
  'storage/move.ts': [1, 'moveWhenFree itself'],
  'storage/rotating-file.ts': [1, 'a log: a rotation that fails is tried at the next line'],
  'layout/store.ts': [1, 'the first try of a save, which must not wait; a later one goes through moveWhenFree'],
  'layout/viewports.ts': [1, 'a save that must not wait: the next one comes with the next move of the Canvas'],
  // Not JSON of worfy: pictures, folders, texts and settings of the person or of a Vendor.
  'agent/attachments.ts': [1, 'an attached file'],
  'claude-home/memory-write.ts': [1, 'a memory file of Claude Code'],
  'diagnostics/process-gone.ts': [1, 'a log'],
  'github/pr-reply-send.ts': [1, 'a Markdown draft'],
  'harness/codex-agents.ts': [1, 'an agent file of Codex, with a second try of its own'],
  'harness/install.ts': [1, 'the folder of the Harness, with a second try of its own'],
  'harness/migrate/apply.ts': [1, 'the settings of Claude Code'],
  'harness/migrate/restore.ts': [2, 'a script that runs without worfy'],
  'harness/status-line.ts': [1, 'the script of the status line'],
  'insights/diagnose/source.ts': [1, 'a folder of sources'],
  'ipc/epic-edit.ts': [1, 'a document of a Project'],
  'results/card-pictures.ts': [1, 'a picture'],
  'terminal/shell-integration.ts': [1, 'a folder of scripts'],
  'vendors/account-folders.ts': [1, 'a file of a Vendor account'],
  // JSON of worfy with a second try of its own, whose pauses do not stop main.
  'agent/live-sessions.ts': [1, 'tried again 100 ms later and on, until it is written (tryAgain)'],
  'github/pr-review-draft.ts': [1, 'the draft of a review; the write at the quit goes through moveWhenFree'],
}

const FS = String.raw`["'](?:node:)?fs(?:/promises)?["']`
const IMPORT_OF_FS = new RegExp(String.raw`^import\s+(?!type\b)([^"']*?)\s+from\s+${FS}`, 'gm')
/** `const fs = await import('node:fs')`, `const { rename } = require('fs')`. */
const LOAD_OF_FS = new RegExp(String.raw`\b(?:const|let|var)\s+(\{[^}]*\}|\w+)\s*=\s*(?:await\s+import|require)\(\s*${FS}\s*\)`, 'g')
/** `(await import('node:fs')).rename`. */
const MOVE_OF_LOADED = new RegExp(String.raw`\b(?:import|require)\(\s*${FS}\s*\)\)?(?:\.promises)?\.rename(?:Sync)?\b`, 'g')

/** How often `source` uses `rename` or `renameSync` of node:fs, but for its imports and comments. */
function movesOf(source: string): number {
  const uncommented = source.replace(/^\s*(?:\/\/|\/?\*)[^\r\n]*/gm, '')
  const clauses = [...uncommented.matchAll(IMPORT_OF_FS), ...uncommented.matchAll(LOAD_OF_FS)].map(([, clause]) => clause!)
  /** What stands in braces: its name in node:fs, and the one it has here. */
  const named = clauses
    .flatMap((clause) => /\{([^}]*)\}/.exec(clause)?.[1]?.split(',') ?? [])
    .map((each) => each.trim().split(/\s+as\s+|\s*:\s*/))
    .map(([name, here = name]) => ({ name: name!, here: here! }))
  const code = uncommented.replace(/^import\s[^"']*["'][^"'\r\n]*["']/gm, '').replace(LOAD_OF_FS, '')
  const count = (pattern: RegExp): number => (code.match(pattern) ?? []).length
  const has = (name: string): boolean => named.some((each) => each.name === name && each.here === name)
  const sync = has('renameSync') ? count(/(?<![\w.])renameSync\b/g) : 0
  // Neither a property nor a method of that name.
  const later = has('rename') ? count(/(?<![\w.])rename\b(?!:|\(\w+: )/g) : 0
  // Under another name each import counts once.
  const renamed = named.filter(({ name, here }) => /^rename(?:Sync)?$/.test(name) && here !== name).length
  const whole = clauses.flatMap((clause) => /^(?:\*\s+as\s+)?(\w+)/.exec(clause)?.[1] ?? [])
  const objects = new Set([...whole, ...named.filter(({ name }) => name === 'promises' || name === 'default').map(({ here }) => here)])
  const ofObjects = [...objects].reduce((sum, name) => sum + count(new RegExp(String.raw`(?<![\w.])${name}(?:\.promises)?\.rename(?:Sync)?\b`, 'g')), 0)
  return sync + later + renamed + ofObjects + count(MOVE_OF_LOADED)
}

describe('a move of a file in src/main', () => {
  it.each([
    ["import { renameSync } from 'node:fs'\nrenameSync(a, b)", 1],
    ['import { renameSync } from "fs"\nrenameSync(a, b)', 1],
    ["import {\n  readFileSync,\n  renameSync,\n} from 'node:fs'\nrenameSync(a, b); renameSync(b, a)", 2],
    ["import { rename as move } from 'fs/promises'\nmove(a, b)", 1],
    ["import fs, { existsSync } from 'node:fs'\nfs.renameSync(a, b)", 1],
    ["import * as fs from 'fs'\nfs.promises.rename(a, b)", 1],
    ["import { promises } from 'node:fs'\nawait promises.rename(a, b)", 1],
    ["import { promises as fsp } from 'node:fs'\nawait fsp.rename(a, b)", 1],
    ["const fs = await import('node:fs')\nfs.renameSync(a, b)", 1],
    ["const { rename: move } = await import('node:fs/promises')\nawait move(a, b)", 1],
    ["const { renameSync } = require('fs')\nrenameSync(a, b)", 1],
    ["await (await import('node:fs/promises')).rename(a, b)", 1],
    ["import { readFileSync } from 'node:fs'\noptions.rename(a, b); epics.rename(c)", 0],
    ["import { renameSync } from 'node:fs'\n// renameSync(a, b)", 0],
    ["import type { rename } from 'node:fs'\nimport { moveWhenFree } from './move'\nmoveWhenFree(a, b)", 0],
  ])('is seen in %j: %i', (source, times) => {
    expect(movesOf(source)).toBe(times)
  })

  it('goes through moveWhenFree, but for the places that are listed', () => {
    const found = Object.fromEntries(
      readdirSync(SOURCES, { recursive: true, encoding: 'utf8' })
        .filter((name) => name.endsWith('.ts'))
        .map((name) => [name.replaceAll('\\', '/'), movesOf(readFileSync(join(SOURCES, name), 'utf8'))] as const)
        .filter(([, times]) => times > 0)
        .sort(([a], [b]) => a.localeCompare(b)),
    )
    expect(found).toEqual(Object.fromEntries(Object.entries(OWN_MOVES).map(([name, [times]]) => [name, times])))
  })
})

describe('a file that another program holds for a moment on Windows', () => {
  let folder: string
  let waited: number

  beforeEach(async () => {
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-busy-file-')))
    waited = 0
    const real = await vi.importActual<typeof import('../../src/main/storage/move')>('../../src/main/storage/move')
    let refusals = 2
    vi.mocked(moveWhenFree).mockImplementation((from, to) =>
      real.moveWhenFree(from, to, {
        platform: 'win32',
        rename: (source, target) => {
          if (refusals-- > 0) throw Object.assign(new Error('EPERM: rename'), { code: 'EPERM' })
          renameSync(source, target)
        },
        wait: () => void (waited += 1),
      }),
    )
  })
  afterEach(() => {
    vi.mocked(moveWhenFree).mockReset()
    removeTestTree(folder)
  })

  it.each([
    ['a file of the insights', () => writePrivate(folder, 'x.json', z.object({ v: z.number() }), { v: 1 })],
    ['the last Report', () => writePrivateText(folder, 'x.json', '{"v":1}')],
  ])('does not lose %s', (_name, write) => {
    write()
    expect(waited).toBe(2)
    expect(readdirSync(folder)).toEqual(['x.json'])
    expect(JSON.parse(readFileSync(join(folder, 'x.json'), 'utf8'))).toEqual({ v: 1 })
    if (process.platform !== 'win32') expect(statSync(join(folder, 'x.json')).mode & 0o777).toBe(0o600)
  })

  it('does not lose a secret of the link', () => {
    const file = join(folder, 'secrets.json')
    new FileSecretStore(file).set('machine-key', 'a-secret')
    expect(waited).toBe(2)
    expect(new FileSecretStore(file).get('machine-key')).toBe('a-secret')
  })

  it('does not keep worfy from setting damaged secrets aside', () => {
    vi.spyOn(console, 'warn').mockImplementationOnce(() => undefined)
    const file = join(folder, 'secrets.json')
    writeFileSync(file, 'no JSON')
    const store = new FileSecretStore(file)
    expect(store.keys()).toEqual([])
    expect(waited).toBe(2)
    expect(readdirSync(folder)).toEqual([store.setAside])
  })

  // Of these two the owner of the write is private: what calls it needs a Claude Code, or a helper that starts.
  it('does not lose the answer of the checks of the Harness', () => {
    const file = join(folder, 'harness-claude.json')
    const check = new HarnessClaudeCheck({ cacheFile: file } as HarnessClaudeDeps) as unknown as { write(entry: object): void }
    check.write({ claudeVersion: '2.1.330', harnessVersion: '0.4.12', at: '2026-12-30T10:00:00.000Z', outcomes: [], warnings: [] })
    expect(waited).toBe(2)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ entries: [{ claudeVersion: '2.1.330' }] })
  })

  it('does not lose the record that a restart which did not start had replaced', () => {
    const restarts = new Restarts({ dir: folder } as RestartsOptions) as unknown as { restoreRecord(before: string): void }
    restarts.restoreRecord('{"v":1}')
    expect(waited).toBe(2)
    expect(readFileSync(restartFile(folder), 'utf8')).toBe('{"v":1}')
  })
})
