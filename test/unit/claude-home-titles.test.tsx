// The renderer's copy of a Project's Sessions (src/renderer/claude-home/useClaudeHome.ts): when the
// history, which holds the titles, is read again. The registry file of a terminal Session can
// appear before its first prompt creates the transcript; the title must still show up once the
// transcript is written, without one history read per transcript change. A Session that appears
// is read once, and an older answer never overwrites a newer one.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { HistorySession, LiveSession } from '../../src/shared/ipc/claude-home'

const ROOT = '/Users/test/projects/demo'
const S = 'cccccccc-0000-4000-8000-000000000003'

const live: LiveSession[] = [{ pid: 100, sessionId: S, cwd: ROOT, status: 'idle', entrypoint: 'cli' }]
const titled = (title: string | undefined): HistorySession[] => [
  { sessionId: S, ...(title === undefined ? {} : { title }), size: 10, modifiedAt: 1, live: true },
]

let history: HistorySession[]
let liveNow: LiveSession[]
/** Whether main says Codex answered (`codex` of `claudeHome.sessions`, worfy-multi-vendor ticket 27). */
let codex: boolean
/** Whether main's first ask of Codex still runs (`codexLoading`). */
let codexLoading: boolean
let changed: ((payload: unknown) => void) | undefined
const asked: string[] = []
/** While set, `claudeHome.sessions` answers wait here until the test resolves them. */
let held: { resolve: () => void }[] | undefined
/** Whether main pushes the live Sessions: false is an older Linked machine, asked by `claudeHome.live`. */
let pushes: boolean
let version: number
let pushed: ((payload: unknown) => void) | undefined
/** The same for `claudeHome.live`. */
let heldLive: { resolve: () => void }[] | undefined

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
  asked.length = 0
  history = []
  liveNow = live
  codex = false
  codexLoading = false
  changed = undefined
  held = undefined
  heldLive = undefined
  pushes = true
  version = 0
  pushed = undefined
  const bridge = {
    invoke: (channel: string) => {
      asked.push(channel)
      if (channel === 'claudeHome.sessions') {
        // The answer is what main read when the request came in, however late it arrives.
        const value = { live: liveNow, history, ...(codex ? { codex: true } : {}), ...(codexLoading ? { codexLoading: true } : {}) }
        if (held === undefined) return Promise.resolve({ ok: true, value })
        const queue = held
        return new Promise((resolve) => queue.push({ resolve: () => resolve({ ok: true, value }) }))
      }
      if (channel === 'claudeHome.watchLive') return Promise.resolve(pushes ? { ok: true, value: liveUpdate() } : { ok: false, error: `${channel}: not open to Linked machines` })
      if (channel === 'claudeHome.live') {
        const value = { live: liveNow }
        if (heldLive === undefined) return Promise.resolve({ ok: true, value })
        const queue = heldLive
        return new Promise((resolve) => queue.push({ resolve: () => resolve({ ok: true, value }) }))
      }
      return Promise.resolve({ ok: true, value: { closed: true } })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      if (channel === 'claudeHome.changed') changed = handler
      if (channel === 'claudeHome.livePushed') pushed = handler
      return 1
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  vi.useRealTimers()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const liveUpdate = () => ({ version: (version += 1), result: { ok: true, value: { live: liveNow } } })
const historyReads = () => asked.filter((channel) => channel === 'claudeHome.sessions').length

async function mount() {
  const { useClaudeHome, refreshClaudeHome, TITLE_READ_MS } = await import('../../src/renderer/claude-home/useClaudeHome')
  const { UNPUSHED_MS } = await import('../../src/renderer/push')
  const hook = renderHook(() => useClaudeHome(ROOT))
  await vi.waitFor(() => expect(hook.result.current.live).toEqual(liveNow))
  /** The reading of titles that waits and, on a Machine that does not push, the next ask of the live Sessions. */
  const poll = async () => act(async () => await vi.advanceTimersByTimeAsync(pushes ? TITLE_READ_MS : UNPUSHED_MS))
  const transcriptChanged = async () => act(async () => changed?.({ projectRoot: ROOT, sessions: false, transcripts: [S] }))
  /** Main tells of the registry's change, and sends the live Sessions as they are now. */
  const registryChanged = async () =>
    act(async () => {
      changed?.({ projectRoot: ROOT, sessions: true, transcripts: [] })
      if (pushes) pushed?.({ projectRoot: ROOT, ...liveUpdate() })
    })
  const refresh = async () => act(async () => refreshClaudeHome(ROOT))
  return { hook, poll, transcriptChanged, registryChanged, refresh }
}

/** Lets pending promise callbacks run. */
const settle = async () => act(async () => await Promise.resolve())

describe('useClaudeHome: a Session that has ended (worfy-polish ticket 553)', () => {
  it.each([true, false])('reads the history once more, for what the Session wrote last (main pushes the live list: %s)', async (push) => {
    pushes = push
    history = titled('Work')
    const { hook, poll, registryChanged } = await mount()
    await settle()
    const before = historyReads()
    await registryChanged()
    expect(historyReads()).toBe(before)
    history = [{ ...titled('Work')[0]!, modifiedAt: 2, live: false }]
    liveNow = []
    await registryChanged()
    if (!push) await poll()
    expect(historyReads()).toBe(before + 1)
    expect(hook.result.current).toMatchObject({ live: [], history: [{ modifiedAt: 2 }] })
    await registryChanged()
    expect(historyReads()).toBe(before + 1)
  })
})

describe('useClaudeHome: titles of live Sessions', () => {
  it('reads the history again after the transcript of an untitled live Session changes, once for the changes of TITLE_READ_MS', async () => {
    const { hook, poll, transcriptChanged } = await mount()
    // The first read already had the live Session: time does not read the history for it again.
    await poll()
    await poll()
    expect(historyReads()).toBe(1)

    // The first prompt creates the transcript; two changes together give one read.
    history = titled('First prompt')
    await transcriptChanged()
    await transcriptChanged()
    await poll()
    await vi.waitFor(() => expect(hook.result.current.history).toEqual(titled('First prompt')))
    expect(historyReads()).toBe(2)

    // The title is known: later transcript changes do not read the history again.
    await transcriptChanged()
    await poll()
    await poll()
    expect(historyReads()).toBe(2)
  })

  it('keeps asking on transcript changes while the transcript has no title yet', async () => {
    const { hook, poll, transcriptChanged } = await mount()
    await poll()
    history = titled(undefined)
    await transcriptChanged()
    await poll()
    await vi.waitFor(() => expect(historyReads()).toBe(2))
    history = titled('Typed later')
    await transcriptChanged()
    await poll()
    await vi.waitFor(() => expect(hook.result.current.history).toEqual(titled('Typed later')))
    expect(historyReads()).toBe(3)
  })
})

describe('useClaudeHome: which transcript changes read the history', () => {
  const T = 'dddddddd-0000-4000-8000-000000000004'
  const transcriptOf = async (sessionId: string) => act(async () => changed?.({ projectRoot: ROOT, sessions: false, transcripts: [sessionId] }))

  it('a transcript change is answered by one read, not by one after another', async () => {
    const { poll, transcriptChanged } = await mount()
    history = titled(undefined)
    await transcriptChanged()
    await poll()
    await vi.waitFor(() => expect(historyReads()).toBe(2))
    await poll()
    await poll()
    expect(historyReads()).toBe(2)
  })

  it('does not read the history for a changed transcript of a Session that is not live by then', async () => {
    // T is in the history without a title and is not live; S is.
    history = [...titled(undefined), { sessionId: T, size: 10, modifiedAt: 1, live: false }]
    const { poll } = await mount()
    await transcriptOf(T)
    await poll()
    await poll()
    expect(historyReads()).toBe(1)
  })

  it('does not read the history for a Session the registry names, though its transcript changed before it was listed live', async () => {
    liveNow = []
    history = titled(undefined)
    const { hook, transcriptChanged, registryChanged } = await mount()
    expect(historyReads()).toBe(1)
    await transcriptChanged()
    liveNow = [{ ...live[0]!, name: 'named in the registry' }]
    await registryChanged()
    await vi.waitFor(() => expect(hook.result.current.live).toEqual(liveNow))
    await settle()
    expect(historyReads()).toBe(1)
  })

  it('does not keep a transcript change that came while the registry named the Session', async () => {
    liveNow = [{ ...live[0]!, name: 'named in the registry' }]
    history = titled(undefined)
    const { hook, poll, transcriptChanged, registryChanged } = await mount()
    await transcriptChanged()
    // The registry drops the name soon after; the change came while it was named.
    liveNow = live
    await registryChanged()
    await vi.waitFor(() => expect(hook.result.current.live).toEqual(live))
    await poll()
    await settle()
    expect(historyReads()).toBe(1)
    // A change after that is kept and read.
    await transcriptChanged()
    await poll()
    await vi.waitFor(() => expect(historyReads()).toBe(2))
  })
})

describe('useClaudeHome: one history read per new Session', () => {
  it('reads the history once when a Session appears in the registry, and the title after its first prompt', async () => {
    liveNow = []
    const { hook, poll, transcriptChanged, registryChanged } = await mount()
    expect(historyReads()).toBe(1)

    // Claude Code writes the registry file before the first prompt creates the transcript.
    liveNow = live
    await registryChanged()
    await vi.waitFor(() => expect(hook.result.current.live).toEqual(live))
    await vi.waitFor(() => expect(historyReads()).toBe(2))
    await poll()
    await poll()
    expect(historyReads()).toBe(2)

    history = titled('First prompt')
    await transcriptChanged()
    await poll()
    await vi.waitFor(() => expect(hook.result.current.history).toEqual(titled('First prompt')))
    expect(historyReads()).toBe(3)
  })

  it('does not read the history again for a Session the last history read already had', async () => {
    liveNow = []
    const { hook, poll, refresh, registryChanged } = await mount()
    // The Session shows up through a full read (here the history popover's refresh) first.
    liveNow = live
    await refresh()
    await vi.waitFor(() => expect(historyReads()).toBe(2))
    await settle()
    await registryChanged()
    await vi.waitFor(() => expect(hook.result.current.live).toEqual(live))
    expect(historyReads()).toBe(2)
    await poll()
    await poll()
    expect(historyReads()).toBe(2)
  })

  it('still gets the title when the first prompt lands before the answer that lists the Session as live', async () => {
    liveNow = []
    const { hook, poll, transcriptChanged, refresh, registryChanged } = await mount()
    const answers: { resolve: () => void }[] = []
    held = answers
    liveNow = live
    // Main reads the registry and the history before the first prompt creates the transcript...
    await refresh()
    // ...and the transcript change reaches the renderer before that answer does.
    history = titled('First prompt')
    held = undefined
    await transcriptChanged()
    expect(hook.result.current.live).toEqual([])
    asked.length = 0
    await act(async () => {
      for (const answer of answers) answer.resolve()
    })
    expect(historyReads()).toBe(0)
    await registryChanged()
    await vi.waitFor(() => expect(hook.result.current.live).toEqual(live))
    await vi.waitFor(() => expect(hook.result.current.history).toEqual(titled('First prompt')))
    await poll()
    expect(historyReads()).toBe(1)
  })
})

describe('useClaudeHome: answers out of order', () => {
  it('keeps the answer of the latest claudeHome.sessions request when an older one arrives after it', async () => {
    const { hook, refresh } = await mount()
    held = []
    history = titled('Old')
    await refresh()
    history = titled('New')
    await refresh()
    expect(held).toHaveLength(2)
    const [older, newer] = held
    newer!.resolve()
    await vi.waitFor(() => expect(hook.result.current.history).toEqual(titled('New')))
    older!.resolve()
    await settle()
    await settle()
    expect(hook.result.current.history).toEqual(titled('New'))
  })

  it('does not let an older claudeHome.sessions answer bring back a Session a newer live list dropped', async () => {
    const { hook, refresh, registryChanged } = await mount()
    held = []
    await refresh()
    // The Session ends while the full read is still on its way.
    liveNow = []
    await registryChanged()
    await vi.waitFor(() => expect(hook.result.current.live).toEqual([]))
    held[0]!.resolve()
    await settle()
    await settle()
    expect(hook.result.current.live).toEqual([])
  })

  it('a list of live Sessions read with the history does not replace the one main pushed', async () => {
    const { hook, refresh } = await mount()
    // Main sends every change of it; what the history read had may be older or newer, and the push says which.
    liveNow = []
    await refresh()
    await vi.waitFor(() => expect(historyReads()).toBe(2))
    await settle()
    expect(hook.result.current.live).toEqual(live)
    await act(async () => pushed?.({ projectRoot: ROOT, ...liveUpdate() }))
    expect(hook.result.current.live).toEqual([])
  })

  it('a Machine that does not push: an older claudeHome.live answer does not bring back a Session a newer full read dropped', async () => {
    pushes = false
    const { hook, refresh, registryChanged } = await mount()
    const answers: { resolve: () => void }[] = []
    heldLive = answers
    await registryChanged()
    expect(answers).toHaveLength(1)
    // The Session ends; a full read asked after the live one answers first.
    liveNow = []
    await refresh()
    await vi.waitFor(() => expect(hook.result.current.live).toEqual([]))
    answers[0]!.resolve()
    await settle()
    await settle()
    expect(hook.result.current.live).toEqual([])
  })
})

describe('useClaudeHome: the subscription to the live Sessions (worfy-perf ticket 05)', () => {
  const times = (channel: string) => asked.filter((each) => each === channel).length

  it('is one for every user of the Project, runs no timer, and is closed with the last of them', async () => {
    const { hook } = await mount()
    const { useClaudeHome } = await import('../../src/renderer/claude-home/useClaudeHome')
    const second = renderHook(() => useClaudeHome(ROOT))
    await settle()
    expect(times('claudeHome.watchLive')).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
    await act(async () => await vi.advanceTimersByTimeAsync(60_000))
    expect([times('claudeHome.watchLive'), times('claudeHome.live'), times('claudeHome.sessions')]).toEqual([1, 0, 1])

    hook.unmount()
    expect(times('claudeHome.unwatchLive')).toBe(0)
    second.unmount()
    expect(times('claudeHome.unwatchLive')).toBe(1)
    // What main had on its way is not kept.
    await act(async () => pushed?.({ projectRoot: ROOT, ...liveUpdate() }))
    expect(historyReads()).toBe(1)
  })

  it('a change of the registry asks for nothing while main pushes; a Machine that does not push is asked, and every UNPUSHED_MS while it has live Sessions', async () => {
    const { registryChanged, poll, hook } = await mount()
    await registryChanged()
    expect(times('claudeHome.live')).toBe(0)
    hook.unmount()

    vi.resetModules()
    pushes = false
    asked.length = 0
    const older = await mount()
    await settle()
    // Its first list came with the history.
    expect([times('claudeHome.watchLive'), times('claudeHome.live')]).toEqual([1, 0])
    await older.registryChanged()
    expect(times('claudeHome.live')).toBe(1)
    await older.poll()
    expect(times('claudeHome.live')).toBe(2)
    liveNow = []
    await older.poll()
    await vi.waitFor(() => expect(older.hook.result.current.live).toEqual([]))
    const reads = times('claudeHome.live')
    await older.poll()
    await poll()
    expect(times('claudeHome.live')).toBe(reads)
    older.hook.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('the Codex threads of the history (worfy-multi-vendor ticket 27)', () => {
  it('are asked for again every CODEX_SESSIONS_POLL_MS while main says Codex answered, and never without a Codex', async () => {
    const { CODEX_SESSIONS_POLL_MS } = await import('../../src/shared/ipc/claude-home')
    liveNow = []
    const { hook } = await mount()
    const wait = async (ms: number) => act(async () => await vi.advanceTimersByTimeAsync(ms))
    // No Codex: no poll of the whole list, however long the window stays.
    await wait(3 * CODEX_SESSIONS_POLL_MS)
    expect(historyReads()).toBe(1)
    codex = true
    hook.unmount()
    const { hook: again } = await mount()
    expect(historyReads()).toBe(2)
    // vi.waitFor of mount() moves the fake clock a little: half a period is safely before the poll.
    await wait(CODEX_SESSIONS_POLL_MS / 2)
    expect(historyReads()).toBe(2)
    await wait(CODEX_SESSIONS_POLL_MS / 2)
    expect(historyReads()).toBe(3)
    // Codex stops answering: the poll stops, without a word to the user.
    codex = false
    await wait(CODEX_SESSIONS_POLL_MS)
    expect(historyReads()).toBe(4)
    await wait(3 * CODEX_SESSIONS_POLL_MS)
    expect(historyReads()).toBe(4)
    // And the window that leaves stops it too.
    codex = true
    again.unmount()
    const { hook: third } = await mount()
    third.unmount()
    const before = historyReads()
    await wait(3 * CODEX_SESSIONS_POLL_MS)
    expect(historyReads()).toBe(before)
  })
})

describe('Codex still loading in main (worfy-multi-vendor ticket 27, round 2)', () => {
  it('asks once more after CODEX_LOADING_RETRY_MS while main says Codex is loading, and stops once it is not', async () => {
    const { CODEX_LOADING_RETRY_MS } = await import('../../src/shared/ipc/claude-home')
    liveNow = []
    codexLoading = true
    const { hook } = await mount()
    const wait = async (ms: number) => act(async () => await vi.advanceTimersByTimeAsync(ms))
    expect(historyReads()).toBe(1)
    await wait(CODEX_LOADING_RETRY_MS)
    expect(historyReads()).toBe(2)
    // Still loading: once more.
    await wait(CODEX_LOADING_RETRY_MS)
    expect(historyReads()).toBe(3)
    codexLoading = false
    await wait(CODEX_LOADING_RETRY_MS)
    expect(historyReads()).toBe(4)
    await wait(10 * CODEX_LOADING_RETRY_MS)
    expect(historyReads()).toBe(4)
    // The window that leaves while Codex loads asks nothing more.
    codexLoading = true
    hook.unmount()
    const { hook: again } = await mount()
    again.unmount()
    const before = historyReads()
    await wait(10 * CODEX_LOADING_RETRY_MS)
    expect(historyReads()).toBe(before)
  })
})
