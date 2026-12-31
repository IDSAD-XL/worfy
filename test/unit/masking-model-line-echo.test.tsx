// worfy-habits ticket 04, the chat's store: Claude Code's echo of the user's message and the turns of a transcript file
// hold the text the model got, MODEL_LINE with it; the store compares them with the message the person sent without it,
// so the message shows once. The cut itself and the history readers: test/unit/masking-model-line-history.test.ts.
import { beforeEach, describe, expect, it } from 'vitest'
import { acceptAgentEvent, useSessionLogs } from '../../src/renderer/session/store'
import type { AgentEvent } from '../../src/shared/agent/events'
import { joinPastAndLive, typed } from '../../src/shared/chat/past-and-live'
import { MODEL_LINE } from '../../src/shared/masking/model-line'
import { mainThreadEvents, parseTranscriptLines } from '../../src/shared/transcript/parse'

const OWN = 'deploy with ‹API_KEY_1›'
const WITH_LINE = `${OWN}\n\n${MODEL_LINE}`

const userNotices = (sessionId: string): string[] =>
  (useSessionLogs.getState().logs[sessionId]?.events ?? []).flatMap((event) => (event.type === 'notice' && event.kind === 'user' ? [event.text] : []))

// Each test, and each repeat of it, starts from an empty store.
beforeEach(() => {
  useSessionLogs.setState({ logs: {} })
})

describe('the live chat', () => {
  it('drops the echo of a message whose record carries MODEL_LINE: one message, not two', () => {
    acceptAgentEvent({ sessionId: 'masked-echo', event: { type: 'prompt', text: OWN } })
    acceptAgentEvent({ sessionId: 'masked-echo', event: { type: 'notice', kind: 'user', text: WITH_LINE } })
    expect(userNotices('masked-echo')).toEqual([OWN])
  })

  it('drops the echo of a message the person ended with the sentence themselves, the line given before', () => {
    acceptAgentEvent({ sessionId: 'own-sentence', event: { type: 'prompt', text: WITH_LINE } })
    acceptAgentEvent({ sessionId: 'own-sentence', event: { type: 'notice', kind: 'user', text: WITH_LINE } })
    expect(userNotices('own-sentence')).toEqual([WITH_LINE])
  })

  it('shows a record with MODEL_LINE that is no echo as the owner text', () => {
    acceptAgentEvent({ sessionId: 'masked-no-echo', event: { type: 'notice', kind: 'user', text: WITH_LINE } })
    expect(userNotices('masked-no-echo')).toEqual([OWN])
  })
})

describe('a transcript file joined with the live events', () => {
  it('joins a masked slash command of the file with the same live prompt: the message shows once', () => {
    const at = (n: number) => ({ uuid: `30000000-0000-4000-8000-00000000000${n}`, timestamp: `2026-12-21T10:00:0${n}.000Z`, sessionId: 's', cwd: '/p', isSidechain: false })
    const command = `<command-message>ship</command-message>\n<command-name>/ship</command-name>\n<command-args>${WITH_LINE}</command-args>`
    const past = mainThreadEvents(
      parseTranscriptLines([
        JSON.stringify({ type: 'user', ...at(1), parentUuid: null, message: { role: 'user', content: command } }),
        JSON.stringify({ type: 'assistant', ...at(2), message: { id: 'msg_2', model: 'claude-opus-5', role: 'assistant', content: [{ type: 'text', text: 'shipped' }] } }),
      ]),
    )
    const live: AgentEvent[] = [
      { type: 'notice', kind: 'user', text: `/ship ${OWN}` },
      { type: 'text', text: 'shipped', messageId: 'msg_2', parentToolUseId: null, synthetic: false },
    ]
    expect(joinPastAndLive(past, live).filter((event) => typed(event) !== null)).toHaveLength(1)
  })
})
