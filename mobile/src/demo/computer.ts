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
import { type Answers, keptHome, madeHome, type MadeKind } from './home'
import type { Starts } from './new-session'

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

/** Every ticket that adds a screen adds what the screen reads: here, or in home.ts when it belongs to a Project. */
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
  /** The Projects of a computer; `usual` for the Studio Mac and `other` for the Attic PC when it is not named, `none`: its worfy knows no list. */
  home?: Record<string, MadeKind | 'none'>
  /** How the computers begin a chat; else as they should. */
  starts?: Starts
  /** How long an answer can be taken back, in ms; else as long as in the real app. */
  hold?: number
}

/** By the value of WORFY_DEMO. */
export const SCENES: Record<string, Scene> = {
  '1': { linked: [STUDIO], nearby: [STUDIO] },
  new: { linked: [], nearby: [STUDIO, ATTIC] },
  alone: { linked: [] },
  stumbles: { linked: [STUDIO], starts: 'stumbles' },
  maybe: { linked: [STUDIO], starts: 'maybe' },
  plain: { linked: [STUDIO], starts: 'plain' },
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
  both: { linked: [STUDIO, ATTIC], nearby: [STUDIO, ATTIC] },
  empty: { linked: [STUDIO], home: { [STUDIO.id]: 'empty' } },
  old: { linked: [STUDIO], home: { [STUDIO.id]: 'none' } },
  stopped: { linked: [STUDIO], home: { [STUDIO.id]: 'stopped' } },
  cut: { linked: [STUDIO], home: { [STUDIO.id]: 'cut' } },
  elsewhere: { linked: [STUDIO], home: { [STUDIO.id]: 'elsewhere' } },
  waits: { linked: [STUDIO], home: { [STUDIO.id]: 'waits' } },
  stuck: { linked: [STUDIO], home: { [STUDIO.id]: 'stuck' } },
  lost: { linked: [STUDIO], home: { [STUDIO.id]: 'lost' } },
  unread: { linked: [STUDIO], home: { [STUDIO.id]: 'unread' } },
  many: { linked: [STUDIO], home: { [STUDIO.id]: 'many' } },
  talks: { linked: [STUDIO], home: { [STUDIO.id]: 'talks' } },
  long: { linked: [STUDIO], home: { [STUDIO.id]: 'long' } },
  lines: { linked: [STUDIO], home: { [STUDIO.id]: 'lines' } },
  leaves: { linked: [STUDIO], home: { [STUDIO.id]: 'leaves' } },
  asks: { linked: [STUDIO], home: { [STUDIO.id]: 'asks' } },
  // What a slow Simulator needs longer for than four seconds: Undo, and leaving the app before the answer goes by itself.
  held: { linked: [STUDIO], home: { [STUDIO.id]: 'asks' }, hold: 600_000 },
  taken: { linked: [STUDIO], home: { [STUDIO.id]: 'taken' } },
  broken: { linked: [STUDIO], home: { [STUDIO.id]: 'broken' } },
  refuses: { linked: [STUDIO], home: { [STUDIO.id]: 'refuses' } },
  closed: { linked: [STUDIO], home: { [STUDIO.id]: 'closed' } },
  queue: { linked: [STUDIO, ATTIC], nearby: [STUDIO, ATTIC], home: { [STUDIO.id]: 'tickets', [ATTIC.id]: 'folded' } },
  'queue-away': { linked: [STUDIO, ATTIC], nearby: [STUDIO], how: { [ATTIC.id]: 'gone' }, home: { [STUDIO.id]: 'tickets', [ATTIC.id]: 'folded' } },
  'queue-read': { linked: [STUDIO], access: { [STUDIO.id]: 'read' }, home: { [STUDIO.id]: 'tickets' } },
  markless: { linked: [STUDIO], home: { [STUDIO.id]: 'markless' } },
  dropped: { linked: [STUDIO], home: { [STUDIO.id]: 'dropped' } },
  vanishes: { linked: [STUDIO], home: { [STUDIO.id]: 'vanishes' } },
  still: { linked: [STUDIO], home: { [STUDIO.id]: 'still' } },
  late: { linked: [STUDIO], home: { [STUDIO.id]: 'late' } },
  there: { linked: [STUDIO], home: { [STUDIO.id]: 'there' } },
  strange: { linked: [STUDIO], home: { [STUDIO.id]: 'strange' } },
  polls: { linked: [STUDIO], home: { [STUDIO.id]: 'polls' } },
  'polls-read': { linked: [STUDIO], access: { [STUDIO.id]: 'read' }, home: { [STUDIO.id]: 'polls' } },
  // The person said no to notifications: push.ts beside this file.
  muted: { linked: [STUDIO] },
  lively: { linked: [STUDIO], home: { [STUDIO.id]: 'lively' } },
}
export const holdOf = (name: string): number | undefined => SCENES[name]?.hold
const homeOf = (scene: Scene, { id }: Made): MadeKind | 'none' => scene.home?.[id] ?? (id === ATTIC.id ? 'other' : 'usual')

/** 14:05 of today, or of yesterday before that hour: the pictures of two days look the same. */
function lastSeen(): number {
  const at = new Date()
  at.setHours(14, 5, 0, 0)
  if (at.getTime() > Date.now()) at.setDate(at.getDate() - 1)
  return at.getTime()
}

/** `awake`: the one of the phone, for a test that leaves the app. */
export function createDemo(name = '1', scrypt: (password: string, salt: string, bytes: number) => Promise<string> = async (password) => bytesToHex(ascii(password)).repeat(7).slice(0, 80), awake: Wire['awake'] = () => undefined): Wire {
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
  // What was read before the app was closed: the pages of a computer that is not there.
  const lists = scene.linked.flatMap((one) => {
    const kind = homeOf(scene, one)
    return kind === 'none' ? [] : [[one.id, { ...keptHome(kind, lastSeen()), at: lastSeen() }] as const]
  })
  if (scene.fresh !== true && lists.length > 0) files.set('home.json', JSON.stringify(Object.fromEntries(lists)))
  let { starts } = scene
  /** Computers that went away while the app was open. */
  const lost = new Set<string>()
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
    const kind = homeOf(scene, made)
    const answers: Answers =
      kind === 'none'
        ? new Map()
        : madeHome(kind, {
            push: (channel, payload) => tell(socket, { t: 'event', channel, payload }),
            lose: () => {
              lost.add(made.id)
              end(socket, 1006)
            },
            drop: () => {
              // The second time it goes well.
              if (starts === 'maybe') starts = undefined
              end(socket, 1006)
            },
          }, starts)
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
      const given = answers.get(channel)
      let result: object
      try {
        const value = given === undefined ? ANSWERS.get(channel) : given((frame.input ?? {}) as Record<string, unknown>)
        // Some channels answer nothing, as `agent.send`.
        result = channel === 'link.continue' ? { ok: true, value: false } : given === undefined && !ANSWERS.has(channel) ? { ok: false, error: `${channel}: not open to Linked machines` } : { ok: true, value }
      } catch (error) {
        result = { ok: false, error: (error as Error).message }
      }
      tell(socket, { t: 'result', id: frame.id, result })
    }
  }

  /** A sleeping computer was there once, and then takes no more connections. */
  let slept = false
  async function open(socket: number, to: Parameters<Wire['open']>[1]): Promise<Opened> {
    const made = to.address.startsWith('100.64.') ? undefined : [STUDIO, ATTIC].find(({ address }) => address === to.address)
    const how = made === undefined ? 'gone' : scene.how?.[made.id]
    if (how === 'silent') return new Promise(() => undefined)
    if (made === undefined || lost.has(made.id) || how === 'gone' || (how === 'sleeps' && slept)) return { how: 'unreachable', why: 'refused' }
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
    kept: () => (scene.locked === true ? Promise.reject(new Error('The Keychain of the phone cannot be read')) : Promise.resolve([...kept.values()])),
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
    awake,
    addListener(event, listener) {
      heard[event].add(listener)
      return { remove: () => heard[event].delete(listener) }
    },
  }
}
