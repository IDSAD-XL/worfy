// The masked copies of attached files (src/main/masking/copies.ts, worfy-polish ticket 571): each goes with the last Session whose
// agent got it, at a start of worfy (pruneMaskingTables), and nothing but a copy worfy made is ever deleted. A real
// SessionMasker over a real MaskingStore in a temporary data folder; a second store over the same file is the next start.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { pruneMaskingTables } from '../../src/main/agent/app-registry'
import { SessionMasker } from '../../src/main/agent/session/masking'
import { maskedCopiesDir, UNNOTED_MS } from '../../src/main/masking/copies'
import { maskingFile, MaskingStore, type MaskedNode } from '../../src/main/masking/store'
import type { Attachment } from '../../src/shared/agent/attachments'
import { LIVE_SESSIONS_FILE } from '../../src/shared/agent/live-sessions'
import type { MaskingLevel } from '../../src/shared/masking/categories'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
}))

const HOUR = 60 * 60_000
const SECRET = `${'Kq9x'}7Wz2`
/** A made-up uuid no Session has. */
const OTHER = '0b8f6c1e-5a3d-4c27-9e14-7d2a90c4b6f3'

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-masking-copies-')))
// onCanvas of the prune asks the app's stores; they read this folder, where there is no Project.
vi.stubEnv('WORFY_DATA_DIR', join(scratch, 'app'))
mkdirSync(join(scratch, 'app'))

afterAll(() => {
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

let base: string
let root: string
let homes: { claudeHomes: string[]; codexHomes: string[] }

beforeEach(() => {
  base = mkdtempSync(join(scratch, 'one-'))
  root = join(base, 'data')
  mkdirSync(join(base, 'claude', 'projects', 'demo'), { recursive: true })
  mkdirSync(join(root, 'demo-0000000d'), { recursive: true })
  homes = { claudeHomes: [join(base, 'claude')], codexHomes: [] }
})

/** The transcript of Session `id`: its history is there while the file is. */
const transcript = (id: string): string => join(base, 'claude', 'projects', 'demo', `${id}.jsonl`)
const uuid = (at: number): string => `0000000${String(at)}-0000-4000-8000-000000000000`

/** The store of a run of worfy; `ago`: how long before now it saves. */
const storeOf = (ago = 0): MaskingStore => new MaskingStore(maskingFile(root), { now: () => Date.now() - ago })

const maskerOf = (store: MaskingStore, { node, resume, level = 'secrets' }: { node?: MaskedNode; resume?: string; level?: MaskingLevel } = {}): SessionMasker =>
  new SessionMasker({ settings: () => ({ level }), store, copiesDir: maskedCopiesDir(root) }, 'claude', '/projects/demo', resume, node)

/** A file of the person with a password in it, and the message that takes it to the Session `id`: the copy of it. */
function sent(masker: SessionMasker, id: string | null, name = 'notes.env'): { own: string; copy: Extract<Attachment, { kind: 'file' }> } {
  const own = join(base, name)
  writeFileSync(own, `DB_PASSWORD=${SECRET}\n`)
  const [copy] = masker.message('see', [{ kind: 'file', name, path: own, size: statSync(own).size, copied: false }], id).attachments
  if (copy?.kind !== 'file' || dirname(dirname(copy.path)) !== maskedCopiesDir(root)) throw new Error('no masked copy was made')
  masker.forDriver('see', [copy], id)
  return { own, copy }
}

/** A folder of a copy, as worfy makes it, last changed `ago` milliseconds ago. */
function madeCopy(name: string, ago: number, file = 'notes.txt'): string {
  const folder = join(maskedCopiesDir(root), name)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, file), 'masked')
  const then = new Date(Date.now() - ago)
  utimesSync(folder, then, then)
  return folder
}

/** A start of worfy: the prune of its registry over a new store. */
const start = (): Promise<void> => pruneMaskingTables(new MaskingStore(maskingFile(root)), homes, root)

describe('the masked copy of an attached file', () => {
  it('stays while its Session has history and goes with it at the next start, the file of the person never', async () => {
    writeFileSync(transcript(uuid(1)), '')
    const { own, copy } = sent(maskerOf(storeOf(2 * HOUR)), uuid(1))
    await start()
    expect(readFileSync(copy.path, 'utf8')).toBe('DB_PASSWORD=\u2039PASSWORD_1\u203a\n')
    removeTestTree(transcript(uuid(1)))
    await start()
    expect(readdirSync(maskedCopiesDir(root))).toEqual([])
    expect(readFileSync(own, 'utf8')).toBe(`DB_PASSWORD=${SECRET}\n`)
  })

  it('is noted for a Session that had no id yet, and one of its new id', async () => {
    const masker = maskerOf(storeOf(2 * HOUR))
    const { copy } = sent(masker, null)
    masker.rekey(uuid(1))
    masker.rekey(uuid(2))
    writeFileSync(transcript(uuid(2)), '')
    await start()
    expect(existsSync(copy.path)).toBe(true)
    expect([...storeOf().copies()]).toEqual([basename(dirname(copy.path))])
  })

  it('stays for a fork when the Session it was made in is gone', async () => {
    const store = storeOf(2 * HOUR)
    const { copy } = sent(maskerOf(store), uuid(1))
    store.copyTable({ vendor: 'claude', id: uuid(1) })(uuid(2))
    writeFileSync(transcript(uuid(2)), '')
    await start()
    expect(existsSync(copy.path)).toBe(true)
    removeTestTree(transcript(uuid(2)))
    await start()
    expect(existsSync(copy.path)).toBe(false)
  })

  it("is the next Session's of the Node only when that one gets the message with it", async () => {
    const node = { projectId: 'demo-0000000d', nodeId: 'node-1' }
    const store = storeOf(2 * HOUR)
    const first = maskerOf(store, { node })
    const [seen, queued] = [sent(first, uuid(1), 'a.env').copy, sent(first, uuid(1), 'b.env').copy]
    const next = maskerOf(store, { node })
    // It knows the values of the first one and got one message of its queue.
    next.forDriver('see', [queued], uuid(2))
    expect(store.table({ vendor: 'claude', id: uuid(2) }).valueOf('\u2039PASSWORD_1\u203a')).toBe(SECRET)
    writeFileSync(transcript(uuid(2)), '')
    await start()
    expect([seen, queued].map(({ path }) => existsSync(path))).toEqual([false, true])
  })

  it('is noted by a Session that masks nothing itself', async () => {
    const { copy } = sent(maskerOf(storeOf(2 * HOUR)), uuid(1))
    const other = maskerOf(storeOf(2 * HOUR), { level: 'off' })
    expect(other.forDriver('see', [copy], null)).toBe('see')
    other.rekey(uuid(2))
    writeFileSync(transcript(uuid(2)), '')
    await start()
    expect(existsSync(copy.path)).toBe(true)
  })

  it('stays while a message that waits needs it, whatever became of its Session', async () => {
    const { copy } = sent(maskerOf(storeOf(2 * HOUR)), uuid(1))
    const old = madeCopy(OTHER, 2 * UNNOTED_MS)
    const live = join(root, 'demo-0000000d', LIVE_SESSIONS_FILE)
    writeFileSync(live, JSON.stringify({ version: 1, sessions: [{ queue: { items: [{ text: 'see', files: [copy.path, join(old, 'notes.txt')], images: [] }] } }] }))
    await start()
    expect([copy.path, old].map((path) => existsSync(path))).toEqual([true, true])
    // Its month has passed when the message is gone, for no table notes it any more.
    removeTestTree(live)
    await start()
    expect([copy.path, old].map((path) => existsSync(path))).toEqual([true, false])
  })

  it('stays when the messages that wait cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const old = madeCopy(OTHER, 2 * UNNOTED_MS)
    // A folder in the place of the file: every system refuses to read it.
    const live = join(root, 'demo-0000000d', LIVE_SESSIONS_FILE)
    mkdirSync(live)
    await start()
    expect(existsSync(old)).toBe(true)
    removeTestTree(live)
    await start()
    expect(existsSync(old)).toBe(false)
    vi.restoreAllMocks()
  })

  it('that no table notes goes when it is a month old', async () => {
    const young = madeCopy(uuid(1), UNNOTED_MS - HOUR)
    const old = madeCopy(uuid(2), UNNOTED_MS + HOUR)
    const seenInFinder = madeCopy(uuid(3), UNNOTED_MS + HOUR)
    writeFileSync(join(seenInFinder, '.DS_Store'), '')
    const then = new Date(Date.now() - 2 * UNNOTED_MS)
    utimesSync(seenInFinder, then, then)
    const empty = join(maskedCopiesDir(root), uuid(4))
    mkdirSync(empty)
    utimesSync(empty, then, then)
    await start()
    expect([young, old, seenInFinder, empty].map((path) => existsSync(path))).toEqual([true, false, false, false])
  })
})

describe('what is no copy of worfy stays', () => {
  const aged = (path: string): string => {
    const then = new Date(Date.now() - 2 * UNNOTED_MS)
    utimesSync(path, then, then)
    return path
  }

  it('a folder with something of a person in it, a folder of another name, a file', async () => {
    const two = madeCopy(uuid(1), 0)
    writeFileSync(join(two, 'mine.txt'), 'mine')
    const nested = madeCopy(uuid(2), 0)
    removeTestTree(join(nested, 'notes.txt'))
    mkdirSync(join(nested, 'mine'))
    writeFileSync(join(nested, 'mine', 'a.txt'), 'mine')
    const named = madeCopy('mine', 0)
    const file = join(maskedCopiesDir(root), uuid(3))
    writeFileSync(file, 'mine')
    const all = [two, nested, named, file].map(aged)
    await start()
    expect(all.map((path) => existsSync(path))).toEqual([true, true, true, true])
    expect(readdirSync(two).sort()).toEqual(['mine.txt', 'notes.txt'])
    expect(readdirSync(join(nested, 'mine'))).toEqual(['a.txt'])
  })

  // `junction` is the link to a folder that Windows makes without a right of its own; elsewhere the type is not looked at.
  const linkTo = (target: string, path: string): void => symlinkSync(target, path, 'junction')
  const persons = (): string => {
    const folder = join(base, 'mine')
    mkdirSync(join(folder, uuid(1)), { recursive: true })
    writeFileSync(join(folder, uuid(1), 'a.txt'), 'mine')
    writeFileSync(join(folder, 'b.txt'), 'mine')
    aged(join(folder, uuid(1)))
    return aged(folder)
  }

  it('a link in the place of a copy, and what it leads to', async () => {
    const mine = persons()
    mkdirSync(maskedCopiesDir(root), { recursive: true })
    linkTo(join(mine, uuid(1)), join(maskedCopiesDir(root), uuid(2)))
    await start()
    expect(existsSync(join(maskedCopiesDir(root), uuid(2)))).toBe(true)
    expect(readFileSync(join(mine, uuid(1), 'a.txt'), 'utf8')).toBe('mine')
  })

  it('a link inside the folder of a copy', async () => {
    const mine = persons()
    const folder = join(maskedCopiesDir(root), uuid(2))
    mkdirSync(folder, { recursive: true })
    linkTo(join(mine, uuid(1)), join(folder, 'notes.txt'))
    aged(folder)
    await start()
    expect(readdirSync(folder)).toEqual(['notes.txt'])
    expect(readdirSync(join(mine, uuid(1)))).toEqual(['a.txt'])
  })

  it.each(['masked', 'attachments'])('everything behind a link in the place of the folder %s', async (part) => {
    madeCopy(uuid(1), 2 * UNNOTED_MS)
    const folder = part === 'masked' ? maskedCopiesDir(root) : join(root, 'attachments')
    const moved = join(base, 'moved')
    renameSync(folder, moved)
    linkTo(moved, folder)
    await start()
    expect(existsSync(join(maskedCopiesDir(root), uuid(1), 'notes.txt'))).toBe(true)
  })

  it("but a data folder that is itself a link is worfy's all the same", async () => {
    madeCopy(uuid(1), 2 * UNNOTED_MS)
    const real = join(base, 'elsewhere')
    renameSync(root, real)
    linkTo(real, root)
    await start()
    expect(readdirSync(join(real, 'attachments', 'masked'))).toEqual([])
  })
})
