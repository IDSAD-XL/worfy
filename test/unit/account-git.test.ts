// Which address of a repository goes under the Project's GitHub account, and what git gets for it (worfy-polish ticket 578;
// src/main/github/account-git.ts). No git runs here; test/contract/git-under-project-account.test.ts runs it.
import { describe, expect, it } from 'vitest'
import { accountGit, GIT_TOKEN_VARIABLE } from '../../src/main/github/account-git'
import { GhExitError, type GhRunner } from '../../src/main/github/prs'

const TOKEN = 'token-of-alice'
const SHOP = 'https://github.com/acme/shop.git'
const ENV = { PATH: '/bin', GIT_TERMINAL_PROMPT: '0' }

/** The access of a Project with `account`, over a gh that has the logins `logins` (`login@host`). */
function access(account: string | null, logins: readonly string[] = ['alice@github.com']) {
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
    'https://bob:secret@github.com/acme/shop.git',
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
    const own = access('alice', ['alice@github.com', 'alice@git.example.com'])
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

  it('takes the token out of what git wrote, as it is and as the header has it', async () => {
    const as = await access('alice').of(SHOP)
    expect(as.clean(`a ${TOKEN} b ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')} c`)).toBe('a [token] b [token] c')
  })
})
