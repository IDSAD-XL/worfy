// What scripts/push-check.mjs would run and send. Nothing here starts an app, asks a server or knows a real key.
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { openPush } from '../../test/sealed-push'
import { ask, copyCommand, EVERY, LOOKS, madeUp, type Run, secretsOf, send, senderKey, serverUrl, startCommand } from '../scripts/push-check.mjs'

const key = randomBytes(32).toString('hex')
const sender = 'ab'.repeat(32)

/**
 * An iPhone behind xcrun. `tells`: what the file of the app holds each time it is copied; the last one stays. `locked`: from which
 * start on the phone lets no app start, 1 for the first. `slow`: so many copies find the file after the start that takes it away.
 */
function madePhone({ tells = [{ key, device: 'cd'.repeat(32) }], locked = Infinity, slow = 0, onCopy = () => undefined }: { tells?: (object | null)[]; locked?: number; slow?: number; onCopy?: () => void } = {}) {
  const phone = { starts: [] as boolean[], file: false, folder: '' }
  const said = [...tells]
  let late = 0
  const run: Run = (args) => {
    if (args.includes('launch')) {
      const check = args.includes('--environment-variables')
      phone.starts.push(check)
      if (phone.starts.length >= locked) return { status: 1, stdout: '', stderr: 'the device is locked\n' }
      phone.file = check || slow > 0
      late = check ? Infinity : slow
    } else {
      const to = args.at(-1)!
      phone.folder = dirname(to)
      const now = said.length > 1 ? said.shift() : said[0]
      onCopy()
      if (late-- === 0) phone.file = false
      if (!phone.file || now === null || now === undefined) return { status: 1, stdout: '', stderr: 'no such file' }
      writeFileSync(to, JSON.stringify(now))
    }
    return { status: 0, stdout: '', stderr: '' }
  }
  return { phone, run }
}
const secrets = (run: Run, signals = new EventEmitter()) => secretsOf({ device: 'the-phone' }, 'com.example.worfy', { run, signals, every: 1 })

describe('the key and the device token of the phone', () => {
  it('are taken once the app has told both, and the file is gone then', async () => {
    const { phone, run } = madePhone({ tells: [null, { key }, { key }, { key, device: 'cd' }] })
    const signals = new EventEmitter()
    expect(await secrets(run, signals)).toEqual({ key, device: 'cd' })
    expect(phone).toMatchObject({ starts: [true, false], file: false })
    expect(existsSync(phone.folder)).toBe(false)
    expect(signals.eventNames()).toEqual([])
  })

  it.each<[string, (object | null)[], RegExp]>([
    ['the token, in the words of the app', [{ key, noDevice: 'iOS gave no device token within 20 seconds' }], /^the device token is missing: iOS gave no device token within 20 seconds$/],
    ['the token, when the app says nothing of it', [{ key }], /^the device token is missing: the app said nothing of it\b/],
    ['the key', [{ error: 'Unread(status: -34018)', device: 'cd' }], /^the key is missing: Unread\(status: -34018\)$/],
    ['both', [{ error: 'no key', noDevice: 'no token' }], /^the key is missing: no key; the device token is missing: no token$/],
    ['the file', [null], /^the app wrote no file, so the key and the device token are missing: .*unlocked/],
  ])('says that what is missing is %s', async (_what, tells, words) => {
    const { phone, run } = madePhone({ tells })
    const error = await secrets(run).catch((problem: unknown) => problem as Error)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(words)
    expect((error as Error).message).not.toContain(key)
    expect(phone).toMatchObject({ starts: [true, false], file: false })
    expect(existsSync(phone.folder)).toBe(false)
  })

  it.each(['SIGINT', 'SIGTERM', 'SIGHUP'])('leave nothing behind when the script is ended by %s', async (name) => {
    const signals = new EventEmitter()
    const { phone, run } = madePhone({ tells: [{ key }], onCopy: () => void signals.emit(name) })
    await expect(secrets(run, signals)).rejects.toThrow(/^stopped$/)
    expect(phone).toMatchObject({ starts: [true, false], file: false })
    expect(existsSync(phone.folder)).toBe(false)
    expect(signals.eventNames()).toEqual([])
  })

  it('are taken from a phone so slow that the file goes only some looks after the start', async () => {
    const { phone, run } = madePhone({ slow: 4 })
    expect(await secrets(run)).toEqual({ key, device: 'cd'.repeat(32) })
    expect(phone).toMatchObject({ starts: [true, false], file: false })
  })

  it('leave nothing behind when something breaks on the way', async () => {
    const { phone, run } = madePhone({
      onCopy: () => {
        if (phone.starts.length === 1) throw new Error('xcrun is gone')
      },
    })
    await expect(secrets(run)).rejects.toThrow(/^xcrun is gone$/)
    expect(phone).toMatchObject({ starts: [true, false], file: false })
    expect(existsSync(phone.folder)).toBe(false)
  })

  it('stay on a phone that was locked meanwhile, and the script says so and what helps', async () => {
    const { phone, run } = madePhone({ locked: 2 })
    await expect(secrets(run)).rejects.toThrow(/^the file with the key is still on the phone: the app did not start: the device is locked\. Unlock the phone and open worfy there once: that removes it$/)
    expect(phone.file).toBe(true)
    expect(existsSync(phone.folder)).toBe(false)
  })

  it('were never told by an app that did not start: the script says why, and that a file may be there', async () => {
    const { phone, run } = madePhone({ locked: 1 })
    await expect(secrets(run)).rejects.toThrow(/^the app did not start: the device is locked\n.*may be on the phone.*open worfy there once/s)
    expect(phone.starts[0]).toBe(true)
  })
})

describe('scripts/push-check.mjs', () => {
  it('asks the app for its file by the environment alone, and starts it once more without', () => {
    const phone = { device: 'the-phone' }
    expect(startCommand(phone, 'com.example.worfy', true).args.join(' ')).toBe('devicectl device process launch --terminate-existing --environment-variables {"WORFY_PUSH_CHECK":"1"} --device the-phone com.example.worfy')
    expect(startCommand(phone, 'com.example.worfy', false).args.join(' ')).toBe('devicectl device process launch --terminate-existing --device the-phone com.example.worfy')
    expect(startCommand({ simulator: 'made-up' }, 'com.example.worfy', true)).toEqual({ args: ['simctl', 'launch', '--terminate-running-process', 'made-up', 'com.example.worfy'], env: { SIMCTL_CHILD_WORFY_PUSH_CHECK: '1' } })
    expect(startCommand({ simulator: 'made-up' }, 'com.example.worfy', false).env).toEqual({})
    // The name and the file are those the app knows.
    const swift = readFileSync(join(import.meta.dirname, '../modules/worfy-link/ios/PushCheck.swift'), 'utf8')
    expect(swift).toContain('environment["WORFY_PUSH_CHECK"] == "1"')
    expect(swift).toContain('folder: URL = FileManager.default.temporaryDirectory')
    expect(swift).toContain('folder.appendingPathComponent("push-check.json")')
    // The script waits longer than the app does for iOS.
    expect(readFileSync(join(import.meta.dirname, '../modules/worfy-link/ios/DeviceToken.swift'), 'utf8')).toContain('limit = Duration.seconds(20)')
    expect(LOOKS * EVERY).toBeGreaterThan(30_000)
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

  it('shows the question also when it hides the answer', async () => {
    for (const hidden of [true, false]) {
      // As Terminal: the letters come one by one, and only the script shows them.
      const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => undefined })
      const output = new PassThrough({ encoding: 'utf8' })
      const answer = ask('The key of the sender: ', { hidden, input, output })
      const shown = (): string => (output.read() as string | null) ?? ''
      expect(shown()).toContain('The key of the sender: ')
      for (const letter of 'a-secret') input.write(letter)
      await vi.waitFor(() => expect(input.readableLength).toBe(0))
      input.write('\r')
      expect(await answer).toBe('a-secret')
      expect(shown().includes('secret')).toBe(!hidden)
    }
  })

  it('ends when the person ends the question', async () => {
    const input = new PassThrough()
    const answer = ask('The key of the sender: ', { hidden: true, input, output: new PassThrough() })
    input.end()
    await expect(answer).rejects.toThrow('ended')
  })

  it('says the answer of the server and nothing of the request', async () => {
    const answers = [Response.json({ result: 'sent' }), Response.json({ result: 'later' }, { headers: { 'retry-after': '60' } }), Response.json({ field: 'device' }, { status: 400 }), new Response(null, { status: 401 })]
    const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(answers.shift() ?? Response.error()))
    const words: string[] = []
    for (let n = 0; n < 4; n++) words.push(await send('https://push.example.com/v1/push', sender, 'cd'.repeat(32), 'c2VhbGVk', fetcher))
    expect(words).toEqual(['200 sent', '200 later, again in 60 s', '400 wrong field: device', '401'])
    const [url, init] = fetcher.mock.calls[0]!
    expect(url).toBe('https://push.example.com/v1/push')
    // Another address would get the key of the sender.
    expect(init?.redirect).toBe('error')
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${sender}`)
    expect(JSON.parse(String(init?.body))).toEqual({ device: 'cd'.repeat(32), text: 'c2VhbGVk', kind: 'normal' })
    expect(await send('https://push.example.com/v1/push', sender, '', '', () => Promise.reject(new Error(`no way to ${sender}`)))).toBe('no answer: is the address right?')
  })
})
