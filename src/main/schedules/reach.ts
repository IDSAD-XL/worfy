// Whether the server of a repository's `origin` can be reached, asked only after git could not talk to it (startOf,
// run.ts; worfy-polish ticket 398). git ends with the same exit code for no network, for a refused key or password and
// for a repository that is not there, and tells them apart only in words, which differ by version and language. So worfy
// looks for itself: a TCP connection to the server is there, or it is not. Nothing is sent over it.
//
// - An ssh name may be an alias of the person's ssh config: `ssh -G` prints the host and the port it stands for.
// - A remote on the disk is there while something is at its path: an unplugged disk or a share that is not mounted is
//   what a lost network is for a server.
//
// A server that is there and fails is told from one that refuses by git's words after all (serverFails; worfy-polish ticket
// 430), and only by those no language and no version changes.
// shortcut: a proxy is not followed (http.proxy, https_proxy, ProxyCommand, ProxyJump), so a refusal behind one reads as no
// network; nor is an ssh config that the person's own ssh command names (`ssh -F` in core.sshCommand), so an alias found
// only there reads as no such host. Redo through the proxy, or with that command, when a Project that has one says
// "offline" while its server refuses.
import { execFile } from 'node:child_process'
import { lstat } from 'node:fs/promises'
import { connect } from 'node:net'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isLocalRemote } from '../workflow/fetch'

/**
 * git could not do its part because the server of `origin` failed. The run is an Error, but none of the three in a row that
 * pause its Schedule (failuresInRow, scheduler.ts): nobody here can mend it, and it passes by itself.
 */
export class ServerFailed extends Error {}

/**
 * Whether `words`, all git wrote to its stderr, say that the server failed: an HTTP status of 5xx or 429, or a connection
 * the server took and then broke or, as curl or ssh says, left without an answer. The words are those of curl and ssh,
 * which have no translations, and the status line of git, which has none either. A refusal (401, 403, 404, `Permission
 * denied`, a host key) has none of them, nor has a command that worfy stopped at its limit while it waited in silence.
 */
// shortcut: a failure told in other words, git's own translated ones among them, reads as a refusal and counts toward the
// three; add its words here when a server fails so.
export const serverFails = (words: string): boolean =>
  /returned error: (?:5\d\d|429)\b|Empty reply from server|Recv failure|SSL_ERROR_SYSCALL|transfer closed with|not closed cleanly|Operation timed out|Connection (?:closed|reset) by|Connection timed out|closed by remote host|Internal Server Error/u.test(words)

/** How long the server, or ssh reading its config, may take to answer. */
const REACH_TIMEOUT_MS = 10_000

const PORTS: Record<string, number> = { 'http:': 80, 'https:': 443, 'git:': 9418 }
const SSH_PORT = 22

/** Host and port `ssh` connects to for `name`, which `--` keeps from being an option; the name itself where ssh does not say. */
function sshAddress(name: string): Promise<{ host: string; port: number }> {
  return new Promise((done) => {
    execFile('ssh', ['-G', '--', name], { timeout: REACH_TIMEOUT_MS, windowsHide: true, encoding: 'utf8' }, (error, stdout) => {
      const value = (key: string): string | undefined => (error === null ? new RegExp(`^${key} (\\S+)`, 'mu').exec(stdout)?.[1] : undefined)
      done({ host: value('hostname') ?? name, port: Number(value('port') ?? SSH_PORT) })
    })
  })
}

/** Where a fetch of `url` connects to: `scheme://host[:port]/…` or ssh's `[user@]host:path`; null for another form. */
async function addressOf(url: string): Promise<{ host: string; port: number } | null> {
  let host: string
  let port: number | null = null
  let ssh = true
  if (/^[a-z][\w+.-]*:\/\//iu.test(url)) {
    if (!URL.canParse(url)) return null
    const parsed = new URL(url)
    const usual = PORTS[parsed.protocol]
    ssh = usual === undefined
    host = parsed.hostname
    port = parsed.port === '' ? (usual ?? null) : Number(parsed.port)
  } else {
    host = /^(?:[^@/\s]+@)?(\[[^\]]+\]|[^:/\s]+):/u.exec(url)?.[1] ?? ''
  }
  host = host.replace(/^\[|\]$/gu, '')
  if (host === '') return null
  if (!ssh) return port === null ? null : { host, port }
  const named = await sshAddress(host)
  return { host: named.host, port: port ?? named.port }
}

/** Whether something takes a TCP connection at `host` and `port`. */
function connects({ host, port }: { host: string; port: number }): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ host, port })
    const end = (reached: boolean) => (): void => {
      socket.destroy()
      done(reached)
    }
    socket.setTimeout(REACH_TIMEOUT_MS, end(false))
    socket.once('connect', end(true))
    // `on`: a second error of the destroyed socket is no crash of main.
    socket.on('error', end(false))
  })
}

/** Whether the server of the remote `url`, or the folder it names, is there for the repository at `root`. Never rejects. */
export async function reaches(root: string, url: string): Promise<boolean> {
  try {
    if (isLocalRemote(url)) {
      return await lstat(/^file:\/\//iu.test(url) ? fileURLToPath(url) : resolve(root, url)).then(
        () => true,
        (error: unknown) => !['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? ''),
      )
    }
    const address = await addressOf(url)
    return address !== null && (await connects(address))
  } catch {
    // No form worfy can look at: not known to be there.
    return false
  }
}
