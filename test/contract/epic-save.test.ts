// «Save» of the Epic overview in Full mode (worfy-epic-overview ticket 11; ADR-0123, point 5; spec, Seam 3): the
// channel `epic.save` of src/main/ipc/epic-edit.ts registered through registerIpc over a mocked `electron`, against an
// Epic in a temporary repository, with the save signal's message going to a fake Orchestrator (a list), never a model.
//
// The unsaved edits of the Project's data folder go to the Orchestrator in one message: their paths, the version of
// main each was made on, their texts. An edit whose file main changed after that version is named apart and stays in
// the data folder. An edit main now carries (the docs PR merged) leaves the data folder. No edit, no message; Silent
// mode has nothing to save: there «Done» is the write itself (ticket 10). The repository and its checkout are not
// touched.
import { execFileSync } from 'node:child_process'
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessOf, IPC_CHANNEL_PREFIX, useOf, type IpcResult } from '../../src/shared/ipc/channels'
import { epicSave, NOT_UTF8, type EpicFile, type EpicSaveAnswer } from '../../src/shared/ipc/epic-edit'
import type { EpicRead } from '../../src/shared/ipc/epic'
import { epicStatusSchema, type WorkflowModel } from '../../src/shared/workflow/types'
import type { ProjectLayout } from '../../src/main/workflow/folder'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({ shell: { openPath: vi.fn(), openExternal: vi.fn() } }))

const PROJECT_ID = 'repo-00000011'
const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'epic-overview')
const SPEC = '.scratch/demo-shop/spec.md'
const TICKET = '.scratch/demo-shop/issues/02-checkout.md'
const NOTES = '.scratch/demo-shop/notes.md'

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown

let scratch: string
let repo: string
let dataDir: string
let handlers: Map<string, Listener>
let layout: ProjectLayout
let model: WorkflowModel | null
/** The messages the Orchestrator got, by Project. */
let sent: { projectId: string; text: string }[]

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

const save = (again?: boolean): Promise<EpicSaveAnswer> => ok('epic.save', { projectId: PROJECT_ID, ...(again === undefined ? {} : { again }) })
const read = (): Promise<EpicRead> => ok('epic.read', { projectId: PROJECT_ID, epic: 'demo-shop' })
const material = (path: string): Promise<EpicFile> => ok('epic.material', { projectId: PROJECT_ID, epic: 'demo-shop', path: join(repo, path) })
const edit = (file: EpicFile, heading: string, text: string): Promise<EpicFile> => ok('epic.edit', { projectId: PROJECT_ID, epic: 'demo-shop', path: file.path, version: file.version, heading, text })

function git(args: string[], input?: string): string {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: repo, encoding: 'utf8', input })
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

function modelOf(sha: string): WorkflowModel {
  const status = epicStatusSchema.parse(JSON.parse(readFileSync(join(FIXTURES, 'full', 'epic-status.json'), 'utf8')))
  return {
    root: repo,
    epics: status.epics.map((epic) => ({ ...epic, title: 'demo-shop: корзина и оплата' })),
    tickets: status.tickets.map((ticket) => ({ ...ticket, files: [], filesListed: true, fromBranch: null, manualChecks: [], evidence: [] })),
    error: null,
    branchErrors: [],
    source: { ref: 'refs/remotes/origin/main', sha, updatedAt: null, notice: null },
  }
}

/** Commits the working tree and moves origin/main to it, as a merged PR and a fetch would. */
function commitMain(message: string): string {
  git(['add', '-A'])
  git(['commit', '-q', '-m', message])
  const sha = git(['rev-parse', 'HEAD']).trim()
  git(['update-ref', 'refs/remotes/origin/main', sha])
  model = modelOf(sha)
  return sha
}

const blobAt = (sha: string, path: string): string => git(['rev-parse', `${sha}:${path}`]).trim()
const storedEdits = (): { repoPath: string; text: string }[] => (JSON.parse(readFileSync(join(dataDir, PROJECT_ID, 'epic-edits.json'), 'utf8')) as { edits: { repoPath: string; text: string }[] }).edits

let main: string

beforeEach(async () => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-epic-save-')))
  repo = join(scratch, 'repo')
  for (const dir of [repo, join(scratch, 'home')]) mkdirSync(dir)
  layout = { root: repo, mode: 'full', workflowFolder: repo, ticketsRoot: join(repo, '.scratch'), repos: [], workspace: null, reason: null, failed: false }
  dataDir = join(scratch, 'data')
  mkdirSync(join(dataDir, PROJECT_ID), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT_ID, name: 'repo', path: repo }], activeId: PROJECT_ID }))
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  sent = []

  git(['init', '-q', '-b', 'work'])
  cpSync(join(FIXTURES, 'full', 'demo-shop'), join(repo, '.scratch', 'demo-shop'), { recursive: true })
  main = commitMain('the Epic')

  vi.resetModules()
  process.env.WORFY_DATA_DIR = dataDir
  const { registerIpc, appUrlMatcher } = await import('../../src/main/ipc/index')
  const { epicHandlers } = await import('../../src/main/ipc/epic')
  const { epicEditHandlers } = await import('../../src/main/ipc/epic-edit')
  const { SaveSignal } = await import('../../src/main/product/save-signal')
  const deps = { layout: () => Promise.resolve(layout), model: () => Promise.resolve(model), home: join(scratch, 'home') }
  // Only the Orchestrator is a stand-in: a list of the messages it got.
  const signal = new SaveSignal({
    projectRoot: () => repo,
    layout: () => Promise.resolve({ mode: layout.mode, failed: false }),
    git: () => Promise.reject(new Error('the save of the overview asks the signal no git')),
    unattended: () => false,
    send: (projectId, text) => (sent.push({ projectId, text }), Promise.resolve()),
  })
  handlers = new Map()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener as Listener) },
    {
      modules: { './epic.ts': () => Promise.resolve(epicHandlers(deps)), './epic-edit.ts': () => Promise.resolve(epicEditHandlers(deps, () => signal)) },
      isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }),
    },
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  delete process.env.WORFY_DATA_DIR
  removeTestTree(scratch)
})

describe('«Save» of the Epic overview', () => {
  it('is a Project channel that writes: a Linked machine needs full access', () => {
    expect(accessOf(epicSave.name)).toBe('project')
    expect(useOf(epicSave.name)).toBe('write')
  })

  it('with an edit of the spec and of a Ticket: one message to the Orchestrator with their paths, texts and version of main; nothing written to the repository', async () => {
    const spec = await edit(await material(SPEC), '## Проблема', '## Проблема\n\nПокупатель не видит сумму и скидку.\n\n')
    const ticket = await edit(await material(TICKET), '## Итог', '## Итог\n\nCheckout одной кнопкой, и чек.\n')
    const before = snapshot(repo)

    const answer = await save()
    expect(answer).toStrictEqual({ kind: 'sent', files: [SPEC, TICKET], conflicts: [], dropped: [] })
    expect(sent).toHaveLength(1)
    const { projectId, text } = sent[0]!
    expect(projectId).toBe(PROJECT_ID)
    expect(text).toContain(`origin/main at ${main}`)
    for (const [path, file] of [[SPEC, spec], [TICKET, ticket]] as const) {
      const newBlob = git(['hash-object', '--stdin'], file.text).trim()
      expect(text).toContain(`- ${path}: made on ${blobAt(main, path)}, new blob ${newBlob}`)
      expect(text).toContain(file.text)
    }
    expect(text).toContain('docs PR')
    expect(snapshot(repo)).toStrictEqual(before)
    // Until main carries them, the edits stay in the data folder, still "not in main yet".
    expect(storedEdits().map((each) => each.repoPath)).toStrictEqual([SPEC, TICKET])
    expect((await read()).edits.map((each) => each.shown)).toStrictEqual([SPEC, TICKET])
  })

  it('an edit whose file main changed after its version is named apart, and stays in the data folder', async () => {
    await edit(await material(SPEC), '## Проблема', '## Проблема\n\nМоя правка.\n\n')
    await edit(await material(TICKET), '## Итог', '## Итог\n\nCheckout и чек.\n')
    write(join(repo, SPEC), readFileSync(join(repo, SPEC), 'utf8').replace('Корзина считает сумму.', 'Корзина считает сумму и налог.'))
    const moved = commitMain('main moves on')

    expect(await save()).toStrictEqual({ kind: 'sent', files: [TICKET], conflicts: [SPEC], dropped: [] })
    const { text } = sent[0]!
    expect(text).toContain(`- ${SPEC}: made on ${blobAt(main, SPEC)}, main has ${blobAt(moved, SPEC)}`)
    expect(text).not.toContain('Моя правка.')
    expect(text).toContain('Checkout и чек.')
    expect(storedEdits().find((each) => each.repoPath === SPEC)!.text).toContain('Моя правка.')
    expect((await read()).edits).toContainEqual({ path: join(repo, SPEC), shown: SPEC, conflict: true })
  })

  it('when main carries the text of an edit, the edit leaves the data folder: no message for it', async () => {
    const spec = await edit(await material(SPEC), '## Проблема', '## Проблема\n\nВлито.\n\n')
    expect((await save()).kind).toBe('sent')
    // The docs PR is merged: main has the edit's text.
    write(join(repo, SPEC), spec.text)
    commitMain('the docs PR')

    expect(await save()).toStrictEqual({ kind: 'nothing', files: [], conflicts: [], dropped: [SPEC] })
    expect(sent).toHaveLength(1)
    expect(storedEdits()).toStrictEqual([])
    expect((await read()).edits).toStrictEqual([])
  })

  it('an edit main carried once and changed since is no conflict: it leaves the data folder too', async () => {
    const spec = await edit(await material(SPEC), '## Проблема', '## Проблема\n\nВлито.\n\n')
    const ticket = await edit(await material(TICKET), '## Итог', '## Итог\n\nЕщё не влито.\n')
    write(join(repo, SPEC), spec.text)
    commitMain('the docs PR')
    write(join(repo, SPEC), `${spec.text}\nПозже.\n`)
    commitMain('main moves on')

    expect(await save()).toStrictEqual({ kind: 'sent', files: [TICKET], conflicts: [], dropped: [SPEC] })
    expect(sent[0]!.text).toContain(ticket.text)
    expect(storedEdits().map((each) => each.repoPath)).toStrictEqual([TICKET])
  })

  it('an edit back to a text main had before the edit’s version is no merge: a conflict once main moves on, kept and not dropped', async () => {
    const t0 = '## Проблема\n\nПокупатель не видит сумму корзины до оплаты.\n\n'
    write(join(repo, SPEC), readFileSync(join(repo, SPEC), 'utf8').replace('Покупатель не видит сумму корзины до оплаты.', 'Покупатель не видит скидку.'))
    commitMain('main changes the problem')
    // On that version the owner puts the section back as it was: the whole file is the text main had first.
    const reverted = await edit(await material(SPEC), '## Проблема', t0)
    expect(git(['hash-object', '--stdin'], reverted.text).trim()).toBe(blobAt(main, SPEC))
    write(join(repo, SPEC), readFileSync(join(repo, SPEC), 'utf8').replace('Оплата идёт одной кнопкой.', 'Оплата идёт одной кнопкой, и чек.'))
    commitMain('main changes another section')

    expect(await save()).toStrictEqual({ kind: 'nothing', files: [], conflicts: [SPEC], dropped: [] })
    expect(storedEdits().map((each) => each.text)).toStrictEqual([reverted.text])
  })

  it('an edit made after main went back to an earlier version is not the one main carried before: a conflict once main moves on, never dropped (worfy-polish ticket 445)', async () => {
    const before = readFileSync(join(repo, SPEC), 'utf8')
    const mine = '## Проблема\n\nПравка владельца.\n\n'
    // The docs PR with the edit is merged, then reverted: B → X → B.
    const first = await edit(await material(SPEC), '## Проблема', mine)
    write(join(repo, SPEC), first.text)
    commitMain('the docs PR')
    expect((await save()).dropped).toStrictEqual([SPEC])
    write(join(repo, SPEC), before)
    const back = commitMain('the docs PR reverted')
    expect(blobAt(back, SPEC)).toBe(blobAt(main, SPEC))
    // The owner makes the same edit again, on B; then main changes the file: Y.
    await edit(await material(SPEC), '## Проблема', mine)
    write(join(repo, SPEC), before.replace('Оплата идёт одной кнопкой.', 'Оплата идёт одной кнопкой, и чек.'))
    commitMain('main moves on')

    expect(await save()).toStrictEqual({ kind: 'nothing', files: [], conflicts: [SPEC], dropped: [] })
    expect(storedEdits().map((each) => each.text)).toStrictEqual([first.text])
  })

  it('the same edits go again only when the person says so (worfy-polish ticket 445)', async () => {
    await edit(await material(SPEC), '## Проблема', '## Проблема\n\nПравка.\n\n')
    expect((await save()).kind).toBe('sent')
    expect((await save()).kind).toBe('already')
    expect((await save(false)).kind).toBe('already')
    expect(sent).toHaveLength(1)
    expect(await save(true)).toStrictEqual({ kind: 'sent', files: [SPEC], conflicts: [], dropped: [] })
    expect(sent.map((each) => each.text)).toStrictEqual([sent[0]!.text, sent[0]!.text])
    expect((await save()).kind).toBe('already')
  })

  it('an edit kept of a file that is not UTF-8 text is not sent and stays; Undo takes it away (worfy-polish ticket 445)', async () => {
    await edit(await material(SPEC), '## Проблема', '## Проблема\n\nПравка.\n\n')
    // As a worfy before this version kept it: the whole text of the file, its Latin-1 bytes already lost.
    const latin1 = Buffer.from('# Caf\xe9\n\n## Open\n\nNothing.\n\n## Closed\n\nd\xe9j\xe0 vu\n', 'latin1')
    write(join(repo, NOTES), latin1)
    const sha = commitMain('notes in Latin-1')
    const file = join(dataDir, PROJECT_ID, 'epic-edits.json')
    const state = JSON.parse(readFileSync(file, 'utf8')) as { edits: object[]; kept: object[] }
    const at = '2026-12-01T00:00:00.000Z'
    const text = latin1.toString('utf8').replace('Nothing.', 'Mine.')
    state.edits.push({ path: join(repo, '.scratch', 'demo-shop', 'notes.md'), repoPath: NOTES, base: blobAt(sha, NOTES), text, at })
    state.kept.push({ mode: 'full', path: join(repo, '.scratch', 'demo-shop', 'notes.md'), edit: null, at })
    writeFileSync(file, JSON.stringify(state))

    expect((await read()).edits).toStrictEqual([
      { path: join(repo, '.scratch', 'demo-shop', 'spec.md'), shown: SPEC, conflict: false },
      { path: join(repo, '.scratch', 'demo-shop', 'notes.md'), shown: NOTES, conflict: false, notUtf8: true },
    ])
    expect(await save()).toStrictEqual({ kind: 'sent', files: [SPEC], conflicts: [], dropped: [], notUtf8: [NOTES] })
    expect(sent[0]!.text).not.toContain('notes.md')
    expect(sent[0]!.text).not.toContain('\ufffd')
    expect(storedEdits().map((each) => each.repoPath)).toStrictEqual([SPEC, NOTES])

    const shown = await material(NOTES)
    expect(shown).toMatchObject({ text, readOnly: NOT_UTF8, pending: { main: null }, undo: true })
    const undone = await ok<EpicFile>('epic.undo', { projectId: PROJECT_ID, epic: 'demo-shop', path: shown.path, version: shown.version })
    expect(undone).toMatchObject({ readOnly: NOT_UTF8, pending: null, undo: false })
    expect(storedEdits().map((each) => each.repoPath)).toStrictEqual([SPEC])
  })

  it('Discard takes away an edit of a file that is not UTF-8 text when Undo no longer reaches its beginning (worfy-polish ticket 445)', async () => {
    const latin1 = Buffer.from('# Caf\xe9\n\n## Open\n\nNothing.\n', 'latin1')
    write(join(repo, NOTES), latin1)
    const sha = commitMain('notes in Latin-1')
    const path = join(repo, '.scratch', 'demo-shop', 'notes.md')
    const at = '2026-12-01T00:00:00.000Z'
    // Twelve edits of an earlier worfy: the ten versions kept start from the second one.
    const editOf = (n: number) => ({ path, repoPath: NOTES, base: blobAt(sha, NOTES), text: latin1.toString('utf8').replace('Nothing.', `Mine ${n}.`), at })
    const kept = Array.from({ length: 10 }, (_, index) => ({ mode: 'full', path, edit: editOf(index + 2), at }))
    writeFileSync(join(dataDir, PROJECT_ID, 'epic-edits.json'), JSON.stringify({ edits: [editOf(12)], kept }))

    const shown = await material(NOTES)
    const gone = await ok<EpicFile>('epic.discard', { projectId: PROJECT_ID, epic: 'demo-shop', path: shown.path, version: shown.version })
    expect(gone).toMatchObject({ readOnly: NOT_UTF8, pending: null, undo: true })
    expect(storedEdits()).toStrictEqual([])
    const back = await ok<EpicFile>('epic.undo', { projectId: PROJECT_ID, epic: 'demo-shop', path: gone.path, version: gone.version })
    expect(back.text).toContain('Mine 12.')
  })

  it('no edit: no message', async () => {
    expect(await save()).toStrictEqual({ kind: 'nothing', files: [], conflicts: [], dropped: [] })
    expect(sent).toStrictEqual([])
  })

  it('Silent mode: nothing to save and no message, «Done» already wrote the file', async () => {
    layout = { ...layout, mode: 'silent', workflowFolder: join(scratch, 'workflow'), ticketsRoot: join(scratch, 'workflow', '.scratch') }
    mkdirSync(join(scratch, 'workflow'))
    expect(await save()).toStrictEqual({ kind: 'silent', files: [], conflicts: [], dropped: [] })
    expect(sent).toStrictEqual([])
  })
})
