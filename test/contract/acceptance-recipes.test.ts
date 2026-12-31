// Where the Check recipes come from (worfy-guided-acceptance ticket 03): the Acceptance service with its recipe reader
// (src/main/acceptance/recipes.ts) over a real temporary git repository without a remote (only its refs/remotes/origin are
// set). In Full mode a recipe is read from git objects of the commit the Tickets were read from, never from the
// Project folder; in Silent mode from the disk. The workflow model is made from the Ticket text; the commit it names is set
// by the test. No gh runs, and the Project's folder is not written into.
import { execFileSync } from 'node:child_process'
import { linkSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { itemTextHash } from '../../src/main/acceptance/sent-store'
import { AcceptanceService } from '../../src/main/acceptance/service'
import { evidenceGit, readBlob } from '../../src/main/images/stores'
import type { ProjectLayout } from '../../src/main/workflow/folder'
import { itemRows } from '../../src/shared/acceptance/sitting'
import type { AcceptanceRecipe } from '../../src/shared/ipc/acceptance'
import { evidenceItems } from '../../src/shared/workflow/evidence'
import type { Ticket, WorkflowDelta, WorkflowModel } from '../../src/shared/workflow/types'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { on: () => undefined, getPath: () => tmpdir() },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
}))

const EPIC = 'shop'
const ITEM = '(manual) The decision is right'

let scratch: string
let root: string
/** The commit the model was read from; null: the folder. */
let commit: string | null
let mode: 'full' | 'silent'
let ticketsRoot: string
let done: string[]
let service: AcceptanceService
let blobs: string[]
/** The git process that ends with an error: the listing of a commit, or the bytes of a file. */
let failing: 'git' | 'blob' | null
let changed: () => void

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim()
}

const recipe = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({ version: 1, item: itemTextHash(ITEM), title: 'The decision reads well', written_for: 'abcdef1', place: 'text', open: { from: 'spec', section: '## Decision' }, look: [{ do: 'Read it', see: 'One answer' }], ...over })

const checks = (): string => join(ticketsRoot, EPIC, 'checks')
const file = (): string => join(checks(), '01-1.json')

/** What the folder holds as a commit of main. */
function commitAll(): string {
  git('add', '-A')
  git('commit', '-q', '--allow-empty', '-m', 'x')
  const sha = git('rev-parse', 'HEAD')
  git('update-ref', 'refs/remotes/origin/main', sha)
  return sha
}

function model(): WorkflowModel {
  const ticket = {
    epic: EPIC,
    num: 1,
    slug: 't1',
    title: 'Ticket 1',
    statusRaw: 'done',
    state: 'done',
    statusAt: null,
    waits: null,
    blockedReason: null,
    pr: null,
    blockedRaw: null,
    blockedNums: [],
    blockedParsed: true,
    files: [],
    filesListed: true,
    fromBranch: null,
    evidence: evidenceItems(['## Done when', '', ...done, ''].join('\n'), { doneSection: '## Done when', manualMark: 'manual' }),
  } satisfies Ticket
  return { root, epics: [], tickets: [ticket], error: null, branchErrors: [], repoUrl: null, source: { ref: commit === null ? null : 'refs/remotes/origin/main', sha: commit, updatedAt: null, notice: null } }
}

const recipeNow = async (): Promise<AcceptanceRecipe | undefined> => itemRows(await service.get())[0]?.recipe
/** Waits until the row says `wanted` of its recipe. */
const says = async (wanted: object): Promise<void> => vi.waitFor(async () => expect(await recipeNow()).toMatchObject(wanted), { timeout: ms(10_000) })
const publish = async (): Promise<void> => {
  changed()
  await new Promise((resolve) => setImmediate(resolve))
}

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-recipes-')))
  root = join(scratch, 'repo')
  ticketsRoot = join(root, '.scratch')
  mkdirSync(checks(), { recursive: true })
  git('init', '-q', '-b', 'main')
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
  mode = 'full'
  done = [`- [ ] ${ITEM}`, '  - check: ../checks/01-1.json']
  blobs = []
  failing = null
  const layout = async (): Promise<ProjectLayout> => ({ root, mode, workflowFolder: mode === 'full' ? root : join(ticketsRoot, '..'), ticketsRoot, repos: [], workspace: null, reason: null, failed: false })
  service = new AcceptanceService(
    {
      hub: {
        open: async (_root, subscriber) => {
          changed = () => subscriber.send({} as WorkflowDelta)
          return model()
        },
        close: async () => true,
        model: async () => model(),
      },
      projects: () => [{ id: 'shop-0000000a', name: 'Shop', path: root }],
      dataDir: () => join(scratch, 'data'),
      recipes: {
        layout,
        platform: 'mac',
        git: (cwd, args) => (failing === 'git' && args.includes('ls-tree') ? Promise.reject(new Error('git timed out')) : evidenceGit(cwd, args)),
        blob: (cwd, oid, limit) => {
          blobs.push(oid)
          return failing === 'blob' ? Promise.reject(new Error('git timed out')) : readBlob(cwd, oid, limit)
        },
      },
    },
    { now: () => Date.parse('2026-12-31T12:00:00Z'), tickMs: 200 },
  )
})

afterEach(async () => {
  await service.stop()
  removeTestTree(scratch)
})

describe('Full mode', () => {
  it('reads the recipe from the commit of main and never from the Project folder', async () => {
    writeFileSync(file(), recipe())
    commit = commitAll()
    // The folder says something else, and so does a branch that is not merged.
    writeFileSync(file(), recipe({ title: 'Only in the folder' }))
    await says({ state: 'ready', title: 'The decision reads well', commit, file: 'shop/checks/01-1.json', writtenFor: 'abcdef1', place: 'text', open: { from: 'spec', section: '## Decision' } })
  })

  it('a recipe that lies in the folder alone is not in the main branch', async () => {
    commit = commitAll()
    writeFileSync(file(), recipe())
    await says({ state: 'broken', step: 'file', error: 'the file is not in the main branch' })
  })

  it('a symbolic link in git is not read', async () => {
    writeFileSync(join(root, 'elsewhere.json'), recipe({ title: 'Behind the link' }))
    symlinkSync('../../../elsewhere.json', file())
    commit = commitAll()
    await says({ state: 'broken', step: 'file' })
  })

  it('a new commit is read again, with the bytes of a file that did not change taken from memory; the answer before stands meanwhile', async () => {
    writeFileSync(file(), recipe())
    commit = commitAll()
    await says({ state: 'ready', commit })
    writeFileSync(join(root, 'code.txt'), 'x')
    commit = commitAll()
    await publish()
    expect(await recipeNow()).toMatchObject({ state: 'ready' })
    await says({ state: 'ready', commit })
    expect(blobs).toHaveLength(1)
    writeFileSync(file(), recipe({ title: 'Another title' }))
    commit = commitAll()
    await publish()
    await says({ title: 'Another title', commit })
    expect(blobs).toHaveLength(2)
  })

  it.each(['git', 'blob'] as const)('a failure of git (%s) is not a missing file: the row says "later", and the recipe is asked for again', async (what) => {
    writeFileSync(file(), recipe())
    commit = commitAll()
    failing = what
    await says({ state: 'later', why: 'its Check recipe could not be read this time, and worfy tries again' })
    failing = null
    await says({ state: 'ready', commit })
    // With an answer from before, that one stands.
    failing = what
    writeFileSync(file(), recipe({ title: 'Another title' }))
    commit = commitAll()
    await publish()
    expect(await recipeNow()).toMatchObject({ state: 'ready', title: 'The decision reads well' })
    failing = null
    await says({ title: 'Another title', commit })
  })

  it('an item and its recipe rewritten by one commit are never shown as broken on the way', async () => {
    writeFileSync(file(), recipe())
    commit = commitAll()
    await says({ state: 'ready' })
    done = ['- [ ] (manual) Other words', '  - check: ../checks/01-1.json']
    writeFileSync(file(), recipe({ item: itemTextHash('(manual) Other words') }))
    commit = commitAll()
    const seen: unknown[] = []
    await service.subscribe('test', (state) => void seen.push(itemRows(state)[0]?.recipe?.state))
    await publish()
    await says({ state: 'ready', commit })
    expect(seen).not.toContain('broken')
  })
})

describe('Silent mode', () => {
  beforeEach(() => {
    mode = 'silent'
    commit = null
    ticketsRoot = join(scratch, 'workflow', 'tickets')
    mkdirSync(checks(), { recursive: true })
  })

  it('reads the recipe from the disk, and again after an edit', async () => {
    writeFileSync(file(), recipe())
    await says({ state: 'ready', commit: null, title: 'The decision reads well' })
    writeFileSync(file(), recipe({ title: 'Mended' }))
    await publish()
    await says({ state: 'ready', title: 'Mended' })
  })

  it.each([
    ['the document', 'spec.md', {}],
    ['the Ticket', 'issues/04-mail.md', { open: { from: 'ticket', ticket: 4, section: '## Decision' } }],
    ['a picture', 'evidence/a.png', { place: 'pictures', open: { files: [{ path: '../evidence/a.png', theme: 'dark' }] }, not_real: 'A stub' }],
  ])('a place that did not open stands as broken until %s it names is mended, or the recipe is', async (_what, name, over) => {
    const place = join(ticketsRoot, EPIC, name)
    mkdirSync(join(place, '..'), { recursive: true })
    writeFileSync(place, 'before')
    writeFileSync(file(), recipe(over))
    await says({ state: 'ready' })
    const fail = (): void => service.placeFailed('shop-0000000a', { epic: EPIC, num: 1, item: 1 }, 'open', 'it is not there')
    fail()
    // Read again with nothing changed: the fault stands.
    await publish()
    await publish()
    expect(await recipeNow()).toMatchObject({ state: 'broken', step: 'open' })
    writeFileSync(place, 'mended, with the section')
    await publish()
    await says({ state: 'ready' })
    fail()
    writeFileSync(file(), recipe({ ...over, title: 'Mended' }))
    await publish()
    await says({ state: 'ready', title: 'Mended' })
  })

  it('reads through no symbolic link: neither the file nor a folder on the way to it', async () => {
    const outside = join(scratch, 'outside')
    mkdirSync(outside)
    writeFileSync(join(outside, '01-1.json'), recipe())
    symlinkSync(join(outside, '01-1.json'), file())
    await says({ state: 'broken', step: 'file', error: 'the file is not there' })
    // The same words in a file of its own are read: the link alone was in the way.
    done = [`- [ ] ${ITEM}`, '  - check: ../checks/01-2.json']
    linkSync(join(outside, '01-1.json'), join(checks(), '01-2.json'))
    await publish()
    await says({ state: 'ready' })
  })

  it('a link in place of the folder checks/ is not followed', async () => {
    const outside = join(scratch, 'outside')
    mkdirSync(outside)
    writeFileSync(join(outside, '01-1.json'), recipe())
    ticketsRoot = join(scratch, 'workflow', 'other')
    mkdirSync(join(ticketsRoot, EPIC), { recursive: true })
    symlinkSync(outside, checks())
    await says({ state: 'broken', step: 'file', error: 'the file is not there' })
  })
})

describe('what the row says', () => {
  const read = async (over: Record<string, unknown>): Promise<AcceptanceRecipe> => {
    writeFileSync(file(), recipe(over))
    commit = commitAll()
    await vi.waitFor(async () => expect(await recipeNow()).toBeDefined(), { timeout: ms(10_000) })
    return (await recipeNow())!
  }

  it('a recipe that says why worfy cannot open the check keeps its reason', async () => {
    expect(await read({ place: undefined, open: undefined, look: undefined, cannot: 'time', why: 'A week of use' })).toEqual({ state: 'cannot', title: 'The decision reads well', reason: 'time', why: 'A week of use' })
  })

  it('a screen of worfy is ready, with the view', async () => {
    expect(await read({ place: 'app', open: { view: 'schedules' }, not_real: 'No Session runs' })).toMatchObject({ state: 'ready', place: 'app', open: { view: 'schedules' }, data: null })
  })

  it('a Session of worfy is ready, with its data', async () => {
    expect(await read({ place: 'app', open: { view: 'session', session: 'Orchestrator' }, data: 'data/long-talk', not_real: 'No model answers' })).toMatchObject({ state: 'ready', place: 'app', open: { view: 'session', session: 'Orchestrator' }, data: 'data/long-talk' })
  })

  it('a place of a newer worfy says so', async () => {
    expect(await read({ place: 'terminal' })).toMatchObject({ state: 'cannot', reason: 'newer' })
  })

  it('names the field that is wrong, and other words of the item', async () => {
    expect(await read({ look: [] })).toEqual({ state: 'broken', title: null, file: 'shop/checks/01-1.json', step: 'look', error: 'look expected 1 to 3 entries, got 0' })
  })

  it('a recipe for other words of the item is broken', async () => {
    expect(await read({ item: '0123456789abcdef' })).toMatchObject({ state: 'broken', step: 'item' })
  })

  it('pictures are named below the Tickets root', async () => {
    expect(await read({ place: 'pictures', open: { files: [{ path: '../evidence/a.png', theme: 'dark' }] }, not_real: 'A stub' })).toMatchObject({ state: 'ready', place: 'pictures', pictures: [{ file: 'shop/evidence/a.png', theme: 'dark' }], notReal: 'A stub' })
  })

  it('an item that asks for another machine is not ready on this one', async () => {
    done = [`- [ ] ${ITEM}`, '  - needs: windows stable', '  - check: ../checks/01-1.json']
    expect(await read({})).toMatchObject({ state: 'cannot', reason: 'machine' })
  })

  it('a place that did not open is said until the recipe is of another commit', async () => {
    await read({})
    service.placeFailed('shop-0000000a', { epic: EPIC, num: 1, item: 1 }, 'open.section', 'no section "## Decision" in spec.md')
    expect(await recipeNow()).toEqual({ state: 'broken', title: 'The decision reads well', file: 'shop/checks/01-1.json', step: 'open.section', error: 'no section "## Decision" in spec.md' })
    commit = commitAll()
    await publish()
    await says({ state: 'ready', commit })
  })
})
