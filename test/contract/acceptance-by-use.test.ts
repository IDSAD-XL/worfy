// "Accept by use" in main (worfy-guided-acceptance ticket 08): the Acceptance service with the walk over the builds of the
// Stable copy (src/main/acceptance/by-use.ts) on a real temporary git repository without a remote
// (only its refs/remotes/origin are set; the model names worfy's repository), the real stable-builds.json and acceptance-by-use.json, the real ActionLauncher
// before a stand-in Session that keeps what it is sent, and the handlers of src/main/ipc/acceptance.ts. The workflow model
// is made from the same table the Ticket files are written from. gh is a stand-in first on PATH that only logs: the walk
// has no other way to it, and it is never started (the Stable copy line of an item asks gh by itself, through a source of
// its own, which refuses here). The clock is given.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WALK_MS, acceptByUse, saysDone } from '../../src/main/acceptance/by-use'
import { OWNER_CHECKS_DIR, removeOwnerCheckList, writeOwnerCheckList, type OwnerCheckItem, type OwnerCheckShared } from '../../src/main/acceptance/list-file'
import { byUsePath } from '../../src/main/acceptance/not-yet-store'
import { readSentDecisions } from '../../src/main/acceptance/sent-store'
import { AcceptanceService, type AcceptanceHub } from '../../src/main/acceptance/service'
import { readStableBuilds, recordUse } from '../../src/main/acceptance/stable-builds'
import { ActionLauncher } from '../../src/main/actions/launch'
import { acceptanceHandlers } from '../../src/main/ipc/acceptance'
import { runGit, type RefGitRunner } from '../../src/main/workflow/main-ref'
import { addDays } from '../../src/shared/acceptance/by-use'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { AcceptanceState, ByUseCard, ByUseItem } from '../../src/shared/ipc/acceptance'
import { defaultActionTemplates } from '../../src/shared/projects/action-templates'
import { evidenceItems } from '../../src/shared/workflow/evidence'
import type { Ticket, WorkflowDelta, WorkflowModel } from '../../src/shared/workflow/types'
import { APP_URL, INDEX_HTML } from '../app-url'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { on: () => undefined, getPath: () => tmpdir() },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
}))

const PROJECT = 'worfy-0000000a'
const EPIC = 'shop'
const TODAY = '2026-12-28'
/** Noon of the local day `count` days before today. */
const ago = (count: number): number => new Date(`${addDays(TODAY, -count)}T12:00:00`).getTime()

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim()
}

interface Row {
  num: number
  state: 'open' | 'claimed' | 'done'
  items: string[]
  blockedBy?: number[]
  slug?: string
}

let scratch: string
let root: string
let dataDir: string
let projectDir: string
let ghLog: string
let now: number
let rows: Row[]
/** The commit the Stable copy runs. */
let running: string
let services: AcceptanceService[]
/** What the Orchestrator's Session was sent. */
let texts: string[]
/** Called before each send. */
let beforeSend: () => void
let gitCalls: string[][]
/** Tells the service of a change of its Project's model. */
const changed = new Map<AcceptanceService, () => void>()

const fileOf = ({ num, slug }: Row): string => `${String(num).padStart(2, '0')}-${slug ?? `t${num}`}.md`
const textOf = ({ num, state, items, blockedBy = [] }: Row): string =>
  [`# ${num} — Ticket ${num}`, '', `Status: ${state === 'done' ? 'done 2026-12-01T10:00Z' : state}`, `Blocked by: ${blockedBy.join(', ') || '—'}`, '', '## Done when', '', ...items, ''].join('\n')

/** The rows as a commit of main; answers its sha. */
function commit(message: string): string {
  const issues = join(root, '.scratch', EPIC, 'issues')
  mkdirSync(issues, { recursive: true })
  for (const row of rows) writeFileSync(join(issues, fileOf(row)), textOf(row))
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '--allow-empty', '-m', message)
  const sha = git(root, 'rev-parse', 'HEAD')
  git(root, 'update-ref', 'refs/remotes/origin/main', sha)
  return sha
}

function model(): WorkflowModel {
  const tickets = rows.map(
    (row): Ticket => ({
      epic: EPIC,
      num: row.num,
      slug: row.slug ?? `t${row.num}`,
      title: `Ticket ${row.num}`,
      statusRaw: row.state,
      state: row.state === 'claimed' ? 'work' : row.state,
      statusAt: null,
      waits: null,
      blockedReason: null,
      pr: null,
      blockedRaw: null,
      blockedNums: row.blockedBy ?? [],
      blockedParsed: true,
      files: [],
      filesListed: true,
      fromBranch: null,
      evidence: evidenceItems(textOf(row), { doneSection: '## Done when', manualMark: 'manual' }),
    }),
  )
  return { root, epics: [], tickets, error: null, branchErrors: [], repoUrl: 'https://github.com/IDSAD-XL/worfy' }
}

/** The service as the app makes it, over the Tickets of `rows`. */
function makeService(): AcceptanceService {
  const hub: AcceptanceHub = {
    open: async (_root, subscriber) => {
      changed.set(service, () => subscriber.send({} as WorkflowDelta))
      return model()
    },
    close: async () => true,
    model: async () => model(),
  }
  const spied: RefGitRunner = (cwd, args) => {
    gitCalls.push(args)
    return runGit(cwd, args)
  }
  const service = new AcceptanceService(
    {
      hub,
      projects: () => [{ id: PROJECT, name: 'worfy', path: root }],
      dataDir: () => projectDir,
      stable: { gh: async () => Promise.reject(new Error('no gh here')), stableCommit: () => running },
      byUse: { builds: () => readStableBuilds(dataDir), layout: async () => ({ mode: 'full', ticketsRoot: join(root, '.scratch') }), git: spied, platform: 'mac' },
    },
    { now: () => now, tickMs: ms(60_000) },
  )
  services.push(service)
  return service
}

/** The Tickets of `rows` reach the service, as after a fetch of main. */
async function publish(service: AcceptanceService): Promise<void> {
  changed.get(service)!()
  // The service asks the hub for the model: its answer is there once the queue of promises is empty.
  await new Promise((resolve) => setImmediate(resolve))
}

/** The cards once the walk under way has ended. */
async function cards(service: AcceptanceService): Promise<ByUseCard[]> {
  await service.get()
  await service.byUseIdle()
  return (await service.get()).byUse ?? []
}
const days = (list: readonly ByUseCard[]): string[] => list.map((card) => `${card.epic} ${card.days}/${card.used}`)

/** The copy ran `sha` on every day from `from` to `to` days ago, both counted. */
function usedFrom(sha: string, from: number, to: number): void {
  for (let day = from; day >= to; day -= 1) recordUse(dataDir, sha, ago(day))
  running = sha
}

/**
 * The app's launcher before a stand-in Session. `lists`: the Orchestrator's Harness reads a list of checks (worfy-polish
 * ticket 602); without it, as with an older one, each check goes in a message of its own. `opened` runs once the
 * Orchestrator has opened.
 */
function launcher(service: AcceptanceService, { lists = false, opened = async () => undefined }: { lists?: boolean; opened?: () => Promise<void> } = {}): ActionLauncher {
  const made = new ActionLauncher({
    projectRoot: () => root,
    settings: () => ({ actionTemplates: defaultActionTemplates('plugin') }),
    branch: async () => 'main',
    workflow: async () => model(),
    sessions: { create: () => { throw new Error('no Session Node is created') } },
    orchestrators: { open: async () => (await opened(), { sessionId: 's-1' }) },
    registry: { get: () => ({ send: (text: string) => (beforeSend(), texts.push(text), 'queued' as const) }) },
    bindings: { setLaunch: () => undefined },
    acceptance: { check: service.checkDecision.bind(service), markSent: service.markSent.bind(service) },
    ownerCheckLists: { readable: () => lists, write: (_projectId: string, ...list: [OwnerCheckShared, readonly OwnerCheckItem[]]) => writeOwnerCheckList(projectDir, ...list, now), remove: removeOwnerCheckList },
  } as unknown as ConstructorParameters<typeof ActionLauncher>[0])
  made.attachAutopilot({ running: () => false })
  return made
}

type Listener = (event: IpcMainInvokeEvent, input: unknown) => unknown

/** The handlers of the acceptance channels as the app registers them; `id` a string: a Linked machine's client. */
async function calls(service: AcceptanceService): Promise<(channel: string, input: unknown, id?: number | string) => Promise<IpcResult<unknown>>> {
  const { registerIpc, appUrlMatcher } = await import('../../src/main/ipc/index')
  const handlers = new Map<string, Listener>()
  await registerIpc(
    { handle: (channel, listener) => handlers.set(channel, listener as Listener) },
    { modules: { './acceptance.ts': async () => acceptanceHandlers(() => service, () => new Set(), async () => launcher(service)) }, isTrustedSender: appUrlMatcher({ indexHtml: INDEX_HTML }) },
  )
  return async (channel, input, id = 1) => {
    const sender = { id, send: (_channel: string, payload: unknown) => void events.push(payload as AcceptanceState), once: () => undefined, isDestroyed: () => false }
    return (await handlers.get(`${IPC_CHANNEL_PREFIX}${channel}`)!({ senderFrame: { url: APP_URL }, sender } as unknown as IpcMainInvokeEvent, input)) as IpcResult<unknown>
  }
}
let events: AcceptanceState[]

const PANEL = '- [ ] (manual) The panel shows the list'
const PLACE = '- [ ] (manual) The list keeps its place'
const WHOLE = '- [ ] (manual) The owner accepted the Epic'
const FAIL = '  - evidence: owner-check fail · 2026-12-28: empty · mac stable · abcdef1'

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-by-use-')))
  root = join(scratch, 'repo')
  dataDir = join(scratch, 'data')
  projectDir = join(dataDir, PROJECT)
  mkdirSync(root)
  mkdirSync(projectDir, { recursive: true })
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
  // The Project folder stands on a Ticket's branch, as it may in life: the walk reads commits, not the folder.
  git(root, 'checkout', '-q', '-b', 'work')
  const bin = join(scratch, 'bin')
  mkdirSync(bin)
  ghLog = join(scratch, 'gh.log')
  writeFileSync(ghLog, '')
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$*" >> '${ghLog}'\nexit 1\n`, { mode: 0o755 })
  vi.stubEnv('PATH', `${bin}${delimiter}${process.env.PATH ?? ''}`)
  gitCalls = []
  texts = []
  events = []
  services = []
  beforeSend = () => undefined
  now = ago(0)
  rows = [
    { num: 1, state: 'claimed', items: [PANEL] },
    { num: 2, state: 'open', items: ['- [x] Contract test of the list', PLACE, WHOLE], blockedBy: [1] },
  ]
})

afterEach(async () => {
  for (const service of services) await service.stop()
  changed.clear()
  // Whatever was asked of the builds, gh was not.
  expect(readFileSync(ghLog, 'utf8')).toBe('')
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** The Epic built and its docs PR merged 16 days ago, in the copy since then; answers the commit. */
function sixteenDays(): string {
  const before = commit('code')
  rows[0]!.state = 'done'
  const docs = commit('docs')
  usedFrom(before, 20, 17)
  usedFrom(docs, 16, 4)
  return docs
}

describe('the builds of the Stable copy', () => {
  it('a build before the docs PR does not have the Epic, the one after has: the days count from that one', async () => {
    const docs = sixteenDays()
    expect(await cards(makeService())).toEqual([
      {
        projectId: PROJECT,
        projectName: 'worfy',
        epic: EPIC,
        days: 16,
        used: 12,
        items: [
          { num: 1, item: 1, text: '(manual) The panel shows the list' },
          { num: 2, item: 2, text: '(manual) The list keeps its place' },
        ],
        epicLine: { num: 2, item: 3, text: '(manual) The owner accepted the Epic' },
        stay: [],
      },
    ])
    expect(running).toBe(docs)
  })

  it('the same days of a build before the docs PR alone offer nothing', async () => {
    const before = commit('code')
    usedFrom(before, 20, 1)
    rows[0]!.state = 'done'
    commit('docs')
    expect(await cards(makeService())).toEqual([])
    // It was the builds that said so: the walk read the commit.
    expect(gitCalls.some((args) => args.join(' ').includes(before))).toBe(true)
  })

  it('days of several builds in a row count together, and neither the first day nor a day without use counts as used', async () => {
    rows[0]!.state = 'done'
    usedFrom(commit('one'), 20, 18)
    usedFrom(commit('two'), 10, 8)
    usedFrom(commit('three'), 3, 2)
    expect(days(await cards(makeService()))).toEqual(['shop 20/7'])
  })

  it('a merged rework begins the count again', async () => {
    rows[0]!.state = 'done'
    usedFrom(commit('docs'), 20, 6)
    rows.push({ num: 3, state: 'done', items: [], slug: 'rework-01-item-1' })
    usedFrom(commit('rework'), 5, 0)
    expect(await cards(makeService())).toEqual([])
    // 14 days after the build with the rework it is offered, by the days of that build alone.
    for (let day = 1; day <= 9; day += 1) recordUse(dataDir, running, ago(-day))
    now = ago(-9)
    expect(days(await cards(makeService()))).toEqual(['shop 14/14'])
  })

  it('a copy rolled back to a build without the Epic begins the count again', async () => {
    const before = commit('code')
    rows[0]!.state = 'done'
    const docs = commit('docs')
    usedFrom(docs, 20, 6)
    usedFrom(before, 5, 5)
    expect(await cards(makeService())).toEqual([])
    usedFrom(docs, 4, 0)
    expect(await cards(makeService())).toEqual([])
    now = ago(-12)
    for (let day = 1; day <= 12; day += 1) recordUse(dataDir, docs, ago(-day))
    expect(days(await cards(makeService()))).toEqual(['shop 16/16'])
  })

  it('a copy rolled back that no window has had the focus of yet offers nothing', async () => {
    const before = commit('code')
    rows[0]!.state = 'done'
    usedFrom(commit('docs'), 16, 0)
    expect(await cards(makeService())).toHaveLength(1)
    running = before
    expect(await cards(makeService())).toEqual([])
  })

  it('a day of a wrong clock neither ends the count nor makes the build look older', async () => {
    rows[0]!.state = 'done'
    const docs = commit('docs')
    usedFrom(docs, 13, 1)
    recordUse(dataDir, docs, ago(20))
    recordUse(dataDir, docs, ago(-400))
    recordUse(dataDir, docs, ago(0))
    expect(await cards(makeService())).toEqual([])
    now = ago(-1)
    expect(days(await cards(makeService()))).toEqual(['shop 14/13'])
  })

  it('a rework merged while worfy runs takes the card away at once, before the builds are asked again', async () => {
    sixteenDays()
    const service = makeService()
    expect(await cards(service)).toHaveLength(1)
    const asked = gitCalls.length
    rows.push({ num: 3, state: 'done', items: [], slug: 'rework-01-item-1' })
    await publish(service)
    expect((await service.get()).byUse).toBeUndefined()
    expect(gitCalls).toHaveLength(asked)
  })

  it('a commit the checkout does not have ends the count: no card, and it is asked again an hour later', async () => {
    rows[0]!.state = 'done'
    commit('docs')
    // A copy of the checkout has one commit more; the checkout lacks it until its objects come, as after a fetch.
    const more = join(scratch, 'more')
    cpSync(root, more, { recursive: true })
    git(more, 'commit', '-q', '--allow-empty', '-m', 'later')
    const later = git(more, 'rev-parse', 'HEAD')
    usedFrom(later, 16, 0)
    const service = makeService()
    expect(await cards(service)).toEqual([])
    cpSync(join(more, '.git', 'objects'), join(root, '.git', 'objects'), { recursive: true, force: false })
    await publish(service)
    expect(await cards(service)).toEqual([])
    now += WALK_MS
    await publish(service)
    await service.byUseIdle()
    expect(days(await cards(service))).toEqual(['shop 16/16'])
  })

  it('no git runs while the history is too short, and the answer about a commit is kept', async () => {
    rows[0]!.state = 'done'
    const docs = commit('docs')
    usedFrom(docs, 13, 0)
    expect(await cards(makeService())).toEqual([])
    expect(gitCalls).toEqual([])
    recordUse(dataDir, docs, ago(-1))
    now = ago(-1)
    const service = makeService()
    expect(days(await cards(service))).toEqual(['shop 14/14'])
    const trees = (): number => gitCalls.filter((args) => args.includes('ls-tree')).length
    expect(trees()).toBe(1)
    now += WALK_MS
    await publish(service)
    expect(days(await cards(service))).toEqual(['shop 14/14'])
    expect(trees()).toBe(1)
  })

  it('reads a Status line as epic-status does', () => {
    expect(saysDone('# T\n\nStatus: done 2026-12-01T10:00Z\n')).toBe(true)
    expect(saysDone('# T\r\n\r\nStatus: done\r\n')).toBe(true)
    expect(saysDone('# T\n\nStatus: open\n')).toBe(false)
    expect(saysDone('# T\n\nStatus: done\nStatus: open\n')).toBe(false)
    expect(saysDone('# T\n\n```\nStatus: done\n```\nStatus: claimed\n')).toBe(false)
    expect(saysDone('# T\n')).toBe(false)
  })
})

describe('Accept', () => {
  const accept = (service: AcceptanceService, items: readonly { num: number; item: number; text: string }[]) => calls(service).then((call) => call('acceptance.byUseAccept', { projectId: PROJECT, epic: EPIC, items }))

  it('sends every check with the words that nobody checked, the commit of the copy, and the line of the Epic last', async () => {
    const docs = sixteenDays()
    const service = makeService()
    const [card] = await cards(service)
    // The order of the request does not matter.
    expect(await accept(service, [card!.epicLine!, ...card!.items])).toEqual({ ok: true, value: { sent: 3, total: 3, refused: null } })
    expect(texts.map((text) => text.split('\n')[0]!.replace(/ [0-9a-f]{16}$/u, ' <hash>'))).toEqual([
      `/worfy:owner-check shop 01 1 pass mac stable ${docs} <hash>`,
      `/worfy:owner-check shop 02 2 pass mac stable ${docs} <hash>`,
      `/worfy:owner-check shop 02 3 pass mac stable ${docs} <hash>`,
    ])
    for (const text of texts) expect(text.split('\n').at(-1)).toBe('> accepted by use, not checked: 16 days in the Stable copy, worfy used on 12 of them')
    // They read "Sent" now, and the card is gone.
    expect(await cards(service)).toEqual([])
  })

  it('sends only the checks left ticked, and refuses the line of the Epic without the others', async () => {
    sixteenDays()
    const service = makeService()
    const [card] = await cards(service)
    const refused = await accept(service, [card!.items[1]!, card!.epicLine!])
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining('cannot be accepted as a whole while a check of it stays open') as unknown })
    expect(texts).toEqual([])
    expect(await accept(service, [card!.items[1]!])).toEqual({ ok: true, value: { sent: 1, total: 1, refused: null } })
    expect(texts).toHaveLength(1)
    expect(texts[0]).toContain('shop 02 2 pass')
  })

  it('refuses the click when a Fail came between the card and the click, and nothing goes', async () => {
    sixteenDays()
    const service = makeService()
    const [card] = await cards(service)
    rows[0]!.items = [PANEL, FAIL]
    await publish(service)
    expect(await accept(service, [...card!.items, card!.epicLine!])).toMatchObject({ ok: false, error: expect.stringContaining('one of its checks has a Fail') as unknown })
    expect(texts).toEqual([])
  })

  it('refuses a check whose words are others by now', async () => {
    sixteenDays()
    const service = makeService()
    const [card] = await cards(service)
    rows[0]!.items = ['- [ ] (manual) The panel shows five rows']
    await publish(service)
    expect(await accept(service, card!.items)).toMatchObject({ ok: false, error: expect.stringContaining('look at the card again') as unknown })
    expect(texts).toEqual([])
  })

  /** Accept of the whole card; `meanwhile` changes the Tickets once the last check before the line of the Epic has gone. */
  async function acceptWhile(meanwhile: () => void): Promise<unknown> {
    sixteenDays()
    const service = makeService()
    const [card] = await cards(service)
    const actions = launcher(service)
    const send = async (...decision: Parameters<ActionLauncher['ownerCheck']>): Promise<void> => {
      await actions.ownerCheck(...decision)
      if (texts.length !== 2) return
      meanwhile()
      await publish(service)
    }
    return acceptByUse(service, { ownerCheck: send as unknown as ActionLauncher['ownerCheck'], ownerCheckList: async () => null }, { projectId: PROJECT, epic: EPIC, items: [...card!.items, card!.epicLine!] })
  }

  it.each<[string, () => void, string]>([
    ['a Fail', () => (rows[0]!.items = [PANEL, FAIL]), 'one of its checks has a Fail'],
    ['a new check', () => rows[0]!.items.push('- [ ] (manual) The badge counts'), 'shop is not accepted as a whole'],
    ['a new check that stays with the owner', () => rows[0]!.items.push('- [ ] (manual) The PC shows the list'), 'shop is not accepted as a whole'],
  ])('%s that comes while the checks are sent holds back the line of the Epic', async (_what, meanwhile, why) => {
    expect(await acceptWhile(meanwhile)).toEqual({ sent: 2, total: 3, refused: expect.stringContaining(why) as unknown })
    expect(texts).toHaveLength(2)
  })

  it('a check recorded while the others are sent holds back nothing', async () => {
    const recorded = '- [x] (manual) The panel shows the list\n  - evidence: owner-check pass · 2026-12-28: accepted by use, not checked · mac stable · abcdef1'
    expect(await acceptWhile(() => (rows[0]!.items = [recorded]))).toEqual({ sent: 3, total: 3, refused: null })
  })

  it('a second click while the first is being sent is refused', async () => {
    sixteenDays()
    const service = makeService()
    const [card] = await cards(service)
    let sent = (): void => undefined
    const request = { projectId: PROJECT, epic: EPIC, items: card!.items }
    const one = (ownerCheck: () => Promise<void>) => ({ ownerCheck: ownerCheck as unknown as ActionLauncher['ownerCheck'], ownerCheckList: async () => null })
    const first = acceptByUse(service, one(() => new Promise<void>((resolve) => (sent = resolve))), request)
    await expect(acceptByUse(service, one(async () => undefined), request)).rejects.toThrow('shop is being accepted already')
    sent()
    await vi.waitFor(() => {
      sent()
      return expect(Promise.race([first, Promise.reject(new Error('not yet'))])).resolves.toEqual({ sent: 2, total: 2, refused: null })
    }, { timeout: ms(10_000) })
  })

  it('a send that fails stops the rest and says how many went', async () => {
    sixteenDays()
    const service = makeService()
    const [card] = await cards(service)
    beforeSend = () => {
      if (texts.length === 1) throw new Error('The Session is closed')
    }
    expect(await accept(service, [...card!.items, card!.epicLine!])).toEqual({ ok: true, value: { sent: 1, total: 3, refused: 'The Session is closed' } })
    expect(texts).toHaveLength(1)
  })
})

describe('Accept in one message (worfy-polish ticket 602)', () => {
  const NASTY = '- [ ] (manual) It\'s "quoted", `touch ran` and $(touch ran)\n  # and a second line; touch ran'
  const PATH_LINE = /^\/worfy:owner-check list (.+)$/u
  const listOf = (text: string): { file: string; list: { date: string; items: { num: number; item: number; text: string }[] } & Record<string, unknown> } => {
    const file = PATH_LINE.exec(text.split('\n')[0]!)![1]!
    return { file, list: JSON.parse(readFileSync(file, 'utf8')) as never }
  }
  /** Accept of the whole card, or of `pick` of it, by an Orchestrator that reads lists; `meanwhile` happens while it opens. */
  async function accept(meanwhile: () => void = () => undefined, pick: (card: ByUseCard) => ByUseItem[] = (card) => [...card.items, ...(card.epicLine === null ? [] : [card.epicLine])]) {
    const service = makeService()
    const [card] = await cards(service)
    const opened = async (): Promise<void> => {
      meanwhile()
      await publish(service)
    }
    const items = pick(card!)
    return { service, items, answer: await acceptByUse(service, launcher(service, { lists: true, opened }), { projectId: PROJECT, epic: EPIC, items }).catch((error: unknown) => (error as Error).message) }
  }

  it('twenty checks are one message, and the texts of the items stand in its file alone', async () => {
    const docs = sixteenDays()
    rows[0]!.items = [NASTY, ...Array.from({ length: 17 }, (_, index) => `- [ ] (manual) Row ${index + 2} of the panel`)]
    const { service, items, answer } = await accept()
    expect(items).toHaveLength(20)
    expect(answer).toEqual({ sent: 20, total: 20, refused: null })
    expect(texts).toHaveLength(1)
    const { file, list } = listOf(texts[0]!)
    expect(list).toEqual({
      version: 1, date: TODAY, verdict: 'pass', platform: 'mac', copy: 'stable', sha: docs,
      words: 'accepted by use, not checked: 16 days in the Stable copy, worfy used on 12 of them',
      items: items.map(({ num, item, text }) => ({ epic: EPIC, num, item, text })),
    })
    // The line of the Epic goes last.
    expect(list.items.at(-1)!.text).toBe('(manual) The owner accepted the Epic')
    expect(texts[0]).toBe([`/worfy:owner-check list ${file}`, '', `The list has 20 checks: ${items.map(({ num, item }) => `shop ${String(num).padStart(2, '0')} item ${item}`).join(', ')}.`, '', "Owner's words:", `> ${list.words as string}`].join('\n'))
    expect(texts[0]).not.toContain('touch')
    // Each reads "Sent" now, and the card is gone.
    expect(await cards(service)).toEqual([])
    expect(readSentDecisions(projectDir)).toHaveLength(20)
  })

  it('the skill records the file worfy wrote, and the same message again adds no line', async () => {
    sixteenDays()
    rows[0]!.items = [NASTY]
    await accept()
    const { file } = listOf(texts[0]!)
    const issues = join(root, '.scratch', EPIC, 'issues')
    for (const row of rows) writeFileSync(join(issues, fileOf(row)), textOf(row))
    const home = join(scratch, 'harness')
    mkdirSync(join(home, 'gate'), { recursive: true })
    mkdirSync(join(home, 'projects', 'shop'), { recursive: true })
    writeFileSync(join(home, 'gate', 'config.json'), JSON.stringify({ repos: [{ key: 'shop', match: root.replaceAll('\\', '/'), profile: 'shop' }] }))
    writeFileSync(join(home, 'projects', 'shop', 'profile.json'), JSON.stringify({ schema: 2, name: 'shop', mode: 'full', tickets: { root: '.scratch/', done_section: '## Done when', manual_mark: 'manual' } }))
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: scratch, USERPROFILE: scratch, HARNESS_HOME: home }
    for (const name of ['CLAUDE_GATE_CONFIG', 'CLAUDE_PROFILES_DIR', 'CLAUDE_PROFILE_BIN', 'CLAUDE_TICKET_BIN']) delete env[name]
    const plugin = join(import.meta.dirname, '..', '..', 'harness')
    const record = (): string => execFileSync(scriptNode(), [join(plugin, 'skills', 'owner-check', 'record-list.cjs'), plugin, file], { cwd: root, env, encoding: 'utf8' })
    const written = (): string[] => rows.map((row) => readFileSync(join(issues, fileOf(row)), 'utf8'))
    expect(record()).toContain('3 items: 3 recorded, 0 already recorded, 0 refused')
    const after = written()
    expect(after.join('\n').match(/owner-check pass · 2026-12-28: accepted by use, not checked/gu)).toHaveLength(3)
    expect(readdirSync(root)).not.toContain('ran')
    expect(record()).toContain('3 items: 0 recorded, 3 already recorded, 0 refused')
    expect(written()).toEqual(after)
  }, ms(60_000))

  it.each<[string, () => void, string]>([
    ['a new check', () => rows[0]!.items.push('- [ ] (manual) The badge counts'), 'shop is not accepted as a whole'],
    ['a new check that stays with the owner', () => rows[0]!.items.push('- [ ] (manual) The PC shows the list'), 'shop is not accepted as a whole'],
  ])('%s that comes while the Orchestrator opens holds back the line of the Epic', async (_what, meanwhile, why) => {
    sixteenDays()
    const { answer } = await accept(meanwhile)
    expect(answer).toEqual({ sent: 2, total: 3, refused: expect.stringContaining(why) as unknown })
    expect(texts).toHaveLength(1)
    expect(listOf(texts[0]!).list.items.map(({ num, item }) => [num, item])).toEqual([[1, 1], [2, 2]])
  })

  it('a check whose words changed while the Orchestrator opens is left out with its reason, and so is the line of the Epic', async () => {
    sixteenDays()
    const { answer } = await accept(() => (rows[0]!.items = ['- [ ] (manual) The panel shows five rows']))
    expect(answer).toEqual({ sent: 1, total: 3, refused: expect.stringMatching(/^shop is not accepted as a whole: another check of it waits by now; Item 1 of shop 01 has changed/u) as unknown })
    expect(listOf(texts[0]!).list.items.map(({ num, item }) => [num, item])).toEqual([[2, 2]])
  })

  it('equal reasons are one reason with their number, after the line of the Epic', async () => {
    sixteenDays()
    const rowsOf = (what: string): string[] => Array.from({ length: 18 }, (_, index) => `- [ ] (manual) Row ${index + 1} ${what}`)
    rows[0]!.items = rowsOf('of the panel')
    const { answer } = await accept(() => (rows[0]!.items = rowsOf('of the list')))
    const others = Array.from({ length: 17 }, (_, index) => `shop 01 item ${index + 2}`).join(', ')
    expect(answer).toEqual({
      sent: 1, total: 20,
      refused: `shop is not accepted as a whole: another check of it waits by now; Item 1 of shop 01 has changed since you looked at it: reload the Acceptance view (the same for 17 more: ${others})`,
    })
  })

  it('a check that needs another machine by now is left out with its reason, though its words are the same', async () => {
    sixteenDays()
    const { answer } = await accept(() => (rows[0]!.items = [`${PANEL}\n  - needs: windows stable`]))
    expect(answer).toEqual({ sent: 1, total: 3, refused: 'shop is not accepted as a whole: another check of it waits by now; Item 1 of shop 01 may not be closed by use any more: look at the card again' })
    expect(listOf(texts[0]!).list.items.map(({ num, item }) => [num, item])).toEqual([[2, 2]])
  })

  it('nothing goes when no check may be closed by use any more', async () => {
    sixteenDays()
    const { answer } = await accept(() => (rows[0]!.items = [`${PANEL}\n  - needs: windows stable`, '- [ ] (manual) The badge counts'], rows[1]!.items = ['- [x] Contract test of the list', `${PLACE}\n  - needs: windows stable`, WHOLE]))
    expect(answer).toBe('Item 1 of shop 01 may not be closed by use any more: look at the card again (the same for 1 more: shop 02 item 2)')
    expect(texts).toEqual([])
    expect(existsSync(join(projectDir, OWNER_CHECKS_DIR))).toBe(false)
  })

  it('a check another window has decided on meanwhile does not count as sent by this click: the line of the Epic waits', async () => {
    sixteenDays()
    const service = makeService()
    const [card] = await cards(service)
    const { num, item } = card!.items[0]!
    const decide = async (): Promise<void> => service.markSent(PROJECT, { epic: EPIC, num, item, verdict: 'pass' })
    const answer = await acceptByUse(service, launcher(service, { lists: true, opened: decide }), { projectId: PROJECT, epic: EPIC, items: [...card!.items, card!.epicLine!] })
    expect(answer).toEqual({ sent: 1, total: 3, refused: expect.stringMatching(/^shop is not accepted as a whole: .*; The decision on item 1 of shop 01 is already sent/u) as unknown })
    expect(listOf(texts[0]!).list.items.map((each) => [each.num, each.item])).toEqual([[2, 2]])
  })

  it('a check recorded meanwhile is left out and holds back nothing', async () => {
    sixteenDays()
    const { answer } = await accept(() => (rows[0]!.items = ['- [x] (manual) The panel shows the list\n  - evidence: owner-check pass · 2026-12-28: seen · mac stable · abcdef1']))
    expect(answer).toMatchObject({ sent: 2, total: 3, refused: expect.stringContaining('not a manual item that waits for the owner') as unknown })
    expect(listOf(texts[0]!).list.items.map(({ num, item }) => [num, item])).toEqual([[2, 2], [2, 3]])
  })

  it('a Fail that comes while the Orchestrator opens stops the message, and no list is written', async () => {
    sixteenDays()
    const { answer } = await accept(() => (rows[0]!.items = [PANEL, FAIL]))
    expect(answer).toContain('one of its checks has a Fail')
    expect(texts).toEqual([])
    expect(existsSync(join(projectDir, OWNER_CHECKS_DIR))).toBe(false)
    expect(readSentDecisions(projectDir)).toEqual([])
  })

  it('a send that fails keeps nothing as sent, and its list goes', async () => {
    sixteenDays()
    beforeSend = () => {
      throw new Error('The Session is closed')
    }
    expect((await accept()).answer).toBe('The Session is closed')
    expect(readSentDecisions(projectDir)).toEqual([])
    expect(readdirSync(join(projectDir, OWNER_CHECKS_DIR))).toEqual([])
  })

  it('one check goes in the form with one', async () => {
    sixteenDays()
    const { answer } = await accept(undefined, (card) => [card.items[1]!])
    expect(answer).toEqual({ sent: 1, total: 1, refused: null })
    expect(texts[0]).toContain('/worfy:owner-check shop 02 2 pass mac stable')
  })

  it('a list older than 30 days goes with the next one', async () => {
    sixteenDays()
    const old = writeOwnerCheckList(projectDir, { platform: 'mac', copy: 'stable', sha: '-', words: '' }, [{ epic: EPIC, num: 1, item: 1, itemText: 'x' }], ago(40))
    utimesSync(old, ago(40) / 1000, ago(40) / 1000)
    const kept = writeOwnerCheckList(projectDir, { platform: 'mac', copy: 'stable', sha: '-', words: '' }, [{ epic: EPIC, num: 1, item: 1, itemText: 'x' }], ago(20))
    utimesSync(kept, ago(20) / 1000, ago(20) / 1000)
    await accept()
    expect(existsSync(old)).toBe(false)
    expect(existsSync(kept)).toBe(true)
  })
})

describe('Not yet', () => {
  const notYet = (service: AcceptanceService) => calls(service).then((call) => call('acceptance.byUseNotYet', { projectId: PROJECT, epic: EPIC }))
  const useUntil = (day: number): void => {
    for (let each = 1; each <= day; each += 1) recordUse(dataDir, running, ago(-each))
    now = ago(-day)
  }

  it('hides the card for 14 days, also in a worfy started again', async () => {
    sixteenDays()
    const service = makeService()
    expect(await cards(service)).toHaveLength(1)
    expect(await notYet(service)).toEqual({ ok: true, value: undefined })
    expect(await cards(service)).toEqual([])
    expect(JSON.parse(readFileSync(byUsePath(projectDir), 'utf8'))).toEqual({ notYet: [{ epic: EPIC, until: addDays(TODAY, 14), done: [1] }] })
    useUntil(13)
    expect(await cards(service)).toEqual([])
    expect(await cards(makeService())).toEqual([])
    useUntil(14)
    expect(days(await cards(makeService()))).toEqual(['shop 30/26'])
    expect(JSON.parse(readFileSync(byUsePath(projectDir), 'utf8'))).toEqual({ notYet: [] })
  })

  it('another Ticket of the Epic merged ends it: the card comes back once the build with that Ticket is old enough', async () => {
    sixteenDays()
    const first = makeService()
    await cards(first)
    await notYet(first)
    rows.push({ num: 3, state: 'done', items: ['- [ ] (manual) The badge counts'] })
    await publish(first)
    expect(JSON.parse(readFileSync(byUsePath(projectDir), 'utf8'))).toEqual({ notYet: [] })
    usedFrom(commit('more'), 0, 0)
    expect(await cards(makeService())).toEqual([])
  })

  it('a folder that cannot be written does not stop the queue', async () => {
    sixteenDays()
    const service = makeService()
    await cards(service)
    await notYet(service)
    // A folder in the place of the file: no write gets there.
    renameSync(byUsePath(projectDir), join(scratch, 'moved.json'))
    mkdirSync(join(byUsePath(projectDir), 'taken'), { recursive: true })
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    rows.push({ num: 3, state: 'done', items: ['- [ ] (manual) The badge counts'] })
    await publish(service)
    const shown = (await service.get()).groups.flatMap((group) => group.rows).map((each) => each.ticket.num)
    expect(shown).toContain(3)
    await publish(service)
    // Said once: the answer is dropped from memory.
    expect(warned.mock.calls.filter(([text]) => String(text).includes('"Not yet" answers'))).toHaveLength(1)
    warned.mockRestore()
  })

  it('is refused for an Epic without a card', async () => {
    sixteenDays()
    const service = makeService()
    await service.get()
    rows[0]!.items = [PANEL, FAIL]
    await publish(service)
    expect(await notYet(service)).toMatchObject({ ok: false, error: expect.stringContaining('one of its checks has a Fail') as unknown })
  })
})

describe('a Linked machine', () => {
  it('gets the queue without the cards, in the answer and in every event after it', async () => {
    sixteenDays()
    const service = makeService()
    await cards(service)
    const call = await calls(service)
    const own = (await call('acceptance.get', undefined, 1)) as { value: AcceptanceState }
    expect(own.value.byUse).toHaveLength(1)
    const linked = (await call('acceptance.get', undefined, 'machine-7')) as { value: AcceptanceState }
    expect(linked.value.groups.flatMap((group) => group.rows).length).toBeGreaterThan(0)
    expect(linked.value).not.toHaveProperty('byUse')
    events = []
    rows[1]!.items.push('- [ ] (manual) One more')
    await publish(service)
    expect(events).toHaveLength(2)
    expect(events.map((state) => state.byUse?.length ?? 0).sort()).toEqual([0, 1])
  })
})
