// A git server over https on this machine that answers for any host name (worfy-polish ticket 578). git reaches it through
// the proxy its environment names (`https_proxy`), so no name is looked up and nothing leaves the machine. `HOST` behaves as
// GitHub does: it asks who is there (401), says "Repository not found" (404) to a login that may not see the repository, and
// gives it to one that may. Every other host is what a test makes of it. The repositories go by git's plain file protocol:
// no program runs behind the server.
//
// It lies in test/, not in test/contract: the helpers of several test files do.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer as createProxy } from 'node:http'
import { createServer, type Server } from 'node:https'
import { connect, type AddressInfo, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { generateCertificate } from '../src/main/link/identity'

/** The invented GitHub Enterprise Server of the tests. */
export const HOST = 'git.example.com'

export interface SeenRequest {
  host: string
  path: string
  /** The password of the request; null without one. */
  password: string | null
}

/** What another host answers to one request; undefined: the repository at the path, to anybody. */
type Answer = (request: SeenRequest) => { status: number; headers?: Record<string, string>; body?: string } | undefined

export interface GithubServer {
  /** What git needs to reach the server, beside its own environment. */
  env: Record<string, string>
  seen: SeenRequest[]
  /** Which repositories (`owner/name`) a token opens on HOST. A token it does not have is no token. */
  tokens: Map<string, readonly string[]>
  /** The other hosts by their name; one that is not here answers 404. HOST here answers so instead of as GitHub does. */
  hosts: Map<string, Answer>
  /** Puts what the repository at `folder` has now on the server as `slug`. */
  publish(slug: string, folder: string): void
  close(): Promise<void>
}

const PLAIN = { 'Content-Type': 'text/plain; charset=utf-8' }

export async function githubServer(scratch: string, gitEnv: NodeJS.ProcessEnv): Promise<GithubServer> {
  const root = join(scratch, 'served')
  mkdirSync(root)
  const seen: SeenRequest[] = []
  const tokens = new Map<string, readonly string[]>()
  const hosts = new Map<string, Answer>()
  const { key, certificate } = await generateCertificate('test')

  const github: Answer = ({ path, password }) => {
    if (password === null) return { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="GitHub"' } }
    const may = tokens.get(password)
    if (may === undefined) return { status: 401, headers: { ...PLAIN, 'WWW-Authenticate': 'Basic realm="GitHub"' }, body: 'Invalid username or token.' }
    return may.some((slug) => path.startsWith(`/${slug}.git/`)) ? undefined : { status: 404, headers: PLAIN, body: 'Repository not found.' }
  }

  const server = createServer({ key, cert: certificate }, (request, response) => {
    const path = decodeURIComponent((request.url ?? '/').split('?')[0] ?? '/')
    const basic = /^Basic (\S+)$/u.exec(request.headers.authorization ?? '')?.[1]
    const one: SeenRequest = { host: request.headers.host ?? '', path, password: basic === undefined ? null : Buffer.from(basic, 'base64').toString('utf8').split(':').slice(1).join(':') }
    seen.push(one)
    const answer = hosts.get(one.host) ?? (one.host === HOST ? github : undefined)
    const said = answer === undefined ? { status: 404 } : answer(one)
    if (said !== undefined) return void response.writeHead(said.status, said.headers).end(said.body)
    const file = join(root, ...path.split('/').filter((part) => part !== '' && part !== '..'))
    if (!existsSync(file)) return void response.writeHead(404).end()
    response.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(readFileSync(file))
  })
  const sockets = new Set<Socket>()
  const kept = (socket: Socket): Socket => {
    sockets.add(socket)
    return socket.on('error', () => undefined).on('close', () => sockets.delete(socket))
  }
  const proxy = createProxy((_request, response) => void response.writeHead(502).end())
  // Whatever name git asks for, it gets this server.
  proxy.on('connect', (_request, client: Socket, head: Buffer) => {
    kept(client)
    const behind = kept(connect((server.address() as AddressInfo).port, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection established\r\n\r\n')
      behind.write(head)
      client.pipe(behind).pipe(client)
    }))
  })
  const listen = (each: Server | ReturnType<typeof createProxy>): Promise<void> => new Promise((done) => void each.listen(0, '127.0.0.1', done))
  await Promise.all([listen(server), listen(proxy)])

  return {
    env: { https_proxy: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`, GIT_SSL_NO_VERIFY: 'true' },
    seen,
    tokens,
    hosts,
    publish: (slug, folder) => {
      const bare = join(root, ...`${slug}.git`.split('/'))
      const git = (cwd: string, ...args: string[]): void => void execFileSync('git', args, { cwd, env: gitEnv, stdio: 'pipe' })
      if (!existsSync(bare)) {
        mkdirSync(dirname(bare), { recursive: true })
        git(root, 'clone', '-q', '--bare', folder, bare)
      } else git(bare, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', 'fetch', '-q', folder, '+refs/heads/*:refs/heads/*', '+refs/tags/*:refs/tags/*')
      git(bare, 'update-server-info')
    },
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await Promise.all([server, proxy].map((each) => new Promise((done) => each.close(done))))
    },
  }
}

/** The person's own credential helper, `credential.helper` in `config`, and all it was asked and told: `get`, `store` or `erase` and git's lines. */
export function ownHelper(scratch: string, login: string, password: string): { config: string; calls: () => string } {
  const log = join(scratch, 'own-helper.log')
  writeFileSync(log, '')
  const file = log.replaceAll('\\', '/')
  return {
    config: `!f() { { echo "$1"; cat; } >> "${file}"; test "$1" = get && echo username=${login} && echo password=${password}; }; f`,
    calls: () => readFileSync(log, 'utf8'),
  }
}
