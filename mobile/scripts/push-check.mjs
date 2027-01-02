#!/usr/bin/env node
// Sends one made-up push after another to a phone that has the app, to see that it arrives and that the phone opens it:
//
//   node scripts/push-check.mjs                       the iPhone connected to this Mac, through your push server
//   node scripts/push-check.mjs --device <name or id> another one
//   --address-file <file>  --sender-file <file>       the address of the push server and the key of the sender; asked for without them
//
// Only a real phone shows it: a Simulator does not start the extension for a push of `simctl` (iOS 27.3).
//
// Neither value is taken from the command line, which Terminal remembers, and neither is printed. The device token and the key of the
// phone come out of the app, which writes them into a file only when this script starts it (PushCheck.swift); they stay in the
// memory of this script and the file is gone from the phone before the first push. The app has to be signed for development, as
// scripts/install.mjs does.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { setTimeout as wait } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { OPEN_TEXT, sealPush } from '../../src/shared/phone-push.ts'
import { connectedPhone } from './install.mjs'

const mobile = resolve(import.meta.dirname, '..')
const ON_THE_PHONE = 'tmp/push-check.json'
/** How often the script looks for that file, and the pause between two looks in ms: longer than iOS may take for the token (DeviceToken.swift). */
export const [LOOKS, EVERY] = [24, 1500]
/** How often it looks whether the file is gone: a slow phone, or Simulator, needs longer for the start alone. */
const GONE_LOOKS = 10

/** Starts the app anew; with `check` it writes its file, and without it takes the file away. */
export function startCommand({ simulator, device }, bundleId, check) {
  if (simulator !== undefined) return { args: ['simctl', 'launch', '--terminate-running-process', simulator, bundleId], env: check ? { SIMCTL_CHILD_WORFY_PUSH_CHECK: '1' } : {} }
  return { args: ['devicectl', 'device', 'process', 'launch', '--terminate-existing', ...(check ? ['--environment-variables', '{"WORFY_PUSH_CHECK":"1"}'] : []), '--device', device, bundleId], env: {} }
}

/** Copies that file from a phone. */
export const copyCommand = (device, bundleId, to) => ['devicectl', 'device', 'copy', 'from', '--device', device, '--domain-type', 'appDataContainer', '--domain-identifier', bundleId, '--source', ON_THE_PHONE, '--destination', to]

/** The address of the push server, for one push. Without https the key of the sender would go over the network in the open. */
export function serverUrl(text) {
  const url = URL.canParse(text.trim()) ? new URL(text.trim()) : null
  if (url === null || url.protocol !== 'https:' || url.search !== '' || !/^\/(?:v1\/push\/?)?$/.test(url.pathname)) throw new Error('that is no address of a push server: https://worfy-push.<name>.workers.dev')
  return `${url.origin}/v1/push`
}

export function senderKey(text) {
  if (!/^[0-9a-f]{64}$/i.test(text.trim())) throw new Error('that is no key of a sender: it has 64 letters and digits')
  return text.trim()
}

/** The sealed text of a made-up push. `broken`: one byte of it is another one, as if somebody had changed it on the way. */
export async function madeUp(key, number, { broken = false, now = new Date(), place = { computer: 'push-check', project: 'push-check', ask: 'push-check' } } = {}) {
  const text = await sealPush({ ...place, kind: 'answer', title: 'worfy push check', text: `Push ${number}, sealed on this Mac at ${now.toTimeString().slice(0, 8)}`, waits: number, at: now.getTime() }, Buffer.from(key, 'hex'))
  if (!broken) return text
  const bytes = Buffer.from(text, 'base64')
  bytes[100] ^= 1
  return bytes.toString('base64')
}

function xcrun(args, env = {}) {
  const { error, status, stdout, stderr } = spawnSync('xcrun', args, { encoding: 'utf8', env: { ...process.env, ...env } })
  if (error) throw error
  return { status, stdout, stderr }
}

const wordsOf = (error) => (error instanceof Error ? error.message : String(error))

function start(run, target, bundleId, check) {
  const { args, env } = startCommand(target, bundleId, check)
  const { status, stderr } = run(args, env)
  if (status !== 0) throw new Error(`the app did not start: ${stderr.trim()}`)
}

/** The file of the app, or null while there is none. */
function fileOf(run, { simulator, device }, bundleId, folder) {
  let file = join(folder, 'phone.json')
  rmSync(file, { force: true })
  if (simulator === undefined) run(copyCommand(device, bundleId, file))
  else file = join(run(['simctl', 'get_app_container', simulator, bundleId, 'data']).stdout.trim(), ON_THE_PHONE)
  if (!existsSync(file)) return null
  const text = readFileSync(file, 'utf8')
  if (simulator === undefined) rmSync(file)
  try {
    return JSON.parse(text)
  } catch {
    // Its own words would show what is in the file.
    throw new Error('the file of the app cannot be read')
  }
}

/** What is missing in the file of the app, and why; '' when nothing is. A Simulator never has a token. */
function missing(told, simulator) {
  if (told === null) return 'the app wrote no file, so the key and the device token are missing: is the phone unlocked, with worfy on the screen? When the app could not write it, the log of the phone says why (Console on this Mac, "push-check")'
  const parts = []
  if (told.key === undefined) parts.push(`the key is missing: ${told.error}`)
  if (told.device === undefined && !simulator) parts.push(`the device token is missing: ${told.noDevice ?? 'the app said nothing of it; keep worfy on the screen of the phone until the script goes on'}`)
  return parts.join('; ')
}

/** Starts the app without the variable, which takes its file away. '' when the file is gone, else what the person has to do. */
async function takeAway(run, target, bundleId, folder, seen, every) {
  let why = ''
  // Twice: Ctrl+C ends an xcrun that runs right then too.
  for (let tries = 0; tries < 2; tries++) {
    try {
      start(run, target, bundleId, false)
      for (let looks = 0; looks < GONE_LOOKS; looks++) {
        await wait(every)
        if (fileOf(run, target, bundleId, folder) === null) return ''
      }
      why = 'the app has started and did not remove it'
    } catch (error) {
      why = wordsOf(error)
    }
  }
  return `${seen ? 'the file with the key is still on the phone' : 'a file with the key may be on the phone'}: ${why}. Unlock the phone and open worfy there once: that removes it`
}

/**
 * The device token and the key of the phone, both in hex; a Simulator has no token. However it ends, also by Ctrl+C, nothing of them is
 * left on this Mac, and the file on the phone is removed; when that cannot be done, the error says so.
 */
export async function secretsOf(target, bundleId, { run = xcrun, signals = process, every = EVERY } = {}) {
  const stop = new AbortController()
  const end = () => stop.abort()
  const names = ['SIGINT', 'SIGTERM', 'SIGHUP']
  for (const name of names) signals.on(name, end)
  const folder = mkdtempSync(join(tmpdir(), 'worfy-push-check-'))
  const simulator = target.simulator !== undefined
  let told = null
  const problems = []
  try {
    try {
      start(run, target, bundleId, true)
      // The app writes the key at once, and what became of the token within 20 s.
      const whole = () => told !== null && (told.key ?? told.error) !== undefined && (told.device ?? told.noDevice) !== undefined
      for (let tries = 0; !whole() && tries < LOOKS; tries++) {
        await wait(every, undefined, { signal: stop.signal })
        told = fileOf(run, target, bundleId, folder) ?? told
      }
      problems.push(missing(told, simulator))
    } catch (error) {
      if (!stop.signal.aborted) problems.push(wordsOf(error))
    }
    const left = await takeAway(run, target, bundleId, folder, told !== null, every)
    if (stop.signal.aborted) problems.unshift('stopped')
    problems.push(left)
  } finally {
    rmSync(folder, { recursive: true, force: true })
    for (const name of names) signals.off(name, end)
  }
  const words = problems.filter((one) => one !== '').join('\n')
  if (words !== '') throw new Error(words)
  return { key: told.key, device: told.device ?? '' }
}

/** The answer of the push server in its own words. Nothing of the request is in it. */
export async function send(url, sender, device, text, fetcher = fetch) {
  const response = await fetcher(url, { method: 'POST', redirect: 'error', headers: { authorization: `Bearer ${sender}`, 'content-type': 'application/json', 'user-agent': 'worfy/push-check' }, body: JSON.stringify({ device, text, kind: 'normal' }), signal: AbortSignal.timeout(30_000) }).catch(() => null)
  if (response === null) return 'no answer: is the address right?'
  const said = await response.json().catch(() => null)
  const after = response.headers.get('retry-after')
  return `${response.status} ${typeof said?.result === 'string' ? said.result : ''}${typeof said?.field === 'string' ? `wrong field: ${said.field}` : ''}${after === null ? '' : `, again in ${after} s`}`.trim()
}

/** One line from the person. `hidden`: nothing of it is shown. */
export async function ask(question, { hidden = false, input = process.stdin, output = process.stdout } = {}) {
  // readline shows every letter that is typed: for a hidden answer it writes into nothing, so the question is written before it.
  if (hidden) output.write(question)
  const lines = createInterface({ input, output: hidden ? new Writable({ write: (_part, _encoding, done) => done() }) : output, terminal: input.isTTY })
  try {
    return await new Promise((done, refuse) => {
      lines.once('close', () => refuse(new Error('ended')))
      lines.question(hidden ? '' : question, done)
    })
  } finally {
    lines.removeAllListeners('close')
    lines.close()
    if (hidden) output.write('\n')
  }
}

async function main() {
  const { values } = parseArgs({ options: { device: { type: 'string' }, 'address-file': { type: 'string' }, 'sender-file': { type: 'string' } } })
  const local = join(mobile, 'local.json')
  const bundleId = existsSync(local) ? JSON.parse(readFileSync(local, 'utf8')).bundleId : undefined
  if (bundleId === undefined) throw new Error('mobile/local.json does not say which app is on the phone: mobile/README.md, "A phone of your own"')
  const target = { device: values.device ?? connectedPhone() }
  const given = async (file, question) => (file === undefined ? await ask(question, { hidden: true }) : readFileSync(file, 'utf8'))
  const url = serverUrl(await given(values['address-file'], 'The address of the push server (it is not shown): '))
  const sender = senderKey(await given(values['sender-file'], 'The key of the sender (it is not shown): '))

  process.stdout.write('The app starts twice on the phone. Keep the phone unlocked.\n')
  const { key, device } = await secretsOf(target, bundleId)
  process.stdout.write('This Mac can seal for the phone now, and nothing of its key is in a file any more.\n')
  for (let number = 1; ; number++) {
    const said = (await ask(`\nPush ${number}. Enter sends it; b and Enter one with a changed byte; q and Enter ends. `)).trim()
    if (said === 'q') return
    const text = await madeUp(key, number, { broken: said === 'b' })
    const what = said === 'b' ? `the line "${OPEN_TEXT}" and nothing else` : `"worfy push check" and "Push ${number}, sealed on this Mac at \u2026"`
    process.stdout.write(`The push server: ${await send(url, sender, device, text)}. The phone has to show ${what}.\n`)
  }
}

if (process.argv[1] === import.meta.filename) {
  try {
    await main()
  } catch (error) {
    process.stderr.write(`push-check: ${wordsOf(error)}\n`)
    process.exitCode = 1
  }
}
