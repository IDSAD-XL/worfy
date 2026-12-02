// The save signal of a Product Session (src/main/product/save-signal.ts; Epic worfy-product-session,
// ticket 04) over a real git repository: changes under docs/product/ and `product_save` put one message
// with the changed files into the Orchestrator's queue; closing the Product Session's Node does the same;
// no changes, the same changes again, and Silent mode put none; git is asked only reads. The files are compared
// with main (worfy-polish ticket 198): those equal to it are not named, those older than it are named apart, and
// the commands at the end of the message bring the checkout to main with every later edit in place.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { NodeSessions } from '../../src/main/agent/node-sessions'
import { MessageQueue } from '../../src/main/agent/queue'
import { SessionRegistry } from '../../src/main/agent/session'
import { SessionSettingsStore } from '../../src/main/agent/session-settings'
import { LayoutStore } from '../../src/main/layout/store'
import { mindMapToolCaller } from '../../src/main/mcp/mind-map-server'
import { SaveSignal, saveAnswer, type SaveSignalDeps } from '../../src/main/product/save-signal'
import { runGit } from '../../src/main/projects/store'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'
import { gitBash } from '../git-bash'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))

const scriptsDir = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'fixtures', 'agent-scripts')
const PROJECT = 'demo-0000000d'
const OTHER = 'other-0000000e'

let scratch: string
let repo: string
let otherRepo: string
let registries: SessionRegistry[] = []

/** git in a fixture repository (the first by default), with a fixed identity and no hooks of the machine. */
const git = (...args: string[]): string => gitIn(repo, ...args)
const gitIn = (root: string, ...args: string[]): string =>
  execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: join(scratch, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' } })

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-save-signal-')))
  repo = join(scratch, 'repo')
  mkdirSync(join(repo, 'docs', 'product', 'roadmap'), { recursive: true })
  writeFileSync(join(scratch, 'gitconfig'), '[maintenance]\n\tauto = false\n')
  otherRepo = join(scratch, 'other')
  mkdirSync(join(otherRepo, 'docs', 'product', 'pricing'), { recursive: true })
  for (const [root, topic] of [[repo, 'roadmap'], [otherRepo, 'pricing']] as const) {
    writeFileSync(join(root, 'README.md'), '# demo\n')
    writeFileSync(join(root, 'docs', 'product', topic, 'map.md'), `# ${topic}\n`)
    gitIn(root, 'init', '-q', '-b', 'main')
    gitIn(root, 'add', '-A')
    gitIn(root, 'commit', '-q', '-m', 'start')
  }
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  mkdirSync(join(scratch, 'data', OTHER), { recursive: true })
  mkdirSync(join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(scratch, 'gitconfig'))
})

afterEach(() => {
  for (const registry of registries) registry.closeAll()
  registries = []
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** The roots of the two fixture Projects; any other id is not in the list. */
const rootOf = (projectId: string): string => {
  if (projectId === PROJECT) return repo
  if (projectId === OTHER) return otherRepo
  throw new Error(`${projectId} is not in the Project list`)
}

/**
 * A save signal over the fixture repositories. The queue is the first Project's Orchestrator's, a
 * MessageQueue of a busy Orchestrator; `sentTo` records the Project of every message.
 */
function signal(overrides: Partial<SaveSignalDeps> = {}) {
  const gitCalls: string[][] = []
  const queue = new MessageQueue(() => undefined)
  const sentTo: string[] = []
  const save = new SaveSignal({
    projectRoot: rootOf,
    layout: () => Promise.resolve({ mode: 'full', failed: false }),
    git: (args) => (gitCalls.push([...args]), runGit(args)),
    unattended: () => false,
    send: (projectId, text) => {
      sentTo.push(projectId)
      if (projectId === PROJECT) queue.add(text)
      return Promise.resolve()
    },
    ...overrides,
  })
  return { save, queue, gitCalls, sentTo }
}

/** The git commands the signal may ask: each one reads. `hash-object` without `-w` writes no object. */
const READS = ['status', 'rev-parse', 'for-each-ref', 'ls-tree', 'hash-object', 'log']

/** Every git call only read, in a Project root. */
function onlyReads(calls: readonly string[][]): void {
  const roots = [repo, otherRepo].map((root) => realpathSync.native(root))
  for (const call of calls) {
    expect(call[0]).toBe('-C')
    expect(roots).toContain(realpathSync.native(call[1]!))
    expect(READS).toContain(call.slice(2).find((arg) => !arg.startsWith('-')))
    expect(call).not.toContain('-w')
  }
}

describe('the save signal', () => {
  it('changes under docs/product and product_save: one message in the Orchestrator\'s queue with the changed files and their topic', async () => {
    const { save, queue, gitCalls } = signal()
    writeFileSync(join(repo, 'docs', 'product', 'roadmap', 'map.md'), '# Roadmap\n\n## Destination\n')
    writeFileSync(join(repo, 'docs', 'product', 'roadmap', 'mind-map.json'), '{"version":1,"nodes":[]}\n')
    // A change outside docs/product is not the Product Session's and is not named.
    writeFileSync(join(repo, 'README.md'), '# demo, edited\n')
    const call = mindMapToolCaller({ productFolder: join(repo, 'docs', 'product'), save: async () => saveAnswer(await save.signal(PROJECT)) })
    const answer = await call('product_save', {})
    expect(answer.isError).toBeFalsy()
    expect(answer.content[0]).toMatchObject({ type: 'text', text: expect.stringContaining('docs/product/roadmap/mind-map.json') as string })
    const { items } = queue.snapshot()
    expect(items).toHaveLength(1)
    expect(items[0]!.text).toContain('Topics: roadmap')
    expect(items[0]!.text).toContain('- docs/product/roadmap/map.md (modified)')
    expect(items[0]!.text).toContain('- docs/product/roadmap/mind-map.json (new)')
    expect(items[0]!.text).toContain('docs PR')
    expect(items[0]!.text).not.toContain('README.md')
    onlyReads(gitCalls)
    // Nothing was staged or committed.
    expect(git('status', '--porcelain')).toContain('?? docs/product/roadmap/mind-map.json')
    expect(git('rev-list', '--count', 'HEAD').trim()).toBe('1')
  })

  it('two signals in a row without new changes make one message; a new edit makes the next one', async () => {
    const { save, queue, gitCalls } = signal()
    writeFileSync(join(repo, 'docs', 'product', 'roadmap', 'map.md'), '# Roadmap, edited\n')
    expect((await save.signal(PROJECT)).kind).toBe('sent')
    expect(await save.signal(PROJECT)).toMatchObject({ kind: 'already' })
    // Two at once: still one message.
    await Promise.all([save.signal(PROJECT), save.signal(PROJECT)])
    expect(queue.size).toBe(1)
    writeFileSync(join(repo, 'docs', 'product', 'roadmap', 'map.md'), '# Roadmap, edited again\n')
    expect((await save.signal(PROJECT)).kind).toBe('sent')
    expect(queue.size).toBe(2)
    onlyReads(gitCalls)
  })

  it('no changes under docs/product: no message, and product_save answers "nothing to save"', async () => {
    const { save, queue, gitCalls } = signal()
    writeFileSync(join(repo, 'README.md'), '# demo, edited\n')
    const outcome = await save.signal(PROJECT)
    expect(outcome).toEqual({ kind: 'nothing' })
    expect(saveAnswer(outcome)).toBe('nothing to save')
    expect(queue.size).toBe(0)
    onlyReads(gitCalls)
  })

  it('Silent mode: no message, no git at all, and the answer "Silent mode: nothing to save"', async () => {
    const { save, queue, gitCalls } = signal({ layout: () => Promise.resolve({ mode: 'silent', failed: false }) })
    writeFileSync(join(repo, 'docs', 'product', 'roadmap', 'map.md'), '# changed\n')
    const outcome = await save.signal(PROJECT)
    expect(saveAnswer(outcome)).toBe('Silent mode: nothing to save')
    expect(queue.size).toBe(0)
    expect(gitCalls).toEqual([])
  })

  it('an unknown mode or a running Autopilot sends nothing and says why', async () => {
    writeFileSync(join(repo, 'docs', 'product', 'roadmap', 'map.md'), '# changed\n')
    const unknown = signal({ layout: () => Promise.resolve({ mode: 'full', failed: true }) })
    expect((await unknown.save.signal(PROJECT)).kind).toBe('unknown')
    expect(unknown.queue.size).toBe(0)
    const autopilot = signal({ unattended: () => true })
    expect(saveAnswer(await autopilot.save.signal(PROJECT))).toMatch(/Autopilot runs the Orchestrator/)
    expect(autopilot.queue.size).toBe(0)
    // Once Autopilot is gone the same changes are sent: a refused signal is not remembered.
    let unattended = true
    const later = signal({ unattended: () => unattended })
    await later.save.signal(PROJECT)
    unattended = false
    expect((await later.save.signal(PROJECT)).kind).toBe('sent')
  })
})

describe('the save signal of two Projects', () => {
  it("goes to the Orchestrator of the Project it was given, with that Project's files only", async () => {
    const { save, sentTo, gitCalls } = signal()
    const texts: string[] = []
    const both = new SaveSignal({
      projectRoot: rootOf,
      layout: () => Promise.resolve({ mode: 'full', failed: false }),
      git: (args) => runGit(args),
      unattended: () => false,
      send: (projectId, text) => (sentTo.push(projectId), texts.push(text), Promise.resolve()),
    })
    writeFileSync(join(otherRepo, 'docs', 'product', 'pricing', 'map.md'), '# pricing, edited\n')
    expect(await both.signal(OTHER)).toMatchObject({ kind: 'sent', topics: ['pricing'] })
    expect(sentTo).toEqual([OTHER])
    expect(texts[0]).toContain('- docs/product/pricing/map.md (modified)')
    expect(texts[0]).not.toContain('roadmap')
    // The first Project has no changes: nothing goes to its Orchestrator.
    expect(await both.signal(PROJECT)).toEqual({ kind: 'nothing' })
    expect(sentTo).toEqual([OTHER])
    // Remembered per Project: the same files changed in the first Project are sent there too.
    writeFileSync(join(repo, 'docs', 'product', 'roadmap', 'map.md'), '# roadmap, edited\n')
    expect((await save.signal(PROJECT)).kind).toBe('sent')
    expect(sentTo).toEqual([OTHER, PROJECT])
    onlyReads(gitCalls)
  })
})

describe('closing or archiving a Product Session', () => {
  function harness(productEnded: (projectId: string) => void) {
    const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
    const registry = new SessionRegistry(fakeQueryFactory({ scriptsDir, script: 'turn' }))
    registries.push(registry)
    const views: SessionNodeView[] = []
    const sessions = new NodeSessions({
      layout,
      projectPath: rootOf,
      registry,
      settings: new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
      claude: () => Promise.resolve({ live: [], history: [] }),
      isDirectory: async (path) => (await stat(path).catch(() => null))?.isDirectory() === true,
      broadcast: () => undefined,
      publish: (view) => views.push(view),
      productEnded,
    })
    const until = (nodeId: string, state: SessionNodeView['state'], projectId = PROJECT) =>
      vi.waitFor(() => expect(sessions.list(projectId).find((each) => each.nodeId === nodeId)?.state).toBe(state), { timeout: ms(2000) })
    return { sessions, until, layout }
  }

  it("Close of a Product Session's Node puts the same message into the Orchestrator's queue; a plain Session's Close does not", async () => {
    const { save, queue, gitCalls } = signal()
    const pending: Promise<unknown>[] = []
    const h = harness((projectId) => void pending.push(save.signal(projectId)))
    writeFileSync(join(repo, 'docs', 'product', 'roadmap', 'map.md'), '# Roadmap, edited\n')

    const plain = await h.sessions.open(PROJECT)
    await h.until(plain.nodeId, 'idle')
    h.sessions.close(plain.nodeId)
    expect(pending).toHaveLength(0)

    const product = await h.sessions.open(PROJECT, undefined, 'product')
    await h.until(product.nodeId, 'idle')
    h.sessions.close(product.nodeId)
    await Promise.all(pending)
    expect(pending).toHaveLength(1)
    expect(queue.snapshot().items.map((item) => item.text)).toEqual([expect.stringContaining('- docs/product/roadmap/map.md (modified)')])
    onlyReads(gitCalls)
  })

  it("Close of a Product Session's Node in the second Project gives the signal of that Project, not of another", async () => {
    const ended: string[] = []
    const h = harness((projectId) => void ended.push(projectId))
    const product = await h.sessions.open(OTHER, undefined, 'product')
    await h.until(product.nodeId, 'idle', OTHER)
    h.sessions.close(product.nodeId)
    expect(ended).toEqual([OTHER])
  })

  it("archiving a Product Session's Node gives the signal of its Project once; a plain Node's archive does not; Close then archive make one message", async () => {
    const { save, queue, sentTo } = signal()
    const ended: string[] = []
    const pending: Promise<unknown>[] = []
    const h = harness((projectId) => {
      ended.push(projectId)
      pending.push(save.signal(projectId))
    })
    writeFileSync(join(repo, 'docs', 'product', 'roadmap', 'map.md'), '# Roadmap, edited\n')
    // A Product Session that ended without Close: its Node is archived by an `archive` without a screen. The automatic
    // archive never takes a Product Session's Node (worfy-product-session ticket 37); a Node archived before it did stays so.
    h.layout.apply(PROJECT, { op: 'create', node: { id: 'product-1', kind: 'session', x: 0, y: 0, w: 340, h: 220, data: { origin: 'worfy', vendor: 'claude', kind: 'product', sessionId: 'f0000000-0000-4000-8000-0000000000f1' } } })
    h.layout.apply(PROJECT, { op: 'create', node: { id: 'plain-1', kind: 'session', x: 400, y: 0, w: 340, h: 220, data: { origin: 'worfy', vendor: 'claude', sessionId: 'f0000000-0000-4000-8000-0000000000f2' } } })
    h.layout.apply(PROJECT, { op: 'archive', batch: 'batch-1', nodes: [{ id: 'plain-1', rule: 'idle' }] }, null)
    expect(ended).toEqual([])
    h.layout.apply(PROJECT, { op: 'archive', batch: 'batch-2', nodes: [{ id: 'product-1', rule: 'idle' }] }, null)
    expect(ended).toEqual([PROJECT])
    await Promise.all(pending)
    expect(queue.snapshot().items.map((item) => item.text)).toEqual([expect.stringContaining('- docs/product/roadmap/map.md (modified)')])

    // The second Project's Product Session: closed, then its Node archived by the user — one message.
    writeFileSync(join(otherRepo, 'docs', 'product', 'pricing', 'map.md'), '# pricing, edited\n')
    const product = await h.sessions.open(OTHER, undefined, 'product')
    await h.until(product.nodeId, 'idle', OTHER)
    h.sessions.close(product.nodeId)
    await h.until(product.nodeId, 'closed', OTHER)
    h.layout.apply(OTHER, { op: 'archive', batch: 'batch-3', nodes: [{ id: product.nodeId, rule: 'idle' }] }, 'screen-1')
    expect(ended).toEqual([PROJECT, OTHER, OTHER])
    await Promise.all(pending)
    expect(sentTo).toEqual([PROJECT, OTHER])
  })

  it('a save signal that throws does not stop the Close', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const h = harness(() => {
      throw new Error('no Orchestrator')
    })
    const product = await h.sessions.open(PROJECT, undefined, 'product')
    await h.until(product.nodeId, 'idle')
    expect(() => h.sessions.close(product.nodeId)).not.toThrow()
    await h.until(product.nodeId, 'closed')
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

// ── compared with main (worfy-polish ticket 198) ─────────────────────────────

const TOPIC = 'docs/product/projects'

/** Writes a file of the checkout, its folders made. */
function write(path: string, text: string): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true })
  writeFileSync(join(repo, path), text)
}

const read = (path: string): string => readFileSync(join(repo, path), 'utf8')

/** The files the message names: those to save, and those older than main. */
function namedFiles(text: string): { changed: string[]; older: string[] } {
  const [before, after = ''] = text.split(/^Older than main, do not save.*$/m)
  const named = (part: string) => part.split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2))
  return { changed: named(before!), older: named(after) }
}

/** The commands of the message, its indented lines, in order. */
const commandsOf = (text: string): string[] => text.split('\n').filter((line) => line.startsWith('    ')).map((line) => line.trim())

/** Runs one command of the message in the checkout, in the shell the Orchestrator's agent has. */
const runCommand = (command: string): string =>
  execFileSync(gitBash(), ['-c', command], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } })

/** Runs the commands as the Orchestrator would: `checkout` on a detached HEAD, `merge` on the branch main. */
function bringToMain(text: string, on: 'checkout' | 'merge' = 'checkout'): void {
  const commands = commandsOf(text)
  expect(commands).toHaveLength(4)
  for (const command of commands) if (!/^git (checkout|merge) /.test(command) || command.startsWith(`git ${on} `)) runCommand(command)
}

/** Gives the first Project an `origin` on the disk and a second clone, where the docs PRs are made; detaches HEAD. */
function withOrigin() {
  const origin = join(scratch, 'origin.git')
  const clone = join(scratch, 'orchestrator')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  git('remote', 'add', 'origin', origin)
  git('push', '-q', 'origin', 'main')
  git('fetch', '-q', 'origin')
  git('checkout', '-q', '--detach', 'origin/main')
  gitIn(scratch, 'clone', '-q', origin, clone)
  /** A PR merged into main: each file with its new text, or null for one it removes. */
  const merge = (files: Readonly<Record<string, string | null>>): void => {
    for (const [path, text] of Object.entries(files)) {
      if (text === null) {
        gitIn(clone, 'rm', '-q', '--', path)
        continue
      }
      mkdirSync(dirname(join(clone, path)), { recursive: true })
      writeFileSync(join(clone, path), text)
    }
    gitIn(clone, 'add', '-A')
    gitIn(clone, 'commit', '-q', '-m', 'docs')
    gitIn(clone, 'push', '-q', 'origin', 'main')
  }
  /** What the app's own fetch of the main branch brings (ADR-0107); the signal itself never fetches. */
  const fetch = (): void => void git('fetch', '-q', 'origin')
  const merged = (files: Readonly<Record<string, string | null>>): void => {
    merge(files)
    fetch()
  }
  return { merge, merged, fetch }
}

describe('the save signal against main', () => {
  it('33 changed files, 5 of which differ from main: the message names those 5 only, each by what it is against main', async () => {
    const { merged } = withOrigin()
    const saved = Object.fromEntries(Array.from({ length: 32 }, (_, at) => [`${TOPIC}/issues/${String(at + 1).padStart(2, '0')}-вопрос.md`, `# ${at + 1}\n`]))
    merged(saved)
    for (const [path, text] of Object.entries(saved)) write(path, text)
    const edited = Object.keys(saved).slice(3, 7)
    for (const path of edited) write(path, `${read(path)}edited\n`)
    write(`${TOPIC}/map.md`, '# new\n')
    expect(git('status', '--porcelain', '-uall').trim().split('\n')).toHaveLength(33)

    const { save, queue, gitCalls } = signal()
    const outcome = await save.signal(PROJECT)
    expect(outcome).toMatchObject({ kind: 'sent', topics: ['projects'] })
    const { text } = queue.snapshot().items[0]!
    expect(namedFiles(text)).toEqual({ changed: [...edited.map((path) => `${path} (modified)`), `${TOPIC}/map.md (new)`], older: [] })
    expect(text).toContain('docs PR')
    expect(text).not.toContain('Could not compare')
    expect(saveAnswer(outcome)).toContain('5 changed file(s)')
    onlyReads(gitCalls)
  })

  it('more files than one git call takes: all of them are compared', async () => {
    const { merged } = withOrigin()
    const saved = Object.fromEntries(Array.from({ length: 120 }, (_, at) => [`${TOPIC}/issues/${at + 1}.md`, `# ${at + 1}\n`]))
    merged(saved)
    for (const [path, text] of Object.entries(saved)) write(path, text)
    write(`${TOPIC}/issues/120.md`, '# edited\n')
    const { save, queue } = signal()
    await save.signal(PROJECT)
    expect(namedFiles(queue.snapshot().items[0]!.text).changed).toEqual([`${TOPIC}/issues/120.md (modified)`])
  })

  it('every changed file is equal to main: no message, "nothing to save"', async () => {
    const { merged } = withOrigin()
    merged({ [`${TOPIC}/map.md`]: '# saved\n', 'docs/product/roadmap/map.md': '# roadmap, saved\n' })
    write(`${TOPIC}/map.md`, '# saved\n')
    write('docs/product/roadmap/map.md', '# roadmap, saved\n')
    const { save, queue } = signal()
    expect(saveAnswer(await save.signal(PROJECT))).toBe('nothing to save')
    expect(queue.size).toBe(0)
  })

  it('a file equal to an earlier version of main, which main changed or removed since, is named apart as older', async () => {
    const { merged } = withOrigin()
    merged({ [`${TOPIC}/drafts/memory.md`]: '# draft\n', [`${TOPIC}/gone.md`]: '# gone\n' })
    merged({ [`${TOPIC}/drafts/memory.md`]: '# draft\n\nMoved to .scratch/memory\n', [`${TOPIC}/gone.md`]: null })
    write(`${TOPIC}/drafts/memory.md`, '# draft\n')
    write(`${TOPIC}/gone.md`, '# gone\n')
    const { save, queue } = signal()
    // Only older files: the message is sent, asks to save nothing, and the answer says so.
    expect(saveAnswer(await save.signal(PROJECT))).toContain(`Older than main, not asked to be saved: ${TOPIC}/drafts/memory.md, ${TOPIC}/gone.md`)
    const texts = () => queue.snapshot().items.map((item) => item.text)
    expect(texts()[0]).toContain('Nothing to save')
    expect(texts()[0]).not.toContain('Save exactly these files')
    expect(await save.signal(PROJECT)).toMatchObject({ kind: 'already' })
    // Beside a file that differs, they are still apart.
    write(`${TOPIC}/map.md`, '# new\n')
    await save.signal(PROJECT)
    expect(namedFiles(texts()[1]!)).toEqual({ changed: [`${TOPIC}/map.md (new)`], older: [`${TOPIC}/drafts/memory.md`, `${TOPIC}/gone.md`] })
    // An edit of the old copy is an edit, not an old version.
    write(`${TOPIC}/drafts/memory.md`, '# draft, edited\n')
    await save.signal(PROJECT)
    expect(namedFiles(texts()[2]!)).toEqual({ changed: [`${TOPIC}/drafts/memory.md (modified)`, `${TOPIC}/map.md (new)`], older: [`${TOPIC}/gone.md`] })
  })

  it('a renamed and a deleted file: the old path is named as deleted until main has deleted it too', async () => {
    const { merged } = withOrigin()
    merged({ [`${TOPIC}/map.md`]: '# map\n' })
    git('checkout', '-q', '--detach', 'origin/main')
    renameSync(join(repo, TOPIC, 'map.md'), join(repo, TOPIC, 'renamed.md'))
    rmSync(join(repo, 'docs/product/roadmap/map.md'))
    // A staged rename is told as the same two files.
    git('add', '-A', '--', TOPIC)
    const { save, queue } = signal()
    await save.signal(PROJECT)
    expect(namedFiles(queue.snapshot().items[0]!.text).changed).toEqual([`${TOPIC}/map.md (deleted)`, `${TOPIC}/renamed.md (new)`, 'docs/product/roadmap/map.md (deleted)'])
    merged({ [`${TOPIC}/map.md`]: null, [`${TOPIC}/renamed.md`]: '# map\n', 'docs/product/roadmap/map.md': null })
    expect(await save.signal(PROJECT)).toEqual({ kind: 'nothing' })
  })

  it.skipIf(process.platform === 'win32')('a link in place of a file is named, never taken for an equal copy', async () => {
    const { merged } = withOrigin()
    merged({ [`${TOPIC}/map.md`]: '# map\n' })
    write(`${TOPIC}/other.md`, '# map\n')
    symlinkSync('other.md', join(repo, TOPIC, 'map.md'))
    const { save, queue } = signal()
    await save.signal(PROJECT)
    expect(namedFiles(queue.snapshot().items[0]!.text).changed).toEqual([`${TOPIC}/map.md (modified)`, `${TOPIC}/other.md (new)`])
  })

  it('CRLF in the checkout under autocrlf is the same file as LF in main', async () => {
    const { merged } = withOrigin()
    git('config', 'core.autocrlf', 'true')
    merged({ [`${TOPIC}/map.md`]: '# map\n\nline\n' })
    write(`${TOPIC}/map.md`, '# map\r\n\r\nline\r\n')
    write(`${TOPIC}/new.md`, '# new\r\n')
    const { save, queue } = signal()
    await save.signal(PROJECT)
    const { text } = queue.snapshot().items[0]!
    expect(namedFiles(text).changed).toEqual([`${TOPIC}/new.md (new)`])
    bringToMain(text)
    expect(git('status', '--porcelain', '-uall')).toBe(`?? ${TOPIC}/new.md\n`)
  })

  it('main unknown or not read: every changed file, one line with the reason, no commands', async () => {
    const reasonLine = /^Could not compare these files with main: (.+)\. Check each against main before saving it\.$/m
    write('docs/product/roadmap/map.md', '# changed\n')
    const alone = signal()
    await alone.save.signal(PROJECT)
    const first = alone.queue.snapshot().items[0]!.text
    expect(namedFiles(first).changed).toEqual(['docs/product/roadmap/map.md (modified)'])
    expect(reasonLine.exec(first)?.[1]).toBe('the main branch does not resolve')
    expect(first).toContain('Save exactly these files')
    expect(commandsOf(first)).toEqual([])

    withOrigin()
    const failing = signal({ git: (args) => (args.includes('ls-tree') ? Promise.reject(new Error('fatal: bad object\nmore')) : runGit(args)) })
    await failing.save.signal(PROJECT)
    const second = failing.queue.snapshot().items[0]!.text
    expect(namedFiles(second).changed).toEqual(['docs/product/roadmap/map.md (modified)'])
    expect(reasonLine.exec(second)![1]).toBe('fatal: bad object')
    expect(commandsOf(second)).toEqual([])
  })

  it('a Project merged locally (local-green) is compared with its local main and gets no commands', async () => {
    const layout = () => Promise.resolve({ mode: 'full', failed: false, finish: 'local-green' } as const)
    write('docs/product/roadmap/map.md', '# changed\n')
    const onMain = signal({ layout })
    await onMain.save.signal(PROJECT)
    expect(onMain.queue.snapshot().items[0]!.text).not.toContain('Could not compare')
    // Detached: the local main has the file already, HEAD does not.
    git('commit', '-q', '-a', '-m', 'saved')
    git('checkout', '-q', '--detach', 'HEAD~1')
    write('docs/product/roadmap/map.md', '# changed\n')
    write(`${TOPIC}/map.md`, '# new\n')
    const detached = signal({ layout })
    await detached.save.signal(PROJECT)
    const { text } = detached.queue.snapshot().items[0]!
    expect(namedFiles(text).changed).toEqual([`${TOPIC}/map.md (new)`])
    expect(commandsOf(text)).toEqual([])
  })

  it('the signal never fetches: main is what the last fetch brought', async () => {
    const { merge, fetch } = withOrigin()
    write(`${TOPIC}/map.md`, '# map\n')
    merge({ [`${TOPIC}/map.md`]: '# map\n' })
    const { save, gitCalls } = signal()
    expect(await save.signal(PROJECT)).toMatchObject({ kind: 'sent' })
    fetch()
    expect(await save.signal(PROJECT)).toEqual({ kind: 'nothing' })
    onlyReads(gitCalls)
  })
})

describe('the checkout after the docs PR', () => {
  it('topic saved, PR merged: the checkout reaches main and is clean, the first time and the second', async () => {
    const { merge, fetch } = withOrigin()
    const { save, queue } = signal()
    // First save: the files are untracked in the checkout, and git alone refuses to move.
    const first = { [`${TOPIC}/map.md`]: '# map\n', [`${TOPIC}/issues/01-вопрос [a].md`]: '# 1\n' }
    for (const [path, text] of Object.entries(first)) write(path, text)
    await save.signal(PROJECT)
    merge({ ...first, 'README.md': '# demo, changed in main\n', 'docs/product/roadmap/map.md': '# roadmap, changed in main\n' })
    fetch()
    expect(() => execFileSync('git', ['-C', repo, 'checkout', '-q', '--detach', 'origin/main'], { stdio: 'ignore' })).toThrow()
    bringToMain(queue.snapshot().items[0]!.text)
    expect(git('rev-parse', 'HEAD')).toBe(git('rev-parse', 'origin/main'))
    expect(git('status', '--porcelain')).toBe('')
    expect(read('docs/product/roadmap/map.md')).toBe('# roadmap, changed in main\n')

    // Second save: the file is a modified tracked one.
    write(`${TOPIC}/map.md`, '# map 2\n')
    await save.signal(PROJECT)
    merge({ [`${TOPIC}/map.md`]: '# map 2\n' })
    bringToMain(queue.snapshot().items[1]!.text)
    expect(git('rev-parse', 'HEAD')).toBe(git('rev-parse', 'origin/main'))
    expect(git('status', '--porcelain')).toBe('')
  })

  it('what the Product Session changed after the save stays: an edit, a deletion, a new file, and every change outside', async () => {
    const { merged, merge } = withOrigin()
    merged({ [`${TOPIC}/old.md`]: '# old\n' })
    git('checkout', '-q', '--detach', 'origin/main')
    write(`${TOPIC}/map.md`, '# map\n')
    write(`${TOPIC}/old.md`, '# old, edited\n')
    write('docs/product/roadmap/map.md', '# roadmap, edited\n')
    const { save, queue } = signal()
    await save.signal(PROJECT)
    merge({ [`${TOPIC}/map.md`]: '# map\n', [`${TOPIC}/old.md`]: '# old, edited\n', 'docs/product/roadmap/map.md': '# roadmap, edited\n', 'src/new.ts': 'export {}\n' })
    write(`${TOPIC}/map.md`, '# map, edited after the save\n')
    write('docs/product/roadmap/map.md', '# roadmap, edited after the save\n')
    rmSync(join(repo, TOPIC, 'old.md'))
    write(`${TOPIC}/late.md`, '# late\n')
    write('notes.txt', 'not of the Product Session\n')
    bringToMain(queue.snapshot().items[0]!.text)
    expect(git('rev-parse', 'HEAD')).toBe(git('rev-parse', 'origin/main'))
    expect(read(`${TOPIC}/map.md`)).toBe('# map, edited after the save\n')
    expect(read('docs/product/roadmap/map.md')).toBe('# roadmap, edited after the save\n')
    expect(git('status', '--porcelain', '-uall').trimEnd().split('\n')).toEqual([` M ${TOPIC}/map.md`, ` D ${TOPIC}/old.md`, ' M docs/product/roadmap/map.md', `?? ${TOPIC}/late.md`, '?? notes.txt'])
    // The next signal names just those.
    await save.signal(PROJECT)
    expect(namedFiles(queue.snapshot().items[1]!.text).changed).toEqual([`${TOPIC}/late.md (new)`, `${TOPIC}/map.md (modified)`, `${TOPIC}/old.md (deleted)`, 'docs/product/roadmap/map.md (modified)'])
  })

  it('a copy older than main and a copy main has removed stay on the disk', async () => {
    const { merged } = withOrigin()
    merged({ [`${TOPIC}/draft.md`]: '# draft\n', [`${TOPIC}/gone.md`]: '# gone\n' })
    write(`${TOPIC}/draft.md`, '# draft\n')
    write(`${TOPIC}/gone.md`, '# gone\n')
    merged({ [`${TOPIC}/draft.md`]: '# draft, moved\n', [`${TOPIC}/gone.md`]: null })
    const { save, queue } = signal()
    await save.signal(PROJECT)
    bringToMain(queue.snapshot().items[0]!.text)
    expect(git('rev-parse', 'HEAD')).toBe(git('rev-parse', 'origin/main'))
    expect(read(`${TOPIC}/draft.md`)).toBe('# draft\n')
    expect(read(`${TOPIC}/gone.md`)).toBe('# gone\n')
  })

  it('an ignored copy under docs/product that main has is kept too', async () => {
    const { merge } = withOrigin()
    writeFileSync(join(repo, '.git', 'info', 'exclude'), '*.html\n')
    write(`${TOPIC}/map.md`, '# map\n')
    write(`${TOPIC}/prototype.html`, '<p>mine</p>\n')
    const { save, queue } = signal()
    await save.signal(PROJECT)
    merge({ [`${TOPIC}/map.md`]: '# map\n', [`${TOPIC}/prototype.html`]: '<p>of main</p>\n' })
    bringToMain(queue.snapshot().items[0]!.text)
    expect(read(`${TOPIC}/prototype.html`)).toBe('<p>mine</p>\n')
  })

  it('on the branch main the checkout fast-forwards', async () => {
    const { merge } = withOrigin()
    git('checkout', '-q', 'main')
    write(`${TOPIC}/map.md`, '# map\n')
    const { save, queue } = signal()
    await save.signal(PROJECT)
    merge({ [`${TOPIC}/map.md`]: '# map\n' })
    write(`${TOPIC}/map.md`, '# map, edited\n')
    bringToMain(queue.snapshot().items[0]!.text, 'merge')
    expect(git('symbolic-ref', 'HEAD').trim()).toBe('refs/heads/main')
    expect(git('rev-parse', 'HEAD')).toBe(git('rev-parse', 'origin/main'))
    expect(git('status', '--porcelain')).toBe(` M ${TOPIC}/map.md\n`)
  })

  it('an edit outside docs/product that main changed too: git refuses and nothing is lost; the commands work once it is gone', async () => {
    const { merge } = withOrigin()
    write(`${TOPIC}/map.md`, '# map\n')
    write(`${TOPIC}/same.md`, '# same\n')
    write('README.md', '# demo, edited here\n')
    const { save, queue } = signal()
    await save.signal(PROJECT)
    const head = git('rev-parse', 'HEAD')
    merge({ [`${TOPIC}/map.md`]: '# map\n', [`${TOPIC}/same.md`]: '# same\n', 'README.md': '# demo, changed in main\n' })
    write(`${TOPIC}/map.md`, '# map, edited\n')
    const { text } = queue.snapshot().items[0]!
    expect(() => bringToMain(text)).toThrow(/README\.md/)
    expect(git('rev-parse', 'HEAD')).toBe(head)
    expect(read('README.md')).toBe('# demo, edited here\n')
    expect(read(`${TOPIC}/map.md`)).toBe('# map, edited\n')
    // Main moves on before the second try: the index entries of the first are not in its way.
    merge({ [`${TOPIC}/map.md`]: '# map 2\n', [`${TOPIC}/same.md`]: '# same 2\n' })
    write('README.md', '# demo\n')
    bringToMain(text)
    expect(git('rev-parse', 'HEAD')).toBe(git('rev-parse', 'origin/main'))
    expect(git('status', '--porcelain')).toBe(` M ${TOPIC}/map.md\n M ${TOPIC}/same.md\n`)
    expect(read(`${TOPIC}/map.md`)).toBe('# map, edited\n')
  })

  it('with nothing changed under docs/product any more, an empty list of paths resets nothing', async () => {
    const { merge } = withOrigin()
    write(`${TOPIC}/map.md`, '# map\n')
    const { save, queue } = signal()
    await save.signal(PROJECT)
    rmSync(join(repo, TOPIC), { recursive: true })
    merge({ 'src/new.ts': 'export {}\n' })
    const { text } = queue.snapshot().items[0]!
    const head = git('rev-parse', 'HEAD')
    for (const command of commandsOf(text).slice(0, 2)) runCommand(command)
    // What GNU xargs runs on the empty list; the xargs of macOS runs nothing.
    runCommand(commandsOf(text)[1]!.split('| xargs -0 ')[1]!)
    expect(git('rev-parse', 'HEAD')).toBe(head)
    expect(git('status', '--porcelain')).toBe('')
    bringToMain(text)
    expect(git('status', '--porcelain')).toBe('')
  })
})
