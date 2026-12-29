// Sends one invented error to the running server, to see an issue come out at the other end (README.md, "A test error"):
//
//   npm run test-error -- https://worfy-insights.<name>.workers.dev
//
// It registers as a new installation, so nothing of a real one is touched. The owner makes it known by hand in between:
// a server that could be told so by a request would have no quarantine.
import process from 'node:process'
import { createInterface } from 'node:readline/promises'

const HEADERS = { 'content-type': 'application/json', 'user-agent': 'worfy/test-error' }

export interface Steps {
  fetch: (address: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<Response>
  say: (line: string) => void
  /** Waits until the owner has made the installation known. */
  ready: () => Promise<unknown>
  now: Date
}

export async function sendTestError(address: string, { fetch, say, ready, now }: Steps): Promise<void> {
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
  await post(
    '/v1/report',
    {
      v: 1,
      id: crypto.randomUUID(),
      install: id,
      day: time.slice(0, 10),
      app: { build: 1, version: '0.0.1', platform: 'darwin', osMajor: 26, arch: 'arm64', vendors: [] },
      errors: [
        {
          // A new one each time: an error that has an issue gets no second one.
          fingerprint: crypto.randomUUID().replaceAll('-', '').slice(0, 16),
          rules: 1,
          kind: 'exception',
          label: 'main-uncaught',
          template: 'a test error sent by hand',
          functions: ['testError'],
          count: 1,
          firstBuild: 1,
          lastBuild: 1,
          examples: [`[main-uncaught] a test error sent by hand at ${time}`],
        },
      ],
      unlabelled: 0,
      usage: {},
      code: { added: { code: 0, tests: 0, docs: 0 }, deleted: { code: 0, tests: 0, docs: 0 }, branches: 0, tickets: 0 },
    },
    { authorization: `Bearer ${token}` },
  )
  say('The server took the error. In 10 to 20 minutes the private repository has the issue "[main-uncaught] a test error sent by hand".')
  say('Afterwards take the test out of all numbers, in the same Console:')
  say(`   UPDATE installs SET known = 0 WHERE id = '${id}'`)
}

if (import.meta.main) {
  const [address = ''] = process.argv.slice(2)
  if (!/^https?:\/\//.test(address)) {
    process.stderr.write('Give the address of the server: npm run test-error -- https://worfy-insights.<name>.workers.dev\n')
    process.exit(2)
  }
  const lines = createInterface({ input: process.stdin })
  try {
    await sendTestError(address, { fetch, say: (line) => process.stdout.write(`${line}\n`), ready: () => lines.question(''), now: new Date() })
  } catch (error) {
    process.stderr.write(`Not sent: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  } finally {
    lines.close()
  }
}
