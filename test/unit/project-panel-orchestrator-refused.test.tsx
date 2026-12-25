// The Project panel's ways to the Orchestrator when main refuses to open it (worfy-polish ticket 448): the Orchestrator's
// own Ask in Needs you and «Plan the first Epic» of In work say why in a toast of that Project, as «← Orchestrator» does.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { inWorkActions } from '../../src/renderer/project-panel/in-work-actions'
import { needsYouActions } from '../../src/renderer/project-panel/needs-you-actions'
import { toasts } from '../../src/renderer/toast/toasts'

const PROJECT = 'shop-0001'
const REASON = 'The agent process did not start.'
let answer: { ok: true; value: unknown } | { ok: false; error: string }
let asked: { channel: string; input: unknown }[]

beforeEach(() => {
  toasts.setState({ toasts: [] })
  asked = []
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      return Promise.resolve(channel === 'orchestrator.open' ? answer : { ok: false, error: `no ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

const opened = () => asked.filter((each) => each.channel === 'orchestrator.open')

describe('the Orchestrator could not be opened from the Project panel', () => {
  it.each([
    ['its Ask in Needs you', () => needsYouActions(PROJECT).openOrchestrator()],
    ['the first Epic of In work', () => inWorkActions(PROJECT).planFirstEpic()],
  ])('%s: a toast of the Project says why, one for a second press; none when it opened', async (_name, press) => {
    answer = { ok: false, error: REASON }
    press()
    press()
    await vi.waitFor(() => expect(toasts.getState().toasts).toHaveLength(1))
    expect(opened()).toEqual([
      { channel: 'orchestrator.open', input: { projectId: PROJECT } },
      { channel: 'orchestrator.open', input: { projectId: PROJECT } },
    ])
    expect(toasts.getState().toasts[0]).toMatchObject({ kind: 'error', projectId: PROJECT, text: `Could not open the Orchestrator: ${REASON}` })

    toasts.setState({ toasts: [] })
    answer = { ok: true, value: {} }
    press()
    await vi.waitFor(() => expect(opened()).toHaveLength(3))
    await Promise.resolve()
    expect(toasts.getState().toasts).toEqual([])
  })
})
