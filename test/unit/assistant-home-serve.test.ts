// The parts by which the Assistant works in the Projects of the other Machine of its pair (worfy-assistant-home ticket 04):
// when the home sends its duties, when the other Machine runs the closed list, what the home says when it got no answer, and
// what the two keep. How they work together is test/contract/assistant-home-acts.test.ts and
// test/contract/assistant-home-serve-app.test.ts.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { ActionJournalLine } from '../../src/shared/assistant/actions'
import type { DutyMemory } from '../../src/shared/assistant/duty-memory'
import { noAnswer } from '../../src/shared/ipc/linked'
import type { IpcResult } from '../../src/shared/ipc/channels'
import { actionJournalFile, onActionJournalLine } from '../../src/main/assistant/actions/journal'
import { Duties } from '../../src/main/assistant/duties/duties'
import type { AssistantMemory } from '../../src/main/assistant/duties/memory'
import { followEscalations, PartnerItems, type PartnerFile } from '../../src/main/assistant/home/partner-items'
import type { HomeRecord } from '../../src/main/assistant/home/record'
import { accessOfMachine, type PartnerAccess } from '../../src/main/assistant/home/access'
import { actThere, dutiesFor, PairServing, PartnerServe, SERVE_RETRY_MS, type Served } from '../../src/main/assistant/home/serve'
import { composeAssistant } from '../../src/main/assistant/session/runner'
import { removeTestTree } from '../remove'

const temp = mkdtempSync(join(tmpdir(), 'worfy-assistant-serve-unit-'))
afterAll(() => removeTestTree(temp))

const [MAC, PC] = ['mac', 'pc']
const NONE: DutyMemory = { duties: {}, rules: [], items: {} }
const settled = (): Promise<void> => new Promise((done) => setImmediate(done))

describe('the duties on their way to the other Machine', () => {
  const world = () => {
    const state = { record: { partner: PC, home: MAC, on: true, version: 1 } as HomeRecord | null, agreed: true, access: 'full' as PartnerAccess, epoch: 1, duties: NONE as DutyMemory | Error }
    const answers: ((answer: IpcResult<unknown>) => void)[] = []
    const inputs: { version: number; duties: DutyMemory }[] = []
    const due: { run: () => void; ms: number; cancelled: boolean }[] = []
    const said: string[] = []
    const serve = new PartnerServe({
      record: () => state.record,
      agreed: () => state.agreed,
      link: () => ({ name: 'PC', access: state.access, epoch: state.epoch }),
      call: (_machine, _channel, input) => {
        inputs.push(input as never)
        return new Promise((answer) => answers.push(answer))
      },
      settings: () => {
        if (state.duties instanceof Error) throw state.duties
        return { duties: state.duties, assistantSchedule: {} }
      },
      later: (run, ms) => {
        const timer = { run, ms, cancelled: false }
        due.push(timer)
        return () => void (timer.cancelled = true)
      },
      log: (message) => void said.push(message),
    })
    const answer = async (result: IpcResult<unknown> = { ok: true, value: { version: 1 } }): Promise<void> => {
      answers.shift()!(result)
      await settled()
    }
    return { state, serve, inputs, answer, due, said }
  }

  it('one call at a time: what changed during it goes after it, the last state once', async () => {
    const { state, serve, inputs, answer } = world()
    serve.look()
    for (const pauseAfter of [3, 4, 5]) {
      state.duties = { ...NONE, pauseAfter }
      serve.look()
    }
    expect(inputs).toHaveLength(1)
    await answer()
    expect(inputs.map((input) => input.duties.pauseAfter)).toEqual([undefined, 5])
    await answer()
    serve.look()
    expect(inputs).toHaveLength(2)
  })

  it('a new version of the record sends them again, once the other Machine holds it: it takes them under its own version alone', async () => {
    const { state, serve, inputs, answer } = world()
    serve.look()
    await answer()
    Object.assign(state, { record: { ...state.record!, version: 2 }, agreed: false })
    serve.look()
    expect(inputs).toHaveLength(1)
    state.agreed = true
    serve.look()
    expect(inputs.map((input) => input.version)).toEqual([1, 2])
  })

  it('what changed during a call that was refused goes at once, not after the wait for its retry', async () => {
    const { state, serve, inputs, answer, due } = world()
    serve.look()
    state.record = { ...state.record!, version: 2 }
    serve.look()
    await answer({ ok: false, error: 'assistantHome.serve failed: another version' })
    expect(inputs.map((input) => input.version)).toEqual([1, 2])
    // The same input again is refused for the same reason: it waits.
    await answer({ ok: false, error: 'assistantHome.serve failed: not now' })
    expect([inputs.length, due.length]).toEqual([2, 1])
  })

  it('the next pair with the same Machine over the same connection gets them anew, also when the first one ended under a call', async () => {
    const { state, serve, inputs, answer } = world()
    const { record } = state
    const again = (): void => {
      for (const next of [null, record]) {
        state.record = next
        serve.look()
      }
    }
    serve.look()
    await answer()
    again()
    expect(inputs).toHaveLength(2)
    again()
    await answer()
    expect(inputs).toHaveLength(3)
    again()
    await answer({ ok: false, error: 'assistantHome.serve failed: no pair' })
    expect(inputs).toHaveLength(4)
    await answer()
    serve.look()
    expect(inputs).toHaveLength(4)
  })

  it('a worfy that does not know the channel is asked again over another connection alone; one that does not know an input, with another input', async () => {
    const { state, serve, inputs, answer, due, said } = world()
    serve.look()
    await answer({ ok: false, error: 'assistantHome.serve: not open to Linked machines' })
    state.duties = { ...NONE, pauseAfter: 3 }
    serve.look()
    expect([inputs.length, due, said.length]).toEqual([1, [], 1])
    state.epoch = 2
    serve.look()
    await answer({ ok: false, error: 'assistantHome.serve: invalid input\nduties: a mode it does not know' })
    serve.look()
    expect([inputs.length, due]).toEqual([2, []])
    state.duties = { ...NONE, pauseAfter: 4 }
    serve.look()
    expect(inputs).toHaveLength(3)
  })

  it('no item of the home is named in them: neither among the counted ones, nor as the one a rule came from', () => {
    const rule = { duty: 'work-stalled', projectId: `${PC}/docs`, source: 'session', kind: 'waiting', text: 'Do not show it in docs', createdAt: 1 }
    const counted = { duty: 'work-stalled', shownAt: 1 }
    const memory = { ...NONE, rules: [{ ...rule, from: 'a private text' }, { ...rule, from: `${PC}/d1` }], items: { 'a private text': counted, [`${PC}/d1`]: counted } } as unknown as DutyMemory
    expect(dutiesFor(PC, memory)).toMatchObject({ rules: [{ ...rule, from: '' }, { ...rule, from: `${PC}/d1` }], items: { [`${PC}/d1`]: counted } })
    expect(JSON.stringify(dutiesFor(PC, memory))).not.toContain('a private text')
  })

  // worfy-assistant-home ticket 05: what no Linked machine sees, and a token in the words of a rule.
  it('what is of a Project the other Machine does not see stays; a duty chosen for it alone goes turned off', () => {
    const counters = { shown: 0, accepted: 0, declined: 0, ignored: 0, liked: 0, disliked: 0 }
    const [secret, rule] = [`ghp_${'a'.repeat(36)}`, { id: 'r', duty: 'work-stalled' as const, source: 'autopilot' as const, kind: 'run-stopped', createdAt: 1, from: `${PC}/d1` }]
    const memory: DutyMemory = {
      duties: { 'work-stalled': { counters, streak: 0, projects: ['demo'] }, 'waits-for-user': { counters, streak: 0, projects: ['demo', 'docs'] } },
      rules: [{ ...rule, projectId: 'demo', text: 'a demo rule' }, { ...rule, projectId: 'docs', text: `not ${secret}` }],
      items: {},
    }
    const sent = dutiesFor(PC, memory, (id) => id === 'demo')
    expect(sent.duties).toEqual({ 'work-stalled': { counters, streak: 0, enabled: false }, 'waits-for-user': { counters, streak: 0, projects: ['docs'] } })
    expect(sent.rules.map((each) => each.projectId)).toEqual(['docs'])
    expect(sent.rules[0]?.text).toMatch(/^not /)
    expect(JSON.stringify(sent)).not.toContain(secret)
    expect(JSON.stringify(sent)).not.toContain('demo')
  })

  it.each<[string, HomeRecord | null, PartnerAccess]>([
    ['without a pair', null, 'full'],
    ['while the Assistant works on the other Machine', { partner: PC, home: PC, on: true, version: 1 }, 'full'],
    ['while it is off', { partner: PC, home: MAC, on: false, version: 1 }, 'full'],
    ['at Read only', { partner: PC, home: MAC, on: true, version: 1 }, 'read-only'],
    ['at an access not said yet', { partner: PC, home: MAC, on: true, version: 1 }, 'unknown'],
  ])('nothing goes %s', (_when, record, access) => {
    const { state, serve, inputs } = world()
    Object.assign(state, { record, access })
    serve.look()
    expect(inputs).toEqual([])
  })

  it('a refusal, or settings that cannot be read, is tried again a minute later, by one timer; the log tells of it once', async () => {
    const { state, serve, inputs, answer, due, said } = world()
    serve.look()
    await answer({ ok: false, error: 'assistantHome.serve failed: not now' })
    expect(due.map((timer) => timer.ms)).toEqual([SERVE_RETRY_MS])
    serve.look()
    await answer({ ok: false, error: 'assistantHome.serve failed: not now' })
    expect([due.length, said.length]).toEqual([1, 1])
    state.duties = new Error('the disk refuses')
    due[0]!.run()
    expect([due.length, said.at(-1)]).toEqual([2, expect.stringContaining('the disk refuses')])
    state.duties = NONE
    due[1]!.run()
    expect(inputs).toHaveLength(3)
    await answer({ ok: false, error: 'assistantHome.serve failed: not now' })
    serve.stop()
    expect(due[2]!.cancelled).toBe(true)
    serve.look()
    expect(inputs).toHaveLength(3)
  })
})

describe('the closed list for the pair', () => {
  const BY_MAC: Served = { home: MAC, version: 1 }
  const world = (served: Served | null = null) => {
    const state = { record: { partner: MAC, home: MAC, on: true, version: 1 } as HomeRecord | null, serves: true, works: false, unread: false, served }
    const running = { starts: 0, stops: 0 }
    const serving = new PairServing({
      home: { record: () => state.record, unread: () => state.unread, servesPair: () => state.serves },
      works: () => state.works,
      store: { read: () => state.served, write: (home) => void (state.served = home) },
      start: () => {
        running.starts += 1
        return () => void (running.stops += 1)
      },
      log: () => undefined,
    })
    const on = (): boolean => running.starts > running.stops
    return { state, serving, running, on }
  }

  it('runs once, from the first settings of the home on, and after a restart by the file', () => {
    const first = world()
    first.serving.look()
    expect(first.on()).toBe(false)
    first.serving.taken(BY_MAC)
    first.serving.taken(BY_MAC)
    first.serving.look()
    expect([first.running.starts, first.state.served]).toEqual([1, BY_MAC])
    const again = world(BY_MAC)
    again.serving.look()
    expect(again.on()).toBe(true)
    // The settings of another home than the one of the record are not those in force.
    const other = world({ ...BY_MAC, home: 'laptop' })
    other.serving.look()
    expect(other.on()).toBe(false)
  })

  it('after a new record waits for the settings that come under it: the person may have changed them meanwhile', () => {
    const { state, serving, on } = world(BY_MAC)
    serving.look()
    state.record = { ...state.record!, version: 3 }
    serving.look()
    expect(on()).toBe(false)
    serving.taken({ home: MAC, version: 3 })
    expect([on(), state.served]).toEqual([true, { home: MAC, version: 3 }])
  })

  it('stops while the Machine does not serve the pair, or the Assistant works here, and keeps what it has of the home', () => {
    const { state, serving, on } = world(BY_MAC)
    serving.look()
    for (const change of [{ serves: false }, { works: true }]) {
      Object.assign(state, change)
      serving.look()
      expect([on(), state.served], JSON.stringify(change)).toEqual([false, BY_MAC])
      Object.assign(state, { serves: true, works: false })
      serving.look()
      expect(on()).toBe(true)
    }
    serving.stop()
    expect(on()).toBe(false)
  })

  it('a record that cannot be read ends nothing for good: the settings of the home stay; the end of the pair does', () => {
    const { state, serving, on } = world(BY_MAC)
    Object.assign(state, { unread: true, record: null })
    serving.look()
    expect([on(), state.served]).toEqual([false, BY_MAC])
    state.unread = false
    serving.look()
    expect([on(), state.served]).toEqual([false, null])
  })

  it('does not run by settings that were not written down', () => {
    const { serving, state, on } = world()
    Object.defineProperty(state, 'served', { get: () => null, set: () => { throw new Error('the disk refuses') } })
    expect(() => serving.taken(BY_MAC)).toThrow('the disk refuses')
    expect(on()).toBe(false)
  })
})

describe('an action asked of the other Machine', () => {
  const record: HomeRecord = { partner: PC, home: MAC, on: true, version: 1 }
  const act = (answer: IpcResult<unknown>, kept: HomeRecord | null = record, id = `${PC}/d1`) => actThere({ record: () => kept, link: () => ({ name: 'PC', access: 'full', epoch: 1 }), call: () => Promise.resolve(answer) }, 'wake-orchestrator', id)

  it('without an answer it may have been done, and that is said; a refusal is told as it is', async () => {
    await expect(act({ ok: false, error: noAnswer('assistantHome.act', 'PC') })).rejects.toThrow(/may have been done all the same/u)
    await expect(act({ ok: false, error: 'assistantHome.act: PC answered outside the contract' })).rejects.toThrow(/may have been done all the same/u)
    const refused = await act({ ok: false, error: 'assistantHome.act failed: not here' }).catch((error: Error) => error.message)
    expect(refused).toBe('not here')
  })

  it('is asked of the partner of the home alone, on an item of it', async () => {
    const never = { ok: true as const, value: 'never asked' }
    await expect(act(never, null)).rejects.toThrow(/not of the Machine/u)
    await expect(act(never, { ...record, home: PC })).rejects.toThrow(/not of the Machine/u)
    await expect(act(never, record, 'laptop/d1')).rejects.toThrow(/not of the Machine/u)
    await expect(act(never, record, 'own|item')).rejects.toThrow(/not of the Machine/u)
  })

  it('what it may do there is the least of what is known', () => {
    const machine = { online: true, sharing: 'yes', readOnly: false } as Parameters<typeof accessOfMachine>[0]
    expect(accessOfMachine(undefined)).toBe('offline')
    expect(accessOfMachine({ ...machine!, online: false })).toBe('offline')
    expect(accessOfMachine({ ...machine!, sharing: 'no', readOnly: true })).toBe('off')
    expect(accessOfMachine({ ...machine!, readOnly: true })).toBe('read-only')
    expect(accessOfMachine({ ...machine!, sharing: 'unknown' } as never)).toBe('unknown')
    expect(accessOfMachine(machine)).toBe('full')
  })
})

describe('the duties of a pair', () => {
  const dutiesOver = (memory: { now: AssistantMemory | undefined }, projects = ['shop']) =>
    new Duties({
      now: () => 1_000,
      store: {
        read: () => memory.now,
        write: (next) => {
          if (refused) throw new Error('the disk refuses')
          memory.now = structuredClone(next)
        },
      },
      projects: () => projects,
    })
  let refused = false

  it('shared(): no proposal, commitment or answer, and no scope that reads as All Projects at the home', () => {
    const memory = { now: { duties: {}, rules: [], items: {}, commitments: [{ id: 'c-1', text: 'Tell of the build', due: null, at: 1 }] } as AssistantMemory }
    const duties = dutiesOver(memory)
    duties.configure('work-stalled', { projects: ['gone'] })
    duties.configure('waits-for-user', { projects: ['shop'] })
    const shared = duties.shared()
    expect(Object.keys(shared).sort()).toEqual(['duties', 'items', 'rules'])
    expect(shared.duties['work-stalled']).not.toHaveProperty('projects')
    expect(shared.duties['waits-for-user']).toMatchObject({ projects: ['shop'] })
    // The home keeps its own.
    expect(memory.now.duties['work-stalled']).toMatchObject({ projects: ['gone'] })
  })

  it('replace(): in force at once and told of; what the file refuses changes nothing', () => {
    const duties = dutiesOver({ now: undefined })
    const heard = vi.fn()
    duties.onChange(heard)
    duties.replace({ ...NONE, pauseAfter: 9 })
    expect([duties.pauseAfter(), heard.mock.calls.length]).toEqual([9, 1])
    refused = true
    expect(() => duties.replace({ ...NONE, pauseAfter: 2 })).toThrow('the disk refuses')
    refused = false
    expect([duties.pauseAfter(), heard.mock.calls.length]).toEqual([9, 1])
  })

  it('onSaved() tells of the counters too, which onChange() does not', () => {
    const duties = dutiesOver({ now: undefined })
    const [changed, saved] = [vi.fn(), vi.fn()]
    duties.onChange(changed)
    const stop = duties.onSaved(saved)
    const item = { id: 'i', source: 'limits', projectId: null, subject: { kind: 'limit', id: 'five_hour', label: 'five_hour' }, kind: 'limit-reached', text: 'Limits', startedAt: 0, updatedAt: 0, revision: 'r', state: 'new', duty: 'work-stalled', events: 1 } as const
    duties.look([item])
    expect([changed.mock.calls.length, saved.mock.calls.length]).toEqual([0, 1])
    stop()
    duties.setPauseAfter(4)
    expect([changed.mock.calls.length, saved.mock.calls.length]).toEqual([1, 1])
  })
})

describe('what the closed list of the other Machine did not help with', () => {
  const line = (id: string, at: number): ActionJournalLine => ({ at, action: 'wake-orchestrator', by: 'main', item: id, duty: null, projectId: 'docs', itemKind: null, itemText: null, mode: null, sessionId: null, outcome: 'escalated' })
  const world = (file: PartnerFile) => {
    const kept = { file: file as PartnerFile | null }
    const items = new PartnerItems({ partner: () => PC, link: () => ({ name: 'PC', online: false, refuses: false, epoch: 0 }), call: () => Promise.reject(new Error('offline')), store: { read: () => kept.file, write: (next) => void (kept.file = next) }, log: () => undefined })
    return { kept, items }
  }
  const file = (journal: ActionJournalLine[], escalated?: string[]): PartnerFile => ({ partner: PC, snapshot: { readAt: 1, projects: [], items: [], rules: [], journal }, ...(escalated === undefined ? {} : { escalated }) })

  it('waits while the Assistant does not run or cannot take it, and is handed over once', () => {
    const { kept, items } = world(file([line('d1', 5), line('d2', 6)], ['5|d1']))
    const took: string[] = []
    let fails = true
    const stop = followEscalations(items, (id) => {
      if (fails) throw new Error('not now')
      took.push(id)
    })
    stop()
    expect(kept.file?.escalated).toEqual(['5|d1'])
    fails = false
    followEscalations(items, (id) => void took.push(id))()
    followEscalations(items, (id) => void took.push(id))()
    expect([took, kept.file?.escalated]).toEqual([[`${PC}/d2`], ['5|d1', '6|d2']])
  })

  it('a line dealt with that a snapshot leaves out is not handed over again when it is back, for as long as that Machine keeps it', () => {
    const DAY = 24 * 60 * 60_000
    const [old, hidden] = [line('d1', DAY), line('d2', 2 * DAY)]
    const at = (readAt: number, journal: ActionJournalLine[], escalated?: string[]): PartnerFile => ({ ...file(journal, escalated), snapshot: { ...file(journal).snapshot, readAt } })
    const took: string[] = []
    /** The next snapshot, by the keys kept so far. */
    const next = (readAt: number, journal: ActionJournalLine[], escalated: string[]): string[] => {
      const { kept, items } = world(at(readAt, journal, escalated))
      followEscalations(items, (id) => void took.push(id))()
      return kept.file!.escalated!
    }
    // The Project of d1 and d2 is local to its Machine for a while; another one has a new line.
    let keys = next(3 * DAY, [line('d3', 3 * DAY)], [`${old.at}|d1`, `${hidden.at}|d2`])
    keys = next(4 * DAY, [old, hidden, line('d3', 3 * DAY)], keys)
    expect(took).toEqual([`${PC}/d3`])
    // 14 days and a half after the first line: that Machine has dropped it.
    expect(next(15.5 * DAY, [line('d4', 15 * DAY)], keys)).toEqual([`${hidden.at}|d2`, `${3 * DAY}|d3`, `${15 * DAY}|d4`])
  })

  it('a file from before worfy kept them hands over none', () => {
    const { items } = world(file([line('d1', 5)]))
    const took: string[] = []
    followEscalations(items, (id) => void took.push(id))()
    expect(took).toEqual([])
  })

  it('goes to the decision to wake of the running Assistant', () => {
    const escalate = vi.fn()
    const assistant = composeAssistant({ sessions: { wake: vi.fn(), stop: () => undefined, newChat: () => undefined, tell: () => undefined, compacting: false } as never, startWake: () => ({ escalate, userMessage: () => null, stop: () => undefined }) as never, startClosedList: () => null })
    assistant!.escalate(`${PC}/d1`)
    expect(escalate.mock.calls).toEqual([[`${PC}/d1`]])
  })
})

it('a journal file tells of each line once it holds it, whichever object wrote it', () => {
  const path = join(mkdtempSync(join(temp, 'journal-')), 'journal.json')
  const heard: number[] = []
  const stop = onActionJournalLine(() => void heard.push((JSON.parse(readFileSync(path, 'utf8')) as { lines: unknown[] }).lines.length))
  const entry: ActionJournalLine = { at: 1_000, action: 'wake-orchestrator', by: 'main', item: 'i', duty: null, projectId: null, itemKind: null, itemText: null, mode: null, sessionId: null, outcome: 'escalated' }
  actionJournalFile(path, () => 1_000).append(entry)
  actionJournalFile(path, () => 1_000).append(entry)
  stop()
  actionJournalFile(path, () => 1_000).append(entry)
  expect(heard).toEqual([1, 2])
})
