// A stand-in for the push service of Apple (APNs), in this process: a `fetch` for the Worker that knows the two addresses of Apple and no
// other one. It checks what Apple's documentation says Apple checks, the signature too, and answers as a test says otherwise.
import { generateKeyPairSync, verify, type KeyObject } from 'node:crypto'

export interface Asked {
  origin: string
  /** The device token at the end of the path. */
  device: string
  headers: Record<string, string>
  redirect: string
  body: string
}
/** An answer of Apple, or `lost`: the connection broke. */
export type Said = { status: number; reason?: string; headers?: Record<string, string>; body?: string } | 'lost'

const ORIGINS = ['https://api.sandbox.push.apple.com', 'https://api.push.apple.com']
const HOUR = 60 * 60
const read = (part: string): Record<string, unknown> => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>

export class LocalApple {
  readonly keyId = 'ABC123DEFG'
  readonly teamId = 'DEF123GHIJ'
  readonly topic = 'com.example.app'
  /** The file `.p8` of the key, as Apple gives it: PKCS #8 in PEM. */
  readonly p8: string
  private readonly publicKey: KeyObject
  asked: Asked[] = []
  /** What it answers in place of its own answer. */
  instead: (asked: Asked) => Said | undefined = () => undefined

  constructor() {
    const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    this.p8 = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
    this.publicKey = pair.publicKey
  }

  /** The provider tokens it was given. */
  get tokens(): string[] {
    return this.asked.map(({ headers }) => (headers['authorization'] ?? '').replace(/^bearer /, ''))
  }

  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    // A real Request: it refuses a header a real connection could not carry.
    const request = new Request(input, init)
    const { origin, pathname } = new URL(request.url)
    if (!ORIGINS.includes(origin)) throw new Error(`the Worker asked ${origin}`)
    request.signal.throwIfAborted()
    const asked = { origin, device: pathname.replace('/3/device/', ''), headers: Object.fromEntries(request.headers), redirect: request.redirect, body: await request.text() }
    this.asked.push(asked)
    const said = this.instead(asked) ?? this.answer(request.method, pathname, asked)
    if (said === 'lost') throw new TypeError('Network connection lost.')
    const { status, reason, headers = {}, body = reason === undefined ? null : JSON.stringify({ reason }) } = said
    return new Response(body, { status, headers: { 'apns-id': 'eabeae54-14a8-11e5-b60b-1697f925ec7b', ...headers } })
  }

  private answer(method: string, path: string, { headers, body }: Asked): Said {
    if (method !== 'POST') return { status: 405, reason: 'MethodNotAllowed' }
    if (!/^\/3\/device\/[0-9a-f]+$/.test(path)) return { status: 404, reason: 'BadPath' }
    const provider = this.refusalOf(headers['authorization'])
    if (provider) return { status: 403, reason: provider }
    if (headers['apns-topic'] !== this.topic) return { status: 400, reason: 'TopicDisallowed' }
    if (headers['apns-push-type'] !== 'alert') return { status: 400, reason: 'InvalidPushType' }
    if (!['1', '5', '10'].includes(headers['apns-priority'] ?? '10')) return { status: 400, reason: 'BadPriority' }
    if (Buffer.byteLength(headers['apns-collapse-id'] ?? '') > 64) return { status: 400, reason: 'BadCollapseId' }
    if (Buffer.byteLength(body) > 4096) return { status: 413, reason: 'PayloadTooLarge' }
    return { status: 200 }
  }

  /** What is wrong with a provider token, in Apple's words. */
  private refusalOf(authorization: string | undefined): string | undefined {
    const [head, claims, signature] = (/^bearer (\S+)$/.exec(authorization ?? '')?.[1] ?? '').split('.')
    if (!head) return 'MissingProviderToken'
    if (!claims || !signature) return 'InvalidProviderToken'
    const { alg, kid } = read(head)
    const { iss, iat } = read(claims)
    // The form JSON Web Signature asks for: the two numbers one after the other, not the DER of a certificate.
    const right = verify('sha256', Buffer.from(`${head}.${claims}`), { key: this.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))
    if (!right || alg !== 'ES256' || kid !== this.keyId || iss !== this.teamId || !Number.isInteger(iat)) return 'InvalidProviderToken'
    return Math.abs(Date.now() / 1000 - Number(iat)) > HOUR ? 'ExpiredProviderToken' : undefined
  }
}
