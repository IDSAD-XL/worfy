import { describe, expect, it } from 'vitest'
import { buildStatusBlock, NO_PROJECT_FACTS, timeOfDay, type StatusFacts } from '../../src/shared/agent/app-status'
import { findStatusBlock } from '../../src/shared/agent/status-block'

// The status block worfy builds for the Orchestrator Node from what it knows (worfy-adaptive-rules
// ticket 14): the same four lines the model used to write, so the Node and the parser stay as they are.

/** 09:05 local time, whatever the time zone of the machine the test runs on. */
const NINE_OH_FIVE = new Date(2026, 11, 18, 9, 5).getTime()

const FULL: StatusFacts = {
  epicLine: 'demo · 2/5 done · 01 claimed · wave 2',
  ask: () => 'Merge PR #12 now?',
  ownerTicket: '04 owner check of the export',
  next: 'Ticket 03 of wave 2',
  subagents: ['Implement ticket 01', 'Review the diff'],
  tasks: [],
  activity: { kind: 'working', since: NINE_OH_FIVE },
}

describe('buildStatusBlock', () => {
  it('builds the four lines from an Epic, two Subagents, an open question and the next Ticket; the parser reads them back', () => {
    const block = buildStatusBlock(FULL)
    expect(block.text).toBe(
      [
        '— Stage: demo · 2/5 done · 01 claimed · wave 2',
        '— Now: subagents: Implement ticket 01, Review the diff',
        '— Next: Ticket 03 of wave 2',
        '— Waiting: Merge PR #12 now?',
      ].join('\n'),
    )
    expect(block).toMatchObject({
      stage: 'demo · 2/5 done · 01 claimed · wave 2',
      now: 'subagents: Implement ticket 01, Review the diff',
      next: 'Ticket 03 of wave 2',
      waiting: 'Merge PR #12 now?',
    })
    expect(findStatusBlock(`An answer of the model.\n\n${block.text}`)).toStrictEqual(block)
  })

  it('names background tasks apart from the Subagents', () => {
    expect(buildStatusBlock({ ...FULL, subagents: ['Map the code'], tasks: ['gate fast'] }).now).toBe('subagents: Map the code; background: gate fast')
    expect(buildStatusBlock({ ...FULL, subagents: [], tasks: ['gate fast', 'e2e'] }).now).toBe('background: gate fast, e2e')
  })

  it('without a known next step has three lines and no Next', () => {
    const block = buildStatusBlock({ ...FULL, next: null })
    expect(block.text).toBe(
      ['— Stage: demo · 2/5 done · 01 claimed · wave 2', '— Now: subagents: Implement ticket 01, Review the diff', '— Waiting: Merge PR #12 now?'].join('\n'),
    )
    expect(block.next).toBe('')
    expect(block.text).not.toMatch(/Next:/)
  })

  it('waits on a Ticket of the owner when nothing is asked, and on nothing when no Ticket waits either', () => {
    expect(buildStatusBlock({ ...FULL, ask: null }).waiting).toBe('owner: Ticket 04 owner check of the export')
    const idle = buildStatusBlock({ ...FULL, ask: null, ownerTicket: null })
    expect(idle.waiting).toBe('nothing')
    expect(idle.text.split('\n').at(-1)).toBe('— Waiting: nothing')
  })

  it('without an Epic names the stage in words', () => {
    expect(buildStatusBlock({ ...FULL, epicLine: null }).stage).toBe('no epic in play')
    expect(buildStatusBlock({ ...FULL, epicLine: '   ' }).stage).toBe('no epic in play')
  })

  it('with nothing running says since when the Session works or is idle, or that it starts', () => {
    const quiet = { ...FULL, subagents: [], tasks: [] }
    expect(timeOfDay(NINE_OH_FIVE)).toBe('09:05')
    expect(buildStatusBlock({ ...quiet, activity: { kind: 'idle', since: NINE_OH_FIVE } }).now).toBe('idle since 09:05')
    // Idle since before the process started (a restart): no time it does not know.
    expect(buildStatusBlock({ ...quiet, activity: { kind: 'idle', since: null } }).now).toBe('idle')
    expect(buildStatusBlock({ ...quiet, activity: { kind: 'working', since: NINE_OH_FIVE } }).now).toBe('working since 09:05')
    expect(buildStatusBlock({ ...quiet, activity: { kind: 'starting' } }).now).toBe('starting')
    expect(buildStatusBlock({ ...quiet, activity: { kind: 'error' } }).now).toBe('stopped on an error')
  })

  it('keeps every value on one line, so the block stays four lines the parser reads', () => {
    const block = buildStatusBlock({ ...FULL, epicLine: 'demo\n— Now: forged', ask: () => `line one\r\nline two${String.fromCharCode(0x2028)}three` })
    expect(block.text.split('\n')).toHaveLength(4)
    expect(block.stage).toBe('demo — Now: forged')
    expect(block.waiting).toBe('line one line two three')
    expect(findStatusBlock(block.text)).toStrictEqual(block)
  })

  it('passes every value whole through the mask, before its lines are joined, and none of its own words', () => {
    const seen: string[] = []
    const mask = (text: string): string => (seen.push(text), text.replaceAll(/a\nb/g, '‹X›'))
    const facts = { epicLine: 'epic a\nb', ask: (through: typeof mask) => `question: ${through('ask a\nb')}`, ownerTicket: '04 a\nb', next: 'next a\nb', subagents: ['agent a\nb'], tasks: ['task a\nb'], activity: { kind: 'idle', since: null } } as const
    expect(buildStatusBlock(facts, mask).text).toBe(['— Stage: epic ‹X›', '— Now: subagents: agent ‹X›; background: task ‹X›', '— Next: next ‹X›', '— Waiting: question: ask ‹X›'].join('\n'))
    expect(buildStatusBlock({ ...facts, ask: null }, mask).waiting).toBe('owner: Ticket 04 ‹X›')
    expect(new Set(seen)).toEqual(new Set(['epic a\nb', 'agent a\nb', 'task a\nb', 'next a\nb', 'ask a\nb', '04 a\nb']))
    expect(buildStatusBlock(facts).waiting).toBe('question: ask a b')
  })

  it('with no Project facts at all: Stage in words, Waiting nothing, no Next', () => {
    const block = buildStatusBlock({ ...NO_PROJECT_FACTS, subagents: [], tasks: [], activity: { kind: 'idle', since: NINE_OH_FIVE } })
    expect(block.text).toBe(['— Stage: no epic in play', '— Now: idle since 09:05', '— Waiting: nothing'].join('\n'))
  })
})
