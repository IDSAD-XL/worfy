// The starts and ends of the Subagents of a live Codex Session (src/main/vendors/codex/subagent-events.ts, through
// items.ts; worfy-polish ticket 601): what comes out for the notifications of the Session's thread and of the Subagents'
// threads, in the order Codex sends them, and what no Codex sent: an end that never came.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CodexItems, CUT_OFF_TEXT } from '../../src/main/vendors/codex/items'
import type { ServerNotification } from '../../src/main/vendors/codex/protocol/ts/ServerNotification'
import { agentEvent, type AgentEvent } from '../../src/shared/agent/events'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures')
const MAIN = 'thr_fake_1'
const SUB = 'thr_sub_1'

const notificationsOf = (folder: string, script: string): ServerNotification[] =>
  readFileSync(join(FIXTURES, folder, `${script}.jsonl`), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as { notify?: string; params?: unknown })
    .flatMap(({ notify, params }) => (notify === undefined ? [] : [{ method: notify, params } as ServerNotification]))

/** A translator that gets each notification as the Session routes it (session.ts), and gives what matters here. */
function session(thread = MAIN): { items: CodexItems; take: (...notifications: ServerNotification[]) => AgentEvent[] } {
  const items = new CodexItems({ threadId: () => thread, cwd: () => '/fake/project', version: () => '0.166.0', model: () => 'gpt-5.5-codex', preset: () => 'auto' })
  const take = (...notifications: ServerNotification[]): AgentEvent[] =>
    notifications.flatMap((notification) => {
      const of = (notification.params as { threadId?: unknown } | undefined)?.threadId
      return typeof of === 'string' && of !== thread ? items.follow(notification) : items.take(notification)
    })
  return { items, take }
}

const said = (method: string, params: Record<string, unknown>): ServerNotification => ({ method, params }) as unknown as ServerNotification
const turn = (method: 'started' | 'completed', thread: string, id: string, status = method === 'started' ? 'inProgress' : 'completed') => said(`turn/${method}`, { threadId: thread, turn: { id, items: [], status } })
const status = (thread: string, type: string) => said('thread/status/changed', { threadId: thread, status: { type } })
const item = (phase: 'started' | 'completed', fields: Record<string, unknown>, thread = MAIN) => said(`item/${phase}`, { threadId: thread, turnId: thread === MAIN ? 'turn_1' : 'turn_s', item: fields })
const activity = (kind: string, sub = SUB, id = `act_${kind}`, thread = MAIN) =>
  item('completed', { type: 'subAgentActivity', id, kind, agentThreadId: sub, agentPath: '/root/parser', model: null, reasoningEffort: null }, thread)
const collab = (tool: string, fields: Record<string, unknown>) =>
  item('completed', { type: 'collabAgentToolCall', id: `call_${tool}`, tool, status: 'completed', senderThreadId: MAIN, receiverThreadIds: [], prompt: null, agentsStates: {}, ...fields })

/** What tells whoever lists or waits for Subagents: `subagent` and `task_activity`, in short. */
const told = (events: readonly AgentEvent[]): string[] =>
  events.flatMap((event) => {
    if (event.type === 'subagent') return [`${event.phase} ${event.taskId}${event.isBackgrounded === true ? ' background' : ''}${event.status === null ? '' : ` ${event.status}`}`]
    if (event.type === 'task_activity') return [`${event.backgrounded === true ? 'works on' : 'alive'} ${event.taskId}`]
    return event.type === 'result' ? ['result'] : []
  })

afterEach(() => {
  vi.useRealTimers()
})

describe('the Subagents of a turn that runs', () => {
  it('two Subagents: each a start and one end, in the form of Claude Code\'s, named by the thread its steps carry', () => {
    const events = session().take(...notificationsOf('codex-scripts', 'subagents-turn'))
    expect(told(events)).toEqual(['started thr_sub_a', 'started thr_sub_b', 'finished thr_sub_a completed', 'works on thr_sub_b', 'result', 'finished thr_sub_b completed'])
    const subagents = events.filter((event) => event.type === 'subagent')
    expect(subagents[0]).toEqual({ type: 'subagent', phase: 'started', taskId: 'thr_sub_a', toolUseId: 'thr_sub_a', description: 'parser', subagentType: null, status: null, summary: null, taskType: 'local_agent' })
    expect(subagents[2]).toEqual({ type: 'subagent', phase: 'finished', taskId: 'thr_sub_a', toolUseId: 'thr_sub_a', description: 'parser', subagentType: null, status: 'completed', summary: null })
    expect(events.filter((event) => event.type === 'tool_use').map((event) => event.parentToolUseId)).toEqual(['thr_sub_a', 'thr_sub_b'])
    expect(events.filter((event) => event.type === 'unknown')).toEqual([])
    for (const event of events) expect(agentEvent.safeParse(event).success).toBe(true)
  })

  it('the live recording of 0.166.0: its Subagent starts and ends once', () => {
    const recorded = notificationsOf('codex-messages', 'subagent')
    const thread = (recorded.find(({ method }) => method === 'turn/started')?.params as { threadId: string }).threadId
    const sub = '01a19fd3-0fd4-7781-a1a0-c036ecb09e8e'
    expect(told(session(thread).take(...recorded)).filter((each) => !each.startsWith('result'))).toEqual([`started ${sub}`, `finished ${sub} completed`])
  })

  it('a spawn that names its thread starts it, and the activity after it adds the name and no second start', () => {
    const { take } = session()
    take(turn('started', MAIN, 'turn_1'))
    const events = take(collab('spawnAgent', { receiverThreadIds: [SUB] }), turn('started', SUB, 'turn_s'), activity('started'), activity('started', SUB, 'again'))
    expect(events.filter((event) => event.type === 'subagent').map(({ phase, description }) => [phase, description])).toEqual([['started', null], ['started', 'parser']])
  })

  it('a wait that saw it end gives its answer; the end of its own turn after that gives no second end', () => {
    const { take } = session()
    take(turn('started', MAIN, 'turn_1'), activity('started'), turn('started', SUB, 'turn_s'))
    const waited = take(collab('wait', { agentsStates: { [SUB]: { status: 'completed', message: 'PR 140' } } }))
    expect(waited.filter((event) => event.type === 'subagent')).toMatchObject([{ phase: 'finished', status: 'completed', result: 'PR 140' }])
    expect(told(take(status(SUB, 'idle'), turn('completed', SUB, 'turn_s'), activity('completed')))).toEqual([])
  })

  it.each([
    ['completed', 'completed'],
    ['interrupted', 'stopped'],
    ['failed', 'failed'],
    ['a word worfy does not know', 'completed'],
  ])('its own turn that ended %s ends it as %s', (ended, as) => {
    const { take } = session()
    take(turn('started', MAIN, 'turn_1'), activity('started'), turn('started', SUB, 'turn_s'))
    expect(told(take(turn('completed', SUB, 'turn_s', ended)))).toEqual([`finished ${SUB} ${as}`])
  })

  it.each([
    ['closed', said('thread/closed', { threadId: SUB }), 'stopped'],
    ['in an error of its system', status(SUB, 'systemError'), 'failed'],
    ['no longer loaded', status(SUB, 'notLoaded'), 'stopped'],
  ])('its thread %s ends it', (_name, gone, as) => {
    const { take } = session()
    take(turn('started', MAIN, 'turn_1'), activity('started'), turn('started', SUB, 'turn_s'))
    expect(told(take(gone, turn('completed', SUB, 'turn_s')))).toEqual([`finished ${SUB} ${as}`])
  })

  it('one set working again is running again, by the call that did it or by its next turn', () => {
    const { take } = session()
    take(turn('started', MAIN, 'turn_1'), activity('started'), turn('started', SUB, 'turn_s'), turn('completed', SUB, 'turn_s'))
    expect(told(take(collab('followupTask', { receiverThreadIds: [SUB] }), turn('started', SUB, 'turn_s2'), turn('completed', SUB, 'turn_s2')))).toEqual([`started ${SUB}`, `finished ${SUB} completed`])
    expect(told(take(turn('started', SUB, 'turn_s3')))).toEqual([`started ${SUB}`])
  })

  it('one that ended and was only told something since ends as it did, and an activity told twice counts once', () => {
    const { take } = session()
    take(turn('started', MAIN, 'turn_1'), activity('started'), turn('started', SUB, 'turn_s'), turn('completed', SUB, 'turn_s'))
    expect(told(take(activity('started')))).toEqual([])
    expect(told(take(collab('sendMessage', { receiverThreadIds: [SUB] }), turn('completed', MAIN, 'turn_1')))).toEqual([`started ${SUB}`, `finished ${SUB} completed`, 'result'])
  })

  it('a child Codex starts by itself and a Subagent of a Subagent give none, as in the history', () => {
    const { take } = session()
    take(turn('started', MAIN, 'turn_1'), activity('started'))
    expect(told(take(turn('started', 'thr_service', 'turn_x'), activity('started', 'thr_nested', 'act_n', SUB), turn('completed', 'thr_service', 'turn_x')))).toEqual([])
  })
})

describe('a Subagent whose end Codex does not send', () => {
  const begin = (...more: ServerNotification[]) => {
    const { items, take } = session()
    take(turn('started', MAIN, 'turn_1'), activity('started'), ...more)
    return { items, take }
  }

  it('an interrupted turn ends every one, before its result', () => {
    const { items, take } = begin(turn('started', SUB, 'turn_s'))
    expect(told(take(turn('completed', MAIN, 'turn_1', 'interrupted')))).toEqual([`finished ${SUB} stopped`, 'result'])
    expect(items.subagents.outlive).toBe(false)
  })

  it('a turn that completed ends one with no turn of its own, and leaves one that works as a background task', () => {
    expect(told(begin().take(turn('completed', MAIN, 'turn_1')))).toEqual([`finished ${SUB} stopped`, 'result'])
    const { items, take } = begin(turn('started', SUB, 'turn_s'))
    expect(told(take(turn('completed', MAIN, 'turn_1')))).toEqual([`works on ${SUB}`, 'result'])
    expect(items.subagents.outlive).toBe(true)
    // The next turn does not tell it again, and an Interrupt of that one ends it.
    expect(told(take(turn('started', MAIN, 'turn_2'), turn('completed', MAIN, 'turn_2')))).toEqual(['result'])
    expect(told(take(turn('started', MAIN, 'turn_3'), turn('completed', MAIN, 'turn_3', 'interrupted')))).toEqual([`finished ${SUB} stopped`, 'result'])
  })

  it('one an Interrupt ended is told something later: the turn it never ended does not make it work again', () => {
    const { items, take } = begin(turn('started', SUB, 'turn_s'), turn('completed', MAIN, 'turn_1', 'interrupted'))
    expect(told(take(turn('started', MAIN, 'turn_2'), collab('sendMessage', { receiverThreadIds: [SUB] }), turn('completed', MAIN, 'turn_2')))).toEqual([`started ${SUB}`, `finished ${SUB} stopped`, 'result'])
    expect(items.subagents.outlive).toBe(false)
  })

  it('one whose thread fell idle has ended its turn: the end of the Session\'s turn ends it as completed', () => {
    expect(told(begin(turn('started', SUB, 'turn_s'), status(SUB, 'idle')).take(turn('completed', MAIN, 'turn_1')))).toEqual([`finished ${SUB} completed`, 'result'])
    // Idle before its first turn says nothing.
    expect(told(begin(status(SUB, 'idle')).take(turn('completed', MAIN, 'turn_1')))).toEqual([`finished ${SUB} stopped`, 'result'])
  })

  it.each([
    ['completed', 'completed'],
    ['failed', 'failed'],
    ['interrupted', 'stopped'],
  ])('one whose whole turn, %s, went by before the Session\'s thread named it ends as that turn did', (ended, as) => {
    const { take } = session()
    take(turn('started', MAIN, 'turn_1'), turn('started', SUB, 'turn_s'), status(SUB, 'idle'), turn('completed', SUB, 'turn_s', ended), activity('started'))
    expect(told(take(turn('completed', MAIN, 'turn_1')))).toEqual([`finished ${SUB} ${as}`, 'result'])
  })

  it('an error that ends the Session\'s turn leaves one that works, as a completed turn does', () => {
    const error = said('error', { threadId: MAIN, turnId: 'turn_1', willRetry: false, error: { message: 'Overloaded.', codexErrorInfo: null } })
    expect(told(begin(turn('started', SUB, 'turn_s')).take(error))).toEqual([`works on ${SUB}`, 'result'])
  })

  it('one that works on gives a sign of life once a minute at most, and endAll ends it', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_793_000_000_000 })
    const { items, take } = begin(turn('started', SUB, 'turn_s'), turn('completed', MAIN, 'turn_1'))
    const step = item('started', { type: 'agentMessage', id: 'msg', text: '' }, SUB)
    expect(told(take(step))).toEqual([])
    vi.setSystemTime(1_793_000_061_000)
    expect(told(take(step, step))).toEqual([`works on ${SUB}`])
    expect(told(items.subagents.endAll())).toEqual([`finished ${SUB} stopped`])
    expect(items.subagents.outlive).toBe(false)
    expect(told(take(turn('completed', SUB, 'turn_s')))).toEqual([])
  })

  it('its open call is over with its turn, before its own end', () => {
    const command = { type: 'commandExecution', id: 'cmd_s', command: 'pnpm test', cwd: '/fake/project', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null }
    const { take } = begin(turn('started', SUB, 'turn_s'), item('started', command, SUB))
    expect(take(turn('completed', SUB, 'turn_s', 'interrupted'))).toMatchObject([{ type: 'tool_result', toolUseId: 'cmd_s', content: CUT_OFF_TEXT, cutOff: true }, { type: 'subagent', phase: 'finished' }])
  })
})
