// The `epic` channels in main (worfy-epic-overview ticket 04): src/main/ipc/epic.ts registered through registerIpc
// (the wrapper the app uses) over a mocked `electron`, against Epics in temporary folders. The workflow model is the
// one epic-status gave for the fixtures of ticket 02 (test/fixtures/epic-overview/), standing in for the hub's.
//
// Full mode: a git repository whose folder holds an edit main does not have — the channel answers main's text. Silent
// mode: the Workflow folder outside the repository, read from disk. The read boundary: a file outside the Tickets root
// and the Workflow folder is refused, a link out is a material not found, and nothing is written anywhere. The watch of
// an open overview reports a change of a file of the Epic folder outside spec.md and issues/, and in Full mode a move
// of the main branch.
import { execFileSync } from 'node:child_process'
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessOf, IPC_CHANNEL_PREFIX, useOf, type IpcResult } from '../../src/shared/ipc/channels'
import { epicChanged, epicMaterial, epicRead, epicUnwatch, epicWatch, type EpicRead } from '../../src/shared/ipc/epic'
import { epicStatusSchema, type WorkflowModel } from '../../src/shared/workflow/types'
import type { ProjectLayout } from '../../src/main/workflow/folder'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ shell: { openPath: vi.fn(), openExternal: vi.fn() } }))

const PROJECT_ID = 'repo-00000044'
const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'epic-overview')

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown

let scratch: string
let repo: string
let workflow: string
let outside: string
let handlers: Map<string, Listener>
let layout: ProjectLayout
let model: WorkflowModel | null
let sent: { channel: string; payload: unknown }[]

const sender = {
  id: 7,
  send: (channel: string, payload: unknown) => sent.push({ channel, payload }),
  isDestroyed: () => false,
  once: () => undefined,
}

async function call(channel: string, input: unknown): Promise<IpcResult<unknown>> {
  const listener = handlers.get(IPC_CHANNEL_PREFIX + channel)
  if (!listener) throw new Error(`no handler for ${channel}`)
  const event = { senderFrame: { url: APP_URL }, sender } as unknown as IpcMainInvokeEvent
  return (await listener(event, input)) as IpcResult<unknown>
}

async function read(epic: string): Promise<EpicRead> {
  const result = await call('epic.read', { projectId: PROJECT_ID, epic })
  if (!result.ok) throw new Error(result.error)
  return result.value as EpicRead
}

function git(args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' })
}

function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

/** Every file and folder under `dir`, `.git` included, with its size and time: what a write would change. */
function snapshot(dir: string): Map<string, string> {
  const seen = new Map<string, string>()
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const path = join(at, name)
      const info = lstatSync(path)
      seen.set(relative(dir, path), `${info.size}:${info.mtimeMs}`)
      if (info.isDirectory()) walk(path)
    }
  }
  walk(dir)
  return seen
}

/** The workflow model of a fixture as the hub would hold it: epic-status's facts, the spec's H1, where it was read. */
function modelOf(kind: 'full' | 'silent' | 'no-spec', root: string, title: string | null, source: WorkflowModel['source'] = null): WorkflowModel {
  const status = epicStatusSchema.parse(JSON.parse(readFileSync(join(FIXTURES, kind, 'epic-status.json'), 'utf8')))
  return {
    root,
    epics: status.epics.map((epic) => ({ ...epic, title })),
    tickets: status.tickets.map((ticket) => ({ ...ticket, files: [], filesListed: true, fromBranch: null, manualChecks: [], evidence: [] })),
    error: null,
    branchErrors: [],
    source,
  }
}

const CHANGED_SYNC = { channel: `${IPC_CHANNEL_PREFIX}epic.changed`, payload: { projectId: PROJECT_ID, epic: 'demo-sync' } }

/** Resolves once no change has come for 400 ms: the events of the writes before have all been reported. */
async function quiet(): Promise<void> {
  for (let count = -1; count !== sent.length; ) {
    count = sent.length
    await new Promise((done) => setTimeout(done, 400))
  }
}

const MATERIALS = [
  '',
  '## Материалы',
  '',
  'Решение — ADR-0107. Заметка: [notes](../../docs/notes.md). Чужое: [secret](../../../outside/secret.md).',
  'План: [plan](plan/steps.md). Ссылка наружу: [out](link-out.md). Адрес: [site](https://example.com/x).',
  '',
].join('\n')

beforeEach(async () => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-epic-read-')))
  repo = join(scratch, 'repo')
  workflow = join(scratch, 'workflow')
  outside = join(scratch, 'outside')
  for (const dir of [repo, workflow, outside, join(scratch, 'home')]) mkdirSync(dir)
  writeFileSync(join(outside, 'secret.md'), 'not the Project')
  layout = { root: repo, mode: 'full', workflowFolder: repo, ticketsRoot: join(repo, '.scratch'), repos: [], workspace: null, reason: null, failed: false }
  model = null
  sent = []

  const dataDir = join(scratch, 'data')
  mkdirSync(join(dataDir, PROJECT_ID), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT_ID, name: 'repo', path: repo }], activeId: PROJECT_ID }))
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)

  vi.resetModules()
  process.env.WORFY_DATA_DIR = dataDir
  const { registerIpc, appUrlMatcher } = await import('../../src/main/ipc/index')
  const { epicHandlers, EpicWatches } = await import('../../src/main/ipc/epic')
  const deps = { layout: () => Promise.resolve(layout), model: () => Promise.resolve(model), home: join(scratch, 'home') }
  handlers = new Map()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener as Listener) },
    {
      modules: { './epic.ts': () => Promise.resolve(epicHandlers(deps, new EpicWatches(deps, 20))) },
      isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }),
    },
  )
})

afterEach(async () => {
  await call('epic.unwatch', { projectId: PROJECT_ID, epic: 'demo-shop' }).catch(() => undefined)
  await call('epic.unwatch', { projectId: PROJECT_ID, epic: 'demo-sync' }).catch(() => undefined)
  vi.restoreAllMocks()
  delete process.env.WORFY_DATA_DIR
  removeTestTree(scratch)
})

describe('the epic channels', () => {
  it('are read-only Project channels, so a window on a Linked machine reads on the Machine of the Project', () => {
    const names = [epicRead, epicMaterial, epicWatch, epicUnwatch, epicChanged].map((channel) => channel.name)
    expect(names).toStrictEqual(['epic.read', 'epic.material', 'epic.watch', 'epic.unwatch', 'epic.changed'])
    for (const name of names) {
      expect(accessOf(name), name).toBe('project')
      expect(useOf(name), name).toBe('read')
    }
  })
})

describe('Full mode: the commit of the main branch', () => {
  let main: string

  beforeEach(() => {
    git(['init', '-q', '-b', 'work'])
    cpSync(join(FIXTURES, 'full', 'demo-shop'), join(repo, '.scratch', 'demo-shop'), { recursive: true })
    const spec = readFileSync(join(repo, '.scratch', 'demo-shop', 'spec.md'), 'utf8')
    write(join(repo, '.scratch', 'demo-shop', 'spec.md'), spec + MATERIALS)
    write(join(repo, '.scratch', 'demo-shop', 'plan', 'steps.md'), '# Steps\n')
    write(join(repo, 'docs', 'adr', '0107-workflow-read-from-main.md'), '# 0107\n')
    write(join(repo, 'docs', 'notes.md'), '# Notes\n')
    symlinkSync(join(outside, 'secret.md'), join(repo, '.scratch', 'demo-shop', 'link-out.md'))
    writeFileSync(join(repo, 'docs', 'photo.heic'), Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]))
    git(['add', '-A'])
    git(['commit', '-q', '-m', 'the Epic'])
    main = git(['rev-parse', 'HEAD']).trim()
    git(['update-ref', 'refs/remotes/origin/main', main])
    // The checkout moves on: an edit of the spec and a new file that main does not have.
    write(join(repo, '.scratch', 'demo-shop', 'spec.md'), '# The checkout’s edit\n')
    write(join(repo, '.scratch', 'demo-shop', 'draft-only-here.md'), 'not in main\n')
    model = modelOf('full', repo, 'demo-shop: корзина и оплата', { ref: 'refs/remotes/origin/main', sha: main, updatedAt: null, notice: null })
  })

  it('answers the spec, the Tickets’ results and the materials of main, not of the changed checkout', async () => {
    const before = snapshot(repo)
    const answer = await read('demo-shop')
    // The text as the commit stores it: on Windows the checkout of the fixture may have CRLF (core.autocrlf), the blob LF.
    expect(answer.spec).toBe(git(['cat-file', 'blob', `${main}:.scratch/demo-shop/spec.md`]))
    expect(answer.spec).toContain(MATERIALS.trim())
    expect(answer.overview.header).toMatchObject({ name: 'demo-shop', sourceLine: `read from main · ${main.slice(0, 7)}`, progressText: '2 of 5' })
    expect(answer.overview.missing).toStrictEqual([])
    // A result of main, dated by the commit that last changed the Ticket.
    const cart = answer.overview.tickets.find((each) => each.num === 1)!
    expect(cart.result).toMatchObject({ atFrom: 'commit' })
    expect(cart.result!.at).toMatch(/^\d{4}-\d\d-\d\dT/u)
    const byShown = Object.fromEntries(answer.materials.map((each) => [each.shown, [each.kind, each.found]]))
    expect(byShown).toMatchObject({
      'docs/adr/0107-workflow-read-from-main.md': ['adr', true],
      'docs/notes.md': ['note', true],
      '.scratch/demo-shop/plan/steps.md': ['epic-file', true],
      // A link of main's tree out of the repository, and a file only the checkout has: not materials of main.
      '../../../outside/secret.md': ['note', false],
      '.scratch/demo-shop/link-out.md': ['epic-file', false],
    })
    expect(Object.keys(byShown)).not.toContain('.scratch/demo-shop/draft-only-here.md')
    expect(snapshot(repo)).toStrictEqual(before)
  })

  it('reads a material from main, and refuses a path outside the Tickets root and the Project root', async () => {
    write(join(repo, 'docs', 'notes.md'), '# The checkout’s notes\n')
    expect(await call('epic.material', { projectId: PROJECT_ID, epic: 'demo-shop', path: join(repo, 'docs', 'notes.md') })).toStrictEqual({
      ok: true,
      // With what the editor of ticket 10 needs: the blob of main the text is, no unsaved edit.
      value: { path: join(repo, 'docs', 'notes.md'), text: '# Notes\n', version: { kind: 'main', blob: git(['rev-parse', `${main}:docs/notes.md`]).trim() }, readOnly: null, pending: null, undo: false },
    })
    for (const path of [join(outside, 'secret.md'), join(repo, '..', 'outside', 'secret.md'), 'docs/notes.md']) {
      const result = await call('epic.material', { projectId: PROJECT_ID, epic: 'demo-shop', path })
      expect(result, path).toMatchObject({ ok: false })
    }
    const link = await call('epic.material', { projectId: PROJECT_ID, epic: 'demo-shop', path: join(repo, '.scratch', 'demo-shop', 'link-out.md') })
    expect(link).toMatchObject({ ok: false })
  })

  it('refuses a binary file of main whatever its extension: a NUL byte near the start says so', async () => {
    const result = await call('epic.material', { projectId: PROJECT_ID, epic: 'demo-shop', path: join(repo, 'docs', 'photo.heic') })
    expect(result).toMatchObject({ ok: false })
    if (!result.ok) expect(result.error).toMatch(/not a text file/u)
  })

  it('dates a result by the commit that brought it to main, not by the commit on the Ticket’s branch', async () => {
    const at = (day: string) => ({ ...process.env, GIT_AUTHOR_DATE: `2026-01-${day}T10:00:00Z`, GIT_COMMITTER_DATE: `2026-01-${day}T10:00:00Z` })
    const dated = (day: string, args: string[]) =>
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', env: at(day) })
    dated('10', ['checkout', '-q', '-b', 'demo-shop/03'])
    write(join(repo, '.scratch', 'demo-shop', 'issues', '03-payment.md'), '# 03: Оплата\n\nStatus: done\n\n## Итог\n\nPaid.\n')
    dated('10', ['commit', '-q', '-am', 'the Ticket'])
    dated('11', ['checkout', '-q', 'work'])
    dated('12', ['merge', '-q', '--no-ff', '-m', 'merge the Ticket', 'demo-shop/03'])
    const head = dated('12', ['rev-parse', 'HEAD']).trim()
    const { refTree } = await import('../../src/main/workflow/main-ref')
    const changed = await refTree({ top: repo, sha: head, committedAt: 0 }, '.scratch', ['demo-shop']).changedAt('demo-shop/issues/*.md')
    expect(new Date(changed.get('demo-shop/issues/03-payment.md')!).toISOString()).toBe('2026-01-12T10:00:00.000Z')
  })

  it('watches the main branch: a move of it is a change of the open overview', async () => {
    expect(await call('epic.watch', { projectId: PROJECT_ID, epic: 'demo-shop' })).toStrictEqual({ ok: true, value: { watching: true } })
    const { mainRefMoved } = await import('../../src/main/workflow/main-ref')
    mainRefMoved(join(scratch, 'another'))
    mainRefMoved(repo)
    await vi.waitFor(() => expect(sent).toStrictEqual([{ channel: `${IPC_CHANNEL_PREFIX}epic.changed`, payload: { projectId: PROJECT_ID, epic: 'demo-shop' } }]))
  })
})

describe('Silent mode: the Workflow folder', () => {
  beforeEach(() => {
    layout = { root: repo, mode: 'silent', workflowFolder: workflow, ticketsRoot: join(workflow, '.scratch'), repos: [], workspace: null, reason: null, failed: false }
    cpSync(join(FIXTURES, 'silent', 'demo-sync'), join(workflow, '.scratch', 'demo-sync'), { recursive: true })
    const spec = readFileSync(join(workflow, '.scratch', 'demo-sync', 'spec.md'), 'utf8')
    write(
      join(workflow, '.scratch', 'demo-sync', 'spec.md'),
      spec + '\nCritic-free notes: ADR-0042, [draft](../../product/sync/drafts/demo-sync.md), [code](../../../repo/src/main.ts).\n',
    )
    write(join(workflow, 'product', 'sync', 'drafts', 'demo-sync.md'), '# Draft\n')
    write(join(workflow, 'docs', 'adr', '0042-silent-mode.md'), '# 0042\n')
    write(join(repo, 'src', 'main.ts'), 'export {}\n')
    symlinkSync(join(outside, 'secret.md'), join(workflow, '.scratch', 'demo-sync', 'link-out.md'))
    model = modelOf('silent', repo, 'demo-sync: sync between the app and the library')
  })

  it('reads the spec, the Tickets and the materials from the Workflow folder, and the repository is outside', async () => {
    const before = [snapshot(repo), snapshot(workflow)]
    const answer = await read('demo-sync')
    expect(answer.spec).toContain('Critic-free notes')
    expect(answer.overview.header.sourceLine).toBe('Workflow folder')
    expect(answer.overview.tickets.find((each) => each.num === 1)!.result).toMatchObject({ atFrom: 'mtime' })
    const byShown = Object.fromEntries(answer.materials.map((each) => [each.shown, [each.kind, each.found]]))
    expect(byShown).toMatchObject({
      'docs/adr/0042-silent-mode.md': ['adr', true],
      'product/sync/drafts/demo-sync.md': ['draft', true],
      // The file is there, in the repository: in Silent mode that is outside the read boundary.
      '../../../repo/src/main.ts': ['note', false],
      // A symlink of the Epic folder that leads out of the Workflow folder.
      '.scratch/demo-sync/link-out.md': ['epic-file', false],
    })
    expect([snapshot(repo), snapshot(workflow)]).toStrictEqual(before)
  })

  it('refuses a material outside the Workflow folder, the repository included, and a symlink out', async () => {
    const before = [snapshot(repo), snapshot(workflow)]
    for (const path of [join(repo, 'src', 'main.ts'), join(outside, 'secret.md'), join(workflow, '.scratch', 'demo-sync', 'link-out.md'), join(workflow, '..', 'outside', 'secret.md')]) {
      expect(await call('epic.material', { projectId: PROJECT_ID, epic: 'demo-sync', path }), path).toMatchObject({ ok: false })
    }
    expect(await call('epic.material', { projectId: PROJECT_ID, epic: 'demo-sync', path: join(workflow, 'product', 'sync', 'drafts', 'demo-sync.md') })).toMatchObject({
      ok: true,
      value: { text: '# Draft\n' },
    })
    expect([snapshot(repo), snapshot(workflow)]).toStrictEqual(before)
  })

  it('refuses a binary file of the Workflow folder whatever its extension', async () => {
    writeFileSync(join(workflow, 'product', 'sync', 'clip.mp4'), Buffer.concat([Buffer.from('ftypisom'), Buffer.alloc(16)]))
    const result = await call('epic.material', { projectId: PROJECT_ID, epic: 'demo-sync', path: join(workflow, 'product', 'sync', 'clip.mp4') })
    expect(result).toMatchObject({ ok: false })
    if (!result.ok) expect(result.error).toMatch(/not a text file/u)
  })

  it('an Epic without spec.md is an empty part, not an error', async () => {
    cpSync(join(FIXTURES, 'no-spec', 'demo-notes'), join(workflow, '.scratch', 'demo-notes'), { recursive: true })
    model = modelOf('no-spec', repo, null)
    const answer = await read('demo-notes')
    expect(answer.spec).toBeNull()
    expect(answer.overview.spec).toBeNull()
    expect(answer.overview.missing).toContain('spec')
    expect(answer.overview.tickets.length).toBeGreaterThan(0)
  })

  it('refuses a spec over 1 MB, as tickets.read refuses a Ticket', async () => {
    write(join(workflow, '.scratch', 'demo-sync', 'spec.md'), `# Big\n${'x'.repeat(1024 * 1024)}\n`)
    const result = await call('epic.read', { projectId: PROJECT_ID, epic: 'demo-sync' })
    expect(result).toMatchObject({ ok: false })
    if (!result.ok) expect(result.error).toMatch(/larger than/u)
  })

  it('watches the open overview: a new file of the Epic folder outside spec.md and issues/ is a change', async () => {
    expect(await call('epic.watch', { projectId: PROJECT_ID, epic: 'demo-sync' })).toStrictEqual({ ok: true, value: { watching: true } })
    // Each look writes once more: a system watch may take a moment to see its first event (FSEvents on macOS).
    let edits = 0
    await vi.waitFor(
      () => {
        write(join(workflow, '.scratch', 'demo-sync', 'notes', 'meeting.md'), `# Meeting ${(edits += 1)}\n`)
        expect(sent).toContainEqual(CHANGED_SYNC)
      },
      { timeout: ms(5000), interval: 100 },
    )
    expect(await call('epic.unwatch', { projectId: PROJECT_ID, epic: 'demo-sync' })).toStrictEqual({ ok: true, value: { closed: true } })
  })

  it('watches a material outside the Epic folder while the overview is open, and not the files next to it', async () => {
    await call('epic.watch', { projectId: PROJECT_ID, epic: 'demo-sync' })
    let edits = 0
    await vi.waitFor(
      () => {
        write(join(workflow, 'product', 'sync', 'drafts', 'demo-sync.md'), `# Draft, edit ${(edits += 1)}\n`)
        expect(sent).toContainEqual(CHANGED_SYNC)
      },
      { timeout: ms(5000), interval: 100 },
    )
    await quiet()
    sent = []
    write(join(workflow, 'product', 'sync', 'drafts', 'unrelated.md'), '# Not a material\n')
    await quiet()
    expect(sent).toStrictEqual([])
  })

  describe('while the start of a watch still runs (review of PR #2811)', () => {
    /** Folder watches that count their starts and closes; a start waits for `release` while `hold` is on. */
    function countingWatches() {
      const counts = { started: 0, closed: 0 }
      const waiting: (() => void)[] = []
      let hold = true
      const make = () => ({
        start: () => {
          counts.started += 1
          return hold ? new Promise<string>((done) => waiting.push(() => done('watching'))) : Promise.resolve('watching')
        },
        close: () => {
          counts.closed += 1
          return Promise.resolve()
        },
      })
      const release = () => {
        hold = false
        for (const go of waiting.splice(0)) go()
      }
      return { counts, make, release }
    }

    async function watchesWith(make: () => { start(): Promise<unknown>; close(): Promise<void> }) {
      const { EpicWatches } = await import('../../src/main/ipc/epic')
      const deps = { layout: () => Promise.resolve(layout), model: () => Promise.resolve(model), home: join(scratch, 'home') }
      return new EpicWatches(deps, 20, make)
    }

    const subscriber = (id: number, got: unknown[]) => ({ id, send: (change: unknown) => got.push(change) })

    it('an unwatch during the start closes every folder watch the start opens', async () => {
      const { counts, make, release } = countingWatches()
      const watches = await watchesWith(make)
      const watching = watches.watch(repo, PROJECT_ID, 'demo-sync', subscriber(1, []))
      await vi.waitFor(() => expect(counts.started).toBe(1))
      const unwatching = watches.unwatch(PROJECT_ID, 'demo-sync', 1)
      release()
      await Promise.all([watching, unwatching])
      await watches.closeAll()
      expect(counts).toStrictEqual({ started: counts.closed, closed: counts.closed })
      expect(counts.closed).toBeGreaterThan(0)
    })

    it('a window gone during the start leaves no folder watch open', async () => {
      const { counts, make, release } = countingWatches()
      const watches = await watchesWith(make)
      const watching = watches.watch(repo, PROJECT_ID, 'demo-sync', subscriber(1, []))
      await vi.waitFor(() => expect(counts.started).toBe(1))
      const dropping = watches.drop(1)
      release()
      await Promise.all([watching, dropping])
      expect(counts.started).toBe(counts.closed)
    })

    it('two watches of one overview at once leave one open, and its unwatch closes everything', async () => {
      const { counts, make, release } = countingWatches()
      const watches = await watchesWith(make)
      const first: unknown[] = []
      const second: unknown[] = []
      const both = Promise.all([watches.watch(repo, PROJECT_ID, 'demo-sync', subscriber(1, first)), watches.watch(repo, PROJECT_ID, 'demo-sync', subscriber(1, second))])
      await vi.waitFor(() => expect(counts.started).toBeGreaterThan(0))
      release()
      await both
      // One open overview of this Epic watches three folders: the Epic's, the draft's and the ADR's, both outside it.
      expect(counts.started - counts.closed).toBe(3)
      expect(await watches.unwatch(PROJECT_ID, 'demo-sync', 1)).toBe(true)
      expect(counts.started).toBe(counts.closed)
    })
  })
})
