// How the app puts the push scheduler together (worfy-perf ticket 05): the handlers of src/main/ipc/ as they load, with
// the scheduler of the app (appPush), the notes of the transcript index and the watch of the Gate's state.
import { afterEach, describe, expect, it, vi } from 'vitest'

const gate = vi.hoisted(() => ({ watches: [] as { changed: () => void; ensure: ReturnType<typeof vi.fn> }[] }))
vi.mock('../../src/main/gate/state-watch', () => ({
  gateStateWatch: (_folder: () => string, changed: () => void) => {
    const ensure = vi.fn()
    gate.watches.push({ changed, ensure })
    return { ensure, close: () => undefined }
  },
}))

const { default: checksModule } = await import('../../src/main/ipc/checks')
await import('../../src/main/ipc/claude-home')
const { appPush } = await import('../../src/main/push/scheduler')
const { CHECKS_TOPIC } = await import('../../src/main/push/transcripts')
const { tellTranscriptChange } = await import('../../src/main/usage/transcript-index/changes')

afterEach(() => {
  appPush.dispose()
  vi.restoreAllMocks()
})

describe("the app's scheduler", () => {
  it('hears of what the transcript index tells', () => {
    const touched = vi.spyOn(appPush, 'touch')
    tellTranscriptChange({ sessions: ['s-1', 's-2'], at: Date.now() })
    expect(touched.mock.calls.map(([topic]) => topic)).toEqual(['session:s-1', 'session:s-2', CHECKS_TOPIC])
    touched.mockClear()
    tellTranscriptChange({ sessions: null, at: Date.now() })
    expect(touched.mock.calls.map(([topic]) => topic)).toEqual(['session', CHECKS_TOPIC])
  })

  it("hears of the Gate's state, whose watch each read of the checks makes sure of", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const [watch] = gate.watches
    expect(gate.watches).toHaveLength(1)
    const touched = vi.spyOn(appPush, 'touch')
    watch!.changed()
    expect(touched).toHaveBeenCalledWith(CHECKS_TOPIC)
    const handler = checksModule.find(({ channel }) => channel.name === 'checks.watch')!
    const client = { id: 1, send: () => undefined, isDestroyed: () => false, once: () => undefined }
    expect(watch!.ensure).not.toHaveBeenCalled()
    // No such Project: the read fails, after the watch.
    expect(await handler.handle({ root: '/none', branches: [] }, { event: { sender: client } as never })).toMatchObject({ result: { ok: false } })
    expect(watch!.ensure).toHaveBeenCalledOnce()
  })
})
