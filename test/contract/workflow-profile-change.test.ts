// A Profile changed while worfy watches the Project (worfy-polish ticket 517): `worktree.base`, `workflow.finish` and
// `tickets.root` count at once, for the subscribers the watch had, without a restart. The scripts are the real ones of this
// repository's harness/bin, in a temporary Harness home with one registered Project; the repository is a real clone in a
// temporary folder, with a bare `origin` on the disk.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readProjectLayout, type ProjectLayout } from '../../src/main/workflow/folder'
import { onMainRefMoved } from '../../src/main/workflow/main-ref'
import { onProjectFolder, WorkflowHub, type WatchOptions } from '../../src/main/workflow/watch'
import type { WorkflowModel } from '../../src/shared/workflow/types'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const HARNESS = join(import.meta.dirname, '..', '..', 'harness')
/** The folders of harness/ the scripts need; their tests stay out of the copy. */
const PARTS = ['.claude-plugin', 'bin', 'hooks', 'lib', 'profiles']
/** A wait for a read of the real scripts: several node starts in a row. */
const WAIT = { timeout: ms(10_000), interval: 25 }
const LOOK_MS = 40

let dir: string
let claudeHome: string
let harnessHome: string
let root: string
let env: NodeJS.ProcessEnv
let asks: ProjectLayout[]
const hubs: WorkflowHub[] = []
const stops: (() => void)[] = []

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-profile-change-')))
  claudeHome = join(dir, 'claude-home')
  harnessHome = join(claudeHome, 'worfy-harness')
  root = join(dir, 'project')
  asks = []
  for (const path of [claudeHome, join(dir, 'home')]) mkdirSync(path, { recursive: true })
  writeFileSync(join(dir, 'gitconfig'), '[user]\n\tname = t\n\temail = t@t\n[init]\n\tdefaultBranch = main\n[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n')
  // Nothing of the run's own homes, Harness or git reaches the scripts.
  const own = /^(?:GIT_|WORFY_|CLAUDE_|HARNESS_HOME$|EVAL_HARNESS_HOME$|ELECTRON_RUN_AS_NODE$)/iu
  env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !own.test(name))),
    HOME: join(dir, 'home'),
    USERPROFILE: join(dir, 'home'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'),
  }
  vi.stubEnv('WORFY_HARNESS_HOME', harnessHome)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  for (const part of PARTS) cpSync(join(HARNESS, part), join(harnessHome, 'plugin', part), { recursive: true, filter: (from) => !/[\\/]tests$/u.test(from) })
  write(harnessHome, join('gate', 'config.json'), JSON.stringify({ repos: [{ key: 'demo', match: root, profile: 'demo' }] }))
})

afterEach(async () => {
  for (const stop of stops.splice(0)) stop()
  await Promise.all(hubs.splice(0).map((hub) => hub.closeAll()))
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(dir)
})

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env }).trim()

function write(at: string, rel: string, text: string): void {
  mkdirSync(dirname(join(at, rel)), { recursive: true })
  writeFileSync(join(at, rel), text)
}

const profileFile = (): string => join(harnessHome, 'projects', 'demo', 'profile.json')

interface Fields {
  title?: string
  base?: string
  finish?: 'pr-green-ci' | 'local-green'
  ticketsRoot?: string
}
const profileText = ({ title, base, finish = 'pr-green-ci', ticketsRoot }: Fields): string =>
  JSON.stringify({ schema: 2, name: 'demo', title: title ?? 'Demo', mode: 'full', workflow: { finish }, worktree: { base: base ?? null }, ...(ticketsRoot === undefined ? {} : { tickets: { root: ticketsRoot } }) })

/** The Profile, written as the Harness writes it: a file beside it, renamed over it. */
function profile(fields: Fields): void {
  write(dirname(profileFile()), 'profile.json.new', profileText(fields))
  renameSync(join(dirname(profileFile()), 'profile.json.new'), profileFile())
}

const ticket = (status: string): string => ['# 01 — First', '', 'Type: task', `Status: ${status}`, 'Blocked by: —', '', '## Где в коде', '', '- `src/x.ts`', ''].join('\n')
const OPEN = 'open'
const DONE = 'done 2026-12-01'
const CLAIMED = 'claimed 2026-12-01'
const ticketIn = (folder: string): string => join(folder, 'demo', 'issues', '01-first.md')

/** A clone on `main` whose Ticket is open there and done on `develop`; `plans/` holds the same Epic with the Ticket claimed. */
function repository(): void {
  const origin = join(dir, 'origin.git')
  const seed = join(dir, 'seed')
  git(dir, 'init', '-q', '--bare', origin)
  git(dir, 'init', '-q', seed)
  git(seed, 'remote', 'add', 'origin', origin)
  write(seed, ticketIn('.scratch'), ticket(OPEN))
  write(seed, ticketIn('plans'), ticket(CLAIMED))
  git(seed, 'add', '-A')
  git(seed, 'commit', '-qm', 'main')
  git(seed, 'push', '-q', 'origin', 'HEAD:main')
  write(seed, ticketIn('.scratch'), ticket(DONE))
  git(seed, 'commit', '-qam', 'develop')
  git(seed, 'push', '-q', 'origin', 'HEAD:develop')
  git(dir, 'clone', '-q', origin, root)
}

const stateOf = (model: WorkflowModel): string | undefined => model.tickets.find((each) => each.epic === 'demo' && each.num === 1)?.state

/** A subscriber of the Project through a hub, as the window is one; `sent`: how many changes it got. */
async function follow(options: Partial<WatchOptions> = {}): Promise<{ hub: WorkflowHub; state: () => Promise<string | undefined>; model: () => Promise<WorkflowModel>; sent: () => number }> {
  let sent = 0
  const hub = new WorkflowHub({
    claudeHome,
    env: () => Promise.resolve(env),
    layout: async (at) => {
      const read = await readProjectLayout({ root: at, claudeHome, env, log: () => undefined })
      asks.push(read)
      return read
    },
    profileLookMs: LOOK_MS,
    layoutRetryMs: 100,
    ticketsRootRetryMs: 50,
    debounceMs: 20,
    ...options,
  })
  hubs.push(hub)
  await hub.open(root, { id: 'window', send: () => (sent += 1) })
  const model = async (): Promise<WorkflowModel> => (await hub.model(root))!
  return { hub, model, state: async () => stateOf(await model()), sent: () => sent }
}

/** Time enough for many looks at the test's pace: what must not happen has had its chance. */
const manyLooks = (): Promise<void> => new Promise((done) => setTimeout(done, 20 * LOOK_MS))

describe('a Profile changed while the Project is watched', () => {
  it('worktree.base: the Tickets come from the new branch, and who reads what lies in main hears of it', async () => {
    profile({ base: 'origin/main' })
    repository()
    const window = await follow()
    expect(await window.state()).toBe('open')
    const heard: string[] = []
    stops.push(onProjectFolder((at, found) => heard.push(`${at === root ? 'folder' : at} ${found}`)), onMainRefMoved((at) => heard.push(`${at === root ? 'main' : at} moved`)))

    profile({ base: 'origin/develop' })
    await vi.waitFor(async () => expect(await window.state()).toBe('done'), WAIT)
    expect((await window.model()).source?.ref).toBe('refs/remotes/origin/develop')
    await vi.waitFor(() => expect(window.sent()).toBe(1), WAIT)
    expect(heard).toEqual(['folder back', 'main moved'])
  })

  it('workflow.finish: with local-green the folder on main is read, and followed', async () => {
    profile({ finish: 'pr-green-ci' })
    repository()
    write(root, ticketIn('.scratch'), ticket(CLAIMED))
    const window = await follow()
    expect(await window.state()).toBe('open')

    profile({ finish: 'local-green' })
    await vi.waitFor(async () => expect(await window.state()).toBe('work'), WAIT)
    write(root, ticketIn('.scratch'), ticket(DONE))
    await vi.waitFor(async () => expect(await window.state()).toBe('done'), WAIT)
  })

  it('tickets.root: the Tickets come from the new folder, which is watched from then on, and the old one no more', async () => {
    profile({ finish: 'local-green' })
    repository()
    const window = await follow()
    expect(await window.state()).toBe('open')

    profile({ finish: 'local-green', ticketsRoot: 'plans' })
    await vi.waitFor(async () => expect(await window.state()).toBe('work'), WAIT)
    await vi.waitFor(() => expect(window.sent()).toBe(1), WAIT)
    write(root, ticketIn('.scratch'), ticket(DONE))
    await manyLooks()
    expect([await window.state(), window.sent()]).toEqual(['work', 1])
    write(root, ticketIn('plans'), ticket(DONE))
    await vi.waitFor(async () => expect(await window.state()).toBe('done'), WAIT)
  })

  it('a Profile that is broken or gone keeps the one before it, and is asked again once a pause is over or its file changes; the next good one counts', async () => {
    profile({ base: 'origin/main' })
    repository()
    // A pause far longer than the test: only a new save has the Profile asked again.
    const window = await follow({ layoutRetryMs: 600_000 })
    await manyLooks()
    const before = asks.length
    writeFileSync(profileFile(), '{ "schema": 2, "name":')
    await vi.waitFor(() => expect(asks.at(-1)?.failed).toBe(true), WAIT)
    await manyLooks()
    expect(asks).toHaveLength(before + 1)
    expect(vi.mocked(console.warn).mock.calls.filter(([line]) => String(line).includes('the one before it holds'))).toHaveLength(1)
    removeTestTree(profileFile())
    await manyLooks()
    expect([await window.state(), (await window.model()).error, window.sent(), asks.length]).toEqual(['open', null, 0, before + 1])

    profile({ base: 'origin/develop' })
    await vi.waitFor(async () => expect(await window.state()).toBe('done'), WAIT)
  })

  it('a Profile that does not answer for a reason outside its file is asked again after a pause', async () => {
    profile({ base: 'origin/main' })
    repository()
    let answers = true
    const window = await follow({
      layout: async (at) => {
        const read = await readProjectLayout({ root: at, claudeHome, env, log: () => undefined })
        asks.push(read)
        return answers ? read : { ...read, failed: true, reason: 'no answer in time' }
      },
    })
    await manyLooks()
    const before = asks.length
    answers = false
    profile({ base: 'origin/develop' })
    await vi.waitFor(() => expect(asks.length).toBeGreaterThan(before + 1), WAIT)
    expect(await window.state()).toBe('open')
    answers = true
    await vi.waitFor(async () => expect(await window.state()).toBe('done'), WAIT)
  })

  it('a change of a field the watch does not read asks the Profile once and leaves the watch as it is', async () => {
    profile({ base: 'origin/main' })
    repository()
    const window = await follow()
    await manyLooks()
    const before = asks.length
    const heard: string[] = []
    stops.push(onProjectFolder((_at, found) => heard.push(found)))
    profile({ base: 'origin/main', title: 'Another title' })
    await vi.waitFor(() => expect(asks).toHaveLength(before + 1), WAIT)
    await manyLooks()
    expect([asks.length, heard, window.sent()]).toEqual([before + 1, [], 0])
  })

  it('a change made between the answer of the Profile and the first look at its file is not missed', async () => {
    profile({ base: 'origin/main' })
    repository()
    let changed = false
    const window = await follow({
      layout: async (at) => {
        const read = await readProjectLayout({ root: at, claudeHome, env, log: () => undefined })
        if (!changed) profile({ base: 'origin/develop' })
        changed = true
        return read
      },
    })
    await vi.waitFor(async () => expect(await window.state()).toBe('done'), WAIT)
  })

  it('the last subscriber leaves: the Profile is looked at no more', async () => {
    profile({ base: 'origin/main' })
    repository()
    const window = await follow()
    await manyLooks()
    const before = asks.length
    await window.hub.close(root, 'window')
    profile({ base: 'origin/develop' })
    await manyLooks()
    expect(asks).toHaveLength(before)
    expect(window.hub.roots).toEqual([])
  })
})
