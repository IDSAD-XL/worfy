// A push to an iPhone: what it holds and how it is sealed (worfy-mobile ticket 23, ADR-0134). The computer seals it, the push server
// and Apple pass it on unread, and the extension of the app opens it: mobile/modules/worfy-link/ios/Push/SealedPush.swift reads the
// same format. Not src/shared/push.ts, which is about the changes a window or a phone with the app open is told.
//
//   version   1 byte, PUSH_VERSION; not sealed, but bound: changed on the way, the text does not open
//   nonce     12 random bytes, new for each push
//   sealed    AES-256-GCM of the JSON of PushInside in UTF-8, with spaces up to PLAIN_BYTES, so that no size tells how long it is
//   tag       16 bytes
//
// All of it in standard base64 with `=`, 1404 characters: the push server takes that alphabet alone, and at most 3072.
// Another format is another version. A phone that does not know it shows OPEN_TEXT, as for all it cannot open, so the phone has to
// learn a version before a computer sends it.
//
// Web Crypto and nothing of Node: main seals with it, and the engine of the phone loads this file for its types and `pushPlace`.
import { z } from 'zod'

export const PUSH_VERSION = 1
export const PUSH_KEY_BYTES = 32
/** The one line everybody may read: Apple sends it, and iOS shows it when the phone could not open the rest. */
export const OPEN_TEXT = 'worfy: something waits for you'

const NONCE_BYTES = 12
const PLAIN_BYTES = 1024
const TITLE_MAX = 80
const TEXT_MAX = 300

const id = z.string().min(1).max(200)
/** Where a press on the push leads: the ids by which the phone knows the computer, the Project and the thing that waits. */
export const pushPlace = z.object({
  computer: id,
  project: id,
  /** null: the push is not about one thing that waits; Autopilot has ended, say. */
  ask: id.nullable(),
})
export type PushPlace = z.output<typeof pushPlace>

const pushInside = pushPlace.extend({
  /** For the app. Not a closed list: an older app shows `title` and `text` of a kind it does not know. */
  kind: z.string().min(1).max(40),
  /** What the push says in bold: the name of the Project. After TITLE_MAX signs it is cut. */
  title: z.string().min(1),
  /** What waits, after Masking: whoever seals has masked it. After TEXT_MAX signs it is cut. */
  text: z.string(),
  /** How many things wait on this computer now: the number on the icon. */
  waits: z.int().nonnegative(),
  /** When it began to wait, in ms. */
  at: z.int().nonnegative(),
})
export type PushInside = z.output<typeof pushInside>

const utf8 = new TextEncoder()
const signsOf = (text: string): string[] => Array.from(text, (sign) => (/^\p{Surrogate}$/u.test(sign) ? '\ufffd' : sign))
const cut = (signs: string[], most: number): string => (signs.length <= most ? signs.join('') : `${signs.slice(0, Math.max(0, most - 1)).join('')}\u2026`)

/** The JSON at its one size. The text gives way when a script with long letters does not fit; the place never does. */
function plainOf(inside: PushInside): Uint8Array<ArrayBuffer> {
  const { title, text, ...rest } = pushInside.parse(inside)
  const signs = signsOf(text)
  for (let most = TEXT_MAX; most > 0; most--) {
    if (most < TEXT_MAX && most >= signs.length) continue
    const json = utf8.encode(JSON.stringify({ ...rest, title: cut(signsOf(title), TITLE_MAX), text: cut(signs, most) }))
    if (json.length > PLAIN_BYTES) continue
    const plain = new Uint8Array(PLAIN_BYTES).fill(0x20)
    plain.set(json)
    return plain
  }
  throw new Error('The push does not fit: its ids are too long')
}

/** What the push server takes as `text`. `key`: the one the phone made and gave this computer, PUSH_KEY_BYTES long. */
export async function sealPush(inside: PushInside, key: Uint8Array): Promise<string> {
  if (key.length !== PUSH_KEY_BYTES) throw new Error(`The key of a phone has ${PUSH_KEY_BYTES} bytes`)
  const plain = plainOf(inside)
  const version = Uint8Array.of(PUSH_VERSION)
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES))
  const secret = await crypto.subtle.importKey('raw', new Uint8Array(key), 'AES-GCM', false, ['encrypt'])
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: version }, secret, plain))
  return btoa(String.fromCharCode(...version, ...nonce, ...sealed))
}
