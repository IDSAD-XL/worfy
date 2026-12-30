// A file of worfy's own state that another program holds for a moment, an antivirus on Windows above all (worfy-polish
// ticket 604): each write that ends with a move goes through moveWhenFree (src/main/storage/move.ts), which waits it out.
import { mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { writePrivate, writePrivateText } from '../../src/main/insights/outbox'
import { FileSecretStore } from '../../src/main/link/secrets'
import { moveWhenFree } from '../../src/main/storage/move'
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
  // JSON of worfy that has no second try yet.
  'agent/live-sessions.ts': [1, 'written again at the next change of a Session'],
  'first-run/harness-claude.ts': [1, 'a cache'],
  'github/pr-review-draft.ts': [2, 'the draft of a review: the first has a second try of its own, the one at the quit has none'],
  'update/restart.ts': [1, 'the record of a restart that did not start'],
  'usage/transcript-index/store.ts': [2, 'a cache'],
}

/** How often `source` uses `rename` or `renameSync` of node:fs, but for its imports and comments. */
function movesOf(source: string): number {
  const imports = [...source.matchAll(/^import \{([^}]*)\} from 'node:fs(?:\/promises)?'/gm)].flatMap(([, names]) => names!.split(',').map((name) => name.trim()))
  const code = source.replace(/^import [^\r\n]*/gm, '').replace(/^\s*(?:\/\/|\/?\*)[^\r\n]*/gm, '')
  const sync = imports.includes('renameSync') ? (code.match(/(?<![\w.])renameSync\b/g) ?? []) : []
  // Neither a property nor a method of that name.
  const later = imports.includes('rename') ? (code.match(/(?<![\w.])rename\b(?!:|\(\w+: )/g) ?? []) : []
  const whole = /^import (?:\* as )?\w+ from 'node:fs/m.test(source) ? (code.match(/\.rename(?:Sync)?\b/g) ?? []) : []
  // Under another name each import counts once.
  const renamed = imports.filter((name) => /^rename(?:Sync)? as /.test(name))
  return sync.length + later.length + whole.length + renamed.length
}

describe('a move of a file in src/main', () => {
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
})
