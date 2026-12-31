// A phone as a screen of the Assistant over real link services (worfy-mobile ticket 07; ADR-0066 and ADR-0129, their
// Amendments of 2026-12-31): a computer, phones and a second computer in one process (test/contract/link-bench.ts), 127.0.0.1
// only. A phone is one by the `ios` of its own `hello`. Here: which channels of `assistantHome.*` answer it, that Remove and a
// lower access end what it follows at once, and one question asked of two phones. What is on the screen, and what a click
// there does, is in test/contract/assistant-home-view.test.ts.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NOT_ON_A_PHONE, NOT_THE_PAIR } from '../../src/main/assistant/home/caller'
import type { HomeRecord } from '../../src/main/assistant/home/record'
import { ChatQuestions } from '../../src/main/assistant/session/question'
import { assistantHomeHandlers } from '../../src/main/ipc/assistant-home'
import { assistantHomeActsHandlers } from '../../src/main/ipc/assistant-home-acts'
import { assistantHomeMoveHandlers } from '../../src/main/ipc/assistant-home-move'
import { assistantHomeViewHandlers } from '../../src/main/ipc/assistant-home-view'
import { defineHandler } from '../../src/main/ipc/index'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import { NO_OFFER } from '../../src/shared/assistant/intro'
import type { AssistantView } from '../../src/shared/assistant/window'
import { assistantAnswer } from '../../src/shared/ipc/assistant'
import * as itemChannels from '../../src/shared/ipc/assistant-home'
import * as actChannels from '../../src/shared/ipc/assistant-home-acts'
import * as moveChannels from '../../src/shared/ipc/assistant-home-move'
import * as viewChannels from '../../src/shared/ipc/assistant-home-view'
import { ALREADY_ANSWERED, worksOn, type PhoneScreen, type SentScreen } from '../../src/shared/ipc/assistant-home-view'
import { NO_MASKING } from '../no-masking'
import { ms } from '../time-scale'
import { LinkBench, type BenchMachine } from './link-bench'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined }, BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null } }))

const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(10_000), interval: 5 })
const idOf = (machine: BenchMachine): string => machine.service.machine.id
const refused = (why: string) => ({ ok: false, error: expect.stringContaining(why) as unknown })

let stop: (() => Promise<void>) | null = null
afterEach(async () => {
  await stop?.()
  stop = null
})

/** The view of an Assistant that is on and has nothing to show but its questions. */
const viewOf = (questions: ChatQuestions): AssistantView => ({
  on: true,
  projects: 0,
  items: [],
  snoozed: [],
  hidden: [],
  proposals: [],
  journal: [],
  conversation: [],
  summary: { since: 0, came: 0, done: 0, stopped: 0, waiting: 0, projects: [], first: [], text: { shown: null, writing: false, problem: null, rating: null } },
  usage: { today: 0, week: 0, fiveHour: null, sevenDay: null, estimate: true },
  workHours: true,
  linked: [],
  offer: { ...NO_OFFER },
  ...(questions.open().length === 0 ? {} : { questions: questions.open() }),
})

/** What a handler of a closed channel must not reach. */
const closed = new Proxy(
  {},
  {
    get: (_target, name) => () => {
      throw new Error(`reached ${String(name)}`)
    },
  },
)

/** The desk, where the Assistant works while `state.record` does not say otherwise, with every handler of `assistantHome.*`. */
async function world() {
  const state = { record: null as HomeRecord | null }
  const questions = new ChatQuestions()
  /** Who follows the section. */
  const followers = new Set<() => void>()
  const record = (): HomeRecord | null => state.record
  const home = { ...(closed as object), record } as never
  const bench: LinkBench = new LinkBench({
    ipcModules: {
      './assistant-home.ts': () => Promise.resolve(assistantHomeHandlers(new Proxy({ record } as never, { get: (target, name) => (name === 'record' ? record : Reflect.get(closed, name, target)) }))),
      './assistant-home-acts.ts': () => Promise.resolve(assistantHomeActsHandlers({ home } as never)),
      './assistant-home-move.ts': () => Promise.resolve(assistantHomeMoveHandlers({ record, move: () => closed } as never)),
      './assistant-home-view.ts': () =>
        Promise.resolve(
          assistantHomeViewHandlers({
            self: () => ({ id: idOf(desk), name: desk.service.machine.name }),
            nameOf: (machineId) => desk.service.linkedMachines().find(({ id }) => id === machineId)!.name,
            record,
            moving: () => null,
            section: () =>
              ({
                view: () => viewOf(questions),
                sources: () => ({ projects: [], items: [], lines: [], proposals: [] }),
                stepsOf: () => Promise.resolve([]),
                subscribe: (listener: () => void) => (followers.add(listener), () => void followers.delete(listener)),
              }) as never,
            sessions: () => NO_MASKING,
            summary: () => null,
            operations: () => [defineHandler(assistantAnswer, ({ requestId, optionId }) => ({ answered: questions.answer(requestId, optionId) }))],
            tell: () => Promise.reject(new Error('reached tell')),
            later: (run) => {
              const timer = setTimeout(run, 0)
              return () => clearTimeout(timer)
            },
          }),
        ),
    },
  })
  stop = async () => {
    const leaked = bench.leakedSecrets()
    questions.cancel()
    await bench.close()
    expect(leaked).toEqual([])
  }
  questions.onChange(() => {
    for (const listener of [...followers]) listener()
  })
  const desk: BenchMachine = await bench.machine('desk', { platform: 'mac' })
  desk.service.settings.set({ projectsAccess: true })
  new RemoteCalls(desk.service)

  /** A Machine linked to the desk with Full access there: its calls, and the screens it heard. `late`: it says what it is only once it is connected. */
  const linked = async (label: string, platform: 'ios' | 'windows', late = false) => {
    const machine = await bench.machine(label, { platform })
    const own = machine.service as unknown as { hello(): object }
    const real = own.hello.bind(machine.service)
    if (late) own.hello = () => ({ ...real(), platform: undefined })
    await bench.link(machine, desk)
    own.hello = real
    desk.service.settings.setLevel(idOf(machine), 'all')
    const calls = new RemoteCalls(machine.service)
    const heard: SentScreen[] = []
    calls.on('event', ({ channel, payload }: { channel: string; payload: unknown }) => {
      if (channel === 'assistantHome.changed') heard.push(payload as SentScreen)
    })
    await machine.service.connect(idOf(desk))
    // The desk knows what it is by its `hello`.
    await until(() => expect([desk.service.linkedMachines().find(({ id }) => id === idOf(machine))?.platform, calls.machines()[0]?.sharing]).toEqual([platform, 'yes']))
    return {
      machine,
      id: idOf(machine),
      heard,
      call: (channel: string, input?: unknown) => calls.call(idOf(desk), channel, input),
      asked: () => (heard.at(-1)?.screen as PhoneScreen | undefined)?.questions?.map(({ requestId }) => requestId) ?? [],
    }
  }
  /** Claude Code asks in the chat; answers the option the person picked. */
  const ask = (command: string): Promise<unknown> =>
    questions.asker.ask({ toolName: 'Bash', subject: 'Bash', title: null, description: null, blockedPath: null, suggestions: [], toolUseId: 'toolu_1', input: { command }, remember: null, signal: new AbortController().signal, options: [{ id: 'allow', kind: 'allow', label: 'Allow' }, { id: 'deny', kind: 'deny', label: 'Deny' }] } as never)
  return { state, questions, followers, desk, linked, ask }
}

/** An input each channel takes, so that its handler is what refuses it. */
const INPUTS: Readonly<Record<string, unknown>> = {
  'assistantHome.open': undefined,
  'assistantHome.steps': { messageIds: ['m-1'] },
  'assistantHome.do': { op: 'answer', input: { requestId: 'gone', optionId: 'allow' } },
  'assistantHome.tell': { idleSeconds: 60, title: 'Assistant', body: 'Hello', itemId: 'phone/1' },
  'assistantHome.items': undefined,
  'assistantHome.mark': { itemId: 'item', from: 'new', to: 'dismissed' },
  'assistantHome.serve': { version: 1, duties: { version: 1, duties: {}, rules: [], items: {} }, assistantSchedule: {} },
  'assistantHome.act': { version: 1, action: 'wake-orchestrator', itemId: 'item' },
  'assistantHome.read': { tool: 'workflow_read', args: { projectId: 'shop' } },
  'assistantHome.join': { version: 1, on: true },
  'assistantHome.yield': { version: 1 },
  'assistantHome.separate': undefined,
  'assistantHome.set': { version: 1 },
  'assistantHome.stuck': { version: 1, reason: 'No disk' },
  'assistantHome.settings': undefined,
}
/** The ones open to a phone; a channel that is not here has to refuse it. */
const OPEN = ['assistantHome.open', 'assistantHome.steps', 'assistantHome.do']
const declared = [itemChannels, actChannels, moveChannels, viewChannels]
  .flatMap((module) => Object.values(module) as unknown[])
  .flatMap((each) => (typeof each === 'object' && each !== null && 'kind' in each && each.kind === 'invoke' ? [each as unknown as { name: string; input: { safeParse(value: unknown): { success: boolean } } }] : []))

describe('the channels of the Assistant', () => {
  it('each of them stands here with an input it takes: a new one makes this red until someone says whether a phone may call it', () => {
    expect(declared.map(({ name }) => name).sort()).toEqual(Object.keys(INPUTS).sort())
    for (const { name, input } of declared) expect(input.safeParse(INPUTS[name]).success, name).toBe(true)
  })

  it('a phone with Full access: the screen is open to it, everything of the pair is closed, also when a record names it', async () => {
    const { state, linked, desk } = await world()
    const phone = await linked('phone', 'ios')
    const laptop = await linked('laptop', 'windows')
    const here = { home: idOf(desk), on: true, version: 1 }
    for (const record of [null, { ...here, partner: laptop.id }, { ...here, partner: phone.id }]) {
      state.record = record
      for (const [channel, input] of Object.entries(INPUTS)) {
        const answer = await phone.call(channel, input)
        const said = `${channel}, ${record === null ? 'no pair' : record.partner === phone.id ? 'its own pair' : 'a pair'}`
        if (channel === 'assistantHome.do') expect(answer, said).toEqual(refused(ALREADY_ANSWERED))
        else if (OPEN.includes(channel)) expect(answer, said).toMatchObject({ ok: true })
        else expect(answer, said).toEqual(refused(channel === 'assistantHome.join' ? NOT_ON_A_PHONE : NOT_THE_PAIR))
      }
    }
    // Where the Assistant works on the other computer of the pair.
    state.record = { partner: laptop.id, home: laptop.id, on: true, version: 2 }
    for (const channel of OPEN) expect(await phone.call(channel, INPUTS[channel]), channel).toEqual(refused(worksOn(laptop.machine.service.machine.name)))
  })

  it('one that says it is a phone only over the connection has the screen over that connection already', async () => {
    const { linked } = await world()
    const phone = await linked('phone', 'ios', true)
    expect(await phone.call('assistantHome.open')).toMatchObject({ ok: true })
  })

  it('a computer with Full access outside the pair is refused each of them, as before; only `join` asks no pair', async () => {
    const { linked } = await world()
    const laptop = await linked('laptop', 'windows')
    for (const [channel, input] of Object.entries(INPUTS)) expect(await laptop.call(channel, input), channel).toEqual(refused(channel === 'assistantHome.join' ? 'reached joined' : NOT_THE_PAIR))
  })
})

describe('a phone that follows the Assistant', () => {
  it('Remove ends it at once: nobody follows any more, nothing more comes, and its answer is not taken', async () => {
    const { questions, followers, desk, linked, ask } = await world()
    const phone = await linked('phone', 'ios')
    expect(await phone.call('assistantHome.open')).toMatchObject({ ok: true })
    const picked = ask('rm -rf "$DIR"/*')
    await until(() => expect(phone.asked()).toHaveLength(1))
    expect(followers.size).toBe(1)
    const [requestId] = phone.asked()
    desk.service.revoke(phone.id)
    // In the same turn: no message of the phone, and no time of a broken connection, is waited for.
    expect(followers.size).toBe(0)
    const before = phone.heard.length
    expect(await phone.call('assistantHome.do', { op: 'answer', input: { requestId, optionId: 'allow' } })).toMatchObject({ ok: false })
    expect(questions.open()).toHaveLength(1)
    questions.cancel()
    expect(await picked).not.toBe('allow')
    expect(phone.heard).toHaveLength(before)
  })

  it.each(['off', 'read'] as const)('its access set to %s ends it at once, and Full access again lets it ask anew', async (level) => {
    const { followers, desk, linked, questions, ask } = await world()
    const phone = await linked('phone', 'ios')
    await phone.call('assistantHome.open')
    desk.service.settings.setLevel(phone.id, level)
    expect(followers.size).toBe(0)
    expect(await phone.call('assistantHome.open')).toMatchObject({ ok: false })
    const picked = ask('rm -rf "$DIR"/*')
    expect(phone.heard).toEqual([])
    desk.service.settings.setLevel(phone.id, 'all')
    expect(await phone.call('assistantHome.open')).toMatchObject({ ok: true, value: { screen: { questions: [{ input: { command: 'rm -rf "$DIR"/*' } }] } } })
    questions.cancel()
    await picked
  })

  it('two phones answer one question at once: one answer counts, the other phone hears «Already answered», and the question goes from both', async () => {
    const { linked, ask } = await world()
    const phones = [await linked('phone', 'ios'), await linked('tablet', 'ios')] as const
    for (const phone of phones) expect(await phone.call('assistantHome.open')).toMatchObject({ ok: true })
    const picked = ask('rm -rf "$DIR"/*')
    await until(() => expect(phones.map((phone) => phone.asked().length)).toEqual([1, 1]))
    const [requestId] = phones[0].asked()
    const answers = await Promise.all(phones.map((phone, at) => phone.call('assistantHome.do', { op: 'answer', input: { requestId, optionId: ['allow', 'deny'][at] } })))
    const first = answers.findIndex(({ ok }) => ok)
    expect(answers[first]).toEqual({ ok: true, value: { value: { answered: true } } })
    expect(answers[1 - first]).toEqual(refused(ALREADY_ANSWERED))
    expect(await picked).toBe(['allow', 'deny'][first])
    await until(() => expect(phones.map((phone) => phone.asked())).toEqual([[], []]))
  })
})
