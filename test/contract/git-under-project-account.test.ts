// git that worfy runs over the network goes under the GitHub account the Project's Profile names (worfy-polish ticket 578),
// with real git against a server on this machine that behaves as GitHub does (test/github-server.ts) and a stand-in for gh.
// On the computer another login is active: the person's own credential helper answers with it, and the server shows it
// nothing of the Project.
// - A scheduled run, in one repository and in several, makes its worktrees and starts its Session; the checkout's filters
//   (Git LFS asks git for the password itself) reach the server under the same account.
// - The fetch of the main branch and the look for a release tag go the same way.
// - The token reaches no argument, log, error, trace, settings file or credential store, no hook, and no other host: not
//   through insteadOf, a redirect, a submodule or a second remote.
// - A refusal names the account and the step; without an account everything is as it was.
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { accountGit, GIT_TOKEN_VARIABLE, type GitAccountAccess } from '../../src/main/github/account-git'
import type { GhRunner } from '../../src/main/github/prs'
import { openScheduleApproval, removeScheduleTemp } from '../../src/main/schedules/approval'
import { severalWorktrees } from '../../src/main/schedules/repositories'
import { gitRun, gitWorktrees, ScheduledRuns, type RunSession, type RunSessionStart, type RunWorktrees } from '../../src/main/schedules/run'
import { FETCH_TIMEOUT_MS, gitFetch, setFetchGuard } from '../../src/main/workflow/fetch'
import { ReleaseReader } from '../../src/main/workflow/release'
import { scheduledRunSchema, type Schedule, type ScheduledRun } from '../../src/shared/schedules/schedule'
import { githubServer, HOST, ownHelper, type GithubServer } from '../github-server'
import { removeTestTree } from '../remove'

const PLANNED = Date.UTC(2026, 11, 4, 6, 40)
const ZONE = 'Europe/Berlin'
/** The Project's account, and the one gh has active on the computer. */
const LOGIN = 'alice-work'
const TOKEN = 'token-of-alice-work'
const ACTIVE_TOKEN = 'token-of-the-active-account'
const BASIC = Buffer.from(`x-access-token:${TOKEN}`).toString('base64')
const ELSEWHERE = 'elsewhere.example.com'

let scratch: string
let server: GithubServer
let own: ReturnType<typeof ownHelper>
let project: string
/** The repository whose commits the server gives. */
let source: string
/** The logins gh has, as `login@host`. */
let logins: Map<string, string>
let ghCalls: string[][]
/** The account the Profile names; an Error: it could not be read. */
let account: string | null | Error
/** Every command of git worfy ran, and what it wrote to its log. */
let gitCalls: string[][]
let logged: unknown[][]
let guard: ReturnType<typeof setFetchGuard>

const baseEnv = (): NodeJS.ProcessEnv => ({
  // Without what a hook of git or a proxy of the machine leaves here: every request goes to the server of the test.
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|XDG_CONFIG_HOME$|HOME$|USERPROFILE$|SSH_ASKPASS$)|proxy$/iu.test(name))),
  HOME: scratch,
  USERPROFILE: scratch,
  GIT_CONFIG_GLOBAL: join(scratch, 'global-config'),
  GIT_CONFIG_NOSYSTEM: '1',
})
const env = (): NodeJS.ProcessEnv => ({ ...baseEnv(), ...server.env })
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'maintenance.auto=false', ...args], { cwd, env: baseEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const slashes = (path: string): string => path.replaceAll('\\', '/')

const gh: GhRunner = (args) => {
  ghCalls.push([...args])
  const of = (flag: string): string | undefined => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
  const host = of('--hostname') ?? 'no host'
  const login = of('-u')
  const token = login === undefined ? [...logins].find(([name]) => name.endsWith(`@${host}`))?.[1] : logins.get(`${login}@${host}`)
  return token === undefined ? Promise.reject(new Error(`no oauth token found for ${host}${login === undefined ? '' : ` account ${login}`}`)) : Promise.resolve(`${token}\n`)
}
const access: GitAccountAccess = (...call) => accountGit({ account: () => (account instanceof Error ? Promise.reject(account) : Promise.resolve(account)), gh })(...call)

function commit(folder: string, file: string, text = `${file}\n`): string {
  writeFileSync(join(folder, file), text)
  git(folder, 'add', file)
  git(folder, 'commit', '-q', '-m', file)
  return git(folder, 'rev-parse', 'HEAD')
}

/** A repository on the server as `slug`, and a clone of it at `clone` that lacks its last commit; where the commits are made. */
function repository(slug: string, clone: string): string {
  const folder = join(scratch, `source-${slug.replace('/', '-')}`)
  mkdirSync(folder)
  git(folder, 'init', '-q', '-b', 'main')
  commit(folder, 'a.txt')
  git(scratch, 'clone', '-q', folder, clone)
  git(clone, 'remote', 'set-url', 'origin', `https://${HOST}/${slug}.git`)
  commit(folder, 'b.txt')
  server.publish(slug, folder)
  return folder
}

beforeEach(async () => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-578-')))
  writeFileSync(join(scratch, 'global-config'), '[user]\n\tname = demo\n\temail = demo@example.com\n')
  own = ownHelper(scratch, 'bob', ACTIVE_TOKEN)
  git(scratch, 'config', '--global', 'credential.helper', own.config)
  server = await githubServer(scratch, baseEnv())
  server.tokens.set(TOKEN, ['acme/shop', 'acme/api'])
  server.tokens.set(ACTIVE_TOKEN, ['bob/notes'])
  project = join(scratch, 'project')
  source = repository('acme/shop', project)
  logins = new Map([[`${LOGIN}@${HOST}`, TOKEN], [`bob@${HOST}`, ACTIVE_TOKEN]])
  ghCalls = []
  account = LOGIN
  gitCalls = []
  logged = []
  // The guard of the tests refuses every server; the one of this test is on this machine.
  guard = setFetchGuard(null)
})

afterEach(async () => {
  setFetchGuard(guard)
  await server.close()
  removeTestTree(scratch)
})

const worktrees = (more: NodeJS.ProcessEnv = {}) => {
  const run = gitRun({ ...env(), ...more }, access)
  return gitWorktrees({
    git: (cwd, args, limitMs, remote) => (gitCalls.push([...args]), run(cwd, args, limitMs, remote)),
    noHooks: join(scratch, 'no-hooks'),
    log: (...words) => void logged.push(words),
  })
}
const make = (each: RunWorktrees = worktrees(), base: string | null = null): ReturnType<RunWorktrees['make']> => each.make(project, 'nightly-audit', PLANNED, ZONE, base)
const failure = (work: Promise<unknown>): Promise<Error> => work.then(() => new Error('it did not fail'), (error: unknown) => error as Error)
const passwords = (host = HOST): (string | null)[] => [...new Set(server.seen.filter((each) => each.host === host).map(({ password }) => password))]
const holdsToken = (text: string): boolean => text.includes(TOKEN) || text.includes(BASIC)
const fetchMain = (more: NodeJS.ProcessEnv = {}): Promise<void> => gitFetch(() => Promise.resolve({ ...env(), ...more }), FETCH_TIMEOUT_MS, access)(project, 'main', new AbortController().signal)

describe('a scheduled run under the account of the Project', () => {
  /** The runs of the app with a Session of the test. */
  function start(repositories: readonly string[] = []): { run: Promise<ScheduledRun>; starts: RunSessionStart[] } {
    const starts: RunSessionStart[] = []
    const schedule = { id: '0b5f2d1c-7a3e-4c8b-9d6f-1e2a3b4c5d6e', name: 'Nightly audit', projectId: 'shop-578', vendor: 'claude', model: 'a-model', modelAlias: null, prompt: 'Audit.', rule: { timeZone: ZONE }, slug: 'nightly-audit' } as unknown as Schedule
    const session: RunSession = { nodeId: 'node-1', sessionId: () => 'session-1', observe: () => () => undefined, giveBack: () => Promise.resolve(), close: () => Promise.resolve(), interrupt: () => Promise.resolve() }
    const made = worktrees()
    const runs = new ScheduledRuns({
      store: { get: () => schedule, history: () => [], putRun: (_id: string, run: ScheduledRun) => void scheduledRunSchema.parse(run), pause: () => schedule, dropConsent: () => schedule },
      project: () => ({ name: 'shop', root: repositories.length === 0 ? project : join(scratch, 'several') }),
      model: (each) => Promise.resolve(each.model),
      consentHolds: () => true,
      mayStart: () => ({ ok: true }),
      worktrees: made,
      several: severalWorktrees({ git: made, listed: () => Promise.resolve({ ok: true, paths: repositories }) }),
      worktreeInUse: () => Promise.resolve(null),
      approval: (opened) => openScheduleApproval({ ...opened, dataDir: join(scratch, 'data'), harnessHome: null, shellEnv: { ...process.env, HOME: homedir(), USERPROFILE: homedir() }, gitEnv: baseEnv(), sessions: { list: () => [] }, mode: () => 'on' }),
      startSession: (each) => (starts.push(each), Promise.resolve(session)),
      attention: { raise: () => undefined, resolve: () => undefined },
      notify: () => undefined,
      now: () => PLANNED,
      sessionLiveIn: () => false,
      removeTemp: (run) => removeScheduleTemp(join(scratch, 'data'), run),
      log: (...words) => void logged.push(words),
    })
    return { run: runs.start(schedule.id, 'scheduled', PLANNED).then(({ line }) => line), starts }
  }

  it('makes the worktree and starts the Session, though another account is active on the computer', async () => {
    const { run, starts } = start()
    const line = await run
    expect(line).toMatchObject({ outcome: null, sessionId: 'session-1', base: git(source, 'rev-parse', 'HEAD') })
    expect(line.offline).toBeUndefined()
    expect(starts).toHaveLength(1)
    expect(existsSync(join(line.worktree!, 'b.txt'))).toBe(true)
    // Asked for the Project's account by its name, and the active one was asked for nothing.
    expect(ghCalls.length).toBeGreaterThan(0)
    for (const call of ghCalls) expect(call).toEqual(['auth', 'token', '-u', LOGIN, '--hostname', HOST])
    expect(passwords()).toEqual([null, TOKEN])
  })

  it('the control: without an account of the Project git asks as the active one, and says what it said before', async () => {
    account = null
    // Not a whole run: after git's words it looks for the server by its name, and there is none in the world.
    const asked = (as?: GitAccountAccess): Promise<Error> => failure(gitRun(env(), as)(project, ['ls-remote', 'origin'], undefined, 'origin'))
    const { message } = await asked(access)
    expect(message).toMatch(/^remote: Repository not found\. fatal: repository /u)
    expect(message).toBe((await asked()).message)
    expect(passwords()).toEqual([null, ACTIVE_TOKEN])
    expect(ghCalls).toEqual([])
  })

  describe('in a Project over several repositories', () => {
    const places = (): string[] => ['shop', 'api'].map((name) => join(scratch, 'several', name))
    beforeEach(() => {
      mkdirSync(join(scratch, 'several'))
      const [shop = '', api = ''] = places()
      git(scratch, 'clone', '-q', project, shop)
      git(shop, 'remote', 'set-url', 'origin', `https://${HOST}/acme/shop.git`)
      repository('acme/api', api)
    })

    it('makes a worktree of each', async () => {
      const { run, starts } = start(places())
      const line = await run
      expect(line.outcome).toBeNull()
      expect(starts).toHaveLength(1)
      expect(line.repositories?.map(({ repository: place, worktree }) => [place, existsSync(join(worktree!, 'b.txt'))])).toEqual([['shop', true], ['api', true]])
    })

    it('a filter of the checkout gets the account of the Project here too', async () => {
      const answer = askingCheckout(places()[0]!)
      await start(places()).run
      expect(readFileSync(answer, 'utf8')).toContain(`password=${TOKEN}`)
    })

    it('one that the account may not see is named, and nothing of the run is left', async () => {
      server.tokens.set(TOKEN, ['acme/shop'])
      const { run, starts } = start(places())
      const line = await run
      expect(starts).toEqual([])
      expect(line).toMatchObject({ sessionId: null, worktree: null, outcome: { kind: 'error' } })
      const { reason } = line.outcome as { reason: string }
      expect(reason).toContain(`The worktrees could not be made: api: ${HOST} did not show acme/api to ${LOGIN}: check the account of the Project`)
      expect(existsSync(join(scratch, 'several', '.claude'))).toBe(false)
    })
  })

  /** The checkout of the next worktree of `folder` asks git for the password, as Git LFS does, and leaves the answer in the file returned. */
  const askingCheckout = (folder: string): string => {
    const answer = join(scratch, 'filter-answer')
    git(folder, 'config', 'filter.asks.smudge', `f() { cat; printf 'protocol=https\\nhost=${HOST}\\n\\n' | git credential fill > "${slashes(answer)}"; }; f`)
    commit(source, '.gitattributes', 'a.txt filter=asks\n')
    server.publish('acme/shop', source)
    return answer
  }

  it('a filter of the checkout that asks git for the password gets the account of the Project', async () => {
    const answer = askingCheckout(project)
    await make()
    expect(readFileSync(answer, 'utf8')).toContain(`password=${TOKEN}`)
  })

  it('a refusal says who asked and what to do, at once: the account does not see the repository', async () => {
    server.tokens.set(TOKEN, [])
    const { message } = await failure(make())
    expect(message).toMatch(new RegExp(`^${HOST} did not show acme/shop to ${LOGIN}: check the account of the Project \\(Edit profile, GitHub account\\)\\. git said: .*Repository not found`, 'u'))
    expect(gitCalls.filter((args) => args.includes('ls-remote'))).toEqual([])
  })

  it('a token the server does not take, and an account gh has no login of, are told by the command of the sign-in', async () => {
    server.tokens.delete(TOKEN)
    expect((await failure(make())).message).toContain(`${HOST} did not accept the token gh keeps for ${LOGIN}: run \`gh auth login --hostname ${HOST}\` and sign in as ${LOGIN}`)
    logins.delete(`${LOGIN}@${HOST}`)
    const { message } = await failure(make())
    expect(message).toContain(`${HOST} did not show acme/shop: no gh login for ${LOGIN}, the Project's GitHub account`)
    expect(message).toContain(`run \`gh auth login --hostname ${HOST}\` and sign in as ${LOGIN}`)
  })

  it('a Profile that cannot be read is named when the server refuses, and stops nothing the person\'s own login may read', async () => {
    account = new Error("the Project's GitHub account could not be read from its Profile: no answer")
    expect((await failure(make())).message).toContain(`${HOST} did not show acme/shop: the Project's GitHub account could not be read from its Profile: no answer`)
    server.tokens.set(ACTIVE_TOKEN, ['acme/shop'])
    expect(await make()).toMatchObject({ offline: false })
  })
})

describe('the token stays in the environment of the one command', () => {
  /** Everything git would write about itself if it were let to, with nothing hidden. */
  const traces = (): NodeJS.ProcessEnv => {
    const to = (name: string): string => slashes(join(scratch, `trace-${name}`))
    return { GIT_TRACE: '1', GIT_TRACE_CURL: to('curl'), GIT_TRACE_PACKET: to('packet'), GIT_TRACE2_EVENT: to('event'), GIT_TRACE2_ENV_VARS: GIT_TOKEN_VARIABLE, GIT_TRACE_REDACT: '0' }
  }

  it('the control: with these variables git does write down what it sends', async () => {
    account = null
    server.tokens.set(ACTIVE_TOKEN, ['acme/shop'])
    await make(worktrees(traces()))
    const sent = Buffer.from(`bob:${ACTIVE_TOKEN}`).toString('base64')
    expect(readFileSync(join(scratch, 'trace-curl'), 'utf8')).toContain(sent)
    // To its own words, which an error carries.
    server.tokens.set(ACTIVE_TOKEN, [])
    const words = await new Promise<string>((done) => execFile('git', ['ls-remote', 'origin'], { cwd: project, env: { ...env(), GIT_CURL_VERBOSE: '1', GIT_TRACE_REDACT: '0' } }, (_error, _stdout, stderr) => done(stderr)))
    expect(words).toContain(sent)
  })

  it.each(['seen', 'refused'])('no argument, log, error, trace or settings file has it, and no credential store: %s', async (kind) => {
    // The settings of the person write every command line of git and its children to a file.
    git(scratch, 'config', '--global', 'trace2.eventTarget', slashes(join(scratch, 'commands')))
    if (kind === 'refused') server.tokens.set(TOKEN, [])
    const error = await failure(make(worktrees(traces())))
    const fetched = await failure(fetchMain({ ...traces(), GIT_CURL_VERBOSE: '1' }))
    expect(passwords()).toContain(TOKEN)
    expect(error.message.startsWith(HOST)).toBe(kind === 'refused')
    for (const each of [error, fetched]) expect(holdsToken(inspect(each, { depth: 9 }))).toBe(false)
    expect(holdsToken(inspect([logged, gitCalls, ghCalls], { depth: 9, maxArrayLength: null, maxStringLength: null }))).toBe(false)
    expect(own.calls()).toBe('')
    const files = readdirSync(scratch, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    expect(files.map(({ name }) => name)).toEqual(expect.arrayContaining(['commands', 'global-config', 'config']))
    expect(readFileSync(join(scratch, 'commands'), 'utf8')).toContain('credential')
    for (const file of files) expect(holdsToken(readFileSync(join(file.parentPath, file.name), 'latin1')), join(file.parentPath, file.name)).toBe(false)
  })

  it('no hook of the repository runs in the fetch that has it, and one without it runs them as ever', async () => {
    const ran = join(scratch, 'hook-ran')
    writeFileSync(join(project, '.git', 'hooks', 'reference-transaction'), `#!/bin/sh\necho "\${${GIT_TOKEN_VARIABLE}-none}" >> "${slashes(ran)}"\n`, { mode: 0o755 })
    await fetchMain()
    expect(git(project, 'rev-parse', 'origin/main')).toBe(git(source, 'rev-parse', 'HEAD'))
    expect(existsSync(ran)).toBe(false)
    account = null
    server.tokens.set(ACTIVE_TOKEN, ['acme/shop'])
    commit(source, 'c.txt')
    server.publish('acme/shop', source)
    await fetchMain()
    expect(readFileSync(ran, 'utf8')).toMatch(/^(?:none\n)+$/u)
  })
})

describe('another host never gets the token', () => {
  const asks = { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="elsewhere"' } }

  it('through url.<base>.insteadOf: gh has no login there, and git goes on as the person set it', async () => {
    server.hosts.set(ELSEWHERE, ({ password }) => (password === null ? asks : undefined))
    git(project, 'config', `url.https://${ELSEWHERE}/.insteadOf`, `https://${HOST}/`)
    expect(await make()).toMatchObject({ base: git(source, 'rev-parse', 'HEAD') })
    await fetchMain()
    expect(passwords(ELSEWHERE)).toEqual([null, ACTIVE_TOKEN])
    expect(server.seen.every(({ host }) => host === ELSEWHERE)).toBe(true)
  })

  it.each([
    ['before the server asks who is there', false],
    ['after it was told', true],
  ])('through a redirect %s', async (_when, told) => {
    const moved = 'moved.example.com'
    server.hosts.set(ELSEWHERE, ({ password }) => (password === null ? asks : undefined))
    server.hosts.set(moved, ({ path, password }) => (told && password === null ? asks : { status: 301, headers: { Location: `https://${ELSEWHERE}${path}?service=git-upload-pack` } }))
    logins.set(`${LOGIN}@${moved}`, TOKEN)
    git(project, 'remote', 'set-url', 'origin', `https://${moved}/acme/shop.git`)
    // Told already, git takes the question of the new host for a refusal, and asks nobody more.
    const error = await failure(fetchMain())
    expect(error.message).toMatch(told ? /did not accept the token/u : /^it did not fail$/u)
    expect(passwords(moved)).toEqual(told ? [null, TOKEN] : [null])
    expect(passwords(ELSEWHERE)).toEqual(told ? [null] : [null, ACTIVE_TOKEN])
  })

  it('for a submodule and for a second remote', async () => {
    server.hosts.set(ELSEWHERE, ({ password }) => (password === null ? asks : undefined))
    const part = join(scratch, 'part')
    const partSource = repository('acme/part', part)
    git(source, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', partSource, 'part')
    git(source, 'commit', '-q', '-m', 'part')
    server.publish('acme/shop', source)
    await fetchMain()
    git(project, 'merge', '-q', '--ff-only', 'origin/main')
    git(project, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'update', '--init')
    git(join(project, 'part'), 'remote', 'set-url', 'origin', `https://${ELSEWHERE}/acme/part.git`)
    commit(partSource, 'c.txt')
    server.publish('acme/part', partSource)
    git(join(source, 'part'), 'pull', '-q', partSource, 'main')
    commit(source, 'd.txt')
    git(source, 'commit', '-q', '-a', '-m', 'part moved')
    git(project, 'config', 'fetch.recurseSubmodules', 'true')
    git(project, 'remote', 'add', 'upstream', `https://${ELSEWHERE}/acme/shop.git`)
    git(source, 'branch', 'dev')
    server.publish('acme/shop', source)
    server.seen.length = 0
    await fetchMain()
    expect(server.seen.some(({ host, path }) => host === ELSEWHERE && path.startsWith('/acme/part.git/'))).toBe(true)
    expect(await make(worktrees(), 'upstream/dev')).toMatchObject({ baseBranch: 'dev', base: git(source, 'rev-parse', 'dev') })
    expect(server.seen.some(({ host, path }) => host === ELSEWHERE && path.startsWith('/acme/shop.git/'))).toBe(true)
    expect(passwords(ELSEWHERE)).toEqual([null, ACTIVE_TOKEN])
    expect(passwords()).toContain(TOKEN)
  })
})

describe('what worfy reads by itself', () => {
  it('the fetch of the main branch says who asked when the server refuses', async () => {
    server.tokens.set(TOKEN, [])
    expect((await failure(fetchMain())).message).toMatch(new RegExp(`^${HOST} did not show acme/shop to ${LOGIN}: check the account of the Project .*git said: `, 'u'))
  })

  it('the fetch stops at the close of the window, whatever gh waits for', async () => {
    const abort = new AbortController()
    let asked = (): void => undefined
    const waiting = new Promise<void>((done) => (asked = done))
    const fetching = failure(gitFetch(() => Promise.resolve(env()), FETCH_TIMEOUT_MS, () => (asked(), new Promise(() => undefined)))(project, 'main', abort.signal))
    await waiting
    abort.abort()
    expect((await fetching).message).toBe('the fetch was stopped')
    expect(server.seen).toEqual([])
  })

  it('a release tag is looked for under the account, and a refusal names it', async () => {
    git(source, 'tag', 'v1.4.0')
    server.publish('acme/shop', source)
    const look = (as?: GitAccountAccess) =>
      new ReleaseReader({ env: () => Promise.resolve(env()), intervalMs: 0, ...(as === undefined ? {} : { access: as }) }).check({ repo: 'shop', kind: 'tag', ref: 'v1.4.0' }, { library: project, consumer: null })
    expect(await look(access)).toEqual({ state: 'released', reason: null })
    // The control: by the configuration of the computer the repository is not there.
    expect((await look()).state).toBe('not checked')
    server.tokens.set(TOKEN, [])
    const refused = await look(access)
    expect(refused.state).toBe('not checked')
    expect(refused.reason).toContain(`${HOST} did not show acme/shop to ${LOGIN}`)
    expect(holdsToken(refused.reason ?? '')).toBe(false)
  })
})
