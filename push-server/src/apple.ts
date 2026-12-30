// The request to Apple (APNs) and what its answer means. By Apple's documentation as read on 2026-12-30: "Sending notification requests to
// APNs", "Establishing a token-based connection to APNs" and "Handling notification responses from APNs".
//
// `why` of an outcome is for the log: words of this file or the name of a setting, never a text of Apple, a token or a value.

export interface AppleEnv {
  /** Secrets of the Worker (README.md); undefined until the owner has set them. The key is the text of the file `.p8`, or its one long line without the first and the last. */
  APNS_KEY?: string
  APNS_KEY_ID?: string
  APNS_TEAM_ID?: string
  /** The bundle id of the app. */
  APNS_TOPIC?: string
  /** `sandbox` or `production`. A secret too, because it changes together with the key: Apple gives a key for one of the two. */
  APNS_ENVIRONMENT?: string
}

export interface Push {
  /** The device token, in hex. */
  device: string
  /** What the computer has sealed for the phone, in base64. */
  text: string
  kind: 'normal' | 'urgent'
  /** A push with the same mark takes the place of the one before it. */
  collapse?: string | undefined
}

/**
 * What the sender hears:
 * - `sent`: Apple has taken it. Whether it arrives is not known.
 * - `gone`: this device token is of no use any more.
 * - `later`: again after so many seconds. Without an answer of Apple the push may have gone out.
 * - `refused`: something is wrong here, with the key or the topic. The same push again would end the same.
 */
export type Outcome = { result: 'sent' | 'gone' } | { result: 'later'; after: number; why: string } | { result: 'refused'; why: string }

const HOSTS = new Map([
  ['sandbox', 'https://api.sandbox.push.apple.com'],
  ['production', 'https://api.push.apple.com'],
])
const TIMEOUT_MS = 10_000
const MINUTE = 60
/** Apple takes a signature for an hour, and wants a new one at most every 20 minutes. */
const SIGNATURE_MS = 50 * MINUTE * 1000

/** All that Apple and a locked phone without the app can read. */
const OPEN_TEXT = 'worfy: something waits for you'

type Settings = Record<'key' | 'keyId' | 'teamId' | 'topic' | 'host', string>

/** The settings, or the name of the first that is missing or has a wrong form. */
function settingsOf(env: AppleEnv): Settings | { wrong: keyof AppleEnv } {
  const key = (env.APNS_KEY ?? '').replace(/-----[A-Z ]+-----/g, '').replace(/\s/g, '')
  const keyId = env.APNS_KEY_ID?.trim() ?? ''
  const teamId = env.APNS_TEAM_ID?.trim() ?? ''
  const topic = env.APNS_TOPIC?.trim() ?? ''
  const host = HOSTS.get(env.APNS_ENVIRONMENT?.trim() ?? '')
  if (!/^[\w+/]{100,}={0,2}$/.test(key)) return { wrong: 'APNS_KEY' }
  if (!/^[A-Z0-9]{10}$/.test(keyId)) return { wrong: 'APNS_KEY_ID' }
  if (!/^[A-Z0-9]{10}$/.test(teamId)) return { wrong: 'APNS_TEAM_ID' }
  if (!/^[\w.-]+$/.test(topic)) return { wrong: 'APNS_TOPIC' }
  if (host === undefined) return { wrong: 'APNS_ENVIRONMENT' }
  return { key, keyId, teamId, topic, host }
}

const base64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** A JSON Web Token by ES256. Web Crypto gives the signature in the form JWT asks for. */
async function sign({ key, keyId, teamId }: Settings, now: number): Promise<string> {
  const bytes = new TextEncoder()
  const part = (value: object): string => base64url(bytes.encode(JSON.stringify(value)))
  const text = `${part({ alg: 'ES256', kid: keyId })}.${part({ iss: teamId, iat: Math.floor(now / 1000) })}`
  const pkcs8 = Uint8Array.from(atob(key), (char) => char.charCodeAt(0))
  const signer = await crypto.subtle.importKey('pkcs8', pkcs8, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer, bytes.encode(text))
  return `${text}.${base64url(new Uint8Array(signature))}`
}

/** The signature in use. It lives in the memory of this Worker and nowhere else; Cloudflare may run several, each with its own. */
let current: { token: string; of: string; at: number } | undefined

async function signatureFor(settings: Settings, now: number): Promise<string> {
  const of = [settings.keyId, settings.teamId, settings.key].join(' ')
  const inUse = (): string | undefined => (current?.of === of && now - current.at < SIGNATURE_MS ? current.token : undefined)
  const known = inUse()
  if (known !== undefined) return known
  const token = await sign(settings, now)
  // Another request may have been quicker. Its text is shared and not its promise: a promise belongs to the request that made it.
  const quicker = inUse()
  if (quicker !== undefined) return quicker
  current = { token, of, at: now }
  return token
}

const EXPIRED = 'ExpiredProviderToken'
/** Refusals that pass by themselves: the next push has a new signature, or goes over another connection. */
const PASSING = [EXPIRED, 'UnrelatedKeyIdInToken', 'IdleTimeout']

function outcomeOf(status: number, reason: string): Outcome {
  const why = `Apple answered ${status}`
  if (status === 200) return { result: 'sent' }
  // BadDeviceToken is also what a token of the other environment gets: then APNS_ENVIRONMENT is wrong (README.md).
  if (status === 410 || reason === 'BadDeviceToken') return { result: 'gone' }
  // The times are those of Apple's documentation, but for the minute, which it leaves open.
  if (status === 429) return { result: 'later', after: (reason === 'TooManyProviderTokenUpdates' ? 20 : 1) * MINUTE, why }
  if (status >= 500) return { result: 'later', after: 15 * MINUTE, why }
  if (PASSING.includes(reason)) return { result: 'later', after: MINUTE, why }
  if (reason === 'BadEnvironmentKeyIdInToken') return { result: 'refused', why: 'Apple refuses the key: it belongs to the other environment' }
  if (status === 403) return { result: 'refused', why: 'Apple refuses the key' }
  if (/Topic/.test(reason)) return { result: 'refused', why: 'Apple refuses the topic' }
  return { result: 'refused', why }
}

export async function sendToApple(env: AppleEnv, { device, text, kind, collapse }: Push, now: number): Promise<Outcome> {
  const settings = settingsOf(env)
  if ('wrong' in settings) return { result: 'refused', why: `${settings.wrong} is missing or wrong` }
  let signature: string
  try {
    signature = await signatureFor(settings, now)
  } catch {
    // It has the form of a key and is none. The error may quote it.
    return { result: 'refused', why: 'APNS_KEY is missing or wrong' }
  }
  try {
    const response = await fetch(`${settings.host}/3/device/${device}`, {
      method: 'POST',
      headers: {
        authorization: `bearer ${signature}`,
        'content-type': 'application/json',
        'apns-topic': settings.topic,
        'apns-push-type': 'alert',
        // At once for both kinds: an agent stands still until the person answers. With 5 the phone may wait to save power.
        'apns-priority': '10',
        ...(collapse !== undefined && { 'apns-collapse-id': collapse }),
      },
      body: JSON.stringify({
        // `mutable-content` lets the app open the sealed text before iOS shows anything.
        aps: { alert: { body: OPEN_TEXT }, sound: 'default', 'mutable-content': 1, 'interruption-level': kind === 'urgent' ? 'time-sensitive' : 'active' },
        text,
      }),
      // The signature must not follow a redirect to another address. `error` would say it better, but Workers knows it only from the compatibility date 2026-12-22 on.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const said: unknown = await response.json().catch(() => undefined)
    const reason = said instanceof Object && 'reason' in said ? String(said.reason) : ''
    // Only the one Apple means: another request may have made a new one since.
    if (reason === EXPIRED && current?.token === signature) current = undefined
    return outcomeOf(response.status, reason)
  } catch {
    return { result: 'later', after: MINUTE, why: 'Apple did not answer' }
  }
}
