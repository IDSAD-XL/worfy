// What becomes of each channel of `assistant.*` on the Machine of a pair where the Assistant does not work
// (worfy-assistant-home ticket 03; ADR-0129; src/shared/ipc/assistant-home-view.ts, HOME_ROUTES).
import { describe, expect, it } from 'vitest'
import * as assistant from '../../src/shared/ipc/assistant'
import { HOME_OPS, HOME_ROUTES } from '../../src/shared/ipc/assistant-home-view'
import { channelOf } from '../../src/main/assistant/home/forward'

/** The channels as the contract declares them, by name. */
const declared = Object.values(assistant).flatMap((each) => (typeof each === 'object' && 'kind' in each && 'name' in each ? [each.name as string] : []))
const groupOf = (route: string): string[] => Object.entries(HOME_ROUTES).flatMap(([channel, each]) => (each === route ? [channel] : [])).sort()

describe('the groups of the channels of the Assistant', () => {
  it('every channel `assistant.*` stands in one group; a new one that stands in none makes this red', () => {
    expect(declared.length).toBeGreaterThan(20)
    expect(Object.keys(HOME_ROUTES).sort()).toEqual([...declared].sort())
  })

  it('the groups are the ones decided', () => {
    expect(groupOf('do')).toEqual(['apply', 'cardClosed', 'dismissProposal', 'forgetRule', 'item', 'newChat', 'rate', 'send', 'shown', 'snooze', 'start', 'stop', 'summary', 'undo', 'unsend'].map((op) => `assistant.${op}`))
    expect(groupOf('view')).toEqual(['assistant.changed', 'assistant.open', 'assistant.steps'])
    expect(groupOf('here')).toEqual(['assistant.pair', 'assistant.pairChange', 'assistant.pairNotes', 'assistant.reveal', 'assistant.settings', 'assistant.waiting'])
    expect(groupOf('refused')).toEqual(['assistant.answer', 'assistant.checkNow', 'assistant.configureDuty', 'assistant.jiraSite', 'assistant.offer', 'assistant.pauseAfter', 'assistant.resumeDuty'])
  })

  it('every operation goes by the schemas of its own channel', () => {
    expect(HOME_OPS.map((op) => channelOf(op).name)).toEqual(HOME_OPS.map((op) => `assistant.${op}`))
  })
})
