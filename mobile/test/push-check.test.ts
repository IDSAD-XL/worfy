// What scripts/push-check.mjs would run and send. Nothing here starts an app, asks a server or knows a real key.
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { openPush } from '../../test/sealed-push'
import { copyCommand, madeUp, payloadOf, send, senderKey, serverUrl, startCommand } from '../scripts/push-check.mjs'

const key = randomBytes(32).toString('hex')
const sender = 'ab'.repeat(32)

describe('scripts/push-check.mjs', () => {
  it('asks the app for its file by the environment alone, and starts it once more without', () => {
    const phone = { device: 'the-phone' }
    expect(startCommand(phone, 'com.example.worfy', true).args.join(' ')).toBe('devicectl device process launch --terminate-existing --environment-variables {"WORFY_PUSH_CHECK":"1"} --device the-phone com.example.worfy')
    expect(startCommand(phone, 'com.example.worfy', false).args.join(' ')).toBe('devicectl device process launch --terminate-existing --device the-phone com.example.worfy')
    expect(startCommand({ simulator: 'made-up' }, 'com.example.worfy', true)).toEqual({ args: ['simctl', 'launch', '--terminate-running-process', 'made-up', 'com.example.worfy'], env: { SIMCTL_CHILD_WORFY_PUSH_CHECK: '1' } })
    expect(startCommand({ simulator: 'made-up' }, 'com.example.worfy', false).env).toEqual({})
    // The name and the file are those the app knows.
    const swift = readFileSync(join(import.meta.dirname, '../modules/worfy-link/ios/PushDelegate.swift'), 'utf8')
    expect(swift).toContain('environment["WORFY_PUSH_CHECK"] == "1"')
    expect(swift).toContain('temporaryDirectory.appendingPathComponent("push-check.json")')
    expect(copyCommand('the-phone', 'com.example.worfy', '/tmp/one.json').join(' ')).toBe('devicectl device copy from --device the-phone --domain-type appDataContainer --domain-identifier com.example.worfy --source tmp/push-check.json --destination /tmp/one.json')
  })

  it('takes an address and a key, and names neither when it refuses one', () => {
    for (const text of ['https://push.example.com', ' https://push.example.com/\n', 'https://push.example.com/v1/push']) expect(serverUrl(text)).toBe('https://push.example.com/v1/push')
    expect(senderKey(` ${sender}\n`)).toBe(sender)
    for (const text of ['http://push.example.com', 'https://push.example.com/other', 'push.example.com', '']) expect(() => serverUrl(text)).toThrow(/^that is no address of a push server: https:\/\/worfy-push\.<name>\.workers\.dev$/)
    for (const text of ['', sender.slice(1), `${sender}0`]) expect(() => senderKey(text)).toThrow(/^that is no key of a sender: it has 64 letters and digits$/)
  })

  it('seals a line that says its number and its time; a broken one does not open', async () => {
    const open = (text: string): unknown => JSON.parse(openPush(text, Buffer.from(key, 'hex')))
    expect(open(await madeUp(key, 4, { now: new Date(2026, 11, 31, 14, 5, 6) }))).toMatchObject({ title: 'worfy push check', text: 'Push 4, sealed on this Mac at 14:05:06', waits: 4, ask: 'push-check' })
    const broken = await madeUp(key, 4, { broken: true })
    expect(broken).toHaveLength(1404)
    expect(() => open(broken)).toThrow()
  })

  it('hands a Simulator what the push server hands to Apple', () => {
    const server = readFileSync(join(import.meta.dirname, '../../push-server/src/apple.ts'), 'utf8')
    expect(server).toContain("aps: { alert: { body: OPEN_TEXT }, sound: 'default', 'mutable-content': 1, 'interruption-level': kind === 'urgent' ? 'time-sensitive' : 'active' },\n        text,")
    expect(payloadOf('c2VhbGVk')).toEqual({ aps: { alert: { body: 'worfy: something waits for you' }, sound: 'default', 'mutable-content': 1, 'interruption-level': 'active' }, text: 'c2VhbGVk' })
  })

  it('says the answer of the server and nothing of the request', async () => {
    const answers = [Response.json({ result: 'sent' }), Response.json({ result: 'later' }, { headers: { 'retry-after': '60' } }), Response.json({ field: 'device' }, { status: 400 }), new Response(null, { status: 401 })]
    const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(answers.shift() ?? Response.error()))
    const words: string[] = []
    for (let n = 0; n < 4; n++) words.push(await send('https://push.example.com/v1/push', sender, 'cd'.repeat(32), 'c2VhbGVk', fetcher))
    expect(words).toEqual(['200 sent', '200 later, again in 60 s', '400 wrong field: device', '401'])
    const [url, init] = fetcher.mock.calls[0]!
    expect(url).toBe('https://push.example.com/v1/push')
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${sender}`)
    expect(JSON.parse(String(init?.body))).toEqual({ device: 'cd'.repeat(32), text: 'c2VhbGVk', kind: 'normal' })
    expect(await send('https://push.example.com/v1/push', sender, '', '', () => Promise.reject(new Error(`no way to ${sender}`)))).toBe('no answer: is the address right?')
  })
})
