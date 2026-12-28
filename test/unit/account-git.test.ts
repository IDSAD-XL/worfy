// Which address of a repository goes under the Project's GitHub account, and what git gets for it (worfy-polish ticket 578;
// src/main/github/account-git.ts). No git runs here; test/contract/git-under-project-account.test.ts runs it.
import { describe, expect, it, vi } from 'vitest'
import { accountGit, GIT_TOKEN_VARIABLE } from '../../src/main/github/account-git'
import { withAccess } from '../../src/main/github/git-access'
import { GhExitError, type GhRunner } from '../../src/main/github/prs'

const TOKEN = 'token-of-alice'
const SHOP = 'https://github.com/acme/shop.git'
const ENV = { PATH: '/bin', GIT_TERMINAL_PROMPT: '0' }

/** A login on a host, put together so that the check for personal addresses does not take it for one. */
const at = (login: string, host: string): string => `${login}@${host}`

/** The access of a Project with `account`, over a gh that has the logins `logins` (`login@host`). */
function access(account: string | null, logins: readonly string[] = [at('alice', 'github.com')]) {
  const calls: (readonly string[])[] = []
  const gh: GhRunner = (args) => {
    calls.push(args)
    const host = args.includes('--hostname') ? args[args.indexOf('--hostname') + 1]! : 'github.com'
    const login = args.includes('-u') ? args[args.indexOf('-u') + 1]! : null
    return logins.some((each) => (login === null ? each.endsWith(`@${host}`) : each === `${login}@${host}`)) ? Promise.resolve(`${TOKEN}\n`) : Promise.reject(new GhExitError(`no oauth token found for ${host}`, ''))
  }
  return { calls, of: (url: string | null, env: Readonly<Record<string, string | undefined>> = ENV) => accountGit({ account: () => Promise.resolve(account), gh })('/shop', url, env) }
}

const settings = (env: Readonly<Record<string, string | undefined>>): [string | undefined, string | undefined][] =>
  Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, n) => [env[`GIT_CONFIG_KEY_${n}`], env[`GIT_CONFIG_VALUE_${n}`]])

describe('git under the account of the Project', () => {
  it('gives the token to github.com alone, by the name of the variable, after the helpers there are dropped', async () => {
    const { calls, of } = access('alice')
    const { env } = await of(SHOP)
    expect(calls).toEqual([['auth', 'token', '-u', 'alice']])
    expect(Object.entries(env).filter(([, value]) => value?.includes(TOKEN) === true)).toEqual([[GIT_TOKEN_VARIABLE, TOKEN]])
    const helpers = settings(env).filter(([key]) => key?.startsWith('credential') === true)
    expect(helpers.map(([key]) => key)).toEqual(['credential.https://github.com.helper', 'credential.https://github.com.helper'])
    expect(helpers[0]?.[1]).toBe('')
    // Nothing that has the token outlives the command or is the repository's own program.
    expect(Object.fromEntries(settings(env))).toMatchObject({ 'core.hooksPath': '/dev/null', 'core.fsmonitor': 'false', 'gc.auto': '0', 'maintenance.auto': 'false' })
    expect(env).toMatchObject(ENV)
  })

  it('keeps the settings the environment has already, and drops every trace of git', async () => {
    const { env } = await access('alice').of(SHOP, { ...ENV, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'demo', GIT_TRACE: '1', git_trace_curl: '1', GIT_TRACE2_EVENT: '/tmp/x', GIT_CURL_VERBOSE: '1', GIT_TRACE_REDACT: '0' })
    expect(settings(env)[0]).toEqual(['user.name', 'demo'])
    expect(settings(env)[1]).toEqual(['credential.https://github.com.helper', ''])
    expect(Object.keys(env).filter((name) => /trace|verbose/iu.test(name))).toEqual([])
  })

  it.each([
    'git@github.com:acme/shop.git',
    'ssh://git@github.com/acme/shop.git',
    'http://github.com/acme/shop.git',
    'https://github.com:8443/acme/shop.git',
    `https://${at('bob:secret', 'github.com')}/acme/shop.git`,
    'https://github.com/acme/group/shop.git',
    'git://github.com/acme/shop.git',
    '/srv/git/shop.git',
    'file:///srv/git/shop.git',
    'C:\\git\\shop.git',
    'https://',
    '',
    null,
  ])('leaves %s as it is, and asks gh nothing', async (url) => {
    const { calls, of } = access('alice')
    const as = await of(url)
    expect(as.env).toBe(ENV)
    expect(await as.refusal('remote: Repository not found.')).toBeNull()
    expect(calls).toEqual([])
  })

  it('leaves a Project without an account as it is', async () => {
    const { calls, of } = access(null)
    const as = await of(SHOP)
    expect(as.env).toBe(ENV)
    expect(await as.refusal('remote: Repository not found.')).toBeNull()
    expect(calls).toEqual([])
  })

  it('goes to a server of its own by the token gh has for it, and to one gh knows nothing of as before', async () => {
    const own = access('alice', [at('alice', 'github.com'), 'alice@git.example.com'])
    const { env } = await own.of('https://alice@Git.Example.com/acme/shop')
    expect(own.calls).toEqual([['auth', 'token', '-u', 'alice', '--hostname', 'git.example.com']])
    expect(settings(env)[1]?.[0]).toBe('credential.https://git.example.com.helper')
    const other = await access('alice').of('https://code.example.com/acme/shop')
    expect(JSON.stringify(other.env)).not.toContain(TOKEN)
    expect(other.env).toEqual({ ...ENV, LANGUAGE: 'en' })
    // No GitHub server for all worfy knows: a sign-in of gh is no help there.
    expect(await other.refusal('fatal: Authentication failed for …')).toBeNull()
    const unsigned = await access('alice', ['bob@git.example.com']).of('https://git.example.com/acme/shop')
    expect(await unsigned.refusal('fatal: Authentication failed for …')).toContain('run `gh auth login --hostname git.example.com` and sign in as alice')
  })

  it.each([
    ["remote: Repository not found.\nfatal: repository 'https://github.com/acme/shop.git/' not found", 'GitHub did not show acme/shop to alice: check the account of the Project (Edit profile, GitHub account)'],
    ["remote: Permission to acme/shop.git denied to alice.\nfatal: unable to access '…': The requested URL returned error: 403", 'GitHub did not show acme/shop to alice: check the account of the Project (Edit profile, GitHub account)'],
    ["remote: Invalid username or token.\nfatal: Authentication failed for 'https://github.com/acme/shop.git/'", 'GitHub did not accept the token gh keeps for alice: run `gh auth login` and sign in as alice'],
    ["fatal: unable to access '…': Could not resolve host: github.com", null],
    ["fatal: unable to access '…': The requested URL returned error: 502", null],
    ["fatal: couldn't find remote ref refs/heads/main", null],
  ])('says what a refusal means: %s', async (stderr, words) => {
    expect(await (await access('alice').of(SHOP)).refusal(stderr)).toBe(words)
  })

  const heading = 'Errors during submodule fetch:\n\tpart'
  it.each([
    ['another repository of the server', `fatal: repository 'https://github.com/acme/part.git/' not found\n${heading}`, 'GitHub did not show acme/part to alice: check the account of the Project (Edit profile, GitHub account)'],
    ['a name in a path and a login in the address', `fatal: unable to access 'https://${at('alice', 'github.com')}/acme/part.git/info/lfs/': The requested URL returned error: 403`, 'GitHub did not show acme/part to alice: check the account of the Project (Edit profile, GitHub account)'],
    ['Git LFS', 'batch response: Repository or object not found: https://github.com/acme/shop.git/info/lfs/objects/batch', 'GitHub did not show acme/shop to alice: check the account of the Project (Edit profile, GitHub account)'],
    ['a submodule git does not name', `remote: Repository not found.\n${heading}`, 'GitHub did not show a submodule to alice: check the account of the Project (Edit profile, GitHub account)'],
    ['a repository of another server', `fatal: Authentication failed for 'https://code.example.com/acme/part.git/'\n${heading}`, null],
  ])('names the repository that was refused, not the one of the remote: %s', async (_what, stderr, words) => {
    expect(await (await access('alice').of(SHOP)).refusal(stderr)).toBe(words)
    const unsigned = await (await access('alice', []).of(SHOP)).refusal(stderr)
    if (words === null) expect(unsigned).toBeNull()
    else expect(unsigned).toContain(words.slice(0, words.indexOf(' to alice')))
  })

  it('takes no name out of the text of the server, and no token out of an address', async () => {
    const as = await access('alice').of(SHOP)
    expect(await as.refusal(`remote: Repository not found: https://github.com/acme/${TOKEN}\nfatal: repository 'https://github.com/acme/shop.git/' not found`)).toContain('did not show acme/shop to alice')
    expect(await as.refusal(`fatal: repository 'https://github.com/acme/${TOKEN}.git/' not found`)).toContain('did not show acme/[token] to alice')
  })

  it('takes the token out of what git wrote, as it is and as the header has it', async () => {
    const as = await access('alice').of(SHOP)
    expect(as.clean(`a ${TOKEN} b ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')} c`)).toBe('a [token] b [token] c')
  })
})

describe('a git command refused under the account of the Project', () => {
  const REFUSAL = "remote: Repository not found.\nfatal: repository 'https://github.com/acme/shop.git/' not found"
  const done = { ok: true, stopped: false, stderr: '' }
  const failed = (stderr: string, stopped = false) => ({ ok: false, stopped, stderr })
  /** Runs a command whose tries end as `tries` say; what each try got. */
  async function run(tries: readonly ReturnType<typeof failed>[], { account = 'alice', ready, takes = 0 }: { account?: string | null; ready?: () => Promise<boolean>; takes?: number } = {}) {
    let clock = 0
    const now = vi.spyOn(performance, 'now').mockImplementation(() => clock)
    const got: { token: boolean; limitMs: number }[] = []
    try {
      const as = await access(account).of(SHOP)
      const ended = await withAccess(as, 1_000, (env, limitMs) => {
        got.push({ token: env[GIT_TOKEN_VARIABLE] !== undefined, limitMs })
        clock += takes
        return Promise.resolve(tries[got.length - 1]!)
      }, ready)
      return { ...ended, got }
    } finally {
      now.mockRestore()
    }
  }

  it('runs once more without the token, in what is left of the limit', async () => {
    expect(await run([failed(REFUSAL), done], { takes: 400 })).toEqual({ run: done, refusal: null, byOwn: true, got: [{ token: true, limitMs: 1_000 }, { token: false, limitMs: 600 }] })
  })

  it('opens no window in the second try: nobody is there to answer it', async () => {
    const seen: Readonly<Record<string, string | undefined>>[] = []
    await withAccess(await access('alice').of(SHOP), 1_000, (env) => Promise.resolve(seen.push(env) === 1 ? failed(REFUSAL) : done))
    expect(seen[1]).toMatchObject({ GCM_INTERACTIVE: 'never' })
    expect(settings(seen[1]!)).toEqual([['credential.interactive', 'false']])
  })

  it('has the second try walk into the submodules the first could not fetch, and into no other', async () => {
    const seen: [string | undefined, string | undefined][][] = []
    const as = await access('alice').of(SHOP, { ...ENV, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'demo' })
    await withAccess(as, 1_000, (env) => Promise.resolve(seen.push(settings(env)) === 1 ? failed(`${REFUSAL}\nErrors during submodule fetch:\n\tpart\n\tlibs/a b\nfatal: more`) : done))
    expect(seen[1]).toEqual([['user.name', 'demo'], ['credential.interactive', 'false'], ['submodule.part.fetchRecurseSubmodules', 'true'], ['submodule.libs/a b.fetchRecurseSubmodules', 'true']])
  })

  it.each([
    ['a network that is not there', failed("fatal: unable to access 'https://github.com/acme/shop.git/': Could not resolve host: github.com")],
    ['a server that fails', failed("fatal: unable to access 'https://github.com/acme/shop.git/': The requested URL returned error: 502")],
    ['a limit that is over', failed('', true)],
    ['a full disk', failed('fatal: write error: No space left on device')],
    ['a branch that is not there', failed("fatal: couldn't find remote ref refs/heads/main")],
    ['no failure', done],
  ])('runs once when it ended for another reason: %s', async (_why, first) => {
    const { run: ended, refusal, got } = await run([first])
    expect([ended, refusal, got.length]).toEqual([first, null, 1])
  })

  it('runs once where git went by the settings of the person already', async () => {
    expect((await run([failed(REFUSAL)], { account: null })).got).toHaveLength(1)
  })

  it.each([
    ['the second try is refused too', [failed(REFUSAL), failed('fatal: Authentication failed')], {}, 2],
    ['the person has no login of their own', [failed(REFUSAL), failed('fatal: unable to get password from user')], {}, 2],
    ['the second try waits in silence until the limit', [failed(REFUSAL), failed('', true)], {}, 2],
    ['no time is left', [failed(REFUSAL)], { takes: 1_000 }, 1],
    ['what the first try left cannot go', [failed(REFUSAL)], { ready: () => Promise.resolve(false) }, 1],
  ])('names the account when %s', async (_when, tries, options, count) => {
    const { run: ended, refusal, got } = await run(tries, options)
    expect(ended).toBe(tries[0])
    expect(refusal).toMatch(/^GitHub did not show acme\/shop to alice/u)
    expect(got).toHaveLength(count)
  })

  it('ends as the second try does when that fails for another reason', async () => {
    const gone = failed("fatal: couldn't find remote ref refs/heads/main")
    expect(await run([failed(REFUSAL), gone])).toMatchObject({ run: gone, refusal: null })
  })
})
