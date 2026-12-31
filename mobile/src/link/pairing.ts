// The phone's side of "Link a machine": the six digits a person types prove the two certificates (ADR-0052, point 4). worfy's
// side, and the reason for each step, is src/main/link/pairing.ts: this is its initiatePairing, over a socket of the phone.
import { z } from 'zod'
import { parseLinkAddress } from '../../../src/shared/ipc/link'
import { alarm, type Dial, PAIR_PATH, PROTOCOL, wordsOf } from './sockets'
import { ascii, hexToBytes, keysOf, same, scalarOf, secretOf, shareOf } from './spake2'
import type { Phone, Secrets, Wire } from './wire'

/** `hello` of worfy (helloMessage of src/main/link/messages.ts), as far as the phone reads it. */
export const helloSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(200),
  protocol: z.number(),
  build: z.string().min(1).max(200),
  stream: z.string().min(1).max(100).optional().catch(undefined),
  addresses: z.array(z.string().min(1).max(300)).max(50).optional().catch(undefined),
})
export type Hello = z.output<typeof helloSchema>

/** What this phone says of itself. No port: nobody dials a phone (ADR-0133). */
export const helloOf = (phone: Phone, build: string) => ({ id: phone.id, name: phone.name, protocol: PROTOCOL, build: `${build}+ios`, port: null, platform: 'ios' })

const share = z.string().max(400)
const pake2 = z.object({ t: z.literal('pake2'), pB: share, cB: share })
const pake4 = z.object({ t: z.literal('pake4'), machine: helloSchema, token: z.string().min(1).max(400) })
const pake6 = z.object({ t: z.literal('pake6') })

/** PAIRING_CLOSE_FAILED of worfy: the one who sees that the codes differ closes with it, and the other says the same. */
const FAILED = 4001
/** A person cannot tell a slip of the finger from somebody in the middle, so neither do we. */
export const WRONG_CODE = 'Wrong code, or somebody stands between this phone and the computer. Nothing was linked. The computer shows a new code'

/** iOS asks once, and a person who said no finds the switch only there. */
export const NO_NETWORK = 'This iPhone keeps worfy out of the local network: Settings \u2192 Apps \u2192 worfy \u2192 Local Network'

export const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))
export const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0))

/** The codes both sides make of a code are scrypt with this salt. */
export const CODE_SALT = 'worfy-link pairing code'
/** The protocol is in the proof, against a downgrade. */
export const AAD = ascii(`worfy-link/${PROTOCOL}`)

export const olderThan = (theirs: number, name: string): string =>
  theirs > PROTOCOL ? `Update the app: ${name} has a newer worfy than this app knows` : `Update worfy on ${name}: it is older than this app`

/** What the computer said instead of taking the connection, for the person: no code of an error and no word of a protocol. */
export function refusalOf(status: number, body: string, name?: string): string {
  const it = name ?? 'The computer'
  if (status === 400) {
    const theirs = /speaks link protocol (\d+)/.exec(body)?.[1]
    return theirs === undefined ? `${it} and this app do not understand each other. Update both` : olderThan(Number(theirs), name ?? 'the computer')
  }
  // The Host of the request is not one of its own: src/main/link/server.ts of worfy.
  if (status === 403 && body.includes('forbidden')) return `${it} takes no connection at this address. Type the one that Link a machine shows there. For an address of Tailscale, turn on Link through Tailscale there: Settings \u2192 Machines`
  if (body.includes('not open')) return 'Open Link a machine on the computer first: it shows the code'
  if (body.includes('expired')) return 'The code has expired. Type the new one the computer shows'
  if (body.includes('paused')) return 'The computer takes no codes for a while: too many were wrong'
  if (status === 409) return 'Another device is linking with the computer. Try again in a moment'
  return `${it} did not take the connection. Try again in a moment`
}

export interface Paired {
  machine: Hello
  /** As typed. */
  address: string
  secrets: Secrets
}

/**
 * Links with the computer at `address`. `store` keeps the link: it runs once both sides have proved the code, and the computer
 * keeps nothing when it throws. The error is in words for the person.
 */
export async function pair(
  { wire, dial, phone, build, within, step }: { wire: Pick<Wire, 'random' | 'scrypt'>; dial: Dial; phone: Phone; build: string; within: number; step: number },
  typed: string,
  code: string,
  store: (paired: Paired) => Promise<void>,
): Promise<void> {
  const parsed = parseLinkAddress(typed)
  if (!parsed.ok) throw new Error(parsed.error)
  if (!/^\d{6}$/.test(code)) throw new Error('The code has six digits')
  const address = typed.trim()
  // The computer burns its code at the first message, and that message has the scrypt in it: first the slow part, then the socket.
  const w = scalarOf(await wire.scrypt(code, CODE_SALT, 40))
  const secret = secretOf(wire.random(48))
  const own = shareOf('A', w, secret)

  const socket = dial({ address, path: PAIR_PATH, within, computer: null })
  const opened = await socket.opened
  if (opened.how === 'refused') throw new Error(refusalOf(opened.status, opened.body))
  if (opened.how === 'unreachable' && opened.denied === true) throw new Error(NO_NETWORK)
  if (opened.how !== 'open') throw new Error(`Nothing answers at ${address}. Is worfy open there, and are both in one network, or both in Tailscale?`)

  const came: string[] = []
  let ended: Error | null = null
  let wake = (): void => undefined
  socket.listen({
    message: (text) => {
      came.push(text)
      wake()
    },
    sign: () => undefined,
    closed: (code) => {
      ended ??= new Error(code === FAILED ? WRONG_CODE : 'The computer closed the connection. Nothing was linked')
      wake()
    },
  })
  const next = async <S extends z.ZodType>(schema: S): Promise<z.output<S>> => {
    if (came.length === 0 && ended === null) {
      await new Promise<void>((resolve) => {
        const stop = alarm(step, () => {
          ended = new Error(`The computer did not answer in ${step / 1000} s. Nothing was linked`)
          resolve()
        })
        wake = () => {
          stop()
          resolve()
        }
      })
    }
    const text = came.shift()
    if (text === undefined) throw ended ?? new Error('Nothing came')
    const frame = schema.safeParse(jsonOf(text))
    if (!frame.success) throw new Error('The computer sent something this app cannot read. Nothing was linked')
    return frame.data
  }
  const say = (frame: object): void => socket.send(JSON.stringify(frame))

  try {
    say({ t: 'pake1', pA: toBase64(own) })
    const second = await next(pake2)
    const keys = attempt(() => keysOf({ role: 'A', w, secret, own, peer: fromBase64(second.pB), idA: hexToBytes(phone.fingerprint), idB: hexToBytes(opened.fingerprint), aad: AAD }))
    if (keys === null || !same(keys.confirmB, attempt(() => fromBase64(second.cB)) ?? own)) throw new Error(WRONG_CODE)
    // The computer never dials a phone, and the protocol still gives it a token to do so.
    say({ t: 'pake3', cA: toBase64(keys.confirmA), machine: helloOf(phone, build), token: toBase64(hexToBytes(wire.random(32))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') })
    const { machine, token } = await next(pake4)
    if (machine.id === phone.id) throw new Error('This is the phone itself')
    say({ t: 'pake5' })
    await next(pake6)
    await store({ machine, address, secrets: { token, fingerprint: opened.fingerprint } })
  } catch (error) {
    socket.close(FAILED, 'pairing failed')
    throw new Error(wordsOf(error), { cause: error })
  }
  // The computer waits for this close: it says that the phone kept the link.
  socket.close(1000, 'linked')
}

export function jsonOf(text: string): unknown {
  return attempt(() => JSON.parse(text) as unknown) ?? undefined
}
function attempt<T>(act: () => T): T | null {
  try {
    return act()
  } catch {
    return null
  }
}
