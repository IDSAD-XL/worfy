// The list of Results in main (worfy-results ticket 03; ADR-0120): src/main/ipc/results.ts registered through registerIpc
// (the wrapper the app uses) over a mocked `electron`, with the hub (src/main/results/hub.ts) over the sources the app
// uses (src/main/results/sources.ts): a real Card store over a temporary data folder, a real git repository whose
// `origin/main` the times come from, real topic folders, the real store of stories made by the button and the real
// event of a main branch that moved. Only the workflow model is a stand-in (its reader runs the Harness's
// `epic-status`): the model of the main branch commit, as the app's workflow hub keeps it.
//
// A window gets the list; each event of a source — a Card's file, a topic folder, a move of the main branch, a story
// kept — changes the list the window has; a list equal to the one before is not sent; a Project is read at most once
// per gap; a Linked machine's window sees the same list, its pictures too (ticket 13; their files: results-file.test.ts);
// nothing is written into the Project's repository.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import * as nodePath from 'node:path'
import { join, relative, resolve } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pictureAtWidth, TILE_PICTURE_WIDTH } from '../../src/shared/images'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { ResultsState } from '../../src/shared/ipc/results'
import type { LayoutNode } from '../../src/shared/layout/types'
import type { PrStoryAnswer, Story } from '../../src/shared/stories/schema'
import type { ProjectLayout } from '../../src/main/workflow/folder'
import { evidenceFileAt } from '../../src/shared/workflow/evidence'
import type { WorkflowModel } from '../../src/shared/workflow/types'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { on: () => undefined, getPath: () => tmpdir() },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
}))
vi.mock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown

interface FakeWindow {
  id: number | string
  sent: ResultsState[]
  send: (channel: string, payload: unknown) => void
  once: (event: string, listener: () => void) => void
  isDestroyed: () => boolean
  destroy: () => void
}

function makeWindow(id: number | string): FakeWindow {
  const sent: ResultsState[] = []
  const destroyed: (() => void)[] = []
  let gone = false
  return {
    id,
    sent,
    send: (channel, payload) => {
      if (channel === `${IPC_CHANNEL_PREFIX}results.changed`) sent.push(payload as ResultsState)
    },
    once: (event, listener) => {
      if (event === 'destroyed') destroyed.push(listener)
    },
    isDestroyed: () => gone,
    destroy: () => {
      gone = true
      for (const listener of destroyed) listener()
    },
  }
}

const PROJECT = 'demo-0000000a'
const PNG = Buffer.from('89504e470d0a1a0a', 'hex')
const HEAD = 'a'.repeat(40)
const ANSWERS = join(import.meta.dirname, '..', 'fixtures', 'code-story-answers')

let scratch: string
let root: string
let dataDir: string
let handlers: Map<string, Listener>
let hub: import('../../src/main/results/hub').ResultsHub
let cards: import('../../src/main/cards/store').CardStore
let cardData: import('../../src/main/cards/data').CardDataStore
let pictures: import('../../src/main/results/card-pictures').CardPictures
let model: WorkflowModel
/** The workflow hub's subscribers of the list, by root. */
let following: Map<string, Set<string | number>>
let mainRefMoved: (root: string) => void
/** The git commands the list ran, and how often it asked for the Project's layout (each read, each listing of the topics). */
let gitCalls: (readonly string[])[]
let layoutAsked: number
let layoutOf: (root: string) => ProjectLayout
let saveStory: typeof import('../../src/main/stories/store').saveStory
/** The parts the hub's sources are made of; a test that changes one part builds its own sources from the rest. */
let parts: import('../../src/main/results/sources').ResultsParts

/** git in the fixture repository, with the commit time `at`. */
function git(args: string[], at = '2026-11-01T00:00:00Z'): string {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at },
  })
}

function write(path: string, text: string | Buffer): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

/** Commits everything at `at` and moves `origin/main` there; answers the commit. */
function commitToMain(message: string, at: string): string {
  git(['add', '-A'], at)
  git(['commit', '-q', '-m', message], at)
  const sha = git(['rev-parse', 'HEAD']).trim()
  git(['update-ref', 'refs/remotes/origin/main', sha])
  return sha
}

const ticket = (evidence: string[]) =>
  ({
    epic: 'e',
    num: 3,
    title: 'The list',
    pr: 41,
    evidence: [{ index: 1, text: 'Shown', checked: false, manual: true, needs: null, errors: [], line: 8, state: 'verified', reason: null, evidence: evidence.map((file) => ({ kind: 'screenshot', verdict: 'pass', ref: `\`../evidence/${file}\``, platform: 'mac', copy: 'dev', sha: 'abcdef1', scrub: null, line: 9 })) }],
  }) as unknown as WorkflowModel['tickets'][number]

function modelOf(sha: string, stories: { kind: 'pr' | 'epic'; path: string; ticket: string | null }[] = []): WorkflowModel {
  return {
    root,
    epics: [{ epic: 'e', title: 'Epic E', stories: stories.map((story) => ({ ...story, version: 'v' })) }] as unknown as WorkflowModel['epics'],
    tickets: [ticket(['03-panel-light.png', '03-panel-dark.png'])],
    error: null,
    branchErrors: [],
    source: { ref: 'refs/remotes/origin/main', sha, updatedAt: null, notice: null },
  }
}

const prStory = (title: string): Story => ({
  kind: 'pr',
  header: { title, epic: 'e', ticket: '03', pr: 41, language: 'en', commit: HEAD },
  ...(JSON.parse(readFileSync(join(ANSWERS, 'pr-en.json'), 'utf8')) as PrStoryAnswer),
})

async function call(channel: string, from: FakeWindow, input?: unknown): Promise<IpcResult<unknown>> {
  const listener = handlers.get(IPC_CHANNEL_PREFIX + channel)
  if (!listener) throw new Error(`no handler for ${channel}`)
  const event = { senderFrame: { url: APP_URL }, sender: from } as unknown as IpcMainInvokeEvent
  return (await listener(event, input)) as IpcResult<unknown>
}

async function list(from: FakeWindow): Promise<ResultsState> {
  const result = await call('results.get', from, { projectId: PROJECT })
  if (!result.ok) throw new Error(result.error)
  return result.value as ResultsState
}

const byId = (state: ResultsState | undefined, id: string) => state?.results.find((result) => result.id === id)
const lastOf = (window: FakeWindow): ResultsState | undefined => window.sent.at(-1)
const settle = (time: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, time))

/** Every file under `dir` with its size and modification time. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (current: string) => {
    for (const name of readdirSync(current)) {
      const path = join(current, name)
      const stat = statSync(path)
      out[relative(dir, path)] = `${stat.size}:${stat.mtimeMs}`
      if (stat.isDirectory()) walk(path)
    }
  }
  walk(dir)
  return out
}

let firstSha: string

beforeEach(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-results-')))
  root = join(scratch, 'repo')
  dataDir = join(scratch, 'data', PROJECT)
  mkdirSync(root, { recursive: true })
  git(['init', '-q', '-b', 'main'])
  write(join(root, '.scratch', 'e', 'evidence', '03-panel-light.png'), PNG)
  write(join(root, '.scratch', 'e', 'evidence', '03-panel-dark.png'), PNG)
  write(join(root, 'docs', 'product', 'parity', 'prototype-panel.html'), '<!doctype html><title>The panel</title>\n')
  write(join(root, 'docs', 'product', 'parity', 'map.md'), '# Parity\n')
  firstSha = commitToMain('first', '2026-11-01T00:00:00Z')
  write(join(dataDir, 'cards', 'c1', 'index.html'), '<!doctype html><title>Plan</title>\n')

  model = modelOf(firstSha)
  following = new Map()
  process.env.WORFY_DATA_DIR = join(scratch, 'data')
  vi.resetModules()
  const { CardStore } = await import('../../src/main/cards/store')
  const { ResultsHub } = await import('../../src/main/results/hub')
  const { ResultSources } = await import('../../src/main/results/sources')
  const { fullLayout } = await import('../../src/main/workflow/folder')
  const mainRef = await import('../../src/main/workflow/main-ref')
  mainRefMoved = mainRef.mainRefMoved
  ;({ saveStory } = await import('../../src/main/stories/store'))
  gitCalls = []
  layoutAsked = 0
  layoutOf = (at) => ({ ...fullLayout(at), finish: 'pr-green-ci' })
  cards = new CardStore({ dataDirOf: () => dataDir, projectIds: () => [PROJECT], delayMs: 20 })
  const { CardPictures } = await import('../../src/main/results/card-pictures')
  const data = await import('../../src/main/cards/data')
  cardData = new data.CardDataStore(() => dataDir)
  const sources = await import('../../src/main/results/sources')
  // The pictures of the Cards (ticket 07): the real module over this data folder; the snapshot session is not asked here.
  pictures = new CardPictures({
    folders: () => ({ dataDir, cardsDir: join(dataDir, 'cards') }),
    nodeSize: () => null,
    cardData: () => null,
    workflow: () => Promise.resolve(null),
    changedAt: (_projectId, cardId) => sources.newestChange(join(dataDir, 'cards', cardId)),
    theme: () => 'light',
    session: () => {
      throw new Error('no snapshot session in this test')
    },
  })
  const node = { id: 'c1', kind: 'card', x: 0, y: 0, data: { lastEditor: 'session-1', links: [{ epic: 'e', num: 3 }] } } as unknown as LayoutNode
  hub = new ResultsHub(
    new ResultSources((parts = {
      project: (id) => {
        if (id !== PROJECT) throw new Error(`no Project ${id}`)
        return { id, root, dataDir }
      },
      layout: (at) => {
        layoutAsked++
        return Promise.resolve(layoutOf(at))
      },
      git: (cwd, args) => {
        gitCalls.push(args)
        return mainRef.runGit(cwd, args)
      },
      cards,
      nodes: () => [node],
      workflow: {
        open: (at, subscriber) => {
          following.set(at, (following.get(at) ?? new Set()).add(subscriber.id))
          return Promise.resolve(model)
        },
        close: (at, id) => Promise.resolve(following.get(at)?.delete(id) ?? false),
        model: () => Promise.resolve(model),
      },
      topicsPollMs: 50,
      pictures,
      onCardDataSet: data.onCardDataSet,
    })),
    { gapMs: 150, now: () => Date.now() },
  )
  const { registerIpc, appUrlMatcher } = await import('../../src/main/ipc/index')
  const module = await import('../../src/main/ipc/results')
  handlers = new Map()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener as Listener) },
    { modules: { './results.ts': () => Promise.resolve(module.resultsHandlers(() => hub)) }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) },
  )
})

afterEach(async () => {
  hub.close()
  await cards.close()
  delete process.env.WORFY_DATA_DIR
  removeTestTree(scratch)
})

describe('results.get', () => {
  it('answers every Result of the Project, newest first, each with its time and where it comes from', async () => {
    const state = await list(makeWindow(1))
    expect(state.projectId).toBe(PROJECT)
    expect(state.results.map((result) => result.id)).toEqual(['card:c1', 'prototype:parity/prototype-panel.html', 'screenshot:e/evidence/03-panel-light.png'])
    // The Card: the last change of its files, the Session that edited it last and the Ticket it is linked to.
    expect(byId(state, 'card:c1')).toMatchObject({ kind: 'card', title: 'Plan', origin: { session: 'session-1', epic: 'e', ticket: 3 }, open: { kind: 'card', cardId: 'c1' } })
    expect(Date.parse(byId(state, 'card:c1')!.at)).toBeCloseTo(statSync(join(dataDir, 'cards', 'c1', 'index.html')).mtimeMs, -1)
    // The prototype is the version main has: the commit that brought it, not its time on disk.
    expect(byId(state, 'prototype:parity/prototype-panel.html')).toMatchObject({ title: 'The panel', at: '2026-11-01T00:00:00.000Z', origin: { topic: 'parity' }, open: { kind: 'file', path: 'docs/product/parity/prototype-panel.html' } })
    // Both themes of the panel are one screenshot, from the commit that added the files; its Ticket and PR.
    expect(byId(state, 'screenshot:e/evidence/03-panel-light.png')).toMatchObject({
      title: 'The list',
      at: '2026-11-01T00:00:00.000Z',
      origin: { epic: 'e', ticket: 3, pr: 41 },
      image: { status: 'evidence', path: 'e/evidence/03-panel-light.png', darkPath: 'e/evidence/03-panel-dark.png', commit: firstSha },
    })
  })

  it('refuses a Project that is not in the list, and a call that comes from no window', async () => {
    expect((await call('results.get', makeWindow(1), { projectId: 'other-0000000b' })).ok).toBe(false)
    const listener = handlers.get(`${IPC_CHANNEL_PREFIX}results.get`)
    const result = (await listener?.({ senderFrame: { url: APP_URL } } as unknown as IpcMainInvokeEvent, { projectId: PROJECT })) as IpcResult<unknown>
    expect(result.ok).toBe(false)
    expect(hub.followed).toEqual([])
  })

  // ADR-0120, Amendment of 2026-12-06 (worfy-results ticket 13): its pictures too, whose files it asks with results.file.
  it('a window of a Linked machine sees the list as this Machine’s window does, its pictures too, in the answer and every event after it', async () => {
    const linked = makeWindow('link:machine-b/1')
    const own = makeWindow(1)
    const remote = await list(linked)
    const local = await list(own)
    expect(remote).toEqual(local)
    expect(byId(remote, 'screenshot:e/evidence/03-panel-light.png')?.image).toMatchObject({ status: 'evidence', darkPath: 'e/evidence/03-panel-dark.png' })

    write(join(root, 'docs', 'product', 'parity', 'second.html'), '<title>Second</title>')
    await vi.waitFor(() => expect(byId(lastOf(linked), 'prototype:parity/second.html')).toBeDefined(), { timeout: ms(3000), interval: 20 })
    await vi.waitFor(() => expect(lastOf(own)).toEqual(lastOf(linked)), { timeout: ms(3000), interval: 20 })
    for (const state of linked.sent) for (const result of state.results) expect(result.image).not.toEqual({ status: 'none', reason: 'other-machine' })
  })

  // A Card whose folder the Card store does not count as there — a link out of this Machine, or gone — is no Result, though
  // a folder of that name is on the disk: the list does not walk it.
  it('leaves out a Card the Card store says is not there, though its folder is on the disk', async () => {
    const { ResultSources } = await import('../../src/main/results/sources')
    const store = parts.cards
    const sources = new ResultSources({
      ...parts,
      cards: {
        list: async (projectId) => (await store.list(projectId)).map((info) => (info.cardId === 'c1' ? { ...info, exists: false } : info)),
        cardDir: (projectId, cardId) => store.cardDir(projectId, cardId),
        onChange: (listener) => store.onChange(listener),
        watch: (projectId) => store.watch(projectId),
      },
    })
    expect(statSync(join(dataDir, 'cards', 'c1', 'index.html')).isFile()).toBe(true)
    expect((await sources.read(PROJECT)).map((result) => result.id)).toEqual(['prototype:parity/prototype-panel.html', 'screenshot:e/evidence/03-panel-light.png'])
  })

  // The Product Session folder is a link to a share of another host (a UNC path): nothing in it is read, the rest of the
  // list is. The walk of the links runs under Windows path rules only (walkLinks of src/main/remote-links.ts), so the
  // sources get the Windows separator over this machine's own path functions: on Windows that is its path rules as they
  // are; elsewhere the files are still found on this disk, and the walk asks the stand-in links below.
  it('reads no prototype when the Product Session folder is a link to a share of another host', async () => {
    const { ResultSources } = await import('../../src/main/results/sources')
    const product = resolve(root, 'docs', 'product')
    const asked: string[] = []
    const read: string[] = []
    const sources = new ResultSources({
      ...parts,
      paths: { ...nodePath, sep: '\\' },
      links: {
        isLink: (path) => {
          asked.push(path)
          return Promise.resolve(resolve(path) === product)
        },
        readlink: (path) => {
          read.push(path)
          return Promise.resolve('\\\\files\\share\\product')
        },
      },
    })
    expect((await sources.read(PROJECT)).map((result) => result.id)).toEqual(['card:c1', 'screenshot:e/evidence/03-panel-light.png'])
    // The walk found the link and read where it leads; it asked nothing of the share.
    expect(read.map((path) => resolve(path))).toEqual([product])
    expect(asked.some((path) => path.includes('\\\\files'))).toBe(false)
  })
})

describe('results.changed: the events of the sources', () => {
  it('a Card’s file changed: the Card comes with its new time', async () => {
    const window = makeWindow(1)
    const before = byId(await list(window), 'card:c1')!.at
    await settle(30)
    write(join(dataDir, 'cards', 'c1', 'app.js'), 'console.log(1)\n')
    await vi.waitFor(() => expect(byId(lastOf(window), 'card:c1')?.at ?? before).not.toBe(before), { timeout: ms(3000), interval: 20 })
    expect(Date.parse(byId(lastOf(window), 'card:c1')!.at)).toBeCloseTo(statSync(join(dataDir, 'cards', 'c1', 'app.js')).mtimeMs, -1)
  })

  it('a Project with no Card yet: the first Card written comes', async () => {
    removeTestTree(join(dataDir, 'cards'))
    const window = makeWindow(1)
    expect((await list(window)).results.filter((result) => result.kind === 'card')).toEqual([])
    await settle(100)
    write(join(dataDir, 'cards', 'c2', 'index.html'), '<!doctype html><title>First</title>\n')
    await vi.waitFor(() => expect(byId(lastOf(window), 'card:c2')).toMatchObject({ kind: 'card', title: 'First' }), { timeout: ms(3000), interval: 20 })
  })

  it('git log runs again only when the main branch moved: not for a Card or a topic folder that changed', async () => {
    const logs = (): number => gitCalls.filter((args) => args.includes('log')).length
    const window = makeWindow(1)
    await list(window)
    const first = logs()
    expect(first).toBe(2)
    write(join(dataDir, 'cards', 'c1', 'app.js'), 'console.log(2)\n')
    await vi.waitFor(() => expect(window.sent).toHaveLength(1), { timeout: ms(3000), interval: 20 })
    write(join(root, 'docs', 'product', 'parity', 'draft.html'), '<title>Draft</title>')
    await vi.waitFor(() => expect(byId(lastOf(window), 'prototype:parity/draft.html')).toBeDefined(), { timeout: ms(3000), interval: 20 })
    expect(logs()).toBe(first)

    write(join(root, '.scratch', 'e', 'stories', '03-the-list.md'), '# The list\n')
    model = modelOf(commitToMain('stories', '2026-11-05T00:00:00Z'), [{ kind: 'pr', path: 'e/stories/03-the-list.md', ticket: '03' }])
    mainRefMoved(root)
    await vi.waitFor(() => expect(byId(lastOf(window), 'story:e/stories/03-the-list.md')).toBeDefined(), { timeout: ms(3000), interval: 20 })
    expect(logs()).toBe(first + 2)
  })

  it('a prototype equal to main’s version under core.autocrlf, CRLF on disk, keeps the time of the commit that brought it', async () => {
    // As on Windows by default: git writes the file with CRLF at checkout.
    git(['config', 'core.autocrlf', 'true'])
    const file = join(root, 'docs', 'product', 'parity', 'prototype-panel.html')
    rmSync(file)
    git(['checkout', '--', 'docs/product/parity/prototype-panel.html'])
    expect(readFileSync(file, 'utf8')).toBe('<!doctype html><title>The panel</title>\r\n')
    // git itself sees no change.
    expect(git(['status', '--porcelain'])).toBe('')
    const state = await list(makeWindow(1))
    expect(byId(state, 'prototype:parity/prototype-panel.html')).toMatchObject({ title: 'The panel', at: '2026-11-01T00:00:00.000Z' })
  })

  it('a prototype whose name is in capitals has the time of the commit that brought it', async () => {
    write(join(root, 'docs', 'product', 'parity', 'Board.HTML'), '<title>Board</title>\n')
    commitToMain('board', '2026-11-02T00:00:00Z')
    const state = await list(makeWindow(1))
    expect(byId(state, 'prototype:parity/Board.HTML')).toMatchObject({ title: 'Board', at: '2026-11-02T00:00:00.000Z' })
  })

  it('Silent mode, the Tickets root outside git: each file’s time on disk; a file not on disk, or behind a link out of the root, is no Result', async () => {
    const workflow = join(scratch, 'workflow')
    const tickets = join(workflow, 'tickets')
    const onDisk = join(tickets, 'e', 'evidence', '03-on-disk.png')
    write(onDisk, PNG)
    utimesSync(onDisk, new Date('2026-11-20T00:00:00Z'), new Date('2026-11-20T00:00:00Z'))
    // A folder of the evidence that is a link to a folder outside the Tickets root (a junction on Windows).
    write(join(scratch, 'outside', '03-away.png'), PNG)
    symlinkSync(join(scratch, 'outside'), join(tickets, 'e', 'evidence', 'away'), 'junction')
    const full = layoutOf(root)
    layoutOf = () => ({ ...full, mode: 'silent', workflowFolder: workflow, ticketsRoot: tickets })
    model = { ...modelOf(firstSha), tickets: [ticket(['03-on-disk.png', '03-missing.png', 'away/03-away.png'])], source: null }

    const state = await list(makeWindow(1))
    expect(state.results.filter((result) => result.kind === 'screenshot').map((result) => result.id)).toEqual(['screenshot:e/evidence/03-on-disk.png'])
    expect(byId(state, 'screenshot:e/evidence/03-on-disk.png')).toMatchObject({ at: '2026-11-20T00:00:00.000Z', image: { status: 'evidence', commit: null } })
  })

  it('Silent mode: an Evidence picture written again under its name, its Ticket untouched, comes with its new time, so its tile asks a new address (worfy-polish ticket 229)', async () => {
    const workflow = join(scratch, 'workflow')
    const tickets = join(workflow, 'tickets')
    const shot = join(tickets, 'e', 'evidence', '03-on-disk.png')
    write(shot, PNG)
    utimesSync(shot, new Date('2026-11-20T00:00:00Z'), new Date('2026-11-20T00:00:00Z'))
    const full = layoutOf(root)
    layoutOf = () => ({ ...full, mode: 'silent', workflowFolder: workflow, ticketsRoot: tickets })
    model = { ...modelOf(firstSha), tickets: [ticket(['03-on-disk.png'])], source: null }
    const id = 'screenshot:e/evidence/03-on-disk.png'
    const tileOf = (state: ResultsState | undefined) => {
      const result = byId(state, id)!
      return pictureAtWidth(evidenceFileAt(PROJECT, 'e/evidence/03-on-disk.png', null)!, TILE_PICTURE_WIDTH, Date.parse(result.at))
    }

    const window = makeWindow(1)
    const first = await list(window)
    expect(byId(first, id)).toMatchObject({ at: '2026-11-20T00:00:00.000Z', image: { commit: null } })
    // The screenshot taken again: the workflow model does not change, only the file's bytes and time.
    write(shot, Buffer.concat([PNG, Buffer.alloc(8)]))
    utimesSync(shot, new Date('2026-11-21T00:00:00Z'), new Date('2026-11-21T00:00:00Z'))
    await vi.waitFor(() => expect(byId(lastOf(window), id)?.at).toBe('2026-11-21T00:00:00.000Z'), { timeout: ms(3000), interval: 20 })
    expect(tileOf(lastOf(window))).not.toBe(tileOf(first))
    // A file unchanged since is no event: the list is not sent again.
    const sent = window.sent.length
    await settle(200)
    expect(window.sent.length).toBe(sent)
  })

  it('a topic folder changed: a prototype not in main comes with its time on disk; an edit of one in main takes the disk time too', async () => {
    const window = makeWindow(1)
    await list(window)
    write(join(root, 'docs', 'product', 'parity', 'draft.html'), '<title>Draft</title>')
    await vi.waitFor(() => expect(byId(lastOf(window), 'prototype:parity/draft.html')).toBeDefined(), { timeout: ms(3000), interval: 20 })
    expect(Date.parse(byId(lastOf(window), 'prototype:parity/draft.html')!.at)).toBeCloseTo(statSync(join(root, 'docs', 'product', 'parity', 'draft.html')).mtimeMs, -1)

    write(join(root, 'docs', 'product', 'parity', 'prototype-panel.html'), '<!doctype html><title>The panel, edited</title>\n')
    await vi.waitFor(() => expect(byId(lastOf(window), 'prototype:parity/prototype-panel.html')?.title).toBe('The panel, edited'), { timeout: ms(3000), interval: 20 })
    expect(byId(lastOf(window), 'prototype:parity/prototype-panel.html')!.at).not.toBe('2026-11-01T00:00:00.000Z')
  })

  it('the main branch moved: a story file it added comes with the time of that commit, and so does the edited prototype it merged', async () => {
    const window = makeWindow(1)
    await list(window)
    write(join(root, '.scratch', 'e', 'stories', '03-the-list.md'), '# The list\n')
    write(join(root, 'docs', 'product', 'parity', 'prototype-panel.html'), '<!doctype html><title>The panel v2</title>\n')
    const sha = commitToMain('stories', '2026-11-05T00:00:00Z')
    model = modelOf(sha, [{ kind: 'pr', path: 'e/stories/03-the-list.md', ticket: '03' }])
    mainRefMoved(root)
    await vi.waitFor(() => expect(byId(lastOf(window), 'story:e/stories/03-the-list.md')).toBeDefined(), { timeout: ms(3000), interval: 20 })
    const state = lastOf(window)!
    expect(byId(state, 'story:e/stories/03-the-list.md')).toMatchObject({ kind: 'story', title: 'The list', at: '2026-11-05T00:00:00.000Z', origin: { epic: 'e', ticket: 3, pr: 41 }, image: { status: 'none', reason: 'story' } })
    expect(byId(state, 'prototype:parity/prototype-panel.html')).toMatchObject({ title: 'The panel v2', at: '2026-11-05T00:00:00.000Z' })
    expect(byId(state, 'screenshot:e/evidence/03-panel-light.png')?.image).toMatchObject({ commit: sha })
  })

  it('a story made by the button was kept: it comes with the time it was kept', async () => {
    const window = makeWindow(1)
    await list(window)
    // Kept a minute after now: newer than the Card written at the start of the test.
    const kept = new Date(Math.ceil(Date.now() / 1000) * 1000 + 60_000)
    saveStory(dataDir, 'owner/name#41', { story: prStory('The list, told'), colleague: false }, kept)
    await vi.waitFor(() => expect(byId(lastOf(window), 'saved-story:owner/name#41')).toBeDefined(), { timeout: ms(3000), interval: 20 })
    expect(byId(lastOf(window), 'saved-story:owner/name#41')).toMatchObject({ title: 'The list, told', at: kept.toISOString(), origin: { epic: 'e', ticket: 3, pr: 41 } })
    // Newest first: the story kept last is on top.
    expect(lastOf(window)!.results[0]!.id).toBe('saved-story:owner/name#41')
  })

  // worfy-polish ticket 586: the title is the agent's text, as the story is, and a Linked machine gets that one masked.
  it('the title of a story made by the button goes to a Linked machine as its story does there, in the answer and in an event; here it is the real one', async () => {
    const EMAIL = 'anna@example.com'
    const OTHER = 'boris@example.com'
    const { readProjectSettings, writeProjectSettings } = await import('../../src/main/projects/settings')
    const { linkedStory } = await import('../../src/main/stories/linked')
    const settings = { level: 'secretsContacts', mode: 'mask' } as const
    write(join(scratch, 'data', 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'demo', path: root }], activeId: PROJECT }))
    writeProjectSettings(dataDir, { ...readProjectSettings(dataDir, 'plugin'), masking: settings }, 'plugin')
    // The Epic's name says where a story belongs: it stays, as in the header of the story there.
    saveStory(dataDir, 'owner/name#41', { story: prStory(`The list of ${EMAIL}`), colleague: false, hidden: [{ type: 'EMAIL', value: EMAIL }] })
    const linked = makeWindow('link:machine-b/1')
    const own = makeWindow(1)
    const there = await list(linked)
    expect(byId(there, 'saved-story:owner/name#41')).toMatchObject({ title: 'The list of ‹EMAIL_1›', origin: { epic: 'e', ticket: 3, pr: 41 }, open: { kind: 'saved-story', key: 'owner/name#41' } })
    expect(JSON.stringify(there)).not.toContain(EMAIL)
    expect(byId(await list(own), 'saved-story:owner/name#41')?.title).toBe(`The list of ${EMAIL}`)

    // Another story kept: the event has the placeholder the story's view there has.
    const next = prStory(`From ${EMAIL} to ${OTHER}`) as Extract<Story, { kind: 'pr' }>
    saveStory(dataDir, 'owner/name#41', { story: next, colleague: false })
    await vi.waitFor(() => expect(byId(lastOf(own), 'saved-story:owner/name#41')?.title).toBe(`From ${EMAIL} to ${OTHER}`), { timeout: ms(10_000), interval: 20 })
    await vi.waitFor(() => expect(byId(lastOf(linked), 'saved-story:owner/name#41')?.title).toBe('From ‹EMAIL_1› to ‹EMAIL_2›'), { timeout: ms(10_000), interval: 20 })
    expect(linkedStory(root, () => settings, dataDir, 'owner/name#41').story(next).header.title).toBe('From ‹EMAIL_1› to ‹EMAIL_2›')
    expect(JSON.stringify(linked.sent)).not.toMatch(/anna|boris/u)

    // Settings that cannot be read hide the whole title: it is masked by what they say now.
    write(join(dataDir, 'settings.json'), '{ "masking": ')
    const unread = byId(await list(makeWindow('link:machine-b/2')), 'saved-story:owner/name#41')?.title
    expect(unread).toBeTruthy()
    expect(unread).not.toMatch(/anna|boris|From/u)
  })

  // worfy-polish 452: the kept stories are read once while the list is followed; a read nobody follows any more kept them.
  it('left while the first read runs, then a story made by the button: it is in the list the next open answers', async () => {
    let layoutRead: () => void = () => undefined
    const answer = parts.layout
    parts.layout = async (at) => {
      await new Promise<void>((resolve) => (layoutRead = resolve))
      return answer(at)
    }
    const window = makeWindow(1)
    const first = list(window)
    await vi.waitFor(() => expect(hub.reads).toBe(1), { timeout: ms(3000), interval: 20 })
    expect(await call('results.close', window, { projectId: PROJECT })).toMatchObject({ ok: true })
    parts.layout = answer
    layoutRead()
    // Nobody waits for that answer any more; the read itself has ended.
    await first.catch(() => undefined)
    expect(hub.followed).toEqual([])
    saveStory(dataDir, 'owner/name#41', { story: prStory('The list, told'), colleague: false }, new Date())
    expect(byId(await list(window), 'saved-story:owner/name#41')).toMatchObject({ title: 'The list, told' })
  })

  it('one Result asked for with no window on the list (results.file), then a story made by the button: it is in the list too', async () => {
    expect(await hub.find(PROJECT, 'saved-story:owner/name#41')).toBeNull()
    saveStory(dataDir, 'owner/name#41', { story: prStory('The list, told'), colleague: false }, new Date())
    expect(await hub.find(PROJECT, 'saved-story:owner/name#41')).toMatchObject({ title: 'The list, told' })
    expect(byId(await list(makeWindow(1)), 'saved-story:owner/name#41')).toBeDefined()
  })

  it('the list was read and left, then a story made by the button: one Result asked for finds it', async () => {
    const window = makeWindow(1)
    await list(window)
    expect(await call('results.close', window, { projectId: PROJECT })).toMatchObject({ ok: true })
    expect(hub.followed).toEqual([])
    saveStory(dataDir, 'owner/name#41', { story: prStory('The list, told'), colleague: false }, new Date())
    expect(await hub.find(PROJECT, 'saved-story:owner/name#41')).toMatchObject({ title: 'The list, told' })
  })

  it('sends an unchanged list no second time, and reads a Project at most once per gap however many events come', async () => {
    const first = makeWindow(1)
    const second = makeWindow(2)
    await list(first)
    await list(second)
    await settle(200)
    const reads = hub.reads
    for (let n = 0; n < 20; n++) mainRefMoved(root)
    await settle(120)
    // Twenty events in a burst: one read after the gap, none for each event.
    expect(hub.reads - reads).toBeLessThanOrEqual(1)
    await vi.waitFor(() => expect(hub.reads).toBeGreaterThan(reads), { timeout: ms(3000), interval: 20 })
    await settle(400)
    expect(hub.reads - reads).toBeLessThanOrEqual(2)
    // Nothing changed: nothing was sent.
    expect(first.sent).toEqual([])
    expect(second.sent).toEqual([])

    write(join(dataDir, 'cards', 'c1', 'app.js'), 'x')
    await vi.waitFor(() => expect(first.sent).toHaveLength(1), { timeout: ms(3000), interval: 20 })
    await vi.waitFor(() => expect(second.sent).toHaveLength(1), { timeout: ms(3000), interval: 20 })
    mainRefMoved(root)
    await settle(400)
    expect(first.sent).toHaveLength(1)
  })
})

describe('the picture of a Card in the list (ticket 07)', () => {
  it('a Card comes with the version its picture must show and none taken yet; a Linked machine’s window gets the same (ticket 13)', async () => {
    const image = byId(await list(makeWindow(1)), 'card:c1')!.image
    expect(image).toMatchObject({ status: 'picture', light: null, dark: null, gaveUp: false })
    expect(byId(await list(makeWindow('link:machine-b/1')), 'card:c1')!.image).toEqual(image)
  })

  it('the Card’s data written: the Card comes with a new version, to take its picture again', async () => {
    const window = makeWindow(1)
    const before = byId(await list(window), 'card:c1')!.image
    await settle(30)
    cardData.set(PROJECT, 'c1', { n: 2 })
    await vi.waitFor(
      () => {
        const image = byId(lastOf(window), 'card:c1')?.image
        expect(image?.status === 'picture' && before.status === 'picture' ? image.stamp !== before.stamp : false).toBe(true)
      },
      { timeout: ms(3000), interval: 20 },
    )
  })

  it('a picture kept: the list says so, with its file for the theme it was taken in', async () => {
    const window = makeWindow(1)
    const before = byId(await list(window), 'card:c1')!.image
    if (before.status !== 'picture') throw new Error(before.status)
    write(join(dataDir, 'card-pictures', `c1.${before.stamp}.light.png`), PNG)
    // What main does once it kept a picture: it tells the list.
    ;(pictures as unknown as { listeners: Set<(projectId: string) => void> }).listeners.forEach((listener) => listener(PROJECT))
    await vi.waitFor(() => expect(byId(lastOf(window), 'card:c1')?.image).toEqual({ ...before, light: `c1.${before.stamp}.light.png` }), { timeout: ms(3000), interval: 20 })
  })
})

describe('the picture of a prototype in the list (ticket 08)', () => {
  const ID = 'prototype:parity/prototype-panel.html'

  it('a prototype comes with the version of its file and none taken yet; a Linked machine’s window gets the same (ticket 13)', async () => {
    const image = byId(await list(makeWindow(1)), ID)!.image
    expect(image).toMatchObject({ status: 'picture', light: null, dark: null, gaveUp: false })
    expect(byId(await list(makeWindow('link:machine-b/1')), ID)!.image).toEqual(image)
  })

  it('its file changed: it comes with a new version, to take its picture again', async () => {
    const window = makeWindow(1)
    const before = byId(await list(window), ID)!.image
    const later = new Date(Date.now() + 60_000)
    write(join(root, 'docs', 'product', 'parity', 'prototype-panel.html'), '<!doctype html><title>The panel, again</title>\n')
    utimesSync(join(root, 'docs', 'product', 'parity', 'prototype-panel.html'), later, later)
    await vi.waitFor(
      () => {
        const image = byId(lastOf(window), ID)?.image
        expect(image?.status === 'picture' && before.status === 'picture' ? image.stamp !== before.stamp : false).toBe(true)
      },
      { timeout: ms(3000), interval: 20 },
    )
  })

  it('a picture kept: the list says so, and it stays beside the Card’s pictures in the Project data folder', async () => {
    const { prototypePictureKey } = await import('../../src/main/results/card-pictures')
    const window = makeWindow(1)
    const state = await list(window)
    const before = byId(state, ID)!.image
    const card = byId(state, 'card:c1')!.image
    if (before.status !== 'picture' || card.status !== 'picture') throw new Error('no picture')
    const name = `${prototypePictureKey('parity', 'prototype-panel.html')}.${before.stamp}.dark.png`
    write(join(dataDir, 'card-pictures', name), PNG)
    write(join(dataDir, 'card-pictures', `c1.${card.stamp}.dark.png`), PNG)
    ;(pictures as unknown as { listeners: Set<(projectId: string) => void> }).listeners.forEach((listener) => listener(PROJECT))
    await vi.waitFor(() => expect(byId(lastOf(window), ID)?.image).toEqual({ ...before, dark: name }), { timeout: ms(3000), interval: 20 })
    expect(readdirSync(join(dataDir, 'card-pictures')).sort()).toEqual([`c1.${card.stamp}.dark.png`, name].sort())
  })
})

describe('one hub for the app', () => {
  it('follows a Project while a window is subscribed: results.close and a window gone stop following it', async () => {
    const first = makeWindow(1)
    const second = makeWindow(2)
    await list(first)
    await list(second)
    expect(hub.followed).toEqual([PROJECT])
    expect([...(following.get(root) ?? [])]).toEqual([`results:${PROJECT}`])
    expect(await call('results.close', first, { projectId: PROJECT })).toEqual({ ok: true, value: { closed: true } })
    expect(hub.followed).toEqual([PROJECT])
    second.destroy()
    expect(hub.followed).toEqual([])
    await vi.waitFor(() => expect([...(following.get(root) ?? [])]).toEqual([]), { timeout: ms(2000), interval: 20 })
    expect(await call('results.close', first, { projectId: PROJECT })).toEqual({ ok: true, value: { closed: false } })
  })

  it('lists the topic folders only while a window follows the list: not after results.close, nor after the window is gone', async () => {
    const first = makeWindow(1)
    await list(first)
    await settle(200)
    expect(await call('results.close', first, { projectId: PROJECT })).toEqual({ ok: true, value: { closed: true } })
    const closed = layoutAsked
    write(join(root, 'docs', 'product', 'parity', 'late.html'), '<title>Late</title>')
    await settle(300)
    expect(layoutAsked).toBe(closed)

    const second = makeWindow(2)
    await list(second)
    await vi.waitFor(() => expect(layoutAsked).toBeGreaterThan(closed + 2), { timeout: ms(2000), interval: 20 })
    second.destroy()
    const gone = layoutAsked
    write(join(root, 'docs', 'product', 'parity', 'later.html'), '<title>Later</title>')
    await settle(300)
    expect(layoutAsked).toBe(gone)
    expect(first.sent).toEqual([])
    expect(second.sent).toEqual([])
  })

  it('writes nothing into the Project’s repository (ADR-0120, point 7)', async () => {
    const before = snapshot(root)
    const window = makeWindow(1)
    await list(window)
    mainRefMoved(root)
    write(join(dataDir, 'cards', 'c1', 'app.js'), 'y')
    await vi.waitFor(() => expect(window.sent.length).toBeGreaterThan(0), { timeout: ms(3000), interval: 20 })
    await settle(300)
    expect(snapshot(root)).toEqual(before)
  })
})
