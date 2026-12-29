// When the text of the Assistant's Summary is written, and what the request reads (worfy-polish ticket 370;
// src/main/assistant/summary/): over Sessions whose events the test sends and a model that is a stand-in (summary-world.ts).
// The clock is a fake one: an instant of 2026-12-24, three in the night in Kyiv, as in the owner's case.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SUMMARY_EVERY_MS, SUMMARY_PAUSE_MS, SUMMARY_TIMEOUT_MS } from '../../src/main/assistant/summary/teller'
import { LOOK_BACK_MS } from '../../src/main/assistant/summary/digest'
import { SUMMARY_LOOK_MS } from '../../src/main/assistant/summary/install'
import { removeTestTree } from '../remove'
import { answers, asks, ends, prompt, says, SHOP, summaryWorld, turns, waits, type SummaryWorld } from '../summary-world'

const NIGHT = Date.UTC(2026, 11, 24, 1, 10)
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const QUESTION = 'Charge VAT on the shipping?'

let dir: string
let worlds: SummaryWorld[]
beforeEach(() => {
  vi.useFakeTimers({ now: NIGHT, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  dir = mkdtempSync(join(tmpdir(), 'worfy-summary-'))
  worlds = []
})
afterEach(() => {
  for (const each of worlds) each.stop()
  vi.useRealTimers()
  removeTestTree(dir)
})

/** A world whose tab is closed, with a Session of shop-api that asks QUESTION. */
async function world(kept?: Parameters<typeof summaryWorld>[1]): Promise<SummaryWorld> {
  const w = summaryWorld(join(dir, String(worlds.length)), kept)
  worlds.push(w)
  // The models of the Projects come in.
  await vi.advanceTimersByTimeAsync(0)
  w.session('s1')
  w.event('s1', prompt('Add VAT to the cart'))
  w.event('s1', asks('q1', QUESTION))
  return w
}

/** The same, the tab open and its first text written and shown. */
async function shown(text = 'shop-api waits for your answer about VAT on the shipping.'): Promise<SummaryWorld> {
  const w = await world()
  w.teller.open('window')
  await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
  await w.asked[0]!.answer(text)
  await vi.advanceTimersByTimeAsync(SUMMARY_EVERY_MS)
  expect(w.teller.view()).toMatchObject({ shown: { text }, writing: false, problem: null })
  expect(w.asked).toHaveLength(1)
  return w
}

const pr = (n: number) => waits({ id: `pr-${n}`, subject: { kind: 'pr', id: `o/r#${n}`, label: `o/r#${n} Change ${n}` } })

describe('the answer of the person while the tab is open (the owner’s case)', () => {
  it('marks the text at once, asks once, names the question answered, and the new text shows', async () => {
    const w = await shown()
    expect(w.asked[0]!.records).toContainEqual(expect.objectContaining({ kind: 'session', project: 'shop-api', state: 'waits for the person', questions: [QUESTION] }))

    w.event('s1', answers('q1', QUESTION, 'Yes, at 20 %'))
    await vi.advanceTimersByTimeAsync(0)
    // At once: the old text stays readable, marked whole; no request yet.
    expect(w.teller.view()).toMatchObject({ shown: { text: expect.stringContaining('waits for your answer') }, writing: true })
    expect(w.asked).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    expect(w.asked).toHaveLength(2)
    const { records } = w.asked[1]!
    expect(records).toContainEqual(expect.objectContaining({ kind: 'question the person has already answered', project: 'shop-api', question: QUESTION, answer: 'Yes, at 20 %' }))
    expect(records).toContainEqual(expect.objectContaining({ kind: 'session', state: 'works now' }))
    expect(records.filter((each) => each.state === 'waits for the person' || each.kind === 'waits for the person')).toEqual([])

    await w.asked[1]!.answer('You decided to charge VAT on the shipping; the agent works on it.')
    expect(w.teller.view()).toMatchObject({ shown: { id: 'text-2', text: 'You decided to charge VAT on the shipping; the agent works on it.' }, writing: false, problem: null })
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(w.asked).toHaveLength(2)
  })

  it('the record of the Session says that its question was answered, until the agent speaks again', async () => {
    const w = await world()
    w.event('s1', answers('q1', QUESTION, 'No'))
    w.event('s1', says('The prices come from one place. I need an answer about the shipping.'))
    w.event('s1', asks('q2', 'And on the gift wrap?'))
    w.event('s1', answers('q2', 'And on the gift wrap?', 'Yes'))
    w.teller.open('window')
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    const session = w.asked[0]!.records.find((each) => each.kind === 'session')!
    expect(session).toMatchObject({ state: 'works now', then_the_agent_said: expect.stringContaining('I need an answer'), then_the_person_answered: [{ question: 'And on the gift wrap?', answer: 'Yes' }] })
    // In the order of time: the answer comes after the words it answers.
    const fields = Object.keys(session)
    expect(fields.indexOf('then_the_person_answered')).toBeGreaterThan(fields.indexOf('then_the_agent_said'))
    expect(w.asked[0]!.instructions).toContain('never say that the agent waits for it')
    await w.asked[0]!.answer('The agent works.')
    w.event('s1', says('The gift wrap has VAT now.'))
    w.event('s1', ends())
    await vi.advanceTimersByTimeAsync(SUMMARY_EVERY_MS)
    expect(w.asked[1]!.records.find((each) => each.kind === 'session')).not.toHaveProperty('then_the_person_answered')
  })

  it('a turn the agent begins by itself: it works now, once, however much it says; its open question stays open', async () => {
    const w = await world()
    w.event('s1', answers('q1', QUESTION, 'Yes'))
    w.event('s1', says('Four agents work in the background. Shall I drop the old price list?'))
    w.event('s1', ends())
    w.event('s1', turns('idle'))
    w.teller.open('window')
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    expect(w.asked[0]!.records).toContainEqual(expect.objectContaining({ kind: 'session', state: 'ended its turn' }))
    await w.asked[0]!.answer('Four agents work.')

    w.event('s1', turns('busy'))
    await vi.advanceTimersByTimeAsync(SUMMARY_EVERY_MS)
    expect(w.asked).toHaveLength(2)
    const session = w.asked[1]!.records.find((each) => each.kind === 'session')!
    expect(session).toMatchObject({ state: 'works now', that_turn_ended_with: expect.stringContaining('Shall I drop'), then_the_agent_went_on: expect.stringContaining('by itself') })
    expect(session).not.toHaveProperty('then_the_agent_said')
    await w.asked[1]!.answer('The agent works on.')

    // Twenty minutes of one turn, a phrase a minute.
    for (let n = 0; n < 20; n++) {
      w.event('s1', says(`Agent ${n} reported.`))
      await vi.advanceTimersByTimeAsync(MINUTE)
    }
    expect(w.asked).toHaveLength(2)
    w.event('s1', ends())
    w.event('s1', turns('idle'))
    await vi.advanceTimersByTimeAsync(SUMMARY_EVERY_MS)
    expect(w.asked).toHaveLength(3)
    expect(w.asked[2]!.records).toContainEqual(expect.objectContaining({ kind: 'session', state: 'ended its turn', then_the_agent_said: 'Agent 19 reported.' }))
  })

  it('a new Session, whose message comes before its folder is known, is a change once the folder is', async () => {
    const w = await shown()
    w.event('s9', prompt('Fix the login'))
    await vi.advanceTimersByTimeAsync(0)
    expect(w.teller.view().writing).toBe(false)
    w.session('s9')
    await vi.advanceTimersByTimeAsync(0)
    expect(w.teller.view().writing).toBe(true)
  })

  it('an answer written as a plain message counts too: the request says what the agent asked and what it was told after', async () => {
    const w = await shown()
    w.event('s1', answers('q1', QUESTION, 'Yes'))
    w.event('s1', says('Shall I drop the old price list?'))
    w.event('s1', ends())
    w.event('s1', prompt('Yes, drop it'))
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    expect(w.asked[1]!.records).toContainEqual(expect.objectContaining({ kind: 'session', state: 'works now', agent_said_before: 'Shall I drop the old price list?', then_the_agent_was_told: 'Yes, drop it' }))
    expect(w.asked[1]!.instructions).toContain('whatever the agent asked before it has its answer')
  })

  it('the answer to a Ticket counts as given while its Orchestrator has not recorded it', async () => {
    const w = await shown()
    const ticket = { epic: 'cart', num: 3, title: 'Round the totals', state: 'open' as const, statusAt: '2026-12-23T10:00:00Z', blockedReason: null, waits: 'owner', question: 'Round up or down?' }
    w.workflow(SHOP.path, { tickets: [ticket] })
    w.items.push(waits({ id: 't3', source: 'ticket-waits', kind: 'waits', subject: { kind: 'ticket', id: 'cart/3', label: 'cart 03' }, text: 'Round up or down?' }))
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    expect(w.asked[1]!.records).toContainEqual(expect.objectContaining({ kind: 'waits for the person', source: 'Ticket', text: 'Round up or down?' }))
    await w.asked[1]!.answer('One question waits.')
    w.answers.push({ epic: 'cart', num: 3, at: Date.now(), state: 'open', statusAt: ticket.statusAt, blockedReason: null })
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_EVERY_MS)
    expect(w.asked[2]!.records).toContainEqual(expect.objectContaining({ kind: 'question the person has already answered', text: 'Round up or down?' }))
  })
})

describe('a move of the Assistant here (worfy-assistant-home 05)', () => {
  const came = { id: 'text-there', at: NIGHT, text: 'The text of the other Machine.', marks: [] }

  it('the text that came shows, not the one in memory, with the tab open or closed', async () => {
    const w = await shown()
    w.moved(came)
    expect(w.teller.view().shown).toMatchObject({ id: 'text-there', text: came.text })
    w.teller.close('window')
    w.moved({ ...came, id: 'text-later' })
    expect(w.teller.view().shown).toMatchObject({ id: 'text-later' })
    w.moved(undefined)
    expect(w.teller.view().shown).toBeNull()
  })

  it('a request that is out is stopped, and its answer is not written over what came', async () => {
    const w = await shown()
    w.event('s1', answers('q1', QUESTION, 'Yes'))
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    expect(w.asked).toHaveLength(2)
    // The answer is there in the same moment.
    const answered = w.asked[1]!.answer('What was asked before the move.')
    w.moved(came)
    await answered
    await vi.advanceTimersByTimeAsync(0)
    expect(w.asked[1]!.signal.aborted).toBe(true)
    expect([w.kept.value, w.teller.view().shown?.id]).toEqual([came, 'text-there'])
  })
})

describe('how many requests', () => {
  it('five changes in a row give one', async () => {
    const w = await shown()
    for (let n = 1; n <= 5; n++) {
      w.items.push(pr(n))
      w.changed()
      await vi.advanceTimersByTimeAsync(500)
      expect(w.teller.view().writing).toBe(true)
    }
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    expect(w.asked).toHaveLength(2)
    expect(w.asked[1]!.records.filter((each) => each.source === 'Pull requests')).toHaveLength(5)
    await w.asked[1]!.answer('Five pull requests wait.')
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(w.asked).toHaveLength(2)
  })

  it('changes that do not stop still give a request, and two are never closer than the spacing', async () => {
    const w = await shown()
    const at: number[] = []
    for (let second = 1; second <= 120; second++) {
      w.items.push(pr(second))
      w.changed()
      await vi.advanceTimersByTimeAsync(1_000)
      if (w.asked.length > at.length + 1) {
        at.push(Date.now())
        await w.asked.at(-1)!.answer(`Text ${second}.`)
      }
    }
    expect(at.length).toBeGreaterThanOrEqual(3)
    for (let n = 1; n < at.length; n++) expect(at[n]! - at[n - 1]!).toBeGreaterThanOrEqual(SUMMARY_EVERY_MS)
  })

  it('a change while a request is out gives one more after it; never two at once', async () => {
    const w = await shown()
    w.items.push(pr(1))
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    expect(w.asked).toHaveLength(2)
    w.items.push(pr(2))
    w.changed()
    w.items.push(pr(3))
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_EVERY_MS + SUMMARY_PAUSE_MS)
    expect(w.asked).toHaveLength(2)
    await w.asked[1]!.answer('One pull request waits.')
    // The text is there, and already marked: it does not know of the other two.
    expect(w.teller.view()).toMatchObject({ shown: { text: 'One pull request waits.' }, writing: true })
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    expect(w.asked).toHaveLength(3)
    await w.asked[2]!.answer('Three wait.')
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(w.asked).toHaveLength(3)
    expect(w.teller.view()).toMatchObject({ shown: { text: 'Three wait.' }, writing: false })
  })

  it('a closed tab asks for nothing, whatever happens; opened again, one request tells of all of it', async () => {
    const w = await world()
    await vi.advanceTimersByTimeAsync(HOUR)
    w.items.push(pr(1))
    w.changed()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(w.asked).toEqual([])
    expect(w.teller.view()).toEqual({ shown: null, writing: false, problem: null })
    w.teller.open('window')
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    expect(w.asked).toHaveLength(1)
    await w.asked[0]!.answer('A question and a pull request wait.')
    w.teller.close('window')
    w.items.push(pr(2))
    w.changed()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(w.asked).toHaveLength(1)
  })

  it('a tab closed before the pause ends takes the request with it', async () => {
    const w = await world()
    w.teller.open('window')
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS - 1)
    w.teller.close('window')
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(w.asked).toEqual([])
    expect(w.teller.view().writing).toBe(false)
  })

  it('nothing changed: the tab opened again shows the text that was, with no request', async () => {
    const w = await shown()
    w.teller.close('window')
    await vi.advanceTimersByTimeAsync(5 * MINUTE)
    w.teller.open('window')
    w.changed()
    // What an agent writes while it works is no change of the state, nor is an event that says nothing new.
    w.event('s1', says('Reading the cart'))
    await vi.advanceTimersByTimeAsync(5 * MINUTE)
    expect(w.asked).toHaveLength(1)
    expect(w.teller.view()).toMatchObject({ shown: { id: 'text-1', at: NIGHT + SUMMARY_PAUSE_MS }, writing: false })
  })

  it('what ended long ago leaves by its age without a request; what is gone before it asks for one', async () => {
    const w = await shown()
    w.event('s1', answers('q1', QUESTION, 'Yes'))
    w.event('s1', says('Done: VAT is on the shipping.'))
    w.event('s1', ends())
    w.items.push(pr(1))
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    await w.asked[1]!.answer('VAT is done; one pull request waits.')
    await vi.advanceTimersByTimeAsync(17 * HOUR)
    expect(w.asked).toHaveLength(2)
    // The pull request was merged.
    w.items.length = 0
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    // Nothing is left to tell: no request, and no text about what is gone.
    expect(w.asked).toHaveLength(2)
    expect(w.teller.view()).toEqual({ shown: null, writing: false, problem: null })
    expect(w.kept.value).toBeUndefined()
  })

  it('an answer that leaves by its age does not rename the ones that stay', async () => {
    const w = await world()
    w.event('s1', answers('q1', QUESTION, 'Yes'))
    await vi.advanceTimersByTimeAsync(HOUR)
    w.event('s1', asks('q2', 'And on the gift wrap?'))
    w.event('s1', answers('q2', 'And on the gift wrap?', 'No'))
    w.teller.open('window')
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    await w.asked[0]!.answer('Both are decided.')
    await vi.advanceTimersByTimeAsync(LOOK_BACK_MS - MINUTE)
    expect(w.asked).toHaveLength(1)
  })

  it('once all it told of left by its age, the text goes too, with no request', async () => {
    const w = await world()
    w.event('s1', answers('q1', QUESTION, 'Yes'))
    w.event('s1', says('Done.'))
    w.event('s1', ends())
    w.teller.open('window')
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    await w.asked[0]!.answer('The cart is done.')
    await vi.advanceTimersByTimeAsync(LOOK_BACK_MS + MINUTE)
    expect(w.teller.view()).toEqual({ shown: null, writing: false, problem: null })
    expect(w.kept.value).toBeUndefined()
    expect(w.asked).toHaveLength(1)
  })

  it('what changed with no word of it is found within a minute', async () => {
    const w = await shown()
    w.schedules.push({ id: 'sch', projectId: SHOP.id, name: 'Nightly audit' } as SummaryWorld['schedules'][number])
    w.runs.push({ id: 'r', plannedAt: NIGHT, kind: 'scheduled', startedAt: NIGHT, endedAt: null, outcome: null } as SummaryWorld['runs'][number])
    await vi.advanceTimersByTimeAsync(SUMMARY_LOOK_MS)
    expect(w.teller.view().writing).toBe(true)
  })

  it('a text of the process before is shown at once; a state that is the same asks for nothing', async () => {
    const before = await shown()
    const kept = before.kept.value!
    const w = await world(kept)
    expect(w.teller.view().shown).toEqual({ id: 'text-1', at: kept.at, text: kept.text })
    w.teller.open('window')
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(w.asked).toEqual([])
  })
})

describe('a request that gives no text', () => {
  it('leaves the text that was, with the reason, and is not tried again by itself', async () => {
    const w = await shown()
    w.items.push(pr(1))
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    await w.asked[1]!.fail(new Error('overloaded: «Add VAT to the cart»'))
    const stale = { shown: { id: 'text-1', at: NIGHT + SUMMARY_PAUSE_MS }, writing: false, problem: { kind: 'failed', until: null } }
    expect(w.teller.view()).toMatchObject(stale)
    w.changed()
    await vi.advanceTimersByTimeAsync(3 * HOUR)
    expect(w.asked).toHaveLength(2)
    expect(w.teller.view()).toMatchObject(stale)
    // Nothing of what was sent or answered is in the log.
    expect(w.logged).toEqual(['[assistant] the text of the Summary was not written (Error)'])

    // The next change asks again.
    w.items.push(pr(2))
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    expect(w.asked).toHaveLength(3)
    await w.asked[2]!.answer('Two pull requests wait.')
    expect(w.teller.view()).toMatchObject({ shown: { text: 'Two pull requests wait.' }, writing: false, problem: null })
  })

  it('the button asks again at once, for the same state too; pressed twice it asks once', async () => {
    const w = await shown()
    w.items.push(pr(1))
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    await w.asked[1]!.fail()
    w.teller.again()
    w.teller.again()
    expect(w.asked).toHaveLength(3)
    expect(w.teller.view().writing).toBe(true)
    await w.asked[2]!.answer('One pull request waits.')
    expect(w.teller.view()).toMatchObject({ shown: { text: 'One pull request waits.' }, problem: null })
  })

  it('the button goes where worfy itself may not: past the daily limit and the 80 % of the 5-hour window', async () => {
    const w = await shown()
    w.verdict = { ok: false, reason: 'daily-limit', wakes: 20, limit: 20, until: NIGHT + HOUR }
    w.handVerdict = { ok: true }
    w.items.push(pr(1))
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    expect(w.asked).toHaveLength(1)
    w.teller.again()
    expect(w.asked).toHaveLength(2)
    expect(w.teller.view()).toMatchObject({ writing: true })
  })

  it('the Limits hold it: no request, the reason and when they let go; not tried when they do, only at a change', async () => {
    const w = await shown()
    const until = Date.now() + HOUR
    w.verdict = { ok: false, reason: 'limits', window: 'five_hour', status: 'allowed', utilization: 0.9, until }
    w.items.push(pr(1))
    w.changed()
    await vi.advanceTimersByTimeAsync(0)
    expect(w.teller.view()).toMatchObject({ shown: { text: expect.any(String) }, writing: false, problem: { kind: 'limits', until } })
    w.verdict = { ok: true }
    await vi.advanceTimersByTimeAsync(3 * HOUR)
    expect(w.asked).toHaveLength(1)
    w.items.push(pr(2))
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    expect(w.asked).toHaveLength(2)
  })

  it('the daily limit holds it the same way, reached while the request waited too', async () => {
    const w = await shown()
    w.items.push(pr(1))
    w.changed()
    await vi.advanceTimersByTimeAsync(0)
    expect(w.teller.view().writing).toBe(true)
    w.verdict = { ok: false, reason: 'daily-limit', wakes: 20, limit: 20, until: NIGHT + 20 * HOUR }
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    expect(w.asked).toHaveLength(1)
    expect(w.teller.view()).toMatchObject({ writing: false, problem: { kind: 'daily-limit' } })
  })

  it('a request with no answer in time is stopped', async () => {
    const w = await shown()
    w.items.push(pr(1))
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS + SUMMARY_TIMEOUT_MS)
    expect(w.asked[1]!.signal.aborted).toBe(true)
    expect(w.teller.view()).toMatchObject({ writing: false, problem: { kind: 'timed-out', until: null } })
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(w.asked).toHaveLength(2)
  })

  it('an answer without words counts as none', async () => {
    const w = await shown()
    w.items.push(pr(1))
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    await w.asked[1]!.answer(' \n ')
    expect(w.teller.view()).toMatchObject({ shown: { id: 'text-1' }, problem: { kind: 'failed' } })
  })

  it('the Assistant is off: nothing goes, and a request that is out stops; on again, it is written', async () => {
    const w = await shown()
    w.items.push(pr(1))
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    w.on = false
    w.changed()
    await vi.advanceTimersByTimeAsync(0)
    expect(w.asked[1]!.signal.aborted).toBe(true)
    expect(w.teller.view()).toMatchObject({ shown: { id: 'text-1' }, writing: false, problem: { kind: 'off' } })
    w.teller.again()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(w.asked).toHaveLength(2)
    w.on = true
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    expect(w.asked).toHaveLength(3)
  })

  it('a state that cannot be read makes no request; the log names the kind of the error, never what was read', async () => {
    const w = await shown()
    w.items.push(pr(1))
    Object.defineProperty(w, 'answers', { get: () => { throw new SyntaxError(`Unexpected token in ${QUESTION}`) } })
    w.workflow(SHOP.path, { epics: [], tickets: [{ epic: 'cart', num: 7, title: 'VAT', state: 'blocked', statusAt: null }] })
    w.items.push(waits({ id: 'ticket', source: 'ticket-waits', kind: 'question', subject: { kind: 'ticket', id: 'cart/7', label: 'cart 07' } }))
    w.changed()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(w.asked).toHaveLength(1)
    expect(w.teller.view()).toMatchObject({ shown: { id: 'text-1' }, writing: false })
    expect(new Set(w.logged)).toEqual(new Set(['[assistant] the state of worfy could not be read for the Summary (SyntaxError)']))
  })

  it('a clock that went back holds no request for as long as it went', async () => {
    const w = await shown()
    vi.setSystemTime(NIGHT - 3 * HOUR)
    w.items.push(pr(1))
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_EVERY_MS)
    expect(w.asked).toHaveLength(2)
  })

  it('after stop() nothing goes and no timer is left', async () => {
    const w = await shown()
    w.items.push(pr(1))
    w.changed()
    w.stop()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(w.asked).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('the cost', () => {
  it('each request is noted as the Assistant’s, one that failed too', async () => {
    const w = await shown()
    expect(w.calls).toEqual([{ kind: 'summary', source: null, wakeId: null, model: 'claude-haiku-5-5', usage: { inputTokens: 900, outputTokens: 60, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, costUsd: 0.0004 }])
    w.items.push(pr(1))
    w.changed()
    await vi.advanceTimersByTimeAsync(SUMMARY_PAUSE_MS)
    await w.asked[1]!.fail()
    expect(w.calls).toHaveLength(2)
  })
})
