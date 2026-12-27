// The notices of worfy's own that quote another side (worfy-polish ticket 511, src/shared/agent/quoting-notices.ts): the
// event has the text as it came, and the transcript and its find show it with nothing hidden. What a Linked machine gets of
// them: test/contract/masking-link.test.ts.
import { describe, expect, it } from 'vitest'
import { foldTranscript } from '../../src/renderer/session/fold'
import type { AgentEvent } from '../../src/shared/agent/events'
import { mcpInputNotice, notStartedNotice, shownNotice } from '../../src/shared/agent/quoting-notices'
import { eventFindTexts } from '../../src/shared/transcript/find'

const notice = (text: string, kind: 'notification' | 'local_command' | 'user' = 'notification'): AgentEvent => ({ type: 'notice', kind, text })
/** The text of the row, and what find looks in. */
const shown = (event: AgentEvent): unknown[] => [foldTranscript([event])[0], ...eventFindTexts(event)].map((each) => (each as { text?: string } | undefined)?.text)

describe('a notice that quotes another side', () => {
  it.each([
    ['a declined form', mcpInputNotice('cap\u202Eture\n'), 'The MCP server cap\\u202Eture\\u000A asked for input'],
    ['a call that was not started', notStartedNotice('git push \u200Bniam'), 'worfy did not start "git push \\u200Bniam", though'],
  ])('%s: the text has the characters as they came, the row and find spell them out', (_name, text, words) => {
    expect(text).toMatch(/[\u202E\u200B]/u)
    const [row, found] = shown(notice(text))
    expect(row).toContain(words)
    expect(found).toBe(row)
  })

  it('any other text stays as it is: a summary may be in a script that needs its joiners', () => {
    const text = 'Conversation compacted: \u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645'
    expect(shownNotice(text)).toBe(text)
    expect(shown(notice(text))).toEqual([text, text])
    // A person's own message and a command's output that begin alike are no notice of worfy's.
    for (const kind of ['user', 'local_command'] as const) expect(shown(notice('The MCP server x\u200D', kind))).toEqual(['The MCP server x\u200D', 'The MCP server x\u200D'])
  })

  it('the result of a tool stays as it is, but that of a file change, whose paths are the Vendor\u2019s', () => {
    const results = (name: string): unknown => {
      const [row] = foldTranscript([{ type: 'tool_use', id: 't', name, input: {}, parentToolUseId: null }, { type: 'tool_result', toolUseId: 't', content: 'add /p/\u202Ea.md\nadd /p/b.md', isError: false, parentToolUseId: null }])
      return row?.kind === 'tools' ? row.calls[0]?.result?.content : undefined
    }
    expect(results('fileChange')).toBe('add /p/\\u202Ea.md\nadd /p/b.md')
    expect(results('Bash')).toBe('add /p/\u202Ea.md\nadd /p/b.md')
  })
})
