// Where reaches (src/main/schedules/reach.ts; worfy-polish 398) looks for the server of a remote, and when it stops
// waiting. No connection is made: node's connect and ssh are stand-ins. Real servers of this Machine are in
// test/contract/schedule-worktree.test.ts.
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { reaches, serverFails } from '../../src/main/schedules/reach'

const { connect, sockets } = vi.hoisted(() => ({ connect: vi.fn(), sockets: [] as { destroyed: boolean }[] }))
vi.mock('node:net', async (original) => ({ ...(await original<typeof import('node:net')>()), connect }))
// An ssh that says nothing of a name: it stands for itself.
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFile: (_file: string, _args: string[], _options: object, done: (error: Error | null, stdout: string) => void) => done(new Error('no ssh'), ''),
}))

/** A connection that says `event`, or nothing at all, and keeps its own time limit as a socket does. */
class FakeSocket extends EventEmitter {
  destroyed = false
  constructor(event: 'connect' | null) {
    super()
    if (event !== null) queueMicrotask(() => this.emit(event))
  }
  setTimeout(ms: number, done: () => void): void {
    setTimeout(done, ms)
  }
  destroy(): void {
    this.destroyed = true
  }
}

const answers = (event: 'connect' | null): void => {
  connect.mockImplementation(() => {
    const socket = new FakeSocket(event)
    sockets.push(socket)
    return socket
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  sockets.length = 0
  connect.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
})

it.each([
  ['https://example.invalid/demo.git', 'example.invalid', 443],
  ['https://user:word@example.invalid:8443/demo.git', 'example.invalid', 8443],
  ['http://[::1]/demo.git', '::1', 80],
  ['git://example.invalid/demo.git', 'example.invalid', 9418],
  ['ssh://git@example.invalid/demo.git', 'example.invalid', 22],
  ['ssh://git@[::1]:2222/demo.git', '::1', 2222],
  ['git@example.invalid:demo.git', 'example.invalid', 22],
  ['git@[::1]:demo.git', '::1', 22],
])('looks for the server of %s', async (url, host, port) => {
  answers('connect')
  expect(await reaches('/project', url)).toBe(true)
  expect(connect).toHaveBeenCalledExactlyOnceWith({ host, port })
})

it('a server that says nothing for 10 seconds is not there, and the connection is closed', async () => {
  answers(null)
  let reached: boolean | null = null
  const done = reaches('/project', 'https://example.invalid/demo.git').then((answer) => (reached = answer))
  await vi.advanceTimersByTimeAsync(9_999)
  expect(reached).toBeNull()
  await vi.advanceTimersByTimeAsync(1)
  expect(reached).toBe(false)
  await done
  expect(sockets.map(({ destroyed }) => destroyed)).toEqual([true])
})

// git's own part of these lines is translated by the language of the Machine; what is looked for is not (worfy-polish 430).
it.each([
  "fatal: unable to access 'https://example.invalid/demo.git/': The requested URL returned error: 503",
  "Fatal: Zugriff auf 'https://example.invalid/demo.git/' nicht möglich: The requested URL returned error: 502 Bad Gateway",
  'error: RPC failed; HTTP 500 curl 22 The requested URL returned error: 500\nfatal: expected flush after ref listing',
  "fatal: unable to access 'https://example.invalid/demo.git/': The requested URL returned error: 429",
  "fatal: unable to access 'https://example.invalid/demo.git/': Empty reply from server",
  "fatal: unable to access 'https://example.invalid/demo.git/': Recv failure: Connection was reset",
  "fatal: unable to access 'https://example.invalid/demo.git/': OpenSSL SSL_connect: SSL_ERROR_SYSCALL in connection to example.invalid:443",
  'error: RPC failed; curl 18 transfer closed with outstanding read data remaining',
  'error: RPC failed; curl 92 HTTP/2 stream 5 was not closed cleanly: INTERNAL_ERROR (err 2)',
  'kex_exchange_identification: read: Connection reset by peer',
  'Connection closed by 192.0.2.1 port 22\nfatal: Could not read from remote repository.',
  'Connection to example.invalid closed by remote host.',
  'ssh: connect to host example.invalid port 22: Connection timed out',
  'remote: Internal Server Error',
])('is a failure of the server: %s', (words) => {
  expect(serverFails(words)).toBe(true)
})

it.each([
  "fatal: unable to access 'https://example.invalid/demo.git/': The requested URL returned error: 403",
  "fatal: unable to access 'https://example.invalid/demo.git/': The requested URL returned error: 401",
  "remote: Repository not found.\nfatal: repository 'https://example.invalid/demo.git/' not found",
  "fatal: could not read Username for 'https://example.invalid': terminal prompts disabled",
  'git@example.invalid: Permission denied (publickey).\nfatal: Could not read from remote repository.',
  'ERROR: Repository not found.\nfatal: Could not read from remote repository.',
  'Host key verification failed.\nfatal: Could not read from remote repository.',
  "fatal: unable to access 'https://example.invalid/demo.git/': SSL certificate problem: certificate has expired",
  "fatal: couldn't find remote ref refs/heads/main",
  'error: cannot open .git/FETCH_HEAD: No space left on device',
  'returned error: 5031',
  '',
])('is none of the server, or is not known to be one: %s', (words) => {
  expect(serverFails(words)).toBe(false)
})
