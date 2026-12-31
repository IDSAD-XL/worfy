#!/usr/bin/env node
// Sends one made-up push after another to a phone that has the app, to see that it arrives and that the phone opens it:
//
//   node scripts/push-check.mjs                       the iPhone connected to this Mac, through your push server
//   node scripts/push-check.mjs --device <name or id> another one
//   node scripts/push-check.mjs --simulator <name>    a Simulator, without a server and without Apple
//   --address-file <file>  --sender-file <file>       the address of the push server and the key of the sender; asked for without them
//
// Neither value is taken from the command line, which Terminal remembers, and neither is printed. The device token and the key of the
// phone come out of the app, which writes them into a file only when this script starts it (PushDelegate.swift, PushCheck); they stay in the
// memory of this script and the file is gone from the phone before the first push. The app has to be signed for development, as
// scripts/install.mjs does.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

/** What the push server makes of it (push-server/src/apple.ts), for a Simulator, which takes it from a file. */
export const payloadOf = (text) => ({ aps: { alert: { body: OPEN_TEXT }, sound: 'default', 'mutable-content': 1, 'interruption-level': 'active' }, text })

function xcrun(args, env = {}) {
  const { error, status, stdout, stderr } = spawnSync('xcrun', args, { encoding: 'utf8', env: { ...process.env, ...env } })
  if (error) throw error
  return { status, stdout, stderr }
}

function start(target, bundleId, check) {
  const { args, env } = startCommand(target, bundleId, check)
  const { status, stderr } = xcrun(args, env)
  if (status !== 0) throw new Error(`the app did not start: ${stderr.trim()}`)
}

/** The file of the app, or null while there is none. */
function fileOf({ simulator, device }, bundleId, folder) {
  let file = join(folder, 'phone.json')
  rmSync(file, { force: true })
  if (simulator === undefined) xcrun(copyCommand(device, bundleId, file))
  else file = join(xcrun(['simctl', 'get_app_container', simulator, bundleId, 'data']).stdout.trim(), ON_THE_PHONE)
  if (!existsSync(file)) return null
  const text = readFileSync(file, 'utf8')
  if (simulator === undefined) rmSync(file)
  return JSON.parse(text)
}

/** The device token and the key of the phone, both in hex; a Simulator has no token. Leaves nothing of them on the phone or on this Mac. */
export async function secretsOf(target, bundleId) {
  const folder = mkdtempSync(join(tmpdir(), 'worfy-push-check-'))
  try {
    start(target, bundleId, true)
    let told = null
    for (let tries = 0; told === null && tries < 20; tries++) {
      await wait(1500)
      told = fileOf(target, bundleId, folder)
    }
    start(target, bundleId, false)
    await wait(1500)
    if (fileOf(target, bundleId, folder) !== null) throw new Error('the file with the key is still on the phone: open worfy there once')
    if (told === null) throw new Error('the app gave no key and no device token: is the phone unlocked, and does it reach the internet?')
    if (told.error !== undefined) throw new Error(told.error)
    if (told.device === undefined && target.simulator === undefined) throw new Error(`iOS gave no device token: ${told.noDevice}`)
    return { key: told.key, device: told.device ?? '' }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** Hands `text` to a Simulator as if Apple had sent it. */
export function pushToSimulator(simulator, bundleId, text) {
  const folder = mkdtempSync(join(tmpdir(), 'worfy-push-check-'))
  try {
    writeFileSync(join(folder, 'push.json'), JSON.stringify(payloadOf(text)))
    const { status, stderr } = xcrun(['simctl', 'push', simulator, bundleId, join(folder, 'push.json')])
    if (status !== 0) throw new Error(`the Simulator did not take the push: ${stderr.trim()}`)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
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
async function ask(question, hidden = false) {
  let quiet = false
  const output = new Writable({ write: (part, _, done) => (quiet ? done() : void process.stdout.write(part, done)) })
  const lines = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY })
  try {
    return await new Promise((done, refuse) => {
      lines.once('close', () => refuse(new Error('ended')))
      lines.question(question, done)
      quiet = hidden
    })
  } finally {
    lines.removeAllListeners('close')
    lines.close()
    if (hidden) process.stdout.write('\n')
  }
}

async function main() {
  const { values } = parseArgs({ options: { device: { type: 'string' }, simulator: { type: 'string' }, 'address-file': { type: 'string' }, 'sender-file': { type: 'string' } } })
  const local = join(mobile, 'local.json')
  const bundleId = (existsSync(local) ? JSON.parse(readFileSync(local, 'utf8')).bundleId : undefined) ?? 'com.example.worfy'
  const target = values.simulator === undefined ? { device: values.device ?? connectedPhone() } : { simulator: values.simulator }
  const given = async (file, question) => (file === undefined ? await ask(question, true) : readFileSync(file, 'utf8'))
  const url = target.simulator === undefined ? serverUrl(await given(values['address-file'], 'The address of the push server (it is not shown): ')) : ''
  const sender = target.simulator === undefined ? senderKey(await given(values['sender-file'], 'The key of the sender (it is not shown): ')) : ''

  process.stdout.write('The app starts twice on the phone. Keep the phone unlocked.\n')
  const { key, device } = await secretsOf(target, bundleId)
  process.stdout.write('This Mac can seal for the phone now, and nothing of its key is in a file any more.\n')
  for (let number = 1; ; number++) {
    const said = (await ask(`\nPush ${number}. Enter sends it; b and Enter one with a changed byte; q and Enter ends. `)).trim()
    if (said === 'q') return
    const text = await madeUp(key, number, { broken: said === 'b' })
    if (target.simulator !== undefined) pushToSimulator(target.simulator, bundleId, text)
    const what = said === 'b' ? `the line "${OPEN_TEXT}" and nothing else` : `"worfy push check" and "Push ${number}, sealed on this Mac at \u2026"`
    process.stdout.write(`${target.simulator === undefined ? `The push server: ${await send(url, sender, device, text)}. ` : ''}The phone has to show ${what}.\n`)
  }
}

if (process.argv[1] === import.meta.filename) {
  try {
    await main()
  } catch (error) {
    process.stderr.write(`push-check: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}
