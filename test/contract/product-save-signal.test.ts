// The save signal of a Product Session (src/main/product/save-signal.ts; Epic worfy-product-session,
// ticket 04) over a real git repository: changes under docs/product/ and `product_save` put one message
// with the changed files into the Orchestrator's queue; closing the Product Session's Node does the same;
// no changes, the same changes again, and Silent mode put none; git is asked only reads. The files are compared
// with main (worfy-polish ticket 198): those equal to it are not named, those older than it are named apart, and
// the commands at the end of the message bring the checkout to main with every later edit in place. «Save» of the
// Epic overview (worfy-epic-overview ticket 11) extends the message past docs/product: the edits' paths, the version
// of main each was made on, their texts; those main changed since are named apart; no edit, no message.
import { execFileSync, spawnSync } from 'node:child_process'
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
import { SaveSignal, saveAnswer, type OverviewEdit, type SaveSignalDeps } from '../../src/main/product/save-signal'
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

  it('a message taken off the queue is sent again only on again: true, and the answer tells the agent so (worfy-polish ticket 445)', async () => {
    const { save, queue } = signal()
    writeFileSync(join(repo, 'docs', 'product', 'roadmap', 'map.md'), '# Roadmap, edited\n')
    const call = mindMapToolCaller({ productFolder: join(repo, 'docs', 'product'), save: async (again) => saveAnswer(await save.signal(PROJECT, { again })) })
    const said = async (args: object) => (await call('product_save', args)).content[0] as { text: string }
    expect((await said({})).text).toContain('Asked the Orchestrator')
    const [first] = queue.snapshot().items
    queue.remove(first!.id)

    const already = (await said({})).text
    expect(already).toContain('already asked to save these changes')
    expect(already).toContain('product_save with again: true')
    expect((await said({ again: false })).text).toBe(already)
    expect(queue.size).toBe(0)

    expect((await said({ again: true })).text).toContain('Asked the Orchestrator')
    expect(queue.snapshot().items.map((each) => each.text)).toEqual([first!.text])
    expect((await said({})).text).toBe(already)
    expect(queue.size).toBe(1)
  })

  it('the same edit made again after a clean state is sent again: "nothing" forgets the last message', async () => {
    const { save, queue, gitCalls } = signal()
    const map = join(repo, 'docs', 'product', 'roadmap', 'map.md')
    writeFileSync(map, '# Roadmap, edit C\n')
    expect((await save.signal(PROJECT)).kind).toBe('sent')
    expect(queue.size).toBe(1)
    // The edit is undone: the file is back at the committed version, nothing to save.
    git('checkout', '--', 'docs/product/roadmap/map.md')
    expect(await save.signal(PROJECT)).toEqual({ kind: 'nothing' })
    // The very same edit again is a new change to save, not the one already sent.
    writeFileSync(map, '# Roadmap, edit C\n')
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

/** The commands of the message, its indented lines: one script, pasted whole. */
const scriptOf = (text: string): string => text.split('\n').filter((line) => line.startsWith('    ')).map((line) => line.slice(4)).join('\n')

/** Runs the message's script in the Project's folder, in the shell the Orchestrator's agent has. */
function runScript(text: string, folder = repo, env: Record<string, string> = {}): { ok: boolean; out: string } {
  const script = scriptOf(text)
  expect(script).not.toBe('')
  const run = spawnSync(gitBash(), ['-c', script], { cwd: folder, encoding: 'utf8', env: { ...process.env, ...env, GIT_CONFIG_NOSYSTEM: '1' } })
  return { ok: run.status === 0, out: `${run.stdout}${run.stderr}` }
}

/** Runs the script; the checkout is on main after it. */
function bringToMain(text: string, folder = repo): void {
  expect(runScript(text, folder)).toMatchObject({ ok: true })
  expect(git('rev-parse', 'HEAD')).toBe(git('rev-parse', 'origin/main'))
}

/** All a refusal must leave as it was: where HEAD is, the index, and what git says of the working tree. */
const stateOf = () => ({ head: git('rev-parse', 'HEAD'), on: git('rev-parse', '--symbolic-full-name', 'HEAD'), index: git('ls-files', '-s'), status: git('status', '--porcelain', '-uall') })

/** Runs the script, which refuses with `reason` and changes nothing. */
function refuses(text: string, reason: string | RegExp): string {
  const before = stateOf()
  const { ok, out } = runScript(text)
  expect(out).toMatch(reason)
  expect(ok).toBe(false)
  expect(stateOf()).toEqual(before)
  return out
}

/** Gives the first Project an `origin` on the disk and a second clone, where the docs PRs are made; detaches HEAD. */
function withOrigin(branch = 'main') {
  const origin = join(scratch, 'origin.git')
  const clone = join(scratch, 'orchestrator')
  execFileSync('git', ['init', '-q', '--bare', '-b', branch, origin])
  if (branch !== 'main') git('branch', '-q', '-m', 'main', branch)
  git('remote', 'add', 'origin', origin)
  git('push', '-q', 'origin', branch)
  git('fetch', '-q', 'origin')
  git('checkout', '-q', '--detach', `origin/${branch}`)
  gitIn(scratch, 'clone', '-q', origin, clone)
  /** A commit on the branch the second clone is on: each file with its new text, or null for one it removes. */
  const commit = (files: Readonly<Record<string, string | null>>): void => {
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
  }
  /** A PR merged into main as one commit. */
  const merge = (files: Readonly<Record<string, string | null>>): void => {
    commit(files)
    gitIn(clone, 'push', '-q', 'origin', branch)
  }
  /** A PR merged into main with a merge commit: each element is one commit of the PR. */
  const mergeCommit = (...commits: Readonly<Record<string, string | null>>[]): void => {
    gitIn(clone, 'checkout', '-q', '-b', 'pr')
    for (const files of commits) commit(files)
    gitIn(clone, 'checkout', '-q', branch)
    gitIn(clone, 'merge', '-q', '--no-ff', '-m', 'merge', 'pr')
    gitIn(clone, 'branch', '-q', '-D', 'pr')
    gitIn(clone, 'push', '-q', 'origin', branch)
  }
  /** What the app's own fetch of the main branch brings (ADR-0107); the signal itself never fetches. */
  const fetch = (): void => void git('fetch', '-q', 'origin')
  const merged = (files: Readonly<Record<string, string | null>>): void => {
    merge(files)
    fetch()
  }
  return { merge, merged, mergeCommit, fetch }
}

/** The text of the message a save signal of the Project sends now. */
async function messageNow(overrides: Partial<SaveSignalDeps> = {}): Promise<string> {
  const { save, queue } = signal(overrides)
  expect(await save.signal(PROJECT)).toMatchObject({ kind: 'sent' })
  return queue.snapshot().items[0]!.text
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
    expect(scriptOf(first)).toBe('')

    withOrigin()
    const failing = signal({ git: (args) => (args.includes('ls-tree') ? Promise.reject(new Error('fatal: bad object\nmore')) : runGit(args)) })
    await failing.save.signal(PROJECT)
    const second = failing.queue.snapshot().items[0]!.text
    expect(namedFiles(second).changed).toEqual(['docs/product/roadmap/map.md (modified)'])
    expect(reasonLine.exec(second)![1]).toBe('fatal: bad object')
    expect(scriptOf(second)).toBe('')
  })

  it('a Project merged locally (local-green) is compared with its local main, whatever branch the folder is on, and gets no commands', async () => {
    const layout = () => Promise.resolve({ mode: 'full', failed: false, finish: 'local-green' } as const)
    write('docs/product/roadmap/map.md', '# changed\n')
    const onMain = await messageNow({ layout })
    expect(namedFiles(onMain).changed).toEqual(['docs/product/roadmap/map.md (modified)'])
    expect(onMain).not.toContain('Could not compare')
    // The local main has the file already; HEAD, on a Ticket's branch or detached, does not.
    git('commit', '-q', '-a', '-m', 'saved')
    git('checkout', '-q', '-b', 'demo/01', 'HEAD~1')
    write('docs/product/roadmap/map.md', '# changed\n')
    write(`${TOPIC}/map.md`, '# new\n')
    for (const where of ['a Ticket branch', 'detached'] as const) {
      if (where === 'detached') git('checkout', '-q', '--detach')
      const text = await messageNow({ layout })
      expect(namedFiles(text).changed).toEqual([`${TOPIC}/map.md (new)`])
      expect(text).not.toContain('Could not compare')
      expect(scriptOf(text)).toBe('')
    }
    expect(await messageNow({ layout: () => Promise.resolve({ mode: 'full', failed: false, finish: 'local-green', mainBranch: 'trunk' }) })).toContain('Could not compare these files with main: the main branch does not resolve.')
  })

  it('merged locally in a repository on `master`: compared with it, though the Profile names no branch (worfy-polish ticket 509)', async () => {
    const layout = () => Promise.resolve({ mode: 'full', failed: false, finish: 'local-green' } as const)
    write('docs/product/roadmap/map.md', '# changed\n')
    git('commit', '-q', '-a', '-m', 'saved')
    git('branch', '-m', 'master')
    git('checkout', '-q', '-b', 'demo/01', 'HEAD~1')
    write('docs/product/roadmap/map.md', '# changed\n')
    write(`${TOPIC}/map.md`, '# new\n')
    const text = await messageNow({ layout })
    expect(namedFiles(text).changed).toEqual([`${TOPIC}/map.md (new)`])
    expect(text).not.toContain('Could not compare')
  })

  it('main with merge commits: what the merges brought are its versions, the commits inside a PR are not', async () => {
    const { mergeCommit, fetch } = withOrigin()
    mergeCommit({ [`${TOPIC}/map.md`]: '# v1\n' })
    mergeCommit({ [`${TOPIC}/map.md`]: '# between\n' }, { [`${TOPIC}/map.md`]: '# v2\n' })
    fetch()
    write(`${TOPIC}/map.md`, '# between\n')
    expect(namedFiles(await messageNow())).toEqual({ changed: [`${TOPIC}/map.md (modified)`], older: [] })
    write(`${TOPIC}/map.md`, '# v1\n')
    expect(namedFiles(await messageNow())).toEqual({ changed: [], older: [`${TOPIC}/map.md`] })
  })

  it('a file deleted in the index that is on the disk is named once', async () => {
    git('rm', '-q', '--cached', 'docs/product/roadmap/map.md')
    expect(namedFiles(await messageNow()).changed).toEqual(['docs/product/roadmap/map.md (modified)'])
  })

  it('a Project in a subfolder of its repository: paths, topics and edits are those of the Project folder, and so are the commands', async () => {
    const { merge, merged } = withOrigin()
    const app = join(repo, 'packages', 'app')
    merged({ 'packages/app/docs/product/pricing/map.md': '# 1\n', 'packages/app/docs/product/pricing/old.md': '# 1\n' })
    merged({ 'packages/app/docs/product/pricing/old.md': '# 2\n' })
    git('checkout', '-q', '--detach', 'origin/main')
    write('packages/app/docs/product/pricing/map.md', '# edited\n')
    write('packages/app/docs/product/pricing/old.md', '# 1\n')
    const { save, queue } = signal({ projectRoot: () => app })
    expect(await save.signal(PROJECT)).toMatchObject({ kind: 'sent', topics: ['pricing'] })
    const first = queue.snapshot().items[0]!.text
    expect(namedFiles(first)).toEqual({ changed: ['docs/product/pricing/map.md (modified)'], older: ['docs/product/pricing/old.md'] })
    // A new edit of the same file is a new change.
    write('packages/app/docs/product/pricing/map.md', '# edited again\n')
    expect(await save.signal(PROJECT)).toMatchObject({ kind: 'sent' })
    merge({ 'packages/app/docs/product/pricing/map.md': '# edited\n', 'packages/app/docs/product/pricing/old.md': '# 3\n' })
    bringToMain(first, app)
    expect(git('status', '--porcelain')).toBe(' M packages/app/docs/product/pricing/map.md\n M packages/app/docs/product/pricing/old.md\n')
    expect(read('packages/app/docs/product/pricing/map.md')).toBe('# edited again\n')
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

  // xargs of Git Bash counts the environment against its 32000 bytes and ran no git at all (worfy-polish 200).
  it('a large environment of the shell does not stop the commands', async () => {
    const { merge } = withOrigin()
    write(`${TOPIC}/map.md`, '# map\n')
    const text = await messageNow()
    merge({ [`${TOPIC}/map.md`]: '# map\n' })
    expect(runScript(text, repo, { WORFY_TEST_FILLER_A: 'x'.repeat(16_000), WORFY_TEST_FILLER_B: 'x'.repeat(16_000) })).toMatchObject({ ok: true })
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

  it('on the branch main, here develop without origin/HEAD, the branch moves', async () => {
    const { merge } = withOrigin('develop')
    // A fetch of a newer git makes origin/HEAD by itself; an older one ignores the setting and makes none.
    git('config', 'remote.origin.followRemoteHEAD', 'never')
    const originHead = () => git('for-each-ref', 'refs/remotes/origin/HEAD')
    if (originHead() !== '') git('symbolic-ref', '--delete', 'refs/remotes/origin/HEAD')
    expect(originHead()).toBe('')
    git('checkout', '-q', 'develop')
    write(`${TOPIC}/map.md`, '# map\n')
    const text = await messageNow({ layout: () => Promise.resolve({ mode: 'full', failed: false, mainBranch: 'origin/develop' }) })
    merge({ [`${TOPIC}/map.md`]: '# map\n' })
    write(`${TOPIC}/map.md`, '# map, edited\n')
    expect(runScript(text)).toMatchObject({ ok: true })
    expect(git('symbolic-ref', 'HEAD').trim()).toBe('refs/heads/develop')
    expect(git('rev-parse', 'HEAD')).toBe(git('rev-parse', 'origin/develop'))
    expect(git('status', '--porcelain')).toBe(` M ${TOPIC}/map.md\n`)
  })

  it('an edit outside docs/product that main changed too: git refuses and nothing is lost; the commands work once it is gone', async () => {
    const { merge } = withOrigin()
    write(`${TOPIC}/map.md`, '# map\n')
    write(`${TOPIC}/same.md`, '# same\n')
    write('README.md', '# demo, edited here\n')
    const text = await messageNow()
    merge({ [`${TOPIC}/map.md`]: '# map\n', [`${TOPIC}/same.md`]: '# same\n', 'README.md': '# demo, changed in main\n' })
    write(`${TOPIC}/map.md`, '# map, edited\n')
    expect(refuses(text, 'Not moved: git refused')).toContain('README.md')
    expect(read('README.md')).toBe('# demo, edited here\n')
    expect(read(`${TOPIC}/map.md`)).toBe('# map, edited\n')
    // Main moves on before the second try: the index entries of the first are not in its way.
    merge({ [`${TOPIC}/map.md`]: '# map 2\n', [`${TOPIC}/same.md`]: '# same 2\n' })
    write('README.md', '# demo\n')
    bringToMain(text)
    expect(git('status', '--porcelain')).toBe(` M ${TOPIC}/map.md\n M ${TOPIC}/same.md\n`)
    expect(read(`${TOPIC}/map.md`)).toBe('# map, edited\n')
  })

  it('with nothing to name and nothing changed under docs/product any more, the checkout still moves', async () => {
    const { merge, merged } = withOrigin()
    merged({ [`${TOPIC}/draft.md`]: '# draft\n' })
    merged({ [`${TOPIC}/draft.md`]: null })
    write(`${TOPIC}/draft.md`, '# draft\n')
    const text = await messageNow()
    expect(namedFiles(text)).toEqual({ changed: [], older: [`${TOPIC}/draft.md`] })
    rmSync(join(repo, TOPIC, 'draft.md'))
    merge({ 'src/new.ts': 'export {}\n' })
    bringToMain(text)
    expect(git('status', '--porcelain')).toBe('')
  })

  it('an edit reverted to the old version after the save stays, as does a saved file renamed or deleted since', async () => {
    const { merge } = withOrigin()
    write('docs/product/roadmap/map.md', '# v2\n')
    write(`${TOPIC}/map.md`, '# map\n')
    write(`${TOPIC}/late.md`, '# late\n')
    const text = await messageNow()
    merge({ 'docs/product/roadmap/map.md': '# v2\n', [`${TOPIC}/map.md`]: '# map\n', [`${TOPIC}/late.md`]: '# late\n' })
    write('docs/product/roadmap/map.md', '# roadmap\n')
    renameSync(join(repo, TOPIC, 'map.md'), join(repo, TOPIC, 'renamed.md'))
    rmSync(join(repo, TOPIC, 'late.md'))
    bringToMain(text)
    expect(read('docs/product/roadmap/map.md')).toBe('# roadmap\n')
    expect(git('status', '--porcelain', '-uall').trimEnd().split('\n')).toEqual([` D ${TOPIC}/late.md`, ` D ${TOPIC}/map.md`, ' M docs/product/roadmap/map.md', `?? ${TOPIC}/renamed.md`])
  })

  it('a name that reads as a pattern takes only itself: its clean neighbour moves with main', async () => {
    const { merge, merged } = withOrigin()
    merged({ [`${TOPIC}/a.md`]: '# a\n' })
    git('checkout', '-q', '--detach', 'origin/main')
    write(`${TOPIC}/[a].md`, '# [a]\n')
    const text = await messageNow()
    merge({ [`${TOPIC}/[a].md`]: '# [a]\n', [`${TOPIC}/a.md`]: '# a 2\n' })
    bringToMain(text)
    expect(git('status', '--porcelain')).toBe('')
    expect(read(`${TOPIC}/a.md`)).toBe('# a 2\n')
  })

  it('merge.autoStash is not followed: a saved file edited later is never stashed', async () => {
    const { merge } = withOrigin()
    git('config', 'merge.autoStash', 'true')
    write(`${TOPIC}/map.md`, '# map\n')
    write('README.md', '# demo, edited here\n')
    const text = await messageNow()
    merge({ [`${TOPIC}/map.md`]: '# map\n', 'README.md': '# demo, changed in main\n' })
    write(`${TOPIC}/map.md`, '# map, edited\n')
    expect(refuses(text, 'Not moved: git refused')).not.toMatch(/autostash/i)
    expect(read(`${TOPIC}/map.md`)).toBe('# map, edited\n')
    expect(git('stash', 'list')).toBe('')
  })

  it('branch.main.mergeOptions=--squash is not followed: the branch itself moves, and nothing is staged', async () => {
    const { merge } = withOrigin()
    git('checkout', '-q', 'main')
    git('config', 'branch.main.mergeOptions', '--squash')
    write(`${TOPIC}/map.md`, '# map\n')
    const text = await messageNow()
    expect(text).toContain('Run each script once; if the script of an earlier save message was refused, run that one first.')
    merge({ [`${TOPIC}/map.md`]: '# map\n', 'src/new.ts': 'export {}\n' })
    bringToMain(text)
    expect(git('status', '--porcelain')).toBe('')
  })

  describe('refuses, and changes nothing', () => {
    /** A topic saved and merged, and an edit of it since: the state each refusal starts from. */
    async function saved() {
      const origin = withOrigin()
      write(`${TOPIC}/map.md`, '# map\n')
      const text = await messageNow()
      origin.merge({ [`${TOPIC}/map.md`]: '# map\n' })
      write(`${TOPIC}/map.md`, '# map, edited\n')
      return { ...origin, text }
    }

    it('on another branch', async () => {
      const { text } = await saved()
      git('checkout', '-q', '-b', 'demo/01')
      refuses(text, 'Not moved: HEAD is on another branch')
    })

    it('with a commit of the owner on a detached HEAD', async () => {
      const { text } = await saved()
      write('README.md', '# demo, edited here\n')
      git('commit', '-q', '-m', 'of the owner', 'README.md')
      refuses(text, 'Not moved: HEAD has commits that origin/main has not')
    })

    it.each(['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG'])('with %s: an operation is in progress', async (name) => {
      const { text } = await saved()
      if (name.startsWith('rebase')) mkdirSync(join(repo, '.git', name))
      else writeFileSync(join(repo, '.git', name), name === 'BISECT_LOG' ? '' : git('rev-parse', 'HEAD'))
      refuses(text, `Not moved: ${name} is there`)
    })

    /** Two commits that change README.md in two ways, the checkout detached at the first. */
    function twoEdits(): string {
      const base = git('rev-parse', 'HEAD').trim()
      write('README.md', '# one\n')
      git('commit', '-q', '-m', 'one', 'README.md')
      const one = git('rev-parse', 'HEAD').trim()
      git('checkout', '-q', '--detach', base)
      write('README.md', '# two\n')
      git('commit', '-q', '-m', 'two', 'README.md')
      return one
    }

    it('in the middle of a rebase with a conflict', async () => {
      const { text } = await saved()
      expect(() => git('-c', 'advice.mergeConflict=false', 'rebase', '-q', twoEdits())).toThrow()
      refuses(text, 'Not moved: rebase-merge is there')
    })

    it('in the middle of a merge with a conflict', async () => {
      const { text } = await saved()
      expect(() => git('merge', '-q', twoEdits())).toThrow()
      refuses(text, 'Not moved: MERGE_HEAD is there')
    })

    it('with an unmerged file and no operation that says so', async () => {
      const { text } = await saved()
      const entry = git('rev-parse', 'HEAD:README.md').trim()
      execFileSync('git', ['-C', repo, 'update-index', '--index-info'], { input: `0 ${'0'.repeat(40)}\tREADME.md\n100644 ${entry} 1\tREADME.md\n100644 ${entry} 2\tREADME.md\n100644 ${entry} 3\tREADME.md\n` })
      refuses(text, 'Not moved: a file is unmerged')
    })

    it.each([
      ['MM', 'docs/product/roadmap/map.md'],
      ['AM', `${TOPIC}/staged.md`],
      ['MM', 'README.md'],
    ])('with staged changes: %s %s', async (letters, path) => {
      const { text } = await saved()
      write(path, '# staged\n')
      git('add', '--', path)
      write(path, '# edited after it was staged\n')
      expect(git('status', '--porcelain')).toContain(`${letters} ${path}`)
      refuses(text, 'Not moved: there are staged changes')
    })

    it('with a file added by its intent only', async () => {
      const { text } = await saved()
      git('add', '-N', '--', `${TOPIC}/map.md`)
      refuses(text, 'Not moved: there are staged changes')
    })

    it('when main adds a file that is ignored here, or a file where an ignored folder is', async () => {
      const { text, merge } = await saved()
      writeFileSync(join(repo, '.git', 'info', 'exclude'), 'secret.txt\ncache\n')
      write('secret.txt', 'mine\n')
      merge({ 'secret.txt': 'of main\n' })
      expect(refuses(text, 'Not moved: git refused')).toContain('secret.txt')
      expect(read('secret.txt')).toBe('mine\n')
      rmSync(join(repo, 'secret.txt'))
      write('cache/mine.txt', 'mine\n')
      merge({ cache: 'of main\n' })
      expect(refuses(text, 'Not moved: git refused')).toContain('cache')
      expect(read('cache/mine.txt')).toBe('mine\n')
    })

    it('when main deleted a file the owner edited; the next message names it once', async () => {
      const { merge } = withOrigin()
      write(`${TOPIC}/map.md`, '# map\n')
      write('docs/product/roadmap/map.md', '# roadmap, edited\n')
      const text = await messageNow()
      merge({ [`${TOPIC}/map.md`]: '# map\n', 'docs/product/roadmap/map.md': null })
      expect(refuses(text, 'Not moved: git refused')).toContain('docs/product/roadmap/map.md')
      expect(namedFiles(await messageNow()).changed).toEqual(['docs/product/roadmap/map.md (new)'])
    })

    it('when origin cannot be fetched', async () => {
      const { text } = await saved()
      git('remote', 'set-url', 'origin', join(scratch, 'nowhere.git'))
      refuses(text, 'Not moved: git fetch failed')
    })
  })
})

describe('«Save» of the Epic overview: the unsaved edits outside docs/product (worfy-epic-overview ticket 11)', () => {
  const MAIN = { ref: 'refs/remotes/origin/main', sha: 'c'.repeat(40), fetchBranch: 'main' }
  const spec: OverviewEdit = { path: '.scratch/demo-shop/spec.md', base: 'a'.repeat(40), text: '# Spec\n\n## Problem\n\nThe owner’s edit.\n' }
  // A fence inside the text, CRLF and no newline at the end: the message still carries it whole.
  const ticket: OverviewEdit = { path: '.scratch/demo-shop/issues/02-checkout.md', base: 'b'.repeat(40), text: '# 02\r\n\r\n```ts\r\nx\r\n```\r\nlast' }

  /** The blob git stores for `text`, in a repository of `format`. */
  const blobOf = (text: string, format: 'sha1' | 'sha256' = 'sha1'): string => {
    const dir = join(scratch, `blob-${format}`)
    gitIn(scratch, 'init', '-q', `--object-format=${format}`, dir)
    return execFileSync('git', ['-C', dir, 'hash-object', '--stdin'], { input: text, encoding: 'utf8' }).trim()
  }

  it('one message with the paths, the version of main of each, its text and the blob of that text; git is not asked', async () => {
    const { save, queue, gitCalls } = signal()
    const outcome = await save.saveOverview(PROJECT, { main: MAIN, edits: [spec, ticket], conflicts: [] })
    expect(outcome).toEqual({ kind: 'sent', files: [spec.path, ticket.path], conflicts: [] })
    const { items } = queue.snapshot()
    expect(items).toHaveLength(1)
    const text = items[0]!.text
    expect(text).toMatch(/^Epic overview save request/u)
    expect(text).toContain(`origin/main at ${MAIN.sha}`)
    expect(text).toContain(`- ${spec.path}: made on ${spec.base}, new blob ${blobOf(spec.text)}`)
    expect(text).toContain(`- ${ticket.path}: made on ${ticket.base}, new blob ${blobOf(ticket.text)}, CRLF line endings, no newline at the end`)
    expect(text).toContain(`\`\`\`\n${spec.text}\`\`\`\n`)
    // The text's own fence does not close the block: the block's fence is longer.
    expect(text).toContain(`\`\`\`\`\n${ticket.text}\n\`\`\`\``)
    expect(text).toContain('docs PR')
    expect(text).toContain('Do not touch the other changes of the working tree')
    expect(text).not.toContain('docs/product')
    expect(gitCalls).toEqual([])
  })

  it('the blob of the new text in a repository of SHA-256 objects', async () => {
    const { save, queue } = signal()
    const edit = { ...spec, base: 'a'.repeat(64) }
    await save.saveOverview(PROJECT, { main: { ...MAIN, sha: 'c'.repeat(64) }, edits: [edit], conflicts: [] })
    expect(queue.snapshot().items[0]!.text).toContain(`new blob ${blobOf(spec.text, 'sha256')}`)
  })

  it('an edit whose file main changed after its version is named apart, without its text, and not asked to be saved', async () => {
    const { save, queue } = signal()
    const moved = 'd'.repeat(40)
    const outcome = await save.saveOverview(PROJECT, { main: MAIN, edits: [ticket], conflicts: [{ path: spec.path, base: spec.base, main: moved }, { path: 'docs/notes.md', base: spec.base, main: null }] })
    expect(outcome).toEqual({ kind: 'sent', files: [ticket.path], conflicts: [spec.path, 'docs/notes.md'] })
    const text = queue.snapshot().items[0]!.text
    const apart = text.slice(text.indexOf('Changed in main after the version of the edit'))
    expect(apart).toContain(`- ${spec.path}: made on ${spec.base}, main has ${moved}`)
    expect(apart).toContain(`- docs/notes.md: made on ${spec.base}, main has no such file`)
    expect(text).not.toContain('The owner’s edit.')
    expect(text).not.toContain(`new blob ${blobOf(spec.text)}`)
  })

  it('no edit to save, or only edits main changed since: no message', async () => {
    const { save, queue } = signal()
    expect(await save.saveOverview(PROJECT, { main: MAIN, edits: [], conflicts: [] })).toEqual({ kind: 'nothing', files: [], conflicts: [] })
    expect(await save.saveOverview(PROJECT, { main: MAIN, edits: [], conflicts: [{ path: spec.path, base: spec.base, main: null }] })).toEqual({ kind: 'nothing', files: [], conflicts: [spec.path] })
    expect(queue.size).toBe(0)
  })

  it('the same edits twice make one message, a changed edit the next; under Autopilot nothing is sent', async () => {
    let unattended = false
    const { save, queue } = signal({ unattended: () => unattended })
    expect((await save.saveOverview(PROJECT, { main: MAIN, edits: [spec], conflicts: [] })).kind).toBe('sent')
    expect(await save.saveOverview(PROJECT, { main: { ...MAIN, sha: 'e'.repeat(40) }, edits: [spec], conflicts: [] })).toEqual({ kind: 'already', files: [spec.path], conflicts: [] })
    await Promise.all([save.saveOverview(PROJECT, { main: MAIN, edits: [spec], conflicts: [] }), save.saveOverview(PROJECT, { main: MAIN, edits: [spec], conflicts: [] })])
    expect(queue.size).toBe(1)
    unattended = true
    expect((await save.saveOverview(PROJECT, { main: MAIN, edits: [{ ...spec, text: `${spec.text}More.\n` }], conflicts: [] })).kind).toBe('autopilot')
    expect(queue.size).toBe(1)
    unattended = false
    expect((await save.saveOverview(PROJECT, { main: MAIN, edits: [{ ...spec, text: `${spec.text}More.\n` }], conflicts: [] })).kind).toBe('sent')
    expect(queue.size).toBe(2)
  })

  it('a message taken off the queue is sent again only when the person repeats it, and not under Autopilot (worfy-polish ticket 445)', async () => {
    let unattended = false
    const { save, queue } = signal({ unattended: () => unattended })
    const edits = { main: MAIN, edits: [spec], conflicts: [] }
    await save.saveOverview(PROJECT, edits)
    queue.remove(queue.snapshot().items[0]!.id)
    expect((await save.saveOverview(PROJECT, edits)).kind).toBe('already')
    unattended = true
    expect((await save.saveOverview(PROJECT, edits, { again: true })).kind).toBe('autopilot')
    unattended = false
    expect(queue.size).toBe(0)
    expect((await save.saveOverview(PROJECT, edits, { again: true })).kind).toBe('sent')
    expect(queue.size).toBe(1)
    expect((await save.saveOverview(PROJECT, edits)).kind).toBe('already')
  })

  it('does not change product_save: with docs/product unchanged it still has nothing to save', async () => {
    const { save, queue } = signal()
    await save.saveOverview(PROJECT, { main: MAIN, edits: [spec], conflicts: [] })
    expect(await save.signal(PROJECT)).toEqual({ kind: 'nothing' })
    expect(queue.size).toBe(1)
  })
})
