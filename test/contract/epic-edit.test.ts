// The edit channel of the Epic overview in main (worfy-epic-overview ticket 10; ADR-0123, points 3–8; spec, Seam 3):
// src/main/ipc/epic-edit.ts and the read channel of ticket 04 (src/main/ipc/epic.ts) registered through registerIpc
// over a mocked `electron`, against Epics in temporary folders; the workflow model is the one epic-status gave for the
// fixtures of ticket 02 (test/fixtures/epic-overview/).
//
// Full mode: the edit lies in worfy's data folder, never in the repository or its checkout, and the read channel
// shows it over main as "not in main yet"; main changing the file after the edit's version shows both. Silent mode:
// the edit is the write of the file in the Workflow folder, refused when the file changed after it was read (as
// bin/ticket rewrites it). Undo from the data folder in both modes; a Ticket's header and product code refused; CRLF
// and the BOM kept; an edit whose file main no longer has stays readable and can be undone or discarded, and a window that did
// not see another one's edit does not replace it (worfy-polish ticket 410); a Linked machine with read-only access refused before the handler runs.
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessOf, IPC_CHANNEL_PREFIX, useOf, type IpcResult } from '../../src/shared/ipc/channels'
import { epicDiscard, epicEdit, epicUndo, NOT_UTF8, type EditVersion, type EpicFile } from '../../src/shared/ipc/epic-edit'
import type { EpicRead } from '../../src/shared/ipc/epic'
import { sectionText } from '../../src/shared/workflow/section-edit'
import { epicStatusSchema, type WorkflowModel } from '../../src/shared/workflow/types'
import type { ProjectLayout } from '../../src/main/workflow/folder'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ shell: { openPath: vi.fn(), openExternal: vi.fn() } }))

const PROJECT_ID = 'repo-00000010'
const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'epic-overview')
const HARNESS = join(import.meta.dirname, '..', '..', 'harness')

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown

let scratch: string
let repo: string
let workflow: string
let dataDir: string
let handlers: Map<string, Listener>
let layout: ProjectLayout
let model: WorkflowModel | null
let deps: { layout: () => Promise<ProjectLayout>; model: () => Promise<WorkflowModel | null>; home: string; harnessDir: string }

const sender = { id: 7, send: () => undefined, isDestroyed: () => false, once: () => undefined }

async function call(channel: string, input: unknown): Promise<IpcResult<unknown>> {
  const listener = handlers.get(IPC_CHANNEL_PREFIX + channel)
  if (!listener) throw new Error(`no handler for ${channel}`)
  const event = { senderFrame: { url: APP_URL }, sender } as unknown as IpcMainInvokeEvent
  return (await listener(event, input)) as IpcResult<unknown>
}

async function ok<T>(channel: string, input: unknown): Promise<T> {
  const result = await call(channel, input)
  if (!result.ok) throw new Error(`${channel}: ${result.error}`)
  return result.value as T
}

const read = (epic: string): Promise<EpicRead> => ok('epic.read', { projectId: PROJECT_ID, epic })
const material = (epic: string, path: string): Promise<EpicFile> => ok('epic.material', { projectId: PROJECT_ID, epic, path })
const edit = (epic: string, path: string, version: EditVersion, heading: string, text: string, was?: string | null) => call('epic.edit', { projectId: PROJECT_ID, epic, path, version, heading, text, ...(was == null ? {} : { was }) })
const undo = (epic: string, path: string, version: EditVersion) => call('epic.undo', { projectId: PROJECT_ID, epic, path, version })
const discard = (epic: string, path: string, version: EditVersion) => call('epic.discard', { projectId: PROJECT_ID, epic, path, version })

function git(args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: repo, encoding: 'utf8' })
}

function write(path: string, text: string | Buffer): void {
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

/** The workflow model of a fixture as the hub would hold it. */
function modelOf(kind: 'full' | 'silent', root: string, title: string, source: WorkflowModel['source'] = null): WorkflowModel {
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

const editsFile = (): string => join(dataDir, PROJECT_ID, 'epic-edits.json')

beforeEach(async () => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-epic-edit-')))
  repo = join(scratch, 'repo')
  workflow = join(scratch, 'workflow')
  for (const dir of [repo, workflow, join(scratch, 'home')]) mkdirSync(dir)
  layout = { root: repo, mode: 'full', workflowFolder: repo, ticketsRoot: join(repo, '.scratch'), repos: [], workspace: null, reason: null, failed: false }
  model = null
  dataDir = join(scratch, 'data')
  mkdirSync(join(dataDir, PROJECT_ID), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT_ID, name: 'repo', path: repo }], activeId: PROJECT_ID }))
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)

  vi.resetModules()
  process.env.WORFY_DATA_DIR = dataDir
  const { registerIpc, appUrlMatcher } = await import('../../src/main/ipc/index')
  const { epicHandlers } = await import('../../src/main/ipc/epic')
  const { epicEditHandlers } = await import('../../src/main/ipc/epic-edit')
  deps = { layout: () => Promise.resolve(layout), model: () => Promise.resolve(model), home: join(scratch, 'home'), harnessDir: HARNESS }
  handlers = new Map()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener as Listener) },
    {
      modules: { './epic.ts': () => Promise.resolve(epicHandlers(deps)), './epic-edit.ts': () => Promise.resolve(epicEditHandlers(deps)) },
      isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }),
    },
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  delete process.env.WORFY_DATA_DIR
  removeTestTree(scratch)
})

describe('the edit channels', () => {
  it('are Project channels that write: a Linked machine needs full access', () => {
    for (const channel of [epicEdit, epicUndo, epicDiscard]) {
      expect(accessOf(channel.name), channel.name).toBe('project')
      expect(useOf(channel.name), channel.name).toBe('write')
    }
  })
})

describe('Full mode: the edit lies in the data folder, over the commit of main', () => {
  let main: string
  const spec = (): string => join(repo, '.scratch', 'demo-shop', 'spec.md')
  const checkout = (): string => join(repo, '.scratch', 'demo-shop', 'issues', '02-checkout.md')

  function commitMain(message: string): string {
    git(['add', '-A'])
    git(['commit', '-q', '-m', message])
    const sha = git(['rev-parse', 'HEAD']).trim()
    git(['update-ref', 'refs/remotes/origin/main', sha])
    model = modelOf('full', repo, 'demo-shop: корзина и оплата', { ref: 'refs/remotes/origin/main', sha, updatedAt: null, notice: null })
    return sha
  }

  beforeEach(() => {
    git(['init', '-q', '-b', 'work'])
    cpSync(join(FIXTURES, 'full', 'demo-shop'), join(repo, '.scratch', 'demo-shop'), { recursive: true })
    write(join(repo, 'src', 'app.ts'), 'export const app = 1\n')
    write(join(repo, 'docs', 'notes.md'), '# Notes\r\n\r\n## Open\r\n\r\nNothing yet.\r\n\r\n## Closed\r\n\r\nNone.\r\n')
    main = commitMain('the Epic')
  })

  it('keeps the edit in the data folder; the repository and its checkout are not touched; the read shows it over main, "not in main yet"', async () => {
    const before = snapshot(repo)
    const file = await material('demo-shop', spec())
    expect(file).toMatchObject({ pending: null, readOnly: null, undo: false })
    expect(file.version).toStrictEqual({ kind: 'main', blob: git(['rev-parse', `${main}:.scratch/demo-shop/spec.md`]).trim(), edit: null })

    const edited = await edit('demo-shop', spec(), file.version!, '## Проблема', '## Проблема\n\nПокупатель не видит сумму и скидку.\n\n')
    expect(edited).toMatchObject({ ok: true, value: { pending: { base: (file.version as { blob: string }).blob, main: null }, undo: true } })
    expect(snapshot(repo)).toStrictEqual(before)
    expect(readFileSync(editsFile(), 'utf8')).toContain('Покупатель не видит сумму и скидку.')

    const answer = await read('demo-shop')
    expect(answer.spec).toContain('Покупатель не видит сумму и скидку.')
    expect(answer.spec).toContain('## Решение')
    expect(answer.specFile).toMatchObject({ path: spec(), pending: { main: null } })
    expect(answer.edits).toStrictEqual([{ path: spec(), shown: '.scratch/demo-shop/spec.md', conflict: false }])
    expect((await material('demo-shop', spec())).text).toBe(answer.spec)
    // A Ticket's section: its result in the overview is the edit's.
    const ticket = await material('demo-shop', checkout())
    expect(await edit('demo-shop', checkout(), ticket.version!, '## Итог', '## Итог\n\nCheckout одной кнопкой, и чек.\n\n### Проверки\n\nОстаются.\n')).toMatchObject({ ok: true })
    const after = await read('demo-shop')
    expect(after.overview.tickets.find((each) => each.num === 2)!.result!.text).toContain('и чек')
    expect(snapshot(repo)).toStrictEqual(before)
  })

  it('main changes the file after the edit’s version: both versions are shown and the edit is not lost', async () => {
    const file = await material('demo-shop', spec())
    expect(await edit('demo-shop', spec(), file.version!, '## Проблема', '## Проблема\n\nМоя правка.\n\n')).toMatchObject({ ok: true })
    write(spec(), readFileSync(spec(), 'utf8').replace('Корзина считает сумму.', 'Корзина считает сумму и налог.'))
    const moved = commitMain('main moves on')
    const mainBlob = git(['rev-parse', `${moved}:.scratch/demo-shop/spec.md`]).trim()

    const answer = await read('demo-shop')
    expect(answer.spec).toContain('Моя правка.')
    expect(answer.spec).not.toContain('и налог')
    expect(answer.specFile!.pending).toStrictEqual({ base: (file.version as { blob: string }).blob, main: { text: expect.stringContaining('и налог') as string, blob: mainBlob } })
    expect(answer.edits).toStrictEqual([{ path: spec(), shown: '.scratch/demo-shop/spec.md', conflict: true }])
    expect(readFileSync(editsFile(), 'utf8')).toContain('Моя правка.')

    // An edit made on the old main, with no unsaved edit kept: it is kept too, with both versions.
    const notes = join(repo, 'docs', 'notes.md')
    const old = await material('demo-shop', notes)
    write(notes, '# Notes\r\n\r\n## Open\r\n\r\nOne thing.\r\n\r\n## Closed\r\n\r\nNone.\r\n')
    commitMain('notes move on')
    expect(await edit('demo-shop', notes, old.version!, '## Closed', '## Closed\n\nAll.\n')).toMatchObject({ ok: true, value: { text: expect.stringContaining('Nothing yet.') as string, pending: { main: { text: expect.stringContaining('One thing.') as string } } } })
  })

  it('an edit main now has is no longer unsaved: the mark goes', async () => {
    const file = await material('demo-shop', spec())
    const edited = await ok<EpicFile>('epic.edit', { projectId: PROJECT_ID, epic: 'demo-shop', path: spec(), version: file.version, heading: '## Проблема', text: '## Проблема\n\nВлито.\n\n' })
    write(spec(), edited.text)
    commitMain('the docs PR')
    const answer = await read('demo-shop')
    expect(answer.edits).toStrictEqual([])
    expect(answer.specFile!.pending).toBeNull()
  })

  it('Undo puts back the version kept in the data folder, then main', async () => {
    const before = snapshot(repo)
    const file = await material('demo-shop', spec())
    const first = await ok<EpicFile>('epic.edit', { projectId: PROJECT_ID, epic: 'demo-shop', path: spec(), version: file.version, heading: '## Проблема', text: '## Проблема\n\nПервая.\n\n' })
    const second = await ok<EpicFile>('epic.edit', { projectId: PROJECT_ID, epic: 'demo-shop', path: spec(), version: first.version, heading: '## Проблема', text: '## Проблема\n\nВторая.\n\n' })
    expect(second.text).toContain('Вторая.')
    const back = await ok<EpicFile>('epic.undo', { projectId: PROJECT_ID, epic: 'demo-shop', path: spec(), version: second.version })
    expect(back).toMatchObject({ text: first.text, undo: true })
    const main0 = await ok<EpicFile>('epic.undo', { projectId: PROJECT_ID, epic: 'demo-shop', path: spec(), version: back.version })
    expect(main0).toMatchObject({ text: file.text, pending: null, undo: false })
    expect((await read('demo-shop')).edits).toStrictEqual([])
    expect(await undo('demo-shop', spec(), main0.version!)).toMatchObject({ ok: false, error: expect.stringMatching(/nothing to undo/u) as string })
    expect(snapshot(repo)).toStrictEqual(before)
  })

  /** An unsaved edit of the Ticket's result, then main renames the Ticket: the file of the edit is no longer there. */
  async function goneTicket(): Promise<{ path: string; edited: EpicFile }> {
    const path = checkout()
    const file = await material('demo-shop', path)
    const edited = await ok<EpicFile>('epic.edit', { projectId: PROJECT_ID, epic: 'demo-shop', path, version: file.version, heading: '## Итог', text: '## Итог\n\nЧас набора.\n' })
    git(['mv', '.scratch/demo-shop/issues/02-checkout.md', '.scratch/demo-shop/issues/02-checkout-and-pay.md'])
    commitMain('the Ticket is renamed')
    return { path, edited }
  }

  it('main renames the file of an unsaved edit: the edit is listed as gone, its text is still read, and Undo takes it away', async () => {
    const { path, edited } = await goneTicket()
    expect((await read('demo-shop')).edits).toStrictEqual([{ path, shown: '.scratch/demo-shop/issues/02-checkout.md', conflict: true, gone: true }])
    const back = await material('demo-shop', path)
    expect(back).toStrictEqual({ path, text: edited.text, version: edited.version, readOnly: null, pending: { base: (edited.version as { blob: string }).blob, main: null, gone: true }, undo: true })
    expect(back.text).toContain('Час набора.')

    expect(await undo('demo-shop', path, back.version!)).toMatchObject({ ok: true, value: { text: '', version: null, pending: null, undo: false } })
    expect((await read('demo-shop')).edits).toStrictEqual([])
    expect(await call('epic.material', { projectId: PROJECT_ID, epic: 'demo-shop', path })).toMatchObject({ ok: false, error: expect.stringMatching(/no file of the main branch/u) as string })
  })

  it('Discard takes a gone edit away whole however many times it was edited, and no other edit; Undo brings its text back', async () => {
    const { KEPT_PER_FILE } = await import('../../src/main/storage/epic-edits')
    const other = await material('demo-shop', spec())
    await ok('epic.edit', { projectId: PROJECT_ID, epic: 'demo-shop', path: spec(), version: other.version, heading: '## Проблема', text: '## Проблема\n\nДругая правка.\n\n' })
    const { path, edited } = await goneTicket()
    let last = edited
    for (let n = 0; n <= KEPT_PER_FILE; n++) last = await ok<EpicFile>('epic.edit', { projectId: PROJECT_ID, epic: 'demo-shop', path, version: last.version, heading: '## Итог', text: `## Итог\n\nПравка ${n}.\n` })
    expect(last).toMatchObject({ text: expect.stringContaining(`Правка ${KEPT_PER_FILE}.`) as string, pending: { gone: true } })

    // A window that shows an older edit takes nothing away.
    expect(await discard('demo-shop', path, edited.version!)).toMatchObject({ ok: false, error: expect.stringMatching(/since it was read/u) as string })
    expect((await material('demo-shop', path)).text).toBe(last.text)

    expect(await discard('demo-shop', path, last.version!)).toMatchObject({ ok: true, value: { text: '', version: null, pending: null, undo: true } })
    expect((await read('demo-shop')).edits).toMatchObject([{ path: spec() }])
    const none: EditVersion = { kind: 'main', blob: (last.version as { blob: string }).blob, edit: null }
    expect(await discard('demo-shop', path, none)).toMatchObject({ ok: false, error: expect.stringMatching(/no unsaved edit/u) as string })
    expect(await undo('demo-shop', path, none)).toMatchObject({ ok: true, value: { text: last.text, version: last.version, pending: { gone: true } } })
    expect((await read('demo-shop')).edits).toHaveLength(2)
  })

  it('a git that fails is an error, never a file main no longer has', async () => {
    const { mainFiles } = await import('../../src/main/ipc/epic')
    const { runGit } = await import('../../src/main/workflow/main-ref')
    const ref = { kind: 'ref', ref: 'refs/remotes/origin/main', sha: main, top: repo } as unknown as Parameters<typeof mainFiles>[0]
    const rel = '.scratch/demo-shop/spec.md'
    expect([...(await mainFiles(ref, [rel], runGit)).keys()]).toStrictEqual([rel])
    await expect(mainFiles(ref, [rel], (top, args) => (args.includes('-r') ? runGit(top, args) : Promise.reject(new Error('git was killed'))))).rejects.toThrow('git was killed')
  })

  it('an edit typed while main dropped the file is kept as gone, not refused', async () => {
    const notes = join(repo, 'docs', 'notes.md')
    const file = await material('demo-shop', notes)
    git(['rm', '-q', 'docs/notes.md'])
    commitMain('the notes are deleted')
    expect(await edit('demo-shop', notes, file.version!, '## Open', '## Open\n\nTyped meanwhile.\n\n')).toMatchObject({ ok: true, value: { text: expect.stringContaining('Typed meanwhile.') as string, pending: { gone: true } } })
    expect((await read('demo-shop')).edits).toMatchObject([{ path: notes, gone: true }])
  })

  it('an edit written by a worfy before this version is read, listed as gone and discarded', async () => {
    const path = checkout()
    const base = git(['rev-parse', `${main}:.scratch/demo-shop/issues/02-checkout.md`]).trim()
    const at = '2026-12-20T10:00:00.000Z'
    writeFileSync(editsFile(), JSON.stringify({ edits: [{ path, repoPath: '.scratch/demo-shop/issues/02-checkout.md', base, text: '# 02\n\n## Итог\n\nСтарая правка.\n', at }], kept: [{ mode: 'full', path, edit: null, at }] }))
    git(['rm', '-q', '.scratch/demo-shop/issues/02-checkout.md'])
    commitMain('the Ticket is deleted')
    expect((await read('demo-shop')).edits).toMatchObject([{ path, gone: true }])
    const file = await material('demo-shop', path)
    expect(file.text).toContain('Старая правка.')
    expect(await discard('demo-shop', path, file.version!)).toMatchObject({ ok: true })
    expect((await read('demo-shop')).edits).toStrictEqual([])
  })

  describe('two windows', () => {
    const typed = (words: string): string => `## Проблема\n\n${words}\n\n`
    /** «Done» as the window sends it: over `file` as it read it, with the section's text then. */
    const done = (file: EpicFile, heading: string, text: string) => edit('demo-shop', file.path, file.version!, heading, text, sectionText(file.text, heading))
    const kept = (file: IpcResult<unknown>): EpicFile => {
      if (!file.ok) throw new Error(file.error)
      return file.value as EpicFile
    }

    it('the second one that edits the same section is refused, and the text of the first stays; read again, it may write', async () => {
      const second = await material('demo-shop', spec())
      const first = await ok<EpicFile>('epic.edit', { projectId: PROJECT_ID, epic: 'demo-shop', path: spec(), version: second.version, heading: '## Проблема', text: typed('Первое окно.') })
      const before = readFileSync(editsFile(), 'utf8')
      const refused = { ok: false, error: expect.stringMatching(/the unsaved edit changed since it was read/u) as string }
      expect(await done(second, '## Проблема', typed('Второе окно.'))).toMatchObject(refused)
      // A version alone does not say what the section was: refused too, and so is a section that is not there.
      expect(await edit('demo-shop', spec(), second.version!, '## Решение', '## Решение\n\nx\n\n')).toMatchObject(refused)
      expect(await edit('demo-shop', spec(), second.version!, '## Нет', '## Нет\n', '## Нет\n')).toMatchObject(refused)
      expect(readFileSync(editsFile(), 'utf8')).toBe(before)

      const now = await material('demo-shop', spec())
      expect(now.text).toBe(first.text)
      expect(await edit('demo-shop', spec(), now.version!, '## Проблема', typed('Второе окно.'))).toMatchObject({ ok: true, value: { text: expect.stringContaining('Второе окно.') as string } })
    })

    it('an edit of another section goes in beside the first one’s, and so does the next one of the first window', async () => {
      const second = await material('demo-shop', spec())
      const first = await ok<EpicFile>('epic.edit', { projectId: PROJECT_ID, epic: 'demo-shop', path: spec(), version: second.version, heading: '## Проблема', text: typed('Первое окно.') })
      const both = kept(await done(second, '## Решение', '## Решение\n\nВторое окно.\n\n'))
      expect(both.text).toContain('Первое окно.')
      expect(both.text).toContain('Второе окно.')
      // The first window read the edit before the second one's: its section is still as it read it.
      const again = kept(await done(first, '## Проблема', typed('Первое окно, ещё раз.')))
      expect(again.text).toContain('Первое окно, ещё раз.')
      expect(again.text).toContain('Второе окно.')
    })

    it('an edit of a section goes in after the edit of another one it was opened over is undone', async () => {
      const first = kept(await done(await material('demo-shop', spec()), '## Проблема', typed('Отменю.')))
      await ok('epic.undo', { projectId: PROJECT_ID, epic: 'demo-shop', path: spec(), version: first.version })
      const after = kept(await done(first, '## Решение', '## Решение\n\nПосле Undo.\n\n'))
      expect(after.text).toContain('После Undo.')
      expect(after.text).not.toContain('Отменю.')
    })

    it('however many edits of another section came since, a section still as it was read is replaced; CRLF is no difference', async () => {
      const { KEPT_PER_FILE } = await import('../../src/main/storage/epic-edits')
      const notes = join(repo, 'docs', 'notes.md')
      const opened = kept(await done(await material('demo-shop', notes), '## Open', '## Open\n\nOne.\n\n'))
      let last = opened
      for (let n = 0; n <= KEPT_PER_FILE + 1; n++) last = kept(await done(last, '## Open', `## Open\n\nEdit ${n}.\n\n`))
      const both = await edit('demo-shop', notes, opened.version!, '## Closed', '## Closed\n\nAll.\n', '## Closed\n\nNone.\n')
      expect(both).toMatchObject({ ok: true, value: { text: `# Notes\r\n\r\n## Open\r\n\r\nEdit ${KEPT_PER_FILE + 1}.\r\n\r\n## Closed\r\n\r\nAll.\r\n` } })
    })

    it('a version of main other than the one the unsaved edit is over is refused, from an older worfy too', async () => {
      const old = await material('demo-shop', spec())
      write(spec(), readFileSync(spec(), 'utf8').replace('Корзина считает сумму.', 'Корзина считает сумму и налог.'))
      commitMain('main moves on')
      const now = kept(await done(await material('demo-shop', spec()), '## Проблема', typed('Над новым main.')))
      const { blob } = old.version as { blob: string }
      expect(blob).not.toBe((now.version as { blob: string }).blob)
      for (const version of [{ kind: 'main' as const, blob }, { ...now.version!, blob } as EditVersion]) {
        expect(await edit('demo-shop', spec(), version, '## Проблема', typed('Над старым.'))).toMatchObject({ ok: false, error: expect.stringMatching(/since it was read/u) as string })
      }
      expect((await material('demo-shop', spec())).text).toBe(now.text)
    })

    it('an Undo or an edit over an edit the other window changed or took away is refused; nothing is lost', async () => {
      const file = await material('demo-shop', spec())
      const first = await ok<EpicFile>('epic.edit', { projectId: PROJECT_ID, epic: 'demo-shop', path: spec(), version: file.version, heading: '## Проблема', text: typed('Первая.') })
      const newer = await ok<EpicFile>('epic.edit', { projectId: PROJECT_ID, epic: 'demo-shop', path: spec(), version: first.version, heading: '## Проблема', text: typed('Новее.') })
      for (const version of [file.version!, first.version!]) expect(await undo('demo-shop', spec(), version)).toMatchObject({ ok: false, error: expect.stringMatching(/since it was read/u) as string })
      expect((await material('demo-shop', spec())).text).toBe(newer.text)
      // Undone twice elsewhere: the section this window shows is no longer there.
      const back = await ok<EpicFile>('epic.undo', { projectId: PROJECT_ID, epic: 'demo-shop', path: spec(), version: newer.version })
      await ok('epic.undo', { projectId: PROJECT_ID, epic: 'demo-shop', path: spec(), version: back.version })
      expect(await done(newer, '## Проблема', typed('Поверх.'))).toMatchObject({ ok: false, error: expect.stringMatching(/since it was read/u) as string })
      expect((await read('demo-shop')).edits).toStrictEqual([])
    })

    it('an edit made on one main now has goes over main as it is, with no conflict', async () => {
      const file = await material('demo-shop', spec())
      const first = await ok<EpicFile>('epic.edit', { projectId: PROJECT_ID, epic: 'demo-shop', path: spec(), version: file.version, heading: '## Проблема', text: typed('Влито.') })
      write(spec(), first.text)
      commitMain('the docs PR')
      expect(await done(first, '## Решение', '## Решение\n\nДальше.\n\n')).toMatchObject({ ok: true, value: { text: expect.stringMatching(/Влито\.[^]*Дальше\./u) as string, pending: { main: null } } })
    })

    it('a worfy before this version, whose version names no edit, edits and undoes as before', async () => {
      const blob = ((await material('demo-shop', spec())).version as { blob: string }).blob
      expect(await edit('demo-shop', spec(), { kind: 'main', blob }, '## Проблема', typed('Раз.'))).toMatchObject({ ok: true })
      expect(await edit('demo-shop', spec(), { kind: 'main', blob }, '## Проблема', typed('Два.'))).toMatchObject({ ok: true })
      expect(await undo('demo-shop', spec(), { kind: 'main', blob })).toMatchObject({ ok: true, value: { text: expect.stringContaining('Раз.') as string } })
    })
  })

  it('refuses an edit of a Ticket’s header and of a file of product code; nothing is kept', async () => {
    const ticket = await material('demo-shop', checkout())
    const header = await edit('demo-shop', checkout(), ticket.version!, '# 02: Checkout одной кнопкой', ticket.text.replace('Status: done 2026-11-23T09:30Z', 'Status: open'))
    expect(header).toMatchObject({ ok: false, error: expect.stringMatching(/header/u) as string })
    const code = await call('epic.material', { projectId: PROJECT_ID, epic: 'demo-shop', path: join(repo, 'src', 'app.ts') })
    expect(code).toMatchObject({ ok: true, value: { readOnly: expect.stringMatching(/product code/u) as string, version: null } })
    const blob = git(['rev-parse', `${main}:src/app.ts`]).trim()
    expect(await edit('demo-shop', join(repo, 'src', 'app.ts'), { kind: 'main', blob }, 'export const app = 1', '// x\n')).toMatchObject({ ok: false, error: expect.stringMatching(/product code/u) as string })
    expect(existsSync(editsFile())).toBe(false)
  })

  it('refuses by the schema a version that is not an object id: git never sees it, nothing is kept', async () => {
    // A blob other than main's goes to `git cat-file blob <blob>`: a flag or a `<rev>:<path>` there would read any file
    // of the repository, or change what git does.
    const { runGit } = await import('../../src/main/workflow/main-ref')
    const ran: string[][] = []
    Object.assign(deps, { git: (cwd: string, args: string[]) => (ran.push(args), runGit(cwd, args)) })
    for (const blob of ['--batch', 'HEAD:src/app.ts']) {
      const refused = await edit('demo-shop', spec(), { kind: 'main', blob }, '## Проблема', '## Проблема\n\nЧужое.\n\n')
      expect(refused, blob).toMatchObject({ ok: false, error: expect.stringMatching(/^epic\.edit: invalid input\n[^]*version/u) as string })
      expect(ran.filter((args) => args.includes(blob)), blob).toStrictEqual([])
    }
    expect(existsSync(editsFile())).toBe(false)
  })

  it('a file with CRLF keeps CRLF in the edit', async () => {
    const notes = join(repo, 'docs', 'notes.md')
    const file = await material('demo-shop', notes)
    const edited = await ok<EpicFile>('epic.edit', { projectId: PROJECT_ID, epic: 'demo-shop', path: notes, version: file.version, heading: '## Open', text: '## Open\n\nTwo things.\n\n' })
    expect(edited.text).toBe('# Notes\r\n\r\n## Open\r\n\r\nTwo things.\r\n\r\n## Closed\r\n\r\nNone.\r\n')
  })
})

describe('Full mode and the encoding of the file (worfy-polish ticket 445)', () => {
  const notes = (): string => join(repo, 'docs', 'notes.md')
  const hash = (text: string): string => execFileSync('git', ['hash-object', '--stdin'], { cwd: repo, input: Buffer.from(text, 'utf8'), encoding: 'utf8' }).trim()

  function commitNotes(bytes: Buffer): string {
    write(notes(), bytes)
    git(['add', '-A'])
    git(['commit', '-q', '-m', 'notes'])
    git(['update-ref', 'refs/remotes/origin/main', 'HEAD'])
    return git(['rev-parse', 'HEAD:docs/notes.md']).trim()
  }

  beforeEach(() => {
    git(['init', '-q', '-b', 'work'])
    cpSync(join(FIXTURES, 'full', 'demo-shop'), join(repo, '.scratch', 'demo-shop'), { recursive: true })
  })

  it('a file that is not UTF-8 text is shown read only with the reason; an edit of another section is refused and nothing is kept', async () => {
    const latin1 = Buffer.from('# Notes\n\n## Open\n\nNothing.\n\n## Closed\n\nCaf\xe9, d\xe9j\xe0 vu.\n', 'latin1')
    const blob = commitNotes(latin1)
    expect(await material('demo-shop', notes())).toMatchObject({ readOnly: NOT_UTF8, pending: null, undo: false })
    const refused = await edit('demo-shop', notes(), { kind: 'main', blob, edit: null }, '## Open', '## Open\n\nMine.\n\n')
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining(`cannot be edited: ${NOT_UTF8}`) })
    expect(existsSync(editsFile())).toBe(false)

    // A window that read that version before main moved on: the text of the version is as lost.
    commitNotes(Buffer.from('# Notes\n\n## Open\n\nNothing.\n', 'utf8'))
    const late = await edit('demo-shop', notes(), { kind: 'main', blob, edit: null }, '## Open', '## Open\n\nMine.\n\n')
    expect(late).toMatchObject({ ok: false, error: expect.stringContaining(`cannot be edited: ${NOT_UTF8}`) })
    expect(existsSync(editsFile())).toBe(false)
  })

  it('a file with a BOM and CRLF, and one that holds U+FFFD itself, are edited: every byte outside the section stays', async () => {
    const text = '\ufeff# Notes\r\n\r\n## Open\r\n\r\nNothing.\r\n\r\n## Closed\r\n\r\nCaf\u00e9 and \ufffd.\r\n'
    commitNotes(Buffer.from(text, 'utf8'))
    const file = await material('demo-shop', notes())
    expect(file).toMatchObject({ readOnly: null, text })
    const result = await edit('demo-shop', notes(), file.version!, '## Open', '## Open\n\nMine.\n\n')
    const wanted = text.replace('Nothing.', 'Mine.')
    expect(result).toMatchObject({ ok: true, value: { text: wanted, readOnly: null } })
    const [kept] = (JSON.parse(readFileSync(editsFile(), 'utf8')) as { edits: { text: string }[] }).edits
    expect(hash(kept!.text)).toBe(hash(wanted))
  })
})

describe('Silent mode: the edit is the write of the file in the Workflow folder', () => {
  const ticketPath = (): string => join(workflow, '.scratch', 'demo-sync', 'issues', '02-client.md')

  beforeEach(() => {
    layout = { root: repo, mode: 'silent', workflowFolder: workflow, ticketsRoot: join(workflow, '.scratch'), repos: [{ name: 'repo', path: repo }] as unknown as ProjectLayout['repos'], workspace: null, reason: null, failed: false }
    cpSync(join(FIXTURES, 'silent', 'demo-sync'), join(workflow, '.scratch', 'demo-sync'), { recursive: true })
    write(join(workflow, 'product', 'sync', 'tool.ts'), 'export {}\n')
    write(join(repo, 'README.md'), '# Repo\n')
    model = modelOf('silent', repo, 'demo-sync: sync between the app and the library')
  })

  it('writes the file when its version is the one read, and only that file; no temporary file is left', async () => {
    const before = snapshot(workflow)
    const repoBefore = snapshot(repo)
    const file = await material('demo-sync', ticketPath())
    expect(file.version).toMatchObject({ kind: 'disk' })
    expect(file.pending).toBeNull()
    const edited = await ok<EpicFile>('epic.edit', { projectId: PROJECT_ID, epic: 'demo-sync', path: ticketPath(), version: file.version, heading: '## What to build', text: '## What to build\n\nThe client, with retries.\n\n' })
    expect(readFileSync(ticketPath(), 'utf8')).toBe(edited.text)
    expect(edited.text).toContain('The client, with retries.')
    expect(edited.version).not.toStrictEqual(file.version)
    const after = snapshot(workflow)
    const changed = [...after.keys()].filter((key) => after.get(key) !== before.get(key) && !lstatSync(join(workflow, key)).isDirectory())
    expect(changed).toStrictEqual([relative(workflow, ticketPath())])
    expect([...after.keys()].sort()).toStrictEqual([...before.keys()].sort())
    expect(snapshot(repo)).toStrictEqual(repoBefore)
    expect((await material('demo-sync', ticketPath())).version).toStrictEqual(edited.version)
  })

  it('refuses when the file changed after it was read, as bin/ticket rewrites it: the file is not touched', async () => {
    const file = await material('demo-sync', ticketPath())
    // bin/ticket: the whole file through a temporary file and rename.
    const rewritten = file.text.replace(/^Status: [^\r\n]*/mu, 'Status: claimed 2026-12-09T05:00Z')
    writeFileSync(`${ticketPath()}.ticket.tmp`, rewritten)
    renameSync(`${ticketPath()}.ticket.tmp`, ticketPath())
    const stat = lstatSync(ticketPath())
    const refused = await edit('demo-sync', ticketPath(), file.version!, '## What to build', '## What to build\n\nMine.\n\n')
    expect(refused).toMatchObject({ ok: false, error: expect.stringMatching(/changed on disk/u) as string })
    expect(readFileSync(ticketPath(), 'utf8')).toBe(rewritten)
    expect(lstatSync(ticketPath()).mtimeMs).toBe(stat.mtimeMs)
  })

  it('has no unsaved edit to discard: «Done» wrote the file', async () => {
    const file = await material('demo-sync', ticketPath())
    expect(await discard('demo-sync', ticketPath(), file.version!)).toMatchObject({ ok: false, error: expect.stringMatching(/Silent mode/u) as string })
  })

  it('Undo writes back the version kept in the data folder, after the same check', async () => {
    const original = readFileSync(ticketPath())
    const file = await material('demo-sync', ticketPath())
    const edited = await ok<EpicFile>('epic.edit', { projectId: PROJECT_ID, epic: 'demo-sync', path: ticketPath(), version: file.version, heading: '## What to build', text: '## What to build\n\nMine.\n\n' })
    expect(await undo('demo-sync', ticketPath(), file.version!)).toMatchObject({ ok: false, error: expect.stringMatching(/changed on disk/u) as string })
    expect(readFileSync(ticketPath(), 'utf8')).toBe(edited.text)
    const back = await ok<EpicFile>('epic.undo', { projectId: PROJECT_ID, epic: 'demo-sync', path: ticketPath(), version: edited.version })
    expect(readFileSync(ticketPath()).equals(original)).toBe(true)
    expect(back).toMatchObject({ text: original.toString('utf8'), undo: false })
  })

  it('Undo refuses once the file is no longer worfy’s write: bin/ticket rewrote it after the edit, and the file is not touched', async () => {
    const file = await material('demo-sync', ticketPath())
    const edited = await ok<EpicFile>('epic.edit', { projectId: PROJECT_ID, epic: 'demo-sync', path: ticketPath(), version: file.version, heading: '## Итог', text: '## Итог\n\nMine.\n' })
    expect(edited.undo).toBe(true)
    // bin/ticket: the whole file through a temporary file and rename, with a new Status.
    const rewritten = edited.text.replace(/^Status: [^\r\n]*/mu, 'Status: claimed 2026-12-09T06:00Z')
    writeFileSync(`${ticketPath()}.ticket.tmp`, rewritten)
    renameSync(`${ticketPath()}.ticket.tmp`, ticketPath())
    const again = await material('demo-sync', ticketPath())
    expect(again.undo).toBe(false)
    const stat = lstatSync(ticketPath())
    expect(await undo('demo-sync', ticketPath(), again.version!)).toMatchObject({ ok: false, error: expect.stringMatching(/changed on disk/u) as string })
    expect(readFileSync(ticketPath(), 'utf8')).toBe(rewritten)
    expect(lstatSync(ticketPath()).mtimeMs).toBe(stat.mtimeMs)
  })

  it('the write checks the version once more just before the rename: a file changed meanwhile is not overwritten, and no temporary file is left', async () => {
    const { writeChecked } = await import('../../src/main/ipc/epic-edit')
    const { diskVersion } = await import('../../src/main/ipc/epic')
    const path = join(workflow, 'product', 'sync', 'raced.md')
    write(path, '# Raced\n\nby bin/ticket\n')
    const before = snapshot(join(workflow, 'product', 'sync'))
    // The version read before the other writer's change.
    const read = diskVersion(Buffer.from('# Raced\n\nas read\n'), lstatSync(path).mtimeMs)
    await expect(writeChecked(path, read, 0o644, Buffer.from('# Raced\n\nmine\n'), path)).rejects.toThrow(/changed on disk/u)
    expect(readFileSync(path, 'utf8')).toBe('# Raced\n\nby bin/ticket\n')
    expect([...snapshot(join(workflow, 'product', 'sync')).keys()].sort()).toStrictEqual([...before.keys()].sort())
  })

  it('an edit and an Undo of a Ticket wait for bin/ticket, which has read the file and not written it yet; its line stays', async () => {
    const real = join(HARNESS, 'lib', 'ticket-lock.cjs')
    const waiting = join(scratch, 'waiting')
    // The Harness's own lock, which also tells that worfy found it held.
    deps.harnessDir = join(scratch, 'harness')
    write(
      join(deps.harnessDir, 'lib', 'ticket-lock.cjs'),
      `const { takeTicketLock } = require(${JSON.stringify(real)})\n` +
        `exports.takeTicketLock = (...args) => {\n  const lock = takeTicketLock(...args)\n  if (lock === null) require('node:fs').writeFileSync(${JSON.stringify(waiting)}, '')\n  return lock\n}\n`,
    )
    const { currentHarness } = await import('../../src/main/harness/locate')
    const home = currentHarness().harnessHome
    const { takeTicketLock } = createRequire(import.meta.url)(real) as { takeTicketLock(file: string, options: { home: string }): { release(): void } | null }
    /** bin/ticket: takes the lock, reads the file, and writes a Status line once `during` waits or has ended. */
    const ticketWrites = async (status: string, during: () => Promise<IpcResult<unknown>>): Promise<{ result: IpcResult<unknown>; text: string }> => {
      const lock = takeTicketLock(ticketPath(), { home })!
      const text = readFileSync(ticketPath(), 'utf8').replace(/^Status: [^\r\n]*/mu, `Status: ${status}`)
      const result = during()
      await Promise.race([result, vi.waitFor(() => expect(existsSync(waiting)).toBe(true), { timeout: ms(10_000) })])
      writeFileSync(`${ticketPath()}.ticket.tmp`, text)
      renameSync(`${ticketPath()}.ticket.tmp`, ticketPath())
      lock.release()
      removeTestTree(waiting)
      return { result: await result, text }
    }

    const read = await material('demo-sync', ticketPath())
    const edited = await ticketWrites('claimed 2026-12-09T05:00Z', () => edit('demo-sync', ticketPath(), read.version!, '## Итог', '## Итог\n\nMine.\n'))
    expect(edited.result).toMatchObject({ ok: false, error: expect.stringMatching(/changed on disk/u) as string })
    expect(readFileSync(ticketPath(), 'utf8')).toBe(edited.text)

    const again = await material('demo-sync', ticketPath())
    const mine = await ok<EpicFile>('epic.edit', { projectId: PROJECT_ID, epic: 'demo-sync', path: ticketPath(), version: again.version, heading: '## Итог', text: '## Итог\n\nMine.\n' })
    const undone = await ticketWrites('blocked 2026-12-09T06:00Z', () => undo('demo-sync', ticketPath(), mine.version!))
    expect(undone.result).toMatchObject({ ok: false, error: expect.stringMatching(/changed on disk/u) as string })
    expect(readFileSync(ticketPath(), 'utf8')).toBe(undone.text)
    // Every lock is given back: no command waits for worfy.
    expect(readdirSync(join(home, 'ticket-locks'))).toStrictEqual([])
  })

  it('refuses an edit of the header and a file of code; the files are not touched', async () => {
    const before = snapshot(workflow)
    const file = await material('demo-sync', ticketPath())
    const header = await edit('demo-sync', ticketPath(), file.version!, '# 02: Sync client', file.text.replace(/^Status: [^\r\n]*/mu, 'Status: claimed 2026-12-09T05:00Z'))
    expect(header).toMatchObject({ ok: false, error: expect.stringMatching(/header/u) as string })
    // A Status line slipped into a section below the header is the header's too.
    const slipped = await edit('demo-sync', ticketPath(), file.version!, '## What to build', '## What to build\n\nStatus: open\n\n')
    expect(slipped).toMatchObject({ ok: false, error: expect.stringMatching(/header/u) as string })
    const tool = await material('demo-sync', join(workflow, 'product', 'sync', 'tool.ts'))
    expect(tool.readOnly).toMatch(/product code/u)
    const disk = { kind: 'disk' as const, sha256: '0'.repeat(64), mtimeMs: 0 }
    expect(await edit('demo-sync', join(workflow, 'product', 'sync', 'tool.ts'), disk, 'export {}', 'x\n')).toMatchObject({ ok: false, error: expect.stringMatching(/product code/u) as string })
    expect(await edit('demo-sync', join(repo, 'README.md'), disk, '# Repo', '# Mine\n')).toMatchObject({ ok: false })
    expect(snapshot(workflow)).toStrictEqual(before)
  })

  it('refuses by the schema an Epic name that leaves the Tickets root: a file of code above it is not touched', async () => {
    // The Epic folder is `<Tickets root>/<epic>`, and every file in it can be edited: `../..` would make it the folder
    // above the Workflow folder, product code included.
    const { diskVersion } = await import('../../src/main/ipc/epic')
    const path = join(workflow, 'product', 'sync', 'run.sh')
    write(path, '## Steps\necho ok\n')
    const version = diskVersion(readFileSync(path), lstatSync(path).mtimeMs)
    const before = snapshot(workflow)
    expect(await edit('demo-sync', path, version, '## Steps', '## Steps\necho mine\n')).toMatchObject({ ok: false, error: expect.stringMatching(/product code/u) as string })
    for (const epic of ['../..', '..']) {
      const refused = await edit(epic, path, version, '## Steps', '## Steps\necho mine\n')
      expect(refused, epic).toMatchObject({ ok: false, error: expect.stringMatching(/^epic\.edit: invalid input\n[^]*epic/u) as string })
      expect(await undo(epic, path, version), epic).toMatchObject({ ok: false, error: expect.stringMatching(/^epic\.undo: invalid input\n[^]*epic/u) as string })
    }
    expect(readFileSync(path, 'utf8')).toBe('## Steps\necho ok\n')
    expect(snapshot(workflow)).toStrictEqual(before)
    expect(existsSync(editsFile())).toBe(false)
  })

  it('keeps CRLF and the BOM of the file, and every line outside the section', async () => {
    const path = join(workflow, 'product', 'sync', 'notes.md')
    const bom = Buffer.from([0xef, 0xbb, 0xbf])
    write(path, Buffer.concat([bom, Buffer.from('# Notes\r\n\r\n## A\r\n\r\nOld.\r\n\r\n## B\r\n\r\nKept.  \r\n')]))
    const file = await material('demo-sync', path)
    await ok('epic.edit', { projectId: PROJECT_ID, epic: 'demo-sync', path, version: file.version, heading: '## A', text: '## A\n\nNew,\ntwo lines.\n\n' })
    expect(readFileSync(path).equals(Buffer.concat([bom, Buffer.from('# Notes\r\n\r\n## A\r\n\r\nNew,\r\ntwo lines.\r\n\r\n## B\r\n\r\nKept.  \r\n')]))).toBe(true)
  })

  it('a repository of the Project inside the Workflow folder stays read-only: its README is shown read-only and its edit is refused, the files untouched', async () => {
    // The read boundary takes in the repositories here, and their README passes as a document: only the check of the
    // repositories keeps worfy from writing into them (ADR-0005). The Project root and a repository of `repos` each
    // hold a README the other does not cover.
    const { diskVersion } = await import('../../src/main/ipc/epic')
    const app = join(workflow, 'app')
    const lib = join(workflow, 'lib')
    layout = { ...layout, root: app, repos: [{ name: 'lib', path: lib }] as unknown as ProjectLayout['repos'] }
    write(join(app, 'README.md'), '# App\n\nThe app.\n')
    write(join(lib, 'README.md'), '# Lib\n\nThe library.\n')
    const notes = join(workflow, 'product', 'sync', 'notes.md')
    write(notes, '# Notes\n\nKept.\n')
    model = modelOf('silent', app, 'demo-sync: sync between the app and the library')
    // A document of the Workflow folder outside the repositories can be edited: the refusals below are the repositories'.
    expect((await material('demo-sync', notes)).readOnly).toBeNull()
    const before = snapshot(workflow)
    for (const readme of [join(app, 'README.md'), join(lib, 'README.md')]) {
      const file = await material('demo-sync', readme)
      expect(file.readOnly, readme).toMatch(/repository of the Project/u)
      expect(file.version, readme).toBeNull()
      // The version of the file as it is on disk: the refusal is not the one of a file changed after the read.
      const version = diskVersion(readFileSync(readme), lstatSync(readme).mtimeMs)
      const refused = await edit('demo-sync', readme, version, file.text.split('\n')[0]!, '# Mine\n')
      expect(refused, readme).toMatchObject({ ok: false, error: expect.stringMatching(/repository of the Project/u) as string })
    }
    expect(readFileSync(join(app, 'README.md'), 'utf8')).toBe('# App\n\nThe app.\n')
    expect(readFileSync(join(lib, 'README.md'), 'utf8')).toBe('# Lib\n\nThe library.\n')
    expect(snapshot(workflow)).toStrictEqual(before)
    expect(existsSync(editsFile())).toBe(false)
  })
})

describe('the kept versions in the data folder', () => {
  it('keep the newest KEPT_PER_FILE versions of each file; other files keep theirs', async () => {
    const { KEPT_PER_FILE, readEpicEdits, writeEpicEdits } = await import('../../src/main/storage/epic-edits')
    const at = (n: number) => new Date(Date.UTC(2026, 11, 9, 6, n)).toISOString()
    const kept = Array.from({ length: KEPT_PER_FILE + 2 }, (_, n) => ({ mode: 'silent' as const, path: '/w/a.md', bytes: Buffer.from(`v${n}`).toString('base64'), wrote: 'a'.repeat(64), at: at(n) }))
    const other = { mode: 'silent' as const, path: '/w/b.md', bytes: '', wrote: 'b'.repeat(64), at: at(0) }
    const dir = join(dataDir, PROJECT_ID)
    writeEpicEdits(dir, { edits: [], kept: [other, ...kept] })
    const back = readEpicEdits(dir).kept
    expect(back.filter((each) => each.path === '/w/a.md').map((each) => each.at)).toStrictEqual(kept.slice(2).map((each) => each.at))
    expect(back.filter((each) => each.path === '/w/b.md')).toHaveLength(1)
  })
})

describe('a Linked machine', () => {
  const LINKED = '77777777-7777-4777-8777-777777777777'

  async function linked(level: 'read' | 'all') {
    const { createLinkIpc, LinkPeer } = await import('../../src/main/link/ipc-adapter')
    const { epicEditHandlers } = await import('../../src/main/ipc/epic-edit')
    const { epicHandlers } = await import('../../src/main/ipc/epic')
    let ran = 0
    const counted = epicEditHandlers(deps).map((handler) => ({ ...handler, handle: (...args: Parameters<typeof handler.handle>) => (ran++, handler.handle(...args)) }))
    const adapter = await createLinkIpc({ modules: { './epic.ts': async () => epicHandlers(deps), './epic-edit.ts': async () => counted }, isLinked: (id) => id === LINKED })
    const peer = new LinkPeer({ machineId: LINKED, describe: () => LINKED, push: () => undefined, local: () => ({ id: 'beta', name: 'Beta', protocol: 1, build: 'x' }), warn: () => undefined })
    peer.setAccess(level)
    return { ran: () => ran, call: (channel: string, input: unknown) => adapter.call(peer, channel, input, 'Beta'), readOnlyRefusal: (await import('../../src/main/link/ipc-adapter')).readOnlyRefusal }
  }

  beforeEach(() => {
    layout = { root: repo, mode: 'silent', workflowFolder: workflow, ticketsRoot: join(workflow, '.scratch'), repos: [], workspace: null, reason: null, failed: false }
    cpSync(join(FIXTURES, 'silent', 'demo-sync'), join(workflow, '.scratch', 'demo-sync'), { recursive: true })
    model = modelOf('silent', repo, 'demo-sync')
  })

  it('without full access: the read answers; the edit and Undo are refused before the handler, nothing is written', async () => {
    const path = join(workflow, '.scratch', 'demo-sync', 'spec.md')
    const { call: linkedCall, ran, readOnlyRefusal } = await linked('read')
    const file = await linkedCall('epic.material', { projectId: PROJECT_ID, epic: 'demo-sync', path })
    expect(file).toMatchObject({ ok: true })
    const version = (file as { value: EpicFile }).value.version
    const before = snapshot(workflow)
    expect(await linkedCall('epic.edit', { projectId: PROJECT_ID, epic: 'demo-sync', path, version, heading: '## What to build', text: '## What to build\n\nx\n' })).toStrictEqual({ ok: false, error: readOnlyRefusal('Beta') })
    expect(await linkedCall('epic.undo', { projectId: PROJECT_ID, epic: 'demo-sync', path, version })).toStrictEqual({ ok: false, error: readOnlyRefusal('Beta') })
    expect(ran()).toBe(0)
    expect(snapshot(workflow)).toStrictEqual(before)
    expect(existsSync(editsFile())).toBe(false)
  })

  it('with full access the edit runs on the Machine of the Project', async () => {
    const path = join(workflow, '.scratch', 'demo-sync', 'issues', '01-schema.md')
    const { call: linkedCall, ran } = await linked('all')
    const file = (await linkedCall('epic.material', { projectId: PROJECT_ID, epic: 'demo-sync', path })) as { value: EpicFile }
    expect(await linkedCall('epic.edit', { projectId: PROJECT_ID, epic: 'demo-sync', path, version: file.value.version, heading: '## Result', text: '## Result\n\nShared.\n' })).toMatchObject({ ok: true })
    expect(ran()).toBe(1)
    expect(readFileSync(path, 'utf8')).toContain('Shared.')
  })
})
