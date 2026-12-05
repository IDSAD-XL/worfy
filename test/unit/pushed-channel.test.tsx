// The renderer's side of main's push scheduler (src/renderer/push.ts, worfy-perf ticket 05): one subscription per key,
// closed by its last user; updates by their versions; the same answer handed on as not changed; a key main does not push
// is asked for on one timer for all of them, and one whose call failed is subscribed to again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

type Answer = { ok: true; value: unknown } | { ok: false; error: string }
type Module = typeof import('../../src/renderer/push')

const ROOT = '/repo'
const LINKS = { watch: 'claudeHome.watchLive', unwatch: 'claudeHome.unwatchLive', pushed: 'claudeHome.livePushed', ask: 'claudeHome.live' } as const
const NOT_OPEN = { ok: false, error: 'claudeHome.watchLive: not open to Linked machines' } as const
const session = (pid: number) => ({ pid, sessionId: `s${pid}`, cwd: ROOT, status: 'idle' as const, entrypoint: 'cli' })
const live = (...pids: number[]) => ({ live: pids.map(session) })
const update = (version: number, value: unknown) => ({ version, result: { ok: true as const, value } })

let asked: string[]
let answers: Record<string, (input: { projectRoot: string }) => Answer | Promise<Answer>>
let listeners: Map<number, { channel: string; handler: (payload: unknown) => void }>
let onFails: boolean
let push: Module
/** What was handed on, by root: the pids, or the error; with `=` in front when not changed. */
let got: string[]

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  asked = []
  got = []
  onFails = false
  listeners = new Map()
  answers = { [LINKS.unwatch]: () => ({ ok: true, value: { closed: true } }) }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: { projectRoot: string }) => {
      asked.push(`${channel} ${input.projectRoot}`)
      return Promise.resolve(answers[channel]?.(input) ?? { ok: false, error: `no ${channel}` })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      if (onFails) throw new Error('no events')
      const id = listeners.size + 1
      listeners.set(id, { channel, handler })
      return id
    },
    off: (id: number) => listeners.delete(id),
  } as unknown as WorfyBridge
  push = await import('../../src/renderer/push')
})

afterEach(() => {
  vi.useRealTimers()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const channel = (options: Parameters<Module['pushedChannel']>[3] = {}) =>
  push.pushedChannel(
    LINKS,
    ({ projectRoot }) => projectRoot,
    ({ projectRoot }, result, changed) => got.push(`${changed || !result.ok ? '' : '='}${projectRoot} ${result.ok ? result.value.live.map(({ pid }) => pid).join(',') : result.error}`),
    options as never,
  )
const emit = (root: string, payload: object) => {
  for (const { handler } of listeners.values()) handler({ projectRoot: root, ...payload })
}
const settle = async () => await vi.advanceTimersByTimeAsync(0)
const times = (name: string, root = ROOT) => asked.filter((each) => each === `${name} ${root}`).length

describe('a key main pushes', () => {
  it('is subscribed to once for all its users, with no timer, and closed by the last of them', async () => {
    answers[LINKS.watch] = () => ({ ok: true, value: update(1, live(1)) })
    const links = channel()
    links.open({ projectRoot: ROOT })
    links.open({ projectRoot: ROOT })
    await settle()
    expect(got).toEqual(['/repo 1'])
    expect(links.pushes({ projectRoot: ROOT })).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(asked).toEqual([`${LINKS.watch} ${ROOT}`])

    links.close({ projectRoot: ROOT })
    expect(times(LINKS.unwatch)).toBe(0)
    links.close({ projectRoot: ROOT })
    expect(times(LINKS.unwatch)).toBe(1)
    expect(listeners.size).toBe(0)
    // One more close than users, and an update on its way: nothing.
    links.close({ projectRoot: ROOT })
    emit(ROOT, update(9, live(9)))
    expect([times(LINKS.unwatch), got.length]).toEqual([1, 1])
  })

  it('an update that came before the answer of the subscription is not replaced by it; an older one is dropped', async () => {
    let release: (() => void) | undefined
    answers[LINKS.watch] = () => new Promise((resolve) => (release = () => resolve({ ok: true, value: update(5, live(5)) })))
    const links = channel()
    links.open({ projectRoot: ROOT })
    await settle()
    emit(ROOT, update(6, live(6)))
    release!()
    await settle()
    emit(ROOT, update(6, live(66)))
    emit(ROOT, update(4, live(4)))
    expect(got).toEqual(['/repo 6'])
    emit(ROOT, update(7, live(7)))
    expect(got).toEqual(['/repo 6', '/repo 7'])
  })

  it('updates of other keys, and payloads that are no updates, are nothing to it', async () => {
    answers[LINKS.watch] = ({ projectRoot }) => ({ ok: true, value: update(1, live(projectRoot === ROOT ? 1 : 2)) })
    const links = channel()
    links.open({ projectRoot: ROOT })
    links.open({ projectRoot: '/other' })
    await settle()
    emit('/elsewhere', update(2, live(3)))
    emit(ROOT, { version: 3 })
    emit(ROOT, {})
    emit('/other', update(2, live(4)))
    expect(got).toEqual(['/repo 1', '/other 2', '/other 4'])
  })

  it('the same answer again is not changed; a failure keeps the value it is compared with', async () => {
    answers[LINKS.watch] = () => ({ ok: true, value: update(1, live(1)) })
    const links = channel()
    links.open({ projectRoot: ROOT })
    await settle()
    emit(ROOT, update(2, live(1)))
    emit(ROOT, { version: 3, result: { ok: false, error: 'broken' } })
    emit(ROOT, update(4, live(1)))
    emit(ROOT, update(5, live(1, 2)))
    expect(got).toEqual(['/repo 1', '=/repo 1', '/repo broken', '=/repo 1', '/repo 1,2'])
  })

  it('refresh asks main to look again, one call at a time, with one more for what came meanwhile; changed does not', async () => {
    let version = 0
    answers[LINKS.watch] = async () => ({ ok: true, value: update((version += 1), live(version)) })
    const links = channel()
    links.open({ projectRoot: ROOT })
    await settle()
    links.changed({ projectRoot: ROOT })
    await settle()
    expect(times(LINKS.watch)).toBe(1)
    links.refresh({ projectRoot: ROOT })
    links.refresh({ projectRoot: ROOT })
    links.refresh({ projectRoot: ROOT })
    await settle()
    expect(times(LINKS.watch)).toBe(3)
    expect(times(LINKS.ask)).toBe(0)
    links.refresh({ projectRoot: '/not-open' })
    await settle()
    expect(asked).toHaveLength(3)
  })

  it('closed and opened again at once, the answer of the first subscription is not taken for the second', async () => {
    const waiting: ((answer: Answer) => void)[] = []
    answers[LINKS.watch] = () => new Promise((resolve) => waiting.push(resolve))
    const links = channel()
    links.open({ projectRoot: ROOT })
    links.close({ projectRoot: ROOT })
    links.open({ projectRoot: ROOT })
    await settle()
    waiting[0]!({ ok: true, value: update(1, live(1)) })
    await settle()
    expect(got).toEqual([])
    waiting[1]!({ ok: true, value: update(2, live(2)) })
    await settle()
    expect(got).toEqual(['/repo 2'])
  })
})

// worfy-polish ticket 216: main sends a window only what changed since the answer it has (src/shared/push.ts).
describe('a key main sends what changed on', () => {
  /** The patch of these tests: the pids of the answer, each a pid or `@<index>` of the one in the answer before. */
  type Live = ReturnType<typeof live>
  const patched = (before: Live, patch: string[]): Live | null => {
    const pids = patch.map((item) => (item.startsWith('@') ? before.live[Number(item.slice(1))]?.pid : Number(item)))
    return pids.every((pid) => pid !== undefined) ? live(...(pids as number[])) : null
  }
  const patch = (version: number, since: number, items: string[]) => ({ version, since, patch: items })

  it('makes the answer of the patch of the one it has, and subscribes again, to be answered whole, when it has another one', async () => {
    let version = 1
    answers[LINKS.watch] = () => ({ ok: true, value: update(version, live(version * 10)) })
    const links = channel({ patched: patched as never })
    links.open({ projectRoot: ROOT })
    await settle()
    emit(ROOT, patch(2, 1, ['@0', '11']))
    expect(got).toEqual(['/repo 10', '/repo 10,11'])
    expect(times(LINKS.watch)).toBe(1)

    // Of an answer it does not have (version 1, it has 2): the whole one is asked for.
    version = 3
    emit(ROOT, patch(3, 1, ['@0']))
    await settle()
    expect(times(LINKS.watch)).toBe(2)
    expect(got.at(-1)).toBe('/repo 30')

    // A patch that does not fit the answer it has: the same.
    version = 5
    emit(ROOT, patch(4, 3, ['@7']))
    await settle()
    expect(times(LINKS.watch)).toBe(3)
    expect(got.at(-1)).toBe('/repo 50')

    // One older than the answer it has is dropped, as an update is.
    emit(ROOT, patch(4, 3, ['@0', '99']))
    await settle()
    expect(times(LINKS.watch)).toBe(3)
    expect(got).toEqual(['/repo 10', '/repo 10,11', '/repo 30', '/repo 50'])
  })

  it('the same answer made of a patch is not changed; a channel that makes nothing of patches leaves them', async () => {
    answers[LINKS.watch] = () => ({ ok: true, value: update(1, live(1, 2)) })
    const links = channel({ patched: patched as never })
    links.open({ projectRoot: ROOT })
    await settle()
    emit(ROOT, patch(2, 1, ['@0', '@1']))
    expect(got).toEqual(['/repo 1,2', '=/repo 1,2'])

    got = []
    const plain = channel()
    plain.open({ projectRoot: '/other' })
    await settle()
    emit('/other', patch(2, 1, ['@0', '3']))
    await settle()
    expect(got).toEqual(['/other 1,2'])
    expect(times(LINKS.watch, '/other')).toBe(1)
  })
})

describe('a key main does not push', () => {
  it('an older Machine is asked at once, when its user hears of a change, and on one timer for every key of every channel', async () => {
    answers[LINKS.watch] = () => NOT_OPEN
    answers[LINKS.ask] = () => ({ ok: true, value: live(1) })
    const links = channel()
    const others = channel()
    links.open({ projectRoot: ROOT })
    links.open({ projectRoot: '/b' })
    others.open({ projectRoot: '/c' })
    await settle()
    expect(got).toEqual(['/repo 1', '/b 1', '/c 1'])
    expect(links.pushes({ projectRoot: ROOT })).toBe(false)
    expect(vi.getTimerCount()).toBe(1)
    links.changed({ projectRoot: ROOT })
    await settle()
    expect([times(LINKS.ask), times(LINKS.ask, '/b')]).toEqual([2, 1])
    await vi.advanceTimersByTimeAsync(push.UNPUSHED_MS)
    expect([times(LINKS.ask), times(LINKS.ask, '/b'), times(LINKS.ask, '/c')]).toEqual([3, 2, 2])
    // Asked to push once only, and told of no subscription's end: it has none.
    expect(times(LINKS.watch)).toBe(1)
    links.close({ projectRoot: ROOT })
    links.close({ projectRoot: '/b' })
    others.close({ projectRoot: '/c' })
    expect(times(LINKS.unwatch)).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('without askFirst an older Machine is asked only for a change, and on the timer', async () => {
    answers[LINKS.watch] = () => NOT_OPEN
    answers[LINKS.ask] = () => ({ ok: true, value: live(1) })
    const links = channel({ askFirst: false })
    links.open({ projectRoot: ROOT })
    await settle()
    expect([times(LINKS.watch), times(LINKS.ask)]).toEqual([1, 0])
    links.changed({ projectRoot: ROOT })
    await settle()
    expect(times(LINKS.ask)).toBe(1)
    await vi.advanceTimersByTimeAsync(push.UNPUSHED_MS)
    expect([times(LINKS.watch), times(LINKS.ask)]).toEqual([1, 2])
    // A change told of while it is asked to push is not lost.
    links.open({ projectRoot: '/b' })
    links.changed({ projectRoot: '/b' })
    await settle()
    expect(times(LINKS.ask, '/b')).toBe(1)
  })

  it('polled and pollEvery say which keys the timer asks for, and how often', async () => {
    answers[LINKS.watch] = () => NOT_OPEN
    answers[LINKS.ask] = () => ({ ok: true, value: live(1) })
    const some = channel({ polled: ((input: { projectRoot: string }) => input.projectRoot === ROOT) as never })
    const slow = channel({ pollEvery: 2 })
    some.open({ projectRoot: ROOT })
    some.open({ projectRoot: '/idle' })
    slow.open({ projectRoot: '/slow' })
    await settle()
    await vi.advanceTimersByTimeAsync(push.UNPUSHED_MS * 4)
    expect([times(LINKS.ask), times(LINKS.ask, '/idle'), times(LINKS.ask, '/slow')]).toEqual([5, 1, 3])
  })

  it('a call that failed is handed on, and the key subscribed to again until main answers; then the timer is gone', async () => {
    answers[LINKS.watch] = () => ({ ok: false, error: 'Mini is unreachable' })
    const links = channel()
    links.open({ projectRoot: ROOT })
    await settle()
    expect(got).toEqual(['/repo Mini is unreachable'])
    await vi.advanceTimersByTimeAsync(push.UNPUSHED_MS)
    expect(got).toHaveLength(2)
    answers[LINKS.watch] = () => ({ ok: true, value: update(1, live(1)) })
    await vi.advanceTimersByTimeAsync(push.UNPUSHED_MS * 2)
    expect(got.at(-1)).toBe('/repo 1')
    expect(vi.getTimerCount()).toBe(0)
    expect(times(LINKS.ask)).toBe(0)
  })

  it('a key main pushes is not asked for by the timer of another one, nor one of an older Machine as a failure', async () => {
    answers[LINKS.watch] = ({ projectRoot }) => (projectRoot === ROOT ? { ok: true, value: update(1, live(1)) } : NOT_OPEN)
    answers[LINKS.ask] = () => ({ ok: true, value: live(2) })
    const links = channel({ askFirst: false })
    links.open({ projectRoot: ROOT })
    links.open({ projectRoot: '/old' })
    await settle()
    expect(got).toEqual(['/repo 1'])
    await vi.advanceTimersByTimeAsync(push.UNPUSHED_MS * 3)
    expect([times(LINKS.watch), times(LINKS.ask), times(LINKS.ask, '/old')]).toEqual([1, 0, 3])
    expect(got).toEqual(['/repo 1', '/old 2', '=/old 2', '=/old 2'])
  })

  it('a plain answer that comes once the key is closed, or opened anew, is nothing to it', async () => {
    answers[LINKS.watch] = () => NOT_OPEN
    const waiting: ((answer: Answer) => void)[] = []
    answers[LINKS.ask] = () => new Promise((resolve) => waiting.push(resolve))
    const links = channel()
    links.open({ projectRoot: ROOT })
    await settle()
    links.close({ projectRoot: ROOT })
    links.open({ projectRoot: ROOT })
    await settle()
    expect(waiting).toHaveLength(2)
    waiting[0]!({ ok: true, value: live(1) })
    await settle()
    expect(got).toEqual([])
    links.close({ projectRoot: ROOT })
    waiting[1]!({ ok: true, value: live(2) })
    await settle()
    expect(got).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keys that fail are asked for more and more rarely, each on its own, and the reason is logged once for all of them', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let works = false
    const unreachable = { ok: false as const, error: 'claudeHome.watchLive: Mini is not connected' }
    answers[LINKS.watch] = ({ projectRoot }) => (works || projectRoot === '/fine' ? { ok: true, value: update(1, live(1)) } : unreachable)
    const links = channel()
    const roots = Array.from({ length: 20 }, (_, i) => `/p${i}`)
    for (const projectRoot of [...roots, '/fine']) links.open({ projectRoot })
    await settle()
    const at: number[] = []
    for (let tick = 1; tick <= 40; tick++) {
      const before = times(LINKS.watch, '/p7')
      await vi.advanceTimersByTimeAsync(push.UNPUSHED_MS)
      if (times(LINKS.watch, '/p7') > before) at.push(tick)
    }
    // After 5 s, 10 s, 20 s, 40 s, and then every minute.
    expect(at).toEqual([1, 3, 7, 15, 27, 39])
    expect(times(LINKS.watch, '/fine')).toBe(1)
    expect(logged).toHaveBeenCalledOnce()
    // Its user heard of a change: asked at once.
    const before = times(LINKS.watch, '/p7')
    links.changed({ projectRoot: '/p7' })
    await settle()
    expect(times(LINKS.watch, '/p7')).toBe(before + 1)
    works = true
    await vi.advanceTimersByTimeAsync(push.UNPUSHED_MS * 24)
    expect(vi.getTimerCount()).toBe(0)
    // The next failure is said again, and starts from 5 s again.
    works = false
    links.open({ projectRoot: '/late' })
    await settle()
    expect(logged).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(push.UNPUSHED_MS)
    expect(times(LINKS.watch, '/late')).toBe(2)
    logged.mockRestore()
  })

  it('a window that cannot hear events asks by the plain call', async () => {
    onFails = true
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    answers[LINKS.ask] = () => ({ ok: true, value: live(1) })
    const links = channel()
    links.open({ projectRoot: ROOT })
    await settle()
    expect(logged).toHaveBeenCalled()
    expect(got).toEqual(['/repo 1'])
    expect(times(LINKS.watch)).toBe(0)
    logged.mockRestore()
  })

  it('each plain call is numbered before it is sent; an answer of the subscription has no number', async () => {
    answers[LINKS.watch] = () => NOT_OPEN
    let release: (() => void) | undefined
    answers[LINKS.ask] = () => new Promise((resolve) => (release = () => resolve({ ok: true, value: live(1) })))
    let number = 0
    const numbers: (number | null)[] = []
    const links = push.pushedChannel(LINKS, ({ projectRoot }) => projectRoot, (_input, _result, _changed, at) => numbers.push(at), { stamp: () => (number += 1) })
    links.open({ projectRoot: ROOT })
    await settle()
    const sent = number
    number += 10
    release!()
    await settle()
    emit(ROOT, update(1, live(2)))
    expect(numbers).toEqual([sent, null])
  })
})

describe('sameData', () => {
  it('compares plain data by its values', () => {
    expect(push.sameData({ a: [1, { b: null }] }, { a: [1, { b: null }] })).toBe(true)
    expect(push.sameData({ a: 1 }, { a: 1, b: undefined })).toBe(false)
    expect(push.sameData({ a: undefined }, { b: undefined })).toBe(false)
    expect(push.sameData([], {})).toBe(false)
    expect(push.sameData([1, 2], [2, 1])).toBe(false)
    expect(push.sameData(null, {})).toBe(false)
    expect(push.sameData('1', 1)).toBe(false)
  })
})
