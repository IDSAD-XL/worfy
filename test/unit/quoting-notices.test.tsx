// The notices of worfy's own that quote another side (worfy-polish ticket 511, src/shared/agent/quoting-notices.ts): the
// event has the text as it came, and the transcript and its find show it with nothing hidden. What a Linked machine gets of
// them: test/contract/masking-link.test.ts.
import { describe, expect, it } from 'vitest'
import { sequenceOf } from '../../src/renderer/agent-turn/sequence'
import { transcriptText } from '../../src/renderer/find/search-index'
import { foldTranscript } from '../../src/renderer/session/fold'
import { agentTurns } from '../../src/shared/agent-turn/model'
import { agentEvent, type AgentEvent } from '../../src/shared/agent/events'
import { mcpInputNotice, notStartedNotice, quotingNotice } from '../../src/shared/agent/quoting-notices'
import { eventFindTexts } from '../../src/shared/transcript/find'
import { inZone } from '../zone'

const notice = (text: string, kind: 'notification' | 'local_command' | 'user' = 'notification'): AgentEvent => ({ type: 'notice', kind, text })
/** The text of the row, and what the find of the transcript and the Canvas search look in. */
const shown = (event: AgentEvent): unknown[] => [foldTranscript([event])[0], ...eventFindTexts(event), { text: transcriptText([event]) }].map((each) => (each as { text?: string } | undefined)?.text)

describe('a notice that quotes another side', () => {
  it.each([
    ['a declined form', mcpInputNotice('cap\u202Eture\n'), 'The MCP server cap\\u202Eture\\u000A asked for input'],
    ['a call that was not started', notStartedNotice('git push \u200Bniam'), 'worfy did not start "git push \\u200Bniam", though'],
  ])('%s: the text has the characters as they came, the row, find and the Canvas search spell them out', (_name, text, words) => {
    expect(text).toMatch(/[\u202E\u200B]/u)
    const [row, ...found] = shown(quotingNotice(text))
    expect(row).toContain(words)
    expect(found).toEqual([row, row])
  })

  it('any other text stays as it is: a summary may be in a script that needs its joiners', () => {
    const text = 'Conversation compacted: \u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645'
    expect(shown(notice(text))).toEqual([text, text, text])
    // A person's own message and a command's output that begin alike are no notice of worfy's.
    const alike = 'The MCP server x\u200D'
    for (const kind of ['user', 'local_command'] as const) expect(shown(notice(alike, kind))).toEqual([alike, alike, alike])
  })

  it('the result of a tool stays as it is, but that of a file change, whose paths are the Vendor\u2019s', () => {
    const results = (name: string): unknown => {
      const [row] = foldTranscript([{ type: 'tool_use', id: 't', name, input: {}, parentToolUseId: null }, { type: 'tool_result', toolUseId: 't', content: 'add /p/\u202Ea.md\nadd /p/b.md', isError: false, parentToolUseId: null }])
      return row?.kind === 'tools' ? row.calls[0]?.result?.content : undefined
    }
    expect(results('fileChange')).toBe('add /p/\\u202Ea.md\nadd /p/b.md')
    expect(results('Bash')).toBe('add /p/\u202Ea.md\nadd /p/b.md')
    // The Sequence view shows the first line of it.
    const step = (name: string): unknown => {
      const read: AgentEvent[] = [notice('go', 'user'), { type: 'tool_use', id: 't', name, input: {}, parentToolUseId: null, messageId: 'm' }, { type: 'tool_result', toolUseId: 't', content: 'add /p/\u202Ea.md\nadd /p/b.md', isError: true, parentToolUseId: null }]
      const [turn] = agentTurns(read)
      return sequenceOf(turn as never, [], { next: null }).rows.flatMap((row) => ('step' in row ? [(row.step as { resultLine: string | null }).resultLine] : []))[0]
    }
    expect(step('fileChange')).toBe('add /p/\\u202Ea.md')
    expect(step('Bash')).toBe('add /p/\u202Ea.md')
  })
})

// worfy-polish ticket 603: a notice of a wait is written on the Machine it goes on at, which may be in another time zone.
describe('a notice that names a time', () => {
  const AT = Date.UTC(2026, 11, 30, 21, 32)
  const event = (over: object = {}): AgentEvent => ({ type: 'notice', kind: 'notification', text: 'worfy: waiting for the Limits, they reset at 23:32', time: { at: AT, words: '23:32' }, at: AT - 3_600_000, ...over }) as AgentEvent

  it('shows it by the clock of the window, in the row, find and the Canvas search; another day has its date', () => {
    inZone('America/New_York', () => {
      const text = 'worfy: waiting for the Limits, they reset at 16:32'
      expect(shown(event())).toEqual([text, text, text])
    })
    // Past midnight there: the date goes with it.
    inZone('Asia/Kolkata', () => expect(shown(event({ at: AT - 6 * 3_600_000 }))[0]).toBe('worfy: waiting for the Limits, they reset at 2026-12-31 03:02'))
  })

  it('an event without the number, from an older build, shows its text, and so does one whose words are not in the text', () => {
    inZone('America/New_York', () => {
      expect(shown(event({ time: undefined }))[0]).toBe('worfy: waiting for the Limits, they reset at 23:32')
      expect(shown(event({ time: { at: AT, words: '11:11' } }))[0]).toBe('worfy: waiting for the Limits, they reset at 23:32')
      // As a Linked machine gets it when Masking cannot read its settings.
      expect(shown(event({ text: 'Not shown here', time: { at: AT, words: 'Not shown here' } }))[0]).toBe('Not shown here')
    })
  })

  it('the words twice in a text: the last ones are the time', () => {
    inZone('America/New_York', () => expect(shown(event({ text: 'worfy: the branch 23:32, next try at 23:32' }))[0]).toBe('worfy: the branch 23:32, next try at 16:32'))
  })

  it('passes the check of the events on its way to the window', () => {
    expect(agentEvent.parse(event())).toEqual(event())
  })
})
