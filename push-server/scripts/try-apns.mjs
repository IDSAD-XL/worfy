// Does `fetch` of a Worker speak HTTP/2 to Apple? Apple takes nothing else, and the documentation of Cloudflare does not say.
// On 2026-12-30 it did.
//
//   npm run try-apns          (in push-server/, after `cf auth login`; needs no account at Apple)
//
// It deploys a small Worker (./try-apns-worker.ts), which asks Apple's sandbox once without a key. The refusal of Apple itself, 403
// MissingProviderToken, is the good end: the request has arrived. Then it deletes the Worker, also after a deploy that failed and
// after Ctrl+C; if it cannot, it prints the command that does. Exit code: 0 yes, 1 no, 130 and 143 stopped by SIGINT and SIGTERM.
//
// The question has to be asked at Cloudflare: `cf dev` runs a Worker on this computer, where another program makes the connection.
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import process from 'node:process'
import { setTimeout } from 'node:timers/promises'

const NAME = 'worfy-push-try'
/** A new address may take a few minutes. */
const TRIES = 30
const PAUSE_MS = 10_000

/** This program. It ends only when its last line is out: Windows writes to a terminal later than it says. */
const THIS_PROGRAM = {
  on: (signal, stop) => process.on(signal, stop),
  exit: (code) => process.stdout.write('', () => process.exit(code)),
}

/** @param {import('./try-apns.mjs').Steps} steps */
export async function tryApns({ cf, fetch, say, wait, program = THIS_PROGRAM }) {
  let removed = false
  const remove = () => {
    if (removed) return
    removed = true
    try {
      cf('workers', 'delete', NAME, '--force')
      say(`3. ${NAME} is deleted.`)
    } catch {
      say(`3. ${NAME} may still be there. Delete it by hand: cf workers delete ${NAME}`)
    }
  }
  // While `cf` runs, a signal waits for its end: this program stands still until then.
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    program.on(signal, () => {
      remove()
      program.exit(code)
    })
  }

  say(`1. Deploying ${NAME} to your account at Cloudflare.`)
  try {
    // The mode chooses the small Worker in cloudflare.config.ts. A deploy that fails may have left it: `cf` uploads first and turns the address on afterwards.
    const address = new RegExp(`https://${NAME}\\.[\\w-]+\\.workers\\.dev`).exec(cf('deploy', '--mode', 'try-apns'))?.[0]
    if (address === undefined) {
      say('No answer yet: cf deploy printed no address.')
      return false
    }
    say('2. Asking Apple through it. A new address may take a few minutes.')
    const answer = await firstAnswer(address, { fetch, wait })
    if (answer === undefined) {
      say(`No answer yet: the Worker did not answer at ${address}. Try again.`)
      return false
    }
    const { status, reason, error } = answer
    if (status === 403 && reason === 'MissingProviderToken') {
      say('Yes: Apple answered 403 MissingProviderToken. The request has arrived, so a Worker can send a push.')
      return true
    }
    if (error !== undefined) say(`No: the Worker got no answer from Apple (${error}). If it stays so, the computer has to send the push itself.`)
    else say(`No: the answer was ${status} ${reason ?? 'without a reason of Apple'}, not 403 MissingProviderToken.`)
    return false
  } finally {
    remove()
  }
}

/** The first answer that is the Worker's own: until its address is known, Cloudflare answers with pages of its own. */
async function firstAnswer(address, { fetch, wait }) {
  for (let count = 0; count < TRIES; count += 1) {
    if (count > 0) await wait(PAUSE_MS)
    const response = await fetch(address).catch(() => undefined)
    const answer = response?.ok ? await response.json().catch(() => undefined) : undefined
    if (answer !== undefined) return answer
  }
  return undefined
}

/** Runs the `cf` of this folder and returns all it printed: it writes the address to stdout or to stderr, by where it runs. */
function runCf(...args) {
  const root = join(import.meta.dirname, '..')
  const { status, stdout, stderr, error } = spawnSync(process.execPath, [join(root, 'node_modules', 'cf', 'bin', 'cf'), ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (error) throw error
  const printed = `${stdout}\n${stderr}`
  if (status !== 0) throw new Error(`cf ${args.join(' ')} ended with ${status}\n${printed.trim()}`)
  return printed
}

if (import.meta.main) {
  try {
    const yes = await tryApns({
      cf: runCf,
      fetch: (address) => globalThis.fetch(address, { headers: { 'user-agent': 'worfy/try-apns' } }),
      say: (line) => process.stdout.write(`${line}\n`),
      wait: (ms) => setTimeout(ms),
    })
    process.exitCode = yes ? 0 : 1
  } catch (error) {
    process.stderr.write(`Not tried: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}
