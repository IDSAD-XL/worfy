// The push server (worfy-mobile ticket 09): the handler of the Worker is called as the Workers runtime calls it, with a
// stand-in for Apple in this process (push-server/test/apple.ts). Nothing here asks the real one.
import { spawn } from 'node:child_process'
import { createHash, timingSafeEqual } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { tryApns, type Steps } from '../../push-server/scripts/try-apns.mjs'
import * as tryEntry from '../../push-server/scripts/try-apns-worker'
import { BODY_BYTES_MAX } from '../../push-server/src/body'
import * as entry from '../../push-server/src/index'
import type { Env } from '../../push-server/src/index'
import { LocalApple, type Said } from '../../push-server/test/apple'
import { scriptNode } from '../script-node'

const worker = entry.default
const tryWorker = tryEntry.default
const ADDRESS = 'https://push.example.com'
const SENDER_IP = '203.0.113.77'
const KEY = 'c0ffee00'.repeat(8)
const DEVICE = '00fc13ad'.repeat(8)
const SEALED = Buffer.from('a sealed text of the computer').toString('base64')
const push = { device: DEVICE, text: SEALED, kind: 'normal', collapse: 'k3yed-hash_1' }
const START = Date.parse('2027-02-15T12:00:00Z')
const MINUTE = 60_000

let apple: LocalApple
let env: Env
let logged: MockInstance[]
/** The keys the limit was asked for. */
let counted: string[]
let overLimit: boolean

beforeEach(() => {
  // Of the Workers runtime only; the comparison itself is Node's.
  Object.assign(crypto.subtle, { timingSafeEqual: (a: Uint8Array, b: Uint8Array) => timingSafeEqual(a, b) })
  vi.useFakeTimers({ toFake: ['Date'], now: START })
  logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}))
  apple = new LocalApple()
  vi.stubGlobal('fetch', apple.fetch)
  counted = []
  overLimit = false
  env = {
    DEVICE_LIMIT: {
      limit: ({ key }) => {
        counted.push(key)
        return Promise.resolve({ success: !overLimit })
      },
    },
    SENDER_KEY_HASH: createHash('sha256').update(KEY).digest('hex'),
    APNS_KEY: apple.p8,
    APNS_KEY_ID: apple.keyId,
    APNS_TEAM_ID: apple.teamId,
    APNS_TOPIC: apple.topic,
    APNS_ENVIRONMENT: 'sandbox',
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function ask(body: string | ReadableStream<Uint8Array> | undefined, headers: Record<string, string> = {}, path = '/v1/push', method = 'POST'): Promise<Response> {
  const init: RequestInit & { duplex?: 'half' } = { method, headers: { 'cf-connecting-ip': SENDER_IP, 'x-real-ip': SENDER_IP, ...headers }, duplex: 'half' }
  if (body !== undefined) init.body = body
  return worker.fetch(new Request(`${ADDRESS}${path}`, init), env)
}
const signed = (body: unknown, headers: Record<string, string> = {}): Promise<Response> =>
  ask(body instanceof ReadableStream || typeof body === 'string' ? (body as string) : JSON.stringify(body), { authorization: `Bearer ${KEY}`, ...headers })
/** The status, the header `retry-after` and the body of an answer. */
async function told(answer: Promise<Response>): Promise<unknown[]> {
  const response = await answer
  const text = await response.text()
  return [response.status, response.headers.get('retry-after'), text === '' ? null : JSON.parse(text)]
}
/** A promise that the test settles. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => (resolve = settle))
  return { promise, resolve }
}
const logLines = (): string[] => logged.flatMap((spy) => spy.mock.calls.map((call) => call.join(' ')))

describe('a push', () => {
  it('goes to Apple with the sealed text, one line for everybody to read, and nothing else', async () => {
    expect(await told(signed(push))).toEqual([200, null, { result: 'sent' }])
    expect(apple.asked).toHaveLength(1)
    const [asked] = apple.asked
    expect(asked).toMatchObject({ origin: 'https://api.sandbox.push.apple.com', device: DEVICE, redirect: 'manual' })
    expect(asked?.headers).toEqual({
      authorization: expect.stringMatching(/^bearer /),
      'apns-collapse-id': 'k3yed-hash_1',
      'apns-priority': '10',
      'apns-push-type': 'alert',
      'apns-topic': 'com.example.app',
      'content-type': 'application/json',
    })
    expect(JSON.parse(asked?.body ?? '')).toEqual({
      aps: { alert: { body: 'worfy: something waits for you' }, sound: 'default', 'mutable-content': 1, 'interruption-level': 'active' },
      text: SEALED,
    })
    expect(logLines()).toEqual([])
  })

  it('that is urgent says so to iOS, and one without a mark to replace by carries none', async () => {
    expect(await told(signed({ device: DEVICE, text: SEALED, kind: 'urgent' }))).toEqual([200, null, { result: 'sent' }])
    expect(JSON.parse(apple.asked[0]?.body ?? '')).toMatchObject({ aps: { 'interruption-level': 'time-sensitive' } })
    expect(apple.asked[0]?.headers).not.toHaveProperty('apns-collapse-id')
  })

  it('of the largest size is still one Apple takes', async () => {
    const largest = { device: 'a'.repeat(200), text: 'A'.repeat(3072), kind: 'urgent', collapse: 'c'.repeat(64) }
    expect(JSON.stringify(largest).length).toBeLessThan(BODY_BYTES_MAX)
    expect(await told(signed(JSON.stringify(largest).padEnd(BODY_BYTES_MAX)))).toEqual([200, null, { result: 'sent' }])
  })

  it('goes to the Apple the setting names, with spaces around it or without', async () => {
    for (const name of ['production', ' production \n']) {
      env.APNS_ENVIRONMENT = name
      expect(await told(signed(push))).toEqual([200, null, { result: 'sent' }])
      expect(apple.asked.at(-1)?.origin).toBe('https://api.push.apple.com')
    }
  })

  it('is taken with the key of the sender or its hash in capital letters too', async () => {
    expect(await told(signed(push, { authorization: `Bearer ${KEY.toUpperCase()}` }))).toEqual([200, null, { result: 'sent' }])
    env.SENDER_KEY_HASH = ` ${env.SENDER_KEY_HASH?.toUpperCase() ?? ''}\n`
    expect(await told(signed(push))).toEqual([200, null, { result: 'sent' }])
  })
})

describe('the signature for Apple', () => {
  const claims = (at: number): unknown => JSON.parse(Buffer.from(apple.tokens[at]?.split('.')[1] ?? '', 'base64url').toString('utf8'))

  it('is made once and used again for 50 minutes, then made anew', async () => {
    const signs = vi.spyOn(crypto.subtle, 'sign')
    // The stand-in checks each of them as Apple does: a wrong or an old one would not be `sent`.
    for (const after of [0, 1, 49 * MINUTE + 59_000, 50 * MINUTE, 99 * MINUTE]) {
      vi.setSystemTime(START + after)
      expect(await told(signed(push))).toEqual([200, null, { result: 'sent' }])
    }
    const [first, second, third, fourth, fifth] = apple.tokens
    expect([second, third]).toEqual([first, first])
    expect(fourth).not.toBe(first)
    expect(fifth).toBe(fourth)
    expect(signs).toHaveBeenCalledTimes(2)
    expect([claims(0), claims(3)]).toEqual([
      { iss: apple.teamId, iat: START / 1000 },
      { iss: apple.teamId, iat: START / 1000 + 50 * 60 },
    ])
  })

  it('is one for pushes that come at the same moment: Apple refuses a server that makes too many', async () => {
    await Promise.all(Array.from({ length: 5 }, () => signed(push)))
    expect(apple.tokens).toHaveLength(5)
    expect(new Set(apple.tokens).size).toBe(1)
  })

  it('is made anew after the key was changed', async () => {
    await signed(push)
    apple = new LocalApple()
    vi.stubGlobal('fetch', apple.fetch)
    env.APNS_KEY = apple.p8
    expect(await told(signed(push))).toEqual([200, null, { result: 'sent' }])
  })

  it('is made anew after the Key ID or the Team ID was changed: each says whose the signature is', async () => {
    const said = (part: 0 | 1): unknown => JSON.parse(Buffer.from(apple.tokens.at(-1)?.split('.')[part] ?? '', 'base64url').toString('utf8'))
    await signed(push)
    env.APNS_KEY_ID = 'ZYX987WVUT'
    await signed(push)
    expect(said(0)).toMatchObject({ kid: 'ZYX987WVUT' })
    env.APNS_TEAM_ID = 'TUV987WXYZ'
    await signed(push)
    expect(said(1)).toMatchObject({ iss: 'TUV987WXYZ' })
  })

  it('that Apple calls expired is not used again', async () => {
    apple.instead = () => ({ status: 403, reason: 'ExpiredProviderToken' })
    expect(await told(signed(push))).toEqual([200, '60', { result: 'later' }])
    apple.instead = () => undefined
    expect(await told(signed(push))).toEqual([200, null, { result: 'sent' }])
    expect(apple.tokens).toHaveLength(2)
    expect(apple.tokens[1]).not.toBe(apple.tokens[0])
  })

  it('stays when Apple calls the one before it expired', async () => {
    const answer = deferred<Response>()
    const asked = deferred<void>()
    vi.stubGlobal('fetch', () => {
      asked.resolve()
      return answer.promise
    })
    const slow = told(signed(push))
    await asked.promise
    vi.stubGlobal('fetch', apple.fetch)
    vi.setSystemTime(START + 50 * MINUTE)
    await signed(push)
    answer.resolve(new Response('{"reason":"ExpiredProviderToken"}', { status: 403 }))
    expect(await slow).toEqual([200, '60', { result: 'later' }])
    await signed(push)
    expect(apple.tokens).toHaveLength(2)
    expect(apple.tokens[1]).toBe(apple.tokens[0])
  })

  it('takes the key as the file has it, and as one line without the first and the last', async () => {
    const oneLine = apple.p8.replace(/-----[^-]+-----/g, '').replace(/\s/g, '')
    for (const key of [apple.p8, apple.p8.replace(/\n/g, '\r\n'), oneLine, ` ${oneLine}\n`]) {
      env.APNS_KEY = key
      expect(await told(signed(push))).toEqual([200, null, { result: 'sent' }])
    }
  })
})

describe('the answer of Apple', () => {
  it.each<[string, Said, unknown[], string | undefined]>([
    ['410 Unregistered', { status: 410, body: '{"reason":"Unregistered","timestamp":1802606400000}' }, [200, null, { result: 'gone' }], undefined],
    ['410 ExpiredToken', { status: 410, reason: 'ExpiredToken' }, [200, null, { result: 'gone' }], undefined],
    ['400 BadDeviceToken', { status: 400, reason: 'BadDeviceToken' }, [200, null, { result: 'gone' }], undefined],
    ['429 TooManyRequests', { status: 429, reason: 'TooManyRequests' }, [200, '60', { result: 'later' }], 'Apple answered 429'],
    ['429 TooManyProviderTokenUpdates', { status: 429, reason: 'TooManyProviderTokenUpdates' }, [200, '1200', { result: 'later' }], 'Apple answered 429'],
    ['500 InternalServerError', { status: 500, reason: 'InternalServerError' }, [200, '900', { result: 'later' }], 'Apple answered 500'],
    ['503 without a body', { status: 503 }, [200, '900', { result: 'later' }], 'Apple answered 503'],
    ['502 of something in between', { status: 502, body: '<html>AWordOfApple</html>' }, [200, '900', { result: 'later' }], 'Apple answered 502'],
    ['504 of something in between', { status: 504 }, [200, '900', { result: 'later' }], 'Apple answered 504'],
    // These three pass by themselves: the signature is made anew, or the connection is another.
    ['403 ExpiredProviderToken', { status: 403, reason: 'ExpiredProviderToken' }, [200, '60', { result: 'later' }], 'Apple answered 403'],
    ['403 UnrelatedKeyIdInToken', { status: 403, reason: 'UnrelatedKeyIdInToken' }, [200, '60', { result: 'later' }], 'Apple answered 403'],
    ['400 IdleTimeout', { status: 400, reason: 'IdleTimeout' }, [200, '60', { result: 'later' }], 'Apple answered 400'],
    ['no answer', 'lost', [200, '60', { result: 'later' }], 'Apple did not answer'],
    ['403 InvalidProviderToken', { status: 403, reason: 'InvalidProviderToken' }, [200, null, { result: 'refused' }], 'Apple refuses the key'],
    ['403 BadEnvironmentKeyIdInToken', { status: 403, reason: 'BadEnvironmentKeyIdInToken' }, [200, null, { result: 'refused' }], 'Apple refuses the key: it belongs to the other environment'],
    ['400 TopicDisallowed', { status: 400, reason: 'TopicDisallowed' }, [200, null, { result: 'refused' }], 'Apple refuses the topic'],
    ['400 DeviceTokenNotForTopic', { status: 400, reason: 'DeviceTokenNotForTopic' }, [200, null, { result: 'refused' }], 'Apple refuses the topic'],
    ['400 with a reason nobody knows', { status: 400, reason: 'AWordOfApple' }, [200, null, { result: 'refused' }], 'Apple answered 400'],
    ['a page in place of JSON', { status: 404, body: '<html>AWordOfApple</html>' }, [200, null, { result: 'refused' }], 'Apple answered 404'],
    ['a redirect, which is not followed', { status: 302, headers: { location: 'https://example.com/' } }, [200, null, { result: 'refused' }], 'Apple answered 302'],
  ])('%s becomes one of four words', async (_name, said, answer, line) => {
    apple.instead = () => said
    expect(await told(signed(push))).toEqual(answer)
    expect(apple.asked).toHaveLength(1)
    expect(logLines()).toEqual(line === undefined ? [] : [`[push] POST /v1/push: ${line}`])
  })

  it('that takes too long is not waited for', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort())
    expect(await told(signed(push))).toEqual([200, '60', { result: 'later' }])
    expect(timeout).toHaveBeenCalledExactlyOnceWith(10_000)
  })
})

describe('a server that is not set up', () => {
  it.each([
    ['APNS_KEY', undefined],
    ['APNS_KEY', 'not a key'],
    // The form of a key, and none.
    ['APNS_KEY', 'A'.repeat(180)],
    ['APNS_KEY_ID', ''],
    ['APNS_KEY_ID', 'too-long-for-an-id'],
    ['APNS_TEAM_ID', undefined],
    ['APNS_TOPIC', 'two words'],
    ['APNS_ENVIRONMENT', undefined],
    ['APNS_ENVIRONMENT', 'toString'],
  ] as const)('refuses with %s = %j, asks nobody, and the log has the name alone', async (name, value) => {
    if (value === undefined) delete env[name]
    else env[name] = value
    expect(await told(signed(push))).toEqual([200, null, { result: 'refused' }])
    expect(apple.asked).toEqual([])
    expect(logLines()).toEqual([`[push] POST /v1/push: ${name} is missing or wrong`])
  })
})

describe('a request that is refused', () => {
  const nobody = async (answer: Promise<Response>, status: number, body: unknown = null): Promise<void> => {
    expect(await told(answer)).toEqual([status, null, body])
    expect(apple.asked).toEqual([])
  }

  it('without the key of the sender, or with a wrong one: 401 before the body is read', async () => {
    const read = vi.fn()
    for (const authorization of [undefined, '', 'Bearer', KEY, `Basic ${KEY}`, `Bearer ${KEY}0`, `Bearer ${KEY.slice(1)}`, `Bearer ${'0'.repeat(64)}`, `Bearer ${env.SENDER_KEY_HASH ?? ''}`]) {
      const body = new ReadableStream<Uint8Array>({ pull: read }, { highWaterMark: 0 })
      await nobody(ask(body, authorization === undefined ? {} : { authorization }), 401)
    }
    expect(read).not.toHaveBeenCalled()
    expect(counted).toEqual([])
    expect(logLines()).toEqual([])
  })

  it('while the server has no hash, or something that is none: 401 for everybody', async () => {
    for (const hash of [undefined, '', KEY, 'x'.repeat(64)]) {
      if (hash === undefined) delete env.SENDER_KEY_HASH
      else env.SENDER_KEY_HASH = hash
      await nobody(signed(push), 401)
      await nobody(ask(JSON.stringify(push), { authorization: 'Bearer ' }), 401)
    }
  })

  it('larger than the limit: 413, whatever Content-Length says, and the rest is not read', async () => {
    await nobody(signed('x'.repeat(BODY_BYTES_MAX + 1)), 413)
    const read = vi.fn()
    await nobody(signed(new ReadableStream({ pull: read }, { highWaterMark: 0 }), { 'content-length': String(BODY_BYTES_MAX + 1) }), 413)
    expect(read).not.toHaveBeenCalled()
    for (const length of ['10', '', 'much']) {
      let sent = 0
      const cancel = vi.fn()
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          sent += 1
          controller.enqueue(new Uint8Array(1024))
          if (sent === 100) controller.close()
        },
        cancel,
      })
      await nobody(signed(body, { 'content-length': length }), 413)
      expect(sent).toBeLessThan(10)
      expect(cancel).toHaveBeenCalledOnce()
    }
  })

  it('whose body does not arrive in 10 seconds: 408, and the rest is not waited for', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: START })
    // One sends nothing, the other a byte every 3 seconds.
    for (const drip of [false, true]) {
      const asked = deferred<void>()
      const cancel = vi.fn()
      const body = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            asked.resolve()
            return new Promise((next) => {
              if (drip) setTimeout(() => next(controller.enqueue(new Uint8Array(1))), 3000)
            })
          },
          cancel,
        },
        { highWaterMark: 0 },
      )
      let settled = false
      const answer = signed(body).finally(() => (settled = true))
      await asked.promise
      await vi.advanceTimersByTimeAsync(9999)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await nobody(answer, 408)
      expect(cancel).toHaveBeenCalledOnce()
    }
    vi.clearAllTimers()
    expect(await told(signed(push))).toEqual([200, null, { result: 'sent' }])
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each<[string, unknown, string]>([
    ['no JSON', 'my text', 'body'],
    ['no object', '7', 'body'],
    ['a field too many', { ...push, secret: 'my text' }, 'body'],
    ['no device', { ...push, device: undefined }, 'device'],
    ['a short device token', { ...push, device: 'a'.repeat(62) }, 'device'],
    ['a long device token', { ...push, device: 'a'.repeat(202) }, 'device'],
    ['half a byte in the device token', { ...push, device: 'a'.repeat(65) }, 'device'],
    ['a path in the device token', { ...push, device: `${'a'.repeat(64)}/../x` }, 'device'],
    ['no text', { ...push, text: '' }, 'text'],
    ['a text that is not base64', { ...push, text: 'my text' }, 'text'],
    ['a text in base64url', { ...push, text: '-_-_' }, 'text'],
    ['a text without the = at its end', { ...push, text: 'dGVzdA' }, 'text'],
    ['a text over 3 KB', { ...push, text: 'A'.repeat(3076) }, 'text'],
    ['another kind', { ...push, kind: 'background' }, 'kind'],
    ['an empty mark', { ...push, collapse: '' }, 'collapse'],
    ['a long mark', { ...push, collapse: 'c'.repeat(65) }, 'collapse'],
    ['words in the mark', { ...push, collapse: 'my text' }, 'collapse'],
    ['a second header in the mark', { ...push, collapse: 'a\r\napns-topic: b' }, 'collapse'],
  ])('with %s: 400 that names the field and not the value', async (_name, body, field) => {
    await nobody(signed(body), 400, { field })
    expect(counted).toEqual([])
  })

  it('with broken UTF-8: it is no JSON, and no field of it is read', async () => {
    const [before = '', after = ''] = JSON.stringify(push).split(push.collapse)
    // Read as U+FFFD, the broken byte would make the mark the field that is wrong.
    await nobody(signed(new Blob([before, new Uint8Array([0xff]), after]).stream()), 400, { field: 'body' })
  })

  it('at any other path or with another method: 404 without a body', async () => {
    for (const [method, path] of [
      ['GET', '/'],
      ['GET', '/v1/push'],
      ['PUT', '/v1/push'],
      ['POST', '/v1/push/'],
      ['POST', '/v1/health'],
      ['POST', `/3/device/${DEVICE}`],
    ] as const) {
      await nobody(ask(method === 'GET' ? undefined : JSON.stringify(push), { authorization: `Bearer ${KEY}` }, path, method), 404)
    }
  })
})

describe('the limit', () => {
  it('is counted for each device, by a hash and not by its token, and over it nobody asks Apple', async () => {
    await signed(push)
    await signed({ ...push, device: DEVICE.toUpperCase() })
    await signed({ ...push, device: 'b'.repeat(64) })
    expect(counted[1]).toBe(counted[0])
    expect(counted[2]).not.toBe(counted[0])
    expect(counted.join()).not.toContain(DEVICE)
    expect(apple.asked.map(({ device }) => device)).toEqual([DEVICE, DEVICE, 'b'.repeat(64)])

    overLimit = true
    expect(await told(signed(push))).toEqual([200, '60', { result: 'later' }])
    expect(apple.asked).toHaveLength(3)
  })
})

describe('what the server says and logs', () => {
  it('has no device token, no key, no address, no text of the sender and no word of Apple', async () => {
    const answers: Response[] = []
    const say = (reason: string, status: number): void => {
      apple.instead = () => ({ status, body: JSON.stringify({ reason, timestamp: 1802606400000 }), headers: { 'x-apple': 'AWordOfApple' } })
    }
    answers.push(await signed(push))
    for (const [reason, status] of [['Unregistered', 410], ['TooManyRequests', 429], ['InvalidProviderToken', 403], ['TopicDisallowed', 400], ['AWordOfApple', 400], ['ServiceUnavailable', 503]] as const) {
      say(reason, status)
      answers.push(await signed(push))
    }
    answers.push(await signed({ ...push, device: 'my text' }), await ask('my text'), await ask('my text', {}, '/my-text'))
    env.APNS_KEY = 'my text'
    answers.push(await signed(push))
    // An error of the runtime may quote anything.
    env.DEVICE_LIMIT = { limit: () => Promise.reject(new TypeError(`my text ${DEVICE}`)) }
    answers.push(await signed(push))
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200, 200, 200, 400, 401, 404, 200, 500])

    expect(logLines()).toContain('[push] POST /v1/push: failed, TypeError')
    const everything = [...(await Promise.all(answers.map(async (answer) => JSON.stringify([...answer.headers]) + (await answer.text())))), ...logLines()].join('\n')
    const secrets = [DEVICE, SEALED, push.collapse, KEY, env.SENDER_KEY_HASH ?? '', apple.keyId, apple.teamId, apple.topic, ...apple.tokens, ...apple.p8.split('\n').filter(Boolean), SENDER_IP, 'my text', 'my-text']
    for (const secret of secrets) expect(everything).not.toContain(secret)
    for (const word of ['Unregistered', 'TooMany', 'Provider', 'Disallowed', 'AWordOfApple', 'Unavailable', '1802606400000', 'eabeae54']) expect(everything).not.toContain(word)
  })
})

describe('the folder', () => {
  const file = (path: string): string => readFileSync(join(import.meta.dirname, '../../push-server', path), 'utf8')

  it('starts in the Workers runtime: that takes every export of an entry for a handler, so each has one alone', () => {
    expect([Object.keys(entry), Object.keys(tryEntry)]).toEqual([['default'], ['default']])
  })

  it('keeps the headers of a request, the IP among them, out of the logs of Cloudflare', () => {
    const config = file('cloudflare.config.ts')
    expect(config).toMatch(/^ *logs: \{ enabled: true, invocationLogs: false \},$/m)
    // The trial has no log at all, and neither of the two a second address.
    expect(config).toMatch(/^ *observability: \{ logs: \{ enabled: false \}, /m)
    expect(config.match(/traces: \{ enabled: false \}/g)).toHaveLength(2)
    expect(config.match(/^ *previewUrls: false,$/gm)).toHaveLength(2)
  })

  it('lets 60 pushes a minute through, and names every secret in its README', () => {
    const config = file('cloudflare.config.ts')
    expect(config).toContain('simple: { limit: 60, period: 60 }')
    const secrets = [...config.matchAll(/(\w+): bindings\.secret\(\)/g)].map(([, name]) => name ?? '')
    expect(secrets.sort()).toEqual(Object.keys(env).filter((name) => name !== 'DEVICE_LIMIT').sort())
    for (const name of secrets) expect(file('README.md')).toContain(`${name}=`)
  })

  it('deploys the server, and the trial Worker only when its mode is asked for', () => {
    const config = file('cloudflare.config.ts')
    expect(config).toContain("worker: mode === 'try-apns' ? trial : server }")
    expect(config).toMatch(/const server = defineWorker\(\{\s+name: 'worfy-push',\s+entrypoint,/)
    expect(config).toMatch(/const trial = defineWorker\(\{\s+name: 'worfy-push-try',\s+entrypoint: trialEntrypoint,/)
    const { scripts } = JSON.parse(file('package.json')) as { scripts: Record<string, string> }
    expect(scripts['deploy']).toBe('cf deploy')
  })
})

describe('the trial of HTTP/2', () => {
  const DEPLOYED = 'https://worfy-push-try.someone.workers.dev'
  let ran: string[]
  let said: string[]
  /** The trial with a Cloudflare in this process: what is deployed there is asked as the real one would be. */
  const steps = (over: Partial<Steps> = {}): Steps => ({
    cf: (...args) => {
      ran.push(args.join(' '))
      return args[0] === 'deploy' ? `Deployed\n  ${DEPLOYED}\n` : ''
    },
    fetch: async (address) => {
      expect(address).toBe(DEPLOYED)
      return tryWorker.fetch()
    },
    say: (line) => said.push(line),
    wait: () => Promise.resolve(),
    program: { on: (signal, stop) => signals.on(signal, stop), exit: (code) => exits.push(code) },
    ...over,
  })
  /** The signals this program gets, and the codes it ends with. */
  let signals: EventEmitter
  let exits: number[]
  beforeEach(() => {
    ran = []
    said = []
    signals = new EventEmitter()
    exits = []
  })

  it('asks Apple from a Worker without a key, says yes when Apple itself refuses it, and removes the Worker', async () => {
    expect(await tryApns(steps())).toBe(true)
    expect(apple.asked).toHaveLength(1)
    expect(apple.asked[0]).toMatchObject({ origin: 'https://api.sandbox.push.apple.com', device: '0'.repeat(64) })
    expect(apple.asked[0]?.headers).not.toHaveProperty('authorization')
    expect(ran).toEqual(['deploy --mode try-apns', 'workers delete worfy-push-try --force'])
    expect(said.join('\n')).toContain('Yes: Apple answered 403 MissingProviderToken')
  })

  it.each<[string, Said, string]>([
    ['the connection breaks', 'lost', 'No: the Worker got no answer from Apple (TypeError)'],
    ['somebody else answers', { status: 502, body: '<html>bad gateway</html>' }, 'No: the answer was 502 without a reason of Apple'],
  ])('says no when %s', async (_name, answer, line) => {
    apple.instead = () => answer
    expect(await tryApns(steps())).toBe(false)
    expect(said.join('\n')).toContain(line)
    expect(ran.at(-1)).toBe('workers delete worfy-push-try --force')
  })

  it('waits for a new address, and removes the Worker also when it never answers', async () => {
    let asked = 0
    const late = (from: number): Partial<Steps> => ({
      fetch: () => {
        asked += 1
        if (asked % 2 === 0) return Promise.reject(new TypeError('fetch failed'))
        return asked < from ? Promise.resolve(new Response('error code: 1042', { status: 404 })) : tryWorker.fetch()
      },
    })
    expect(await tryApns(steps(late(5)))).toBe(true)
    expect(asked).toBe(5)

    ran = []
    asked = 0
    expect(await tryApns(steps(late(Infinity)))).toBe(false)
    expect(asked).toBe(30)
    expect(said.at(-2)).toContain('the Worker did not answer')
    expect(ran.at(-1)).toBe('workers delete worfy-push-try --force')
  })

  it('that could not be removed says how to do it by hand', async () => {
    const cf: Steps['cf'] = (...args) => {
      if (args[0] !== 'deploy') throw new Error('not signed in')
      return DEPLOYED
    }
    expect(await tryApns(steps({ cf }))).toBe(true)
    expect(said.at(-1)).toMatch(/Delete it by hand: cf workers delete worfy-push-try$/)
  })

  it('removes the Worker after a deploy that failed half way, and tells of the failure', async () => {
    const cf: Steps['cf'] = (...args) => {
      ran.push(args.join(' '))
      if (args[0] === 'deploy') throw new Error('the address was not turned on')
      return ''
    }
    await expect(tryApns(steps({ cf }))).rejects.toThrow('the address was not turned on')
    expect(ran).toEqual(['deploy --mode try-apns', 'workers delete worfy-push-try --force'])
    expect(apple.asked).toEqual([])
  })

  it.each([['SIGINT', 130], ['SIGTERM', 143]] as const)('removes the Worker once and ends when %s stops it', async (signal, code) => {
    const asked = deferred<void>()
    const answer = deferred<Response>()
    const ended = tryApns(
      steps({
        fetch: () => {
          asked.resolve()
          return answer.promise
        },
      }),
    )
    await asked.promise
    signals.emit(signal)
    signals.emit(signal)
    expect(ran).toEqual(['deploy --mode try-apns', 'workers delete worfy-push-try --force'])
    expect(exits[0]).toBe(code)
    // Whatever still comes changes nothing.
    answer.resolve(await tryWorker.fetch())
    await ended
    expect(ran).toHaveLength(2)
  })

  // On Windows a signal ends another process at once, so there is nothing to see from outside.
  it.skipIf(process.platform === 'win32').each([['SIGINT', 130], ['SIGTERM', 143]] as const)('as a program of its own ends by %s with the Worker removed', async (signal, code) => {
    const script = pathToFileURL(join(import.meta.dirname, '../../push-server/scripts/try-apns.mjs')).href
    const program = `
      import { setTimeout } from 'node:timers/promises'
      import { tryApns } from ${JSON.stringify(script)}
      const say = (line) => process.stdout.write(line + '\\n')
      await tryApns({
        cf: (...args) => (say('cf ' + args.join(' ')), '${DEPLOYED}'),
        fetch: () => Promise.reject(new TypeError('fetch failed')),
        say,
        wait: (ms) => (say('waits'), setTimeout(ms)),
      })`
    const child = spawn(scriptNode(), ['--input-type=module', '-e', program], { stdio: ['ignore', 'pipe', 'inherit'] })
    let out = ''
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      if (!out.includes('waits') && (out + text).includes('waits')) child.kill(signal)
      out += text
    })
    expect(await once(child, 'close')).toEqual([code, null])
    expect(out.split('\n').filter((line) => line.startsWith('cf '))).toEqual(['cf deploy --mode try-apns', 'cf workers delete worfy-push-try --force'])
  })
})
