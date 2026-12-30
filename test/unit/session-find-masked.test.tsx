// Find in a transcript with masked values (⌘F; worfy-polish ticket 524): the chat shows the real values of Masking in place
// of the placeholders, so find counts and paints them, and a placeholder the chat does not show is not found; with «As the
// model saw it» it is the other way round. A link, raw HTML and a message with comments keep the placeholder, and find with
// them. The values stay in the window: what main is asked never has one. The work of a keystroke is counted, not timed:
// a message is parsed once, however many letters are typed.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

/** How many texts the shared markdown was read for (src/shared/markdown/visible-text.ts); react-markdown has its own copy of the plugin. */
const parsed = vi.hoisted(() => ({ texts: 0 }))
vi.mock('remark-parse', async (original) => {
  const { default: parse } = await original<{ default: (this: { parser?: unknown }, ...rest: unknown[]) => void }>()
  return {
    default(this: { parser?: (...args: unknown[]) => unknown }, ...rest: unknown[]) {
      parse.apply(this, rest)
      const real = this.parser!
      this.parser = (...args) => {
        parsed.texts += 1
        return real(...args)
      }
    },
  }
})

const { findItems, FIND_DEBOUNCE_MS, HIGHLIGHT, rowMatches, useTranscriptFind } = await import('../../src/renderer/session/transcript-find')
const { SessionFind } = await import('../../src/renderer/session/SessionFind')
const { Transcript } = await import('../../src/renderer/session/Transcript')
const { PollsContext, usePolls } = await import('../../src/renderer/polls/polls')
const { setView } = await import('../../src/renderer/session/navigation')
const { agentText } = await import('../../src/renderer/session/quote-comments')
const { parseQuoted } = await import('../../src/renderer/session/quote-comments')
type FindSource = import('../../src/renderer/session/transcript-find').FindSource

const EMAIL = 'anna.made-up@example.com'
const HOST = 'db.made-up.example'
const [EMAIL_PH, HOST_PH] = ['‹EMAIL_1›', '‹HOST_1›']
const SESSION = { vendor: 'claude' as const, id: '0d6f4c9e-1111-4222-8333-944455556666' }

const prompt = (text: string): AgentEvent => ({ type: 'notice', kind: 'user', text })
const says = (text: string, messageId = 'm1'): AgentEvent => ({ type: 'text', text, messageId, parentToolUseId: null, synthetic: false })
const thinks = (text: string): AgentEvent => ({ type: 'thinking', text, messageId: 'm0', parentToolUseId: null })

class Highlight {
  readonly ranges: Range[]
  constructor(...ranges: Range[]) {
    this.ranges = ranges
  }
}
const registry = new Map<string, Highlight>()
const painted = (): string[] => (registry.get(HIGHLIGHT.all)?.ranges ?? []).map((range) => range.toString())

let asked: { channel: string; input: unknown }[]
beforeEach(() => {
  asked = []
  registry.clear()
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: async (channel: string, input: unknown) => {
      asked.push({ channel, input })
      if (channel === 'agent.maskingTable') return { ok: true, value: { values: { [EMAIL_PH]: EMAIL, [HOST_PH]: HOST } } }
      if (channel === 'claudeHome.transcriptFind') return { ok: true, value: { found: true, hits: [], total: 0, skipped: 0 } }
      return { ok: false, error: `no ${channel}` }
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { CSS?: unknown }).CSS = { highlights: registry }
  ;(globalThis as { Highlight?: unknown }).Highlight = Highlight
  document.documentElement.dataset.platform = 'mac'
  setView('session')
})
afterEach(() => {
  cleanup()
  setView('canvas')
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  delete (globalThis as { CSS?: unknown }).CSS
  delete (globalThis as { Highlight?: unknown }).Highlight
})

/** The transcript with its find bar, as SessionView.tsx and ExternalSessionPanel.tsx put them together. */
function View({ events, source }: { events: readonly AgentEvent[]; source?: FindSource }) {
  const log = useRef<HTMLDivElement>(null)
  const find = useTranscriptFind({ events, firstIndex: 0, compact: false, source, log })
  return (
    <section>
      <SessionFind find={find} />
      <Transcript events={events} find={find.transcript} logRef={log} masking={SESSION} onMasking={find.setMasking} />
    </section>
  )
}

const count = () => screen.getByTestId('session-find-count').textContent
const type = (text: string) => act(async () => void fireEvent.change(screen.getByTestId('session-find-input'), { target: { value: text } }))
async function open(events: readonly AgentEvent[], source?: FindSource): Promise<void> {
  render(<View events={events} {...(source === undefined ? {} : { source })} />)
  await waitFor(() => expect(screen.queryAllByTestId('masked-value').length).toBeGreaterThan(0))
  await act(async () => void fireEvent.keyDown(document.body, { key: 'f', code: 'KeyF', metaKey: true }))
}

describe('find over masked values', () => {
  const TALK = [prompt(`write to ${EMAIL_PH}`), says(`I wrote to **${EMAIL_PH}** from \`${HOST_PH}\`.`)]

  it('counts and paints the real value the chat shows, a query over its edge too, and not the placeholder', async () => {
    await open(TALK)
    await type('anna.made-up')
    expect(count()).toBe('2 of 2')
    expect(painted()).toEqual(['anna.made-up', 'anna.made-up'])
    await type(`to ${EMAIL} from ${HOST}`)
    expect(count()).toBe('1 of 1')
    expect(painted()).toEqual([`to ${EMAIL} from ${HOST}`])
    await type('EMAIL_1')
    expect(count()).toBe('No matches')
    expect(painted()).toEqual([])
  })

  it('counts and paints the placeholders with «As the model saw it», and the values again when it is off', async () => {
    await open(TALK)
    await type('anna')
    expect(count()).toBe('2 of 2')
    const toggle = screen.getByRole('button', { name: 'As the model saw it' })
    await act(async () => void fireEvent.click(toggle))
    expect(count()).toBe('No matches')
    await type('EMAIL_1')
    expect(count()).toBe('2 of 2')
    expect(painted()).toEqual(['EMAIL_1', 'EMAIL_1'])
    await act(async () => void fireEvent.click(toggle))
    expect(count()).toBe('No matches')
  })

  // worfy-live-blocks ticket 04: the titles and options of a poll are plain text with values in it, the rest is Markdown.
  it('counts and paints them in a poll, in its titles, its options and its advice', async () => {
    const events: AgentEvent[] = [
      { type: 'tool_use', id: 'toolu_skill', name: 'Skill', input: { skill: 'worfy:grilling' }, parentToolUseId: null },
      says(`\u2753 **Q1** - **Mail to ${EMAIL_PH}**: Who gets what **${EMAIL_PH}** gets?\n\n- (a) ${EMAIL_PH} - ${EMAIL_PH} asked\n- (b) nobody\n\n\u27a1\ufe0f (a), ${EMAIL_PH} asked for it.`),
    ]
    function Chat() {
      const log = useRef<HTMLDivElement>(null)
      const polls = usePolls({ events, whole: true, session: 'p/n/s', sessionId: 's', refusal: null })
      const find = useTranscriptFind({ events, firstIndex: 0, compact: false, source: undefined, log, polls })
      return (
        <PollsContext.Provider value={polls}>
          <SessionFind find={find} />
          <Transcript events={events} find={find.transcript} logRef={log} masking={SESSION} onMasking={find.setMasking} />
        </PollsContext.Provider>
      )
    }
    render(<Chat />)
    await waitFor(() => expect(screen.queryAllByTestId('masked-value').length).toBeGreaterThan(0))
    await act(async () => void fireEvent.keyDown(document.body, { key: 'f', code: 'KeyF', metaKey: true }))
    await type('anna.made-up')
    expect(count()).toBe('5 of 5')
    expect(painted()).toHaveLength(5)
    await type('EMAIL_1')
    expect(count()).toBe('No matches')
  })

  it('counts what stays a placeholder on the page as one: in a link, in raw HTML, in a message with comments', async () => {
    const comments = agentText([{ quote: `mail ${EMAIL_PH}`, text: `not ${EMAIL_PH}`, images: 0, time: null }], '')
    expect(parseQuoted(comments)).not.toBeNull()
    const events = [prompt(comments), says(`[mail ${EMAIL_PH}](https://example.com/) and ${HOST_PH}\n\n<div>${EMAIL_PH}</div>\n\n| a |\n|---|\n| ${HOST_PH} |`)]
    await open(events)
    await type('EMAIL_1')
    expect(painted()).toHaveLength(4)
    expect(count()).toBe('4 of 4')
    await type('anna')
    expect(count()).toBe('No matches')
    await type(HOST)
    expect(count()).toBe('2 of 2')
    expect(painted()).toHaveLength(2)
  })

  it('finds a value in closed thinking, which opens', async () => {
    await open([thinks(`ask ${EMAIL_PH}`), says(`ok ${HOST_PH}`)])
    await type('anna')
    expect(count()).toBe('1 of 1')
    expect(painted()).toEqual(['anna'])
  })

  it('tells main which of the two the chat shows, and never a value', async () => {
    const source: FindSource = { root: '/repo/alpha', sessionId: SESSION.id, earlier: 500, earlierNow: () => 500, loadEarlier: async () => undefined }
    const wait = () => act(async () => new Promise((done) => setTimeout(done, FIND_DEBOUNCE_MS + 50)))
    const log = vi.spyOn(console, 'log')
    const error = vi.spyOn(console, 'error')
    await open(TALK, source)
    await type('wrote')
    await wait()
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'As the model saw it' })))
    await wait()
    const finds = asked.filter((each) => each.channel === 'claudeHome.transcriptFind').map((each) => each.input)
    const find = { projectRoot: '/repo/alpha', sessionId: SESSION.id, query: 'wrote', before: 500 }
    expect(finds).toEqual([find, { ...find, asModel: true }])
    expect(JSON.stringify([asked.map((each) => each.input), log.mock.calls, error.mock.calls])).not.toContain('made-up')
  })
})

describe('the work of find in a long transcript', () => {
  let runs = 0

  it('parses a message once for all the letters typed, and none that cannot show the query', () => {
    const MESSAGES = 3000
    const events = Array.from({ length: MESSAGES }, (_, at) => says(`Answer ${at} of the run: mailed **${EMAIL_PH}**`, `m${at}`))
    const items = findItems(events, 0, false)
    let looked = 0
    const values = new (class extends Map<string, string> {
      override get(key: string) {
        looked += 1
        return super.get(key)
      }
    })([[EMAIL_PH, EMAIL]])
    parsed.texts = 0
    // No message has these letters in this order: nothing is parsed.
    expect(rowMatches(items, 'zzzz', false, values)).toEqual([])
    expect(parsed.texts).toBe(0)
    for (const needle of ['an', 'ann', 'anna', 'anna.', 'anna.m']) expect(rowMatches(items, needle, false, values).length).toBeGreaterThanOrEqual(MESSAGES)
    expect(parsed.texts).toBe(MESSAGES)
    // One look a query at each placeholder, and one more when the message is parsed.
    expect(looked).toBeLessThanOrEqual(MESSAGES * 7)
    // A new table is read anew; the texts without a placeholder are not.
    // The texts are new in each run: the page's cache of texts without a value outlives a test.
    const plain = findItems([says(`no value here at all ${(runs += 1)}`), says(`with ${EMAIL_PH}`, 'm2')], 0, false)
    parsed.texts = 0
    rowMatches(plain, 'al', false, new Map([[EMAIL_PH, 'alma@example.com']]))
    rowMatches(plain, 'al', false, new Map([[EMAIL_PH, 'olga-al@example.com']]))
    expect(parsed.texts).toBe(3)
  })
})
