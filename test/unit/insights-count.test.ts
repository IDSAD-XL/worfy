// Which calls count as the use of a Feature (src/main/insights/usage/count.ts, worfy-insights ticket 03), through the real
// wrap() of src/main/ipc/index.ts: the handlers are stand-ins, and their channels carry the names of the contract over
// schemas that take anything, so a case says only what the count reads.
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { countUsesInto, type UseCounter } from '../../src/main/insights/usage/count'
import { registerIpc, type HandlerModule } from '../../src/main/ipc/index'
import { FEATURE_IDS, type FeatureId } from '../../src/shared/insights/schema'
import { IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'

const WINDOW = 'app://worfy/index.html'
const PULL = { projectId: 'shop-1a2b3c4d', repo: 'example/shop', number: 7 }

/** Calls `channel` with `input` of a handler that answers `answer`; what was counted. */
async function used(calls: [channel: string, input: unknown, answer: unknown][], from = WINDOW, use?: UseCounter['use']): Promise<{ results: IpcResult<unknown>[]; uses: [FeatureId, string | undefined][] }> {
  const uses: [FeatureId, string | undefined][] = []
  countUsesInto({ use: use ?? ((feature, once) => uses.push([feature, once])) })
  const results: IpcResult<unknown>[] = []
  for (const [name, input, answer] of calls) {
    const channel = { kind: 'invoke', name, input: z.any(), output: z.any(), access: 'local' }
    const handle = (): unknown => {
      if (answer instanceof Error) throw answer
      return answer
    }
    let listener: ((event: IpcMainInvokeEvent, input: unknown) => unknown) | undefined
    await registerIpc(
      {
        handle: (registered, given) => {
          expect(registered).toBe(IPC_CHANNEL_PREFIX + name)
          listener = given
        },
      },
      { modules: { stand: () => Promise.resolve([{ channel, handle }] as unknown as HandlerModule) }, isTrustedSender: () => true },
    )
    results.push((await listener!({ senderFrame: { url: from } } as unknown as IpcMainInvokeEvent, input)) as IpcResult<unknown>)
  }
  return { results, uses }
}

afterEach(() => {
  countUsesInto(null)
  vi.restoreAllMocks()
})

const ANSWERS: [FeatureId, string, unknown, done: unknown, refused?: unknown][] = [
  ['session', 'agent.send', { text: 'go' }, {}, { autopilot: { kind: 'refused', reason: 'no run' } }],
  ['autopilot', 'autopilot.start', {}, { status: 'running' }, { status: 'stopped', message: 'no gate' }],
  ['autopilot', 'autopilot.start', {}, { status: 'waiting' }, { status: 'stopped', runningElsewhere: { message: 'on Attic' } }],
  ['autopilot', 'autopilot.startNow', {}, { status: 'running' }, { status: 'stopped' }],
  ['schedules', 'schedules.create', {}, { id: 'a' }],
  ['schedules', 'schedules.accept', {}, {}],
  ['schedules', 'schedules.runNow', {}, {}],
  ['assistant', 'assistant.send', { text: 'hello' }, {}],
  ['terminal', 'terminal.input', { data: 'l' }, undefined],
  ['terminal-ai', 'terminalAi.request', {}, { ok: true, command: 'ls' }, { ok: false, reason: 'no model' }],
  ['terminal-ai', 'terminalAi.fix.run', {}, { ok: true }, { ok: false, reason: 'no error' }],
  ['browser', 'browser.navigate', {}, {}],
  ['browser', 'browser.addressed', {}, {}],
  ['pr-review', 'prReview.start', { ...PULL, files: [{}] }, { draft: {}, problem: null }, { draft: null, problem: 'the disk is full' }],
  ['pr-review', 'prReview.submit', PULL, { outcome: 'submitted' }, { outcome: 'failed', reason: 'HTTP 502' }],
  ['pr-inbox', 'prInbox.send', PULL, { results: [{ outcome: 'failed' }, { outcome: 'sent' }] }, { results: [{ outcome: 'failed' }] }],
  ['stories', 'stories.make', {}, { outcome: { status: 'story' } }, { outcome: { status: 'stopped' } }],
  ['stories', 'stories.ask', {}, { status: 'answer' }, { status: 'failed', message: 'no answer' }],
  ['epic-edit', 'epic.save', {}, { kind: 'sent', conflicts: [], notUtf8: [] }, { kind: 'already', files: ['spec.md'] }],
  ['acceptance', 'actions.ownerCheck', {}, { sessionId: 'a', text: 'b', delivery: 'sent' }],
  ['jira', 'jira.startWork', {}, { state: { kind: 'ready' } }, { state: { kind: 'failed', reason: 'HTTP 401' } }],
  ['habits', 'habits.add', {}, { habit: {} }],
  ['habits', 'habits.update', {}, { habit: {} }],
]

describe('the use of a Feature', () => {
  it.each(ANSWERS)('%s: %s that was done counts once, one that was refused or threw does not', async (feature, channel, input, done, refused) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect((await used([[channel, input, done]])).uses.map(([id]) => id)).toEqual([feature])
    expect((await used([[channel, input, new Error('it broke')]])).uses).toEqual([])
    if (refused !== undefined) expect((await used([[channel, input, refused]])).uses).toEqual([])
  })

  it('is told for each of the Features, and for no other channel', async () => {
    expect([...new Set(ANSWERS.map(([feature]) => feature)), 'machines'].sort()).toEqual([...FEATURE_IDS].sort())
    expect((await used([['projects.list', undefined, {}]], 'worfy-link://attic')).uses).toEqual([])
  })

  it('counts once a day for a terminal and a Browser, once for a pull request that is reviewed, and each other time', async () => {
    const { uses } = await used(ANSWERS.map(([, channel, input, done]) => [channel, input, done]))
    const once = uses.filter(([, key]) => key !== undefined)
    expect(once).toEqual([
      ['terminal', 'day'],
      ['browser', 'day'],
      ['browser', 'day'],
      ['pr-review', '["shop-1a2b3c4d","example/shop",7]'],
    ])
  })

  it('is not what the window did by itself', async () => {
    const { uses } = await used([
      ['terminal.input', { data: '\u001B[1;1R', reply: true }, undefined],
      ['prReview.start', { ...PULL, files: [], restart: true }, { draft: {}, problem: null }],
      ['stories.ask', { follow: true }, { status: 'answer' }],
    ])
    expect(uses).toEqual([])
    // Start over, by the button of the review: it names its files again.
    expect((await used([['prReview.start', { ...PULL, files: [{}], restart: true }, { draft: {}, problem: null }]])).uses).toHaveLength(1)
  })

  it('from a Linked machine is one of that Feature and of `machines`', async () => {
    expect((await used([['agent.send', {}, {}]], 'worfy-link://attic')).uses).toEqual([
      ['session', undefined],
      ['machines', 'day'],
    ])
  })

  it('that cannot be counted changes nothing of the answer', async () => {
    const lost = vi.fn(() => {
      throw new Error('the counter broke')
    })
    const { results } = await used([['habits.add', {}, { habit: { id: 'a' } }], ['prInbox.send', {}, { results: null }]], WINDOW, lost)
    expect(results).toEqual([{ ok: true, value: { habit: { id: 'a' } } }, { ok: true, value: { results: null } }])
    expect(lost).toHaveBeenCalledOnce()
  })
})
