// The fake agent's calls of one answer (worfy-agent-turn ticket 06): the script of the live turn
// (test/fixtures/agent-scripts/sequence-live.jsonl), played by the fake agent, gives three calls of one answer — the
// third a `permission` line with `messageId` — that run together, their answers out of order, as Claude Code streams
// one message per tool_use with the same id. Read as worfy reads the stream, they are one answer and one group
// `parallel` of the turn's model. No main process, no model.
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FakeReleases, fakeQueryFactory } from '../../src/main/agent/fake-query'
import type { QueryRequest } from '../../src/main/agent/session'
import { agentTurns } from '../../src/shared/agent-turn/model'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { sdkMessageToEvents } from '../../src/shared/vendors/claude/events'

const T0 = Date.UTC(2026, 11, 9, 10, 0, 0)
const s = (seconds: number): number => T0 + seconds * 1000

describe('the fake agent\'s calls of one answer', () => {
  it('a `permission` line with `messageId` is a call of that answer: three calls of one answer, the answers out of order, make one group `parallel`', async () => {
    const releases = new FakeReleases()
    const allowed: string[] = []
    const factory = fakeQueryFactory({ scriptsDir: join(import.meta.dirname, '../fixtures/agent-scripts'), script: 'sequence-live', releases })
    const request: QueryRequest = {
      prompt: (async function* () {
        yield { type: 'user', message: { role: 'user', content: 'lint and push' }, parent_tool_use_id: null, session_id: '' }
      })() as QueryRequest['prompt'],
      cwd: '/repo/example',
      resume: undefined,
      stderr: () => undefined,
      settings: DEFAULT_SETTINGS,
      canUseTool: (toolName, input) => {
        allowed.push(toolName)
        return Promise.resolve({ behavior: 'allow', updatedInput: input })
      },
    }
    const query = await factory(request)
    const events: AgentEvent[] = [{ type: 'prompt', text: 'lint and push', at: s(0) }]
    let tick = 0
    let released = false
    const iterator = query[Symbol.asyncIterator]()
    for (;;) {
      const next = await iterator.next()
      if (next.done === true) break
      tick += 1
      for (const event of sdkMessageToEvents(next.value, s(tick))) events.push({ ...event, at: s(tick) })
      if (events.some((event) => event.type === 'result')) break
      // The first release lets the calls of the second answer come.
      if (!released && events.some((event) => event.type === 'tool_use' && event.id === 'toolu_sl_sub_read')) {
        releases.release('sequence')
        released = true
      }
    }
    query.close()
    const calls = events.filter((event): event is Extract<AgentEvent, { type: 'tool_use' }> => event.type === 'tool_use' && event.parentToolUseId === null)
    expect(calls.map((call) => [call.id, call.messageId])).toEqual([
      ['toolu_sl_agent', 'msg_sl_1'],
      ['toolu_sl_lint', 'msg_sl_2'],
      ['toolu_sl_grep', 'msg_sl_2'],
      ['toolu_sl_push', 'msg_sl_2'],
    ])
    expect(allowed).toEqual(['Bash'])
    // The answers come in another order than the calls.
    const answers = events.flatMap((event) => (event.type === 'tool_result' && event.parentToolUseId === null ? [event.toolUseId] : []))
    expect(answers).toEqual(['toolu_sl_agent', 'toolu_sl_push', 'toolu_sl_grep', 'toolu_sl_lint'])
    const [turn] = agentTurns(events)
    expect(turn?.sections[0]?.responses).toContainEqual({ messageId: 'msg_sl_2', calls: ['toolu_sl_lint', 'toolu_sl_grep', 'toolu_sl_push'] })
    expect(turn?.sections[0]?.parallel).toEqual([['toolu_sl_lint', 'toolu_sl_grep', 'toolu_sl_push']])
  })
})
