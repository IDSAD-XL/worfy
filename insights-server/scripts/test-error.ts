// Sends one invented error to the running server, to see an issue come out at the other end (README.md, "A test error"):
//
//   npm run test-error -- https://worfy-insights.<name>.workers.dev
//
// It registers as a new installation, so nothing of a real one is touched. The owner makes it known by hand in between:
// a server that could be told so by a request would have no quarantine.
import { execFileSync } from 'node:child_process'
import process from 'node:process'
import { createInterface } from 'node:readline/promises'

const HEADERS = { 'content-type': 'application/json', 'user-agent': 'worfy/test-error' }

export interface Steps {
  fetch: (address: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<Response>
  say: (line: string) => void
  /** Waits until the owner has made the installation known. */
  ready: () => Promise<unknown>
  now: Date
  /** A commit of worfy that is at GitHub: a model gets the source at it. Without one the cause is `not found` and no model is asked. */
  commit?: () => string | undefined
}

export async function sendTestError(address: string, { fetch, say, ready, now, commit }: Steps): Promise<void> {
  const post = async (path: string, body: unknown, headers = {}): Promise<unknown> => {
    const answer = await fetch(new URL(path, address).href, { method: 'POST', headers: { ...HEADERS, ...headers }, body: JSON.stringify(body) })
    if (!answer.ok) throw new Error(`the server answered ${answer.status} to ${path}`)
    return answer.json()
  }
  const { id, token } = (await post('/v1/register', { v: 1, platform: 'darwin' })) as { id: string; token: string }
  say('1. In the dashboard open D1, worfy-insights, Console. Paste this line and press Execute:')
  say(`   UPDATE installs SET known = 1 WHERE id = '${id}'`)
  say('2. Only after that, come back here and press Enter.')
  await ready()

  const time = now.toISOString()
  const at = commit?.()
  await post(
    '/v1/report',
    {
      v: 1,
      id: crypto.randomUUID(),
      install: id,
      day: time.slice(0, 10),
      app: { build: 1, version: at === undefined ? '0.0.1' : `0.0.1+${at}`, platform: 'darwin', osMajor: 26, arch: 'arm64', vendors: [] },
      errors: [
        {
          // A new one each time: an error that has an issue gets no second one.
          fingerprint: crypto.randomUUID().replaceAll('-', '').slice(0, 16),
          rules: 1,
          kind: 'exception',
          label: 'main-uncaught',
          template: 'a test error sent by hand',
          // A function of worfy, so that there is a file to show to a model. It has no fault: the right answer is that no cause was found.
          functions: ['fingerprintOf'],
          count: 1,
          firstBuild: 1,
          lastBuild: 1,
          examples: [`[main-uncaught] a test error sent by hand at ${time}`],
          context: ['[insights] the next line was sent by hand', '[main-uncaught] a test error sent by hand'],
        },
      ],
      unlabelled: 0,
      usage: {},
      code: { added: { code: 0, tests: 0, docs: 0 }, deleted: { code: 0, tests: 0, docs: 0 }, branches: 0, tickets: 0 },
    },
    { authorization: `Bearer ${token}` },
  )
  say('The server took the error. In 10 to 20 minutes the private repository has the issue "[main-uncaught] a test error sent by hand".')
  say('With the search for causes switched on it has HYPOTHESIS as well, and the call in Console Anthropic costs a few cents.')
  say('Afterwards take the test out of all numbers, in the same Console:')
  say(`   UPDATE installs SET known = 0 WHERE id = '${id}'`)
}

/** The last commit this clone and GitHub both have. */
function sharedCommit(): string | undefined {
  try {
    return execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { cwd: import.meta.dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return undefined
  }
}

if (import.meta.main) {
  const [address = ''] = process.argv.slice(2)
  if (!/^https?:\/\//.test(address)) {
    process.stderr.write('Give the address of the server: npm run test-error -- https://worfy-insights.<name>.workers.dev\n')
    process.exit(2)
  }
  const lines = createInterface({ input: process.stdin })
  try {
    await sendTestError(address, { fetch, say: (line) => process.stdout.write(`${line}\n`), ready: () => lines.question(''), now: new Date(), commit: sharedCommit })
  } catch (error) {
    process.stderr.write(`Not sent: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  } finally {
    lines.close()
  }
}
