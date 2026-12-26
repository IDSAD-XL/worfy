// The server behind the ssh name of a remote (worfy-polish ticket 490). A person with two GitHub accounts names the second
// one in the ssh config (`Host github.com-work`, `HostName github.com`), so the origin is `git@github.com-work:owner/repo`:
// a repository on GitHub whose address names no GitHub host. `ssh -G` prints the host such a name stands for and connects
// to nothing. Asked by the account step of Add project (./accounts.ts), the PR inbox and every other reader of a Project's
// repositories (./inbox.ts, remoteHosts), by the links to a repository's page (remotePageUrl: Run history and the workflow
// reader, worfy-polish 498), and by the look for a server that git could not reach (src/main/schedules/reach.ts). The reader
// is loaded by e2e specs outside vite: nothing here may bring in a module that needs vite (test/contract/reader-imports.test.ts).
import { execFile } from 'node:child_process'
import { parseRemote, repoPageUrl, type RemoteRepo } from './remote'

/** How long ssh may take to read its config. */
const SSH_TIMEOUT_MS = 10_000
/** How long an answer of ssh is kept: the views read a Project's remotes again and again, and a changed config counts soon after. */
const SSH_REMEMBERED_MS = 60_000
const SSH_PORT = 22

/** Host and port `ssh` connects to for `name`, which `--` keeps from being an option; the name itself where ssh does not say. */
export function sshAddress(name: string): Promise<{ host: string; port: number }> {
  return new Promise((done) => {
    execFile('ssh', ['-G', '--', name], { timeout: SSH_TIMEOUT_MS, windowsHide: true, encoding: 'utf8' }, (error, stdout) => {
      const value = (key: string): string | undefined => (error === null ? new RegExp(`^${key} (\\S+)`, 'mu').exec(stdout)?.[1] : undefined)
      done({ host: value('hostname') ?? name, port: Number(value('port') ?? SSH_PORT) })
    })
  })
}

/** The host an ssh name stands for; the name itself where ssh does not say. */
export type SshHost = (name: string) => Promise<string>

/** sshAddress that asks for a name once a minute at most, no answer included: an ssh that hangs holds up one read, not each. */
export function rememberedSshHosts(ask: typeof sshAddress = sshAddress, now: () => number = Date.now): SshHost {
  const known = new Map<string, { at: number; host: Promise<string> }>()
  return (name) => {
    const at = now()
    const last = known.get(name)
    if (last !== undefined && at - last.at < SSH_REMEMBERED_MS) return last.host
    const host = ask(name).then((address) => address.host)
    known.set(name, { at, host })
    return host
  }
}

const appSshHost = rememberedSshHosts()

/** The name ssh gets for the remote `url`, in its own letter case, which the ssh config tells apart; null for another protocol. */
function sshNameOf(url: string): string | null {
  const trimmed = url.trim()
  if (/^[a-z+]+:\/\//iu.test(trimmed)) return /^(?:ssh|git\+ssh|ssh\+git):\/\//iu.test(trimmed) ? new URL(trimmed).hostname : null
  return /^(?:[^@/\s]+@)?([^:/\s]+):/u.exec(trimmed)?.[1] ?? null
}

/** A host as links and comparisons name it. `ssh.github.com` is github.com on port 443, for a network that lets no ssh out on port 22; a dot at the end is the same name written in full. */
const serverOf = (host: string): string => {
  const name = host.toLowerCase().replace(/\.$/u, '')
  return name === 'ssh.github.com' ? 'github.com' : name
}

/**
 * parseRemote with the ssh name of a GitHub host resolved: the remote on that host when `isGithub` knows it, else the
 * remote as its address names it. ssh runs only for an ssh address whose own name is no host `isGithub` knows.
 */
export async function remoteOnGithub(url: string, isGithub: (host: string) => boolean, sshHost: SshHost = appSshHost): Promise<RemoteRepo | null> {
  const remote = parseRemote(url)
  if (remote === null) return null
  const name = sshNameOf(url)
  if (name === null) return remote
  const named = serverOf(name)
  if (isGithub(named)) return { ...remote, host: named }
  const host = serverOf(await sshHost(name))
  return isGithub(host) ? { ...remote, host } : remote
}

/**
 * A server's own name: a domain whose last part has letters and digits alone (`git.dc1` of an inner network) or is one of
 * another alphabet (`xn--…`), or an IP address. `github.com-work` and `work` are none.
 */
const SERVER_NAME = /^(?:(?:[a-z0-9_-]+\.)+(?:[a-z0-9]+|xn--[a-z0-9-]+)|\[[0-9a-f:.]+\])$/iu

/**
 * The page of the repository of a remote URL (repoPageUrl) on the server its ssh name stands for (worfy-polish 498). A
 * server's own name keeps its host whatever ssh says, but for github.com: `HostName` there is where its ssh runs
 * (`ssh.ghe.example.com`, a tunnel on localhost), not where its pages are. Any other name takes the host ssh gives; one ssh
 * gives none for stays when it is one word, a machine of an inner network, and is null when no server can have it, as
 * `github.com-work`: a link to it would be dead. ssh runs for no https address and not for github.com.
 */
export async function remotePageUrl(url: string, sshHost: SshHost = appSshHost): Promise<string | null> {
  const own = repoPageUrl(url)
  const name = own === null ? null : sshNameOf(url)
  if (own === null || name === null) return own
  const page = new URL(own)
  const named = serverOf(page.hostname)
  page.hostname = named
  if (named !== 'github.com') {
    const host = serverOf(await sshHost(name))
    if (host === 'github.com' || !SERVER_NAME.test(named)) page.hostname = host
    if (page.hostname === named && named.includes('.') && !SERVER_NAME.test(named)) return null
  }
  return page.href
}
