// Made-up computers inside the app, for the UI tests and the pictures: every screen can be looked at without worfy. Started by
// WORFY_DEMO in the environment of the app, which only a test sets; its value names what to show (SCENES). They stand under the
// Wire, so pairing, frames and states are those of the app itself, and each answer goes through the contract of worfy.
import type { z } from 'zod'
import type { InvokeChannel } from '../../../src/shared/ipc/channels'
import { type AccessLevel, linkPing } from '../../../src/shared/ipc/link'
import { AAD, CODE_SALT, fromBase64, toBase64 } from '../link/pairing'
import { PAIR_PATH, PROTOCOL } from '../link/sockets'
import { ascii, bytesToHex, hexToBytes, type Keys, keysOf, same, scalarOf, secretOf, shareOf } from '../link/spake2'
import type { Nearby, Opened, Wire, WireEvents } from '../link/wire'

interface Made {
  id: string
  name: string
  address: string
  fingerprint: string
}
const STUDIO: Made = { id: '11111111-1111-4111-8111-111111111111', name: 'Studio Mac', address: '192.0.2.20:51234', fingerprint: '11'.repeat(32) }
const ATTIC: Made = { id: '22222222-2222-4222-8222-222222222222', name: 'Attic PC', address: '192.0.2.30:51234', fingerprint: '22'.repeat(32) }

/** An answer beside its channel: the type check holds it to the contract. */
const answer = <N extends string, I extends z.ZodType, O extends z.ZodType>(channel: InvokeChannel<N, I, O>, value: z.input<O>): [string, unknown] => [channel.name, value]

/** Every ticket that adds a screen adds here what the screen reads. */
const ANSWERS = new Map<string, unknown>([answer(linkPing, { id: STUDIO.id, name: STUDIO.name, protocol: PROTOCOL, build: '1.4.0+demo' })])

/** The code a made-up computer shows; every other one is wrong. */
export const DEMO_CODE = '123456'

interface Scene {
  linked: Made[]
  /** What Bonjour sees. */
  nearby?: Made[]
  /** What each computer lets the phone do; `all` when it is not named. */
  access?: Record<string, AccessLevel>
  /** How a computer that is not there fails, or what it does. `silent`: it takes no connection and refuses none. */
  how?: Record<string, 'silent' | 'gone' | 'sleeps' | 'removed' | 'newer' | 'older' | 'stranger'>
  /** The app was deleted and is back: the links are there, and the file of the app is not. */
  fresh?: boolean
  /** The Keychain cannot be read. */
  locked?: boolean
}

/** By the value of WORFY_DEMO. */
export const SCENES: Record<string, Scene> = {
  '1': { linked: [STUDIO], nearby: [STUDIO] },
  new: { linked: [], nearby: [STUDIO, ATTIC] },
  alone: { linked: [] },
  two: { linked: [STUDIO, ATTIC], nearby: [STUDIO], access: { [STUDIO.id]: 'read' }, how: { [ATTIC.id]: 'gone' } },
  off: { linked: [STUDIO], nearby: [STUDIO], access: { [STUDIO.id]: 'off' } },
  read: { linked: [STUDIO], nearby: [STUDIO], access: { [STUDIO.id]: 'read' } },
  connecting: { linked: [STUDIO], how: { [STUDIO.id]: 'silent' } },
  away: { linked: [STUDIO], how: { [STUDIO.id]: 'gone' } },
  sleeps: { linked: [STUDIO], how: { [STUDIO.id]: 'sleeps' } },
  removed: { linked: [STUDIO], how: { [STUDIO.id]: 'removed' } },
  newer: { linked: [STUDIO], nearby: [STUDIO], how: { [STUDIO.id]: 'newer' } },
  older: { linked: [STUDIO], nearby: [STUDIO], how: { [STUDIO.id]: 'older' } },
  stranger: { linked: [STUDIO], how: { [STUDIO.id]: 'stranger' } },
  found: { linked: [STUDIO, ATTIC], fresh: true },
  locked: { linked: [], locked: true },
}

/** 14:05 of today, or of yesterday before that hour: the pictures of two days look the same. */
function lastSeen(): number {
  const at = new Date()
  at.setHours(14, 5, 0, 0)
  if (at.getTime() > Date.now()) at.setDate(at.getDate() - 1)
  return at.getTime()
}

export function createDemo(name = '1', scrypt: (password: string, salt: string, bytes: number) => Promise<string> = async (password) => bytesToHex(ascii(password)).repeat(7).slice(0, 80)): Wire {
  const scene = SCENES[name] ?? { linked: [STUDIO] }
  const heard = { message: new Set(), part: new Set(), pong: new Set(), closed: new Set(), nearby: new Set(), network: new Set() } as { [E in keyof WireEvents]: Set<WireEvents[E]> }
  const say = <E extends keyof WireEvents>(event: E, body: Parameters<WireEvents[E]>[0]): void => {
    for (const listener of heard[event]) (listener as (body: Parameters<WireEvents[E]>[0]) => void)(body)
  }
  const kept = new Map(
    scene.linked.map(({ id, name, address, fingerprint }) => [id, { id, about: JSON.stringify({ name, build: '1.4.0+demo', addresses: [address, '100.64.0.20:51234'], fingerprint }) }]),
  )
  const files = new Map<string, string>()
  if (scene.fresh !== true && kept.size > 0) files.set('seen.json', JSON.stringify({ lastSeen: Object.fromEntries(scene.linked.map(({ id }) => [id, lastSeen()])), removed: [], leftAt: null }))
  const phone = { id: '99999999-9999-4999-8999-999999999999', name: 'iPhone', fingerprint: '99'.repeat(32) }
  const random = (bytes: number): string => Array.from({ length: bytes }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join('')
  const sockets = new Map<number, (frame: { t: string } & Record<string, unknown>) => void>()

  const end = (socket: number, code: number): void => {
    if (sockets.delete(socket)) say('closed', { socket, code, why: '' })
  }
  const tell = (socket: number, frame: object): void => void setTimeout(() => sockets.has(socket) && say('message', { socket, text: JSON.stringify(frame) }), 0)

  /** The computer's side of a pairing: respondToPairing of src/main/link/pairing.ts. */
  function pairing(socket: number, made: Made): (frame: { t: string } & Record<string, unknown>) => void {
    const machine = { id: made.id, name: made.name, protocol: PROTOCOL, build: '1.4.0+demo', port: 51234 }
    let keys: Keys
    return (frame) => {
      if (frame.t === 'pake1') {
        void scrypt(DEMO_CODE, CODE_SALT, 40).then((hex) => {
          const w = scalarOf(hex)
          const secret = secretOf(random(48))
          const own = shareOf('B', w, secret)
          keys = keysOf({ role: 'B', w, secret, own, peer: fromBase64(String(frame.pA)), idA: hexToBytes(phone.fingerprint), idB: hexToBytes(made.fingerprint), aad: AAD })
          tell(socket, { t: 'pake2', pB: toBase64(own), cB: toBase64(keys.confirmB) })
        })
      } else if (frame.t === 'pake3') {
        if (same(keys.confirmA, fromBase64(String(frame.cA)))) tell(socket, { t: 'pake4', machine, token: 'made-up' })
        else end(socket, 4001)
      } else if (frame.t === 'pake5') tell(socket, { t: 'pake6' })
    }
  }

  function connection(socket: number, made: Made): (frame: { t: string } & Record<string, unknown>) => void {
    const access = scene.access?.[made.id] ?? 'all'
    tell(socket, { t: 'msg', name: 'hello', payload: { id: made.id, name: made.name, protocol: PROTOCOL, build: '1.4.0+demo', port: 51234, stream: random(9), addresses: ['100.64.0.20:51234', made.address] } })
    tell(socket, { t: 'msg', name: 'projects-access', payload: { on: access !== 'off', level: access } })
    if (scene.how?.[made.id] === 'sleeps') {
      tell(socket, { t: 'msg', name: 'sleeping', payload: {} })
      setTimeout(() => end(socket, 1006), 50)
    }
    return (frame) => {
      if (frame.t === 'msg' && frame.name === 'revoked') end(socket, 4004)
      if (frame.t !== 'call') return
      const channel = String(frame.channel)
      const result = channel === 'link.continue' ? { ok: true, value: false } : ANSWERS.has(channel) ? { ok: true, value: ANSWERS.get(channel) } : { ok: false, error: `the made-up computer does not know ${channel}` }
      tell(socket, { t: 'result', id: frame.id, result })
    }
  }

  /** A sleeping computer was there once, and then takes no more connections. */
  let slept = false
  async function open(socket: number, to: Parameters<Wire['open']>[1]): Promise<Opened> {
    const made = to.address.startsWith('100.64.') ? undefined : [STUDIO, ATTIC].find(({ address }) => address === to.address)
    const how = made === undefined ? 'gone' : scene.how?.[made.id]
    if (how === 'silent') return new Promise(() => undefined)
    if (made === undefined || how === 'gone' || (how === 'sleeps' && slept)) return { how: 'unreachable', why: 'refused' }
    if (how === 'stranger') return { how: 'stranger' }
    if (how === 'removed') return { how: 'refused', status: 401, body: 'unauthorized' }
    if (how === 'newer' || how === 'older') return { how: 'refused', status: 400, body: `worfy link protocol mismatch: this Machine (worfy 9.9.9) speaks link protocol ${how === 'newer' ? PROTOCOL + 1 : PROTOCOL - 1}` }
    slept = how === 'sleeps'
    sockets.set(socket, () => undefined)
    sockets.set(socket, to.path === PAIR_PATH ? pairing(socket, made) : connection(socket, made))
    return { how: 'open', fingerprint: made.fingerprint }
  }

  return {
    phone: () => Promise.resolve(phone),
    random,
    scrypt,
    open,
    send: (socket, text) => sockets.get(socket)?.(JSON.parse(text) as { t: string }),
    ping: (socket) => void setTimeout(() => sockets.has(socket) && say('pong', { socket }), 0),
    close: (socket, code) => end(socket, code),
    kept: () => (scene.locked === true ? Promise.reject(new Error('The Keychain of the phone cannot be read (-25308)')) : Promise.resolve([...kept.values()])),
    async keep(id, about) {
      kept.set(id, { id, about })
    },
    async drop(id) {
      kept.delete(id)
    },
    read: (file) => Promise.resolve(files.get(file) ?? null),
    async write(file, text) {
      if (text === null) files.delete(file)
      else files.set(file, text)
    },
    browse(on) {
      if (!on) return
      const computers = (scene.nearby ?? []).map(({ id, name, address }): Nearby => ({ id, name, address, protocol: PROTOCOL }))
      setTimeout(() => say('nearby', { computers }), 0)
    },
    addListener(event, listener) {
      heard[event].add(listener)
      return { remove: () => heard[event].delete(listener) }
    },
  }
}
