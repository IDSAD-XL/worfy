// The GitHub host behind an ssh name (src/main/github/ssh-host.ts; worfy-polish 490): the second account of a person
// stands as an alias in the ssh config. No real ssh runs here and no ssh config is read: the program is a stand-in.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { remoteRepos, remoteHosts, repoFolder } from '../../src/main/github/inbox'
import { rememberedSshHosts, remoteOnGithub, remotePageUrl, sshAddress } from '../../src/main/github/ssh-host'
import type { GitRunner } from '../../src/main/workflow/stages'

const { execFile } = vi.hoisted(() => ({ execFile: vi.fn() }))
vi.mock('node:child_process', async (original) => ({ ...(await original<typeof import('node:child_process')>()), execFile }))

/** What the stand-in ssh prints for each name; a name it does not know has no answer. */
const CONFIG: Record<string, string> = {
  'github.com-work': 'user git\nhostname github.com\nport 22\n',
  'Work-443': 'user git\r\nhostname SSH.github.com\r\nport 443\r\n',
  'gitlab-work': 'user git\nhostname gitlab.com\nport 22\n',
  'ghe-work': 'user git\nhostname ghe.example.com\nport 22\n',
  'ghe': 'user git\nhostname ghe.example.com\nport 22\n',
  // A real server whose ssh goes elsewhere: a separate endpoint, port 443, a tunnel. Its pages stay under its own name.
  'ghe.example.com': 'user git\nhostname ssh.ghe.example.com\nport 22\n',
  'gitlab.com': 'user git\nhostname altssh.gitlab.com\nport 443\n',
  'git.example.com': 'user git\nhostname 127.0.0.1\nport 2222\n',
  'git.dc1': 'user git\nhostname ssh.git.dc1\nport 22\n',
  '[fd00::7]': 'user git\nhostname 127.0.0.1\nport 2222\n',
  // Aliases that look like a server's name.
  'work.github': 'user git\nhostname github.com\nport 22\n',
  'home.github': 'user git\nhostname ssh.github.com\nport 443\n',
  // No such name in the config: ssh prints the name itself, in small letters.
  'GitHub.com-Old': 'user git\nhostname github.com-old\nport 22\n',
}

beforeEach(() => {
  execFile.mockReset()
  execFile.mockImplementation((_file: string, args: string[], _options: object, done: (error: Error | null, stdout: string) => void) => {
    const printed = CONFIG[args.at(-1)!]
    done(printed === undefined ? new Error('spawn ssh ENOENT') : null, printed ?? '')
  })
})

const asked = (): string[] => execFile.mock.calls.map(([, args]) => (args as string[]).join(' '))
const github = (host: string): boolean => host === 'github.com' || host === 'ghe.example.com'
const hostOf = async (url: string): Promise<string | undefined> => (await remoteOnGithub(url, github, rememberedSshHosts()))?.host

describe('sshAddress', () => {
  it('asks ssh -G for the name alone, with a time limit', async () => {
    expect(await sshAddress('Work-443')).toEqual({ host: 'SSH.github.com', port: 443 })
    expect(asked()).toEqual(['-G -- Work-443'])
    expect(execFile.mock.calls[0]?.[2]).toMatchObject({ timeout: 10_000 })
  })

  it('is the name itself when ssh is not there or did not answer', async () => {
    expect(await sshAddress('unknown-name')).toEqual({ host: 'unknown-name', port: 22 })
  })
})

describe('remoteOnGithub', () => {
  it.each([
    ['an alias in the scp form', 'git@github.com-work:demo-org/api.git'],
    ['an alias in an ssh address', 'ssh://git@github.com-work/demo-org/api.git'],
    ['an alias in the older spelling of one', 'git+ssh://git@github.com-work/demo-org/api.git'],
    ['an alias in the other older spelling', 'ssh+git://git@github.com-work/demo-org/api.git'],
    // The ssh config tells letter case in a Host apart, and ssh prints the host as it is written there.
    ['an alias in capitals that goes over port 443', 'git@Work-443:demo-org/api.git'],
    ['the same in an ssh address', 'ssh://git@Work-443/demo-org/api.git'],
  ])('is github.com for %s', async (_name, url) => {
    expect(await remoteOnGithub(url, github, rememberedSshHosts())).toEqual({ host: 'github.com', owner: 'demo-org', repo: 'api' })
    expect(asked()).toHaveLength(1)
  })

  it('takes ssh.github.com, its server on port 443, for github.com without ssh', async () => {
    // In two parts: check-personal takes a user at this host for an email.
    const server = 'ssh.github.com'
    expect(await hostOf(`ssh://git@${server}:443/demo-org/api.git`)).toBe('github.com')
    expect(await hostOf(`git@${server}:demo-org/api.git`)).toBe('github.com')
    expect(asked()).toEqual([])
  })

  it.each([
    ['https://github.com-work/demo-org/api.git', 'github.com-work'],
    ['https://gitlab.com/demo-org/api.git', 'gitlab.com'],
    ['git://git.example.com/demo-org/api.git', 'git.example.com'],
    ['git@github.com:demo-org/api.git', 'github.com'],
    ['git@ghe.example.com:demo-org/api.git', 'ghe.example.com'],
  ])('starts no ssh for %s', async (url, host) => {
    expect(await hostOf(url)).toBe(host)
    expect(asked()).toEqual([])
  })

  it('keeps the name of the remote when it stands for another host, or ssh did not answer', async () => {
    expect(await hostOf('git@gitlab-work:demo-org/api.git')).toBe('gitlab-work')
    expect(await hostOf('git@unknown-name:demo-org/api.git')).toBe('unknown-name')
    expect(asked()).toHaveLength(2)
  })

  it('is null for an address of no repository, a broken one among them, without ssh', async () => {
    expect(await remoteOnGithub('/srv/git/api.git', github)).toBeNull()
    expect(await remoteOnGithub('ssh://git@github.com-work:99999/demo-org/api.git', github)).toBeNull()
    expect(asked()).toEqual([])
  })
})

// worfy-polish 498: the links of Run history and of a Ticket.
describe('remotePageUrl', () => {
  const pageOf = (url: string): Promise<string | null> => remotePageUrl(url, rememberedSshHosts())

  it.each([
    ['an alias in the scp form', 'git@github.com-work:demo-org/api.git', 'https://github.com/demo-org/api'],
    ['an alias in an ssh address', 'ssh://git@github.com-work/demo-org/api.git', 'https://github.com/demo-org/api'],
    ['an alias that goes over port 443', 'git@Work-443:demo-org/api.git', 'https://github.com/demo-org/api'],
    ['an alias of a GitHub Enterprise server', 'git@ghe-work:team/app.git', 'https://ghe.example.com/team/app'],
    ['an alias of one word', 'git@ghe:team/app.git', 'https://ghe.example.com/team/app'],
    // The host apart: check-personal takes a user at it for an email.
    ['an alias that looks like a server', `git@${'work.github'}:demo-org/api.git`, 'https://github.com/demo-org/api'],
    ['the same over port 443', `git@${'home.github'}:demo-org/api.git`, 'https://github.com/demo-org/api'],
  ])('is the page on the real host for %s', async (_name, url, page) => {
    expect(await pageOf(url)).toBe(page)
    expect(asked()).toHaveLength(1)
  })

  it.each([
    ['ssh does not answer', 'git@github.com-home:demo-org/api.git'],
    ['ssh knows no other host for it', 'git@GitHub.com-Old:demo-org/api.git'],
    ['a credential is left in the host', `a@${'tok'}@github.com-home:demo-org/api.git`],
    ['a dot stands at its end', 'git@github.com-home.:demo-org/api.git'],
  ])('is null for a name no server can have when %s', async (_name, url) => {
    expect(await pageOf(url)).toBeNull()
    expect(asked()).toHaveLength(1)
  })

  it.each([
    ['a GitHub Enterprise server with a separate ssh endpoint', 'git@ghe.example.com:team/app.git', 'https://ghe.example.com/team/app'],
    ['gitlab.com over port 443', `git@${'gitlab.com'}:demo-org/api.git`, 'https://gitlab.com/demo-org/api'],
    ['a server behind a tunnel on this machine', 'ssh://git@git.example.com/team/app.git', 'https://git.example.com/team/app'],
    ['a server of an inner network', 'git@git.dc1:team/app.git', 'https://git.dc1/team/app'],
    ['the same by its IPv6 address', 'ssh://git@[fd00::7]/team/app.git', 'https://[fd00::7]/team/app'],
  ])('keeps the name of a server whose ssh goes to another host: %s', async (_name, url, page) => {
    expect(await pageOf(url)).toBe(page)
  })

  it.each([
    ['a domain', 'git@ghe.example.org:team/app.git', 'https://ghe.example.org/team/app'],
    ['an IP address', 'git@10.0.0.5:team/app.git', 'https://10.0.0.5/team/app'],
    ['an IPv6 address', 'ssh://git@[fd00::5]:2222/team/app.git', 'https://[fd00::5]/team/app'],
    // worfy-polish 503: a last part only an inner network has, and one of another alphabet.
    ['a domain that ends in letters with a digit', 'git@git.dc2:team/app.git', 'https://git.dc2/team/app'],
    ['the same in an ssh address', 'ssh://git@git.dc2:2222/team/app.git', 'https://git.dc2/team/app'],
    ['a domain of another alphabet', 'git@git.xn--p1ai:team/app.git', 'https://git.xn--p1ai/team/app'],
    ['a domain with a dot at the end', 'git@ghe.example.org.:team/app.git', 'https://ghe.example.org/team/app'],
    ['one word, of an inner network', 'git@intranet:team/app.git', 'https://intranet/team/app'],
    ['one word with a dash', 'git@git-server:team/app.git', 'https://git-server/team/app'],
    // A credential left in the host reaches no page.
    ['a credential left in the host', `a@${'tok'}@ghe.example.org:team/app.git`, 'https://ghe.example.org/team/app'],
  ])('keeps a name ssh gives no other host for: %s', async (_name, url, page) => {
    expect(await pageOf(url)).toBe(page)
  })

  it('starts no ssh for github.com, its server on port 443, an https address and a folder', async () => {
    const server = 'ssh.github.com'
    expect(await pageOf('git@github.com:demo-org/api.git')).toBe('https://github.com/demo-org/api')
    expect(await pageOf(`ssh://git@${server}:443/demo-org/api.git`)).toBe('https://github.com/demo-org/api')
    // The same server with the dot of a full name (worfy-polish 503).
    expect(await pageOf(`git@${'github.com'}.:demo-org/api.git`)).toBe('https://github.com/demo-org/api')
    expect(await pageOf('https://ghe-work/team/app.git')).toBe('https://ghe-work/team/app')
    expect(await pageOf('/srv/git/api.git')).toBeNull()
    expect(asked()).toEqual([])
  })
})

describe('rememberedSshHosts', () => {
  it('asks once a minute for a name, no answer included, and each name on its own', async () => {
    let now = 1_000
    const hosts = rememberedSshHosts(undefined, () => now)
    expect(await Promise.all([hosts('github.com-work'), hosts('github.com-work'), hosts('unknown-name')])).toEqual(['github.com', 'github.com', 'unknown-name'])
    now += 59_999
    await hosts('github.com-work')
    await hosts('unknown-name')
    expect(asked()).toEqual(['-G -- github.com-work', '-G -- unknown-name'])
    // The person added the alias meanwhile: it counts without a restart of worfy.
    now += 1
    await hosts('unknown-name')
    expect(asked()).toHaveLength(3)
  })
})

describe('the repositories of the PR inbox', () => {
  const git =
    (origins: Record<string, string>): GitRunner =>
    async (cwd) => ({ code: 0, stdout: `${origins[cwd]}\n` })

  it('hold the one whose origin is an alias for github.com', async () => {
    const origins = git({ '/api': 'git@github.com-work:demo-org/api.git', '/web': 'https://github.com/demo-org/web.git', '/ops': 'git@gitlab-work:demo-org/ops.git' })
    const hosts = rememberedSshHosts()
    expect(await remoteRepos(['/api', '/web', '/ops'], origins, hosts)).toEqual(['demo-org/api', 'demo-org/web'])
    expect(await remoteHosts(['/api', '/ops'], origins, hosts)).toEqual([
      { host: 'github.com', repo: 'demo-org/api' },
      { host: 'gitlab-work', repo: 'demo-org/ops' },
    ])
  })

  // worfy-polish 498: a refusal of GitHub is told for the repository a review or a reply goes to.
  it('the folder of one, whatever the letter case of its name; for a repository of none, a folder the Project does not have', async () => {
    const origins = git({ '/shop/api': 'git@github.com-work:demo-org/api.git', '/shop/web': 'https://github.com/demo-org/web.git' })
    const folderOf = (repo: string): Promise<string> => repoFolder('/shop', ['/shop/api', '/shop/web'], repo, origins, rememberedSshHosts())
    expect(await folderOf('Demo-Org/Api')).toBe('/shop/api')
    expect(await folderOf('demo-org/web')).toBe('/shop/web')
    expect(await folderOf('Other-Org/tools')).toBe(join('/shop', 'other-org', 'tools'))
    expect(await repoFolder('/shop/api', ['/shop/api'], 'other-org/tools', origins, rememberedSshHosts())).not.toBe('/shop/api')
  })
})
