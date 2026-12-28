// The chat of a Session with Masking (worfy-prompt-privacy ticket 08): the events carry placeholders, the chat shows
// the real values of its Session's table (`agent.maskingTable`, a `local` channel) with a dashed underline, and the
// placeholder the model got on hover; «As the model saw it» shows the placeholders. A window on a Linked machine
// never asks for the table: its chat keeps the placeholders. The channel is stood in for by a bridge of this test.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProductSessionContext } from '../../src/renderer/session/product-session'
import { Transcript } from '../../src/renderer/session/Transcript'
import { maskedParts, unmask } from '../../src/renderer/session/transcript-view'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { maskText } from '../../src/shared/masking/engine'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'

const KEY = ['sk', 'ant', 'api03', 'Q7mZ'.repeat(12)].join('-')
const EMAIL = 'anna.made-up@example.com'
const KEY_PH = '‹API_KEY_1›'
const EMAIL_PH = '‹EMAIL_1›'
const SESSION = { vendor: 'claude' as const, id: '0d6f4c9e-1111-4222-8333-944455556666' }

const prompt = (text: string): AgentEvent => ({ type: 'notice', kind: 'user', text })
const says = (text: string, id = 'm1'): AgentEvent => ({ type: 'text', text, messageId: id, parentToolUseId: null, synthetic: false })

let table: Record<string, string>
let calls: { channel: string; input: unknown }[]

beforeEach(() => {
  table = { [KEY_PH]: KEY, [EMAIL_PH]: EMAIL }
  calls = []
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      calls.push({ channel, input })
      return Promise.resolve(channel === 'agent.maskingTable' ? { ok: true, value: { values: { ...table } } } : { ok: true, value: {} })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

const TALK: AgentEvent[] = [prompt(`deploy with ${KEY_PH}`), says(`Done. I wrote ${KEY_PH} into \`.env\` and mailed **${EMAIL_PH}**.`)]
const tableCalls = () => calls.filter((call) => call.channel === 'agent.maskingTable')
const masked = () => [...document.querySelectorAll<HTMLElement>('[data-testid="masked-value"]')]
const toggle = () => screen.queryByRole('button', { name: 'As the model saw it' })
const log = () => screen.getByTestId('transcript').textContent ?? ''

describe('the chat of a Session with masked values', () => {
  it('shows the real values with a dashed underline, and on hover the placeholder the model got', async () => {
    render(<Transcript events={TALK} sessionId="s1" masking={SESSION} />)
    await waitFor(() => expect(masked()).toHaveLength(3))
    expect(tableCalls()).toEqual([{ channel: 'agent.maskingTable', input: SESSION }])
    expect(masked().map((value) => [value.textContent, value.title])).toEqual([
      [KEY, KEY_PH],
      [KEY, KEY_PH],
      [EMAIL, EMAIL_PH],
    ])
    for (const value of masked()) expect(value.className).toBe('w-masked')
    // The prompt, the answer's prose, its inline code and its bold text: each in place, the markdown kept.
    expect(screen.getByTestId('transcript-prompt').textContent).toContain(`deploy with ${KEY}`)
    expect(screen.getByTestId('transcript-text').querySelector('code')?.textContent).toBe('.env')
    expect(screen.getByTestId('transcript-text').querySelector('strong')?.textContent).toBe(EMAIL)
    expect(log()).not.toContain(KEY_PH)
    const css = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'renderer', 'session', 'session.css'), 'utf8')
    expect(css).toMatch(/\.w-masked\s*\{[^}]*text-decoration:[^;}]*underline[^;}]*dashed/)
  })

  it('shows the placeholders with «As the model saw it», and the real values again when it is off', async () => {
    render(<Transcript events={TALK} sessionId="s1" masking={SESSION} />)
    await waitFor(() => expect(masked()).not.toHaveLength(0))
    const button = toggle()!
    expect(button.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(button)
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(masked()).toHaveLength(0)
    expect(log()).toContain(`deploy with ${KEY_PH}`)
    expect(log()).toContain(EMAIL_PH)
    expect(log()).not.toContain(KEY)
    expect(log()).not.toContain(EMAIL)
    fireEvent.click(button)
    expect(masked()).not.toHaveLength(0)
    expect(log()).not.toContain(KEY_PH)
  })

  it('substitutes inside a code block and a thinking block too', async () => {
    const events: AgentEvent[] = [{ type: 'thinking', text: `the key is ${KEY_PH}`, messageId: 'm0', parentToolUseId: null }, says(`Run:\n\n\`\`\`sh\nexport TOKEN=${KEY_PH}\n\`\`\``)]
    render(<Transcript events={events} sessionId="s1" masking={SESSION} />)
    await waitFor(() => expect(screen.getByTestId('transcript-text').querySelector('pre')?.textContent).toContain(`export TOKEN=${KEY}`))
    fireEvent.click(screen.getByText('Thinking'))
    expect(screen.getByTestId('transcript-thinking').textContent).toContain(`the key is ${KEY}`)
  })

  it('shows the real name of an attached file read back from the transcript, and the placeholder with «As the model saw it» (worfy-polish ticket 311)', async () => {
    const sent: AgentEvent = { type: 'notice', kind: 'user', text: 'read it', attachments: [{ kind: 'file', name: `${EMAIL_PH} report.txt`, ext: 'txt' }] }
    render(<Transcript events={[sent]} sessionId="s1" masking={SESSION} />)
    const chip = () => screen.getByTestId('message-file')
    await waitFor(() => expect(chip().textContent).toBe(`TXT${EMAIL} report.txt`))
    expect(chip().title).toBe(`${EMAIL} report.txt`)
    fireEvent.click(toggle()!)
    expect(chip().textContent).toBe(`TXT${EMAIL_PH} report.txt`)
  })

  it('keeps the placeholder inside a link, so the address shown is the address it opens', async () => {
    const events: AgentEvent[] = [says(`Call https://api.example.test/v1?key=${KEY_PH} or [the docs for ${KEY_PH}](https://docs.example.test/). Key: ${KEY_PH}`)]
    render(<Transcript events={events} sessionId="s1" masking={SESSION} />)
    await waitFor(() => expect(masked()).toHaveLength(1))
    const links = [...screen.getByTestId('transcript-text').querySelectorAll('a')]
    expect(links).toHaveLength(2)
    expect(links[0]!.textContent).toBe(`https://api.example.test/v1?key=${KEY_PH}`)
    expect(links[1]!.textContent).toBe(`the docs for ${KEY_PH}`)
    for (const link of links) expect(link.textContent).not.toContain(KEY)
    // Outside the links the value is shown real.
    expect(masked()[0]!.textContent).toBe(KEY)
  })

  it('shows the real values in a Product Session chat too, the prompt and the advisor answer', async () => {
    render(
      <ProductSessionContext value={true}>
        <Transcript events={TALK} sessionId="s1" projectId="p1" masking={SESSION} />
      </ProductSessionContext>,
    )
    await waitFor(() => expect(masked()).toHaveLength(3))
    expect(screen.getByTestId('transcript-prompt').textContent).toContain(`deploy with ${KEY}`)
    expect(screen.getByTestId('transcript-text').textContent).toContain(KEY)
    expect(log()).not.toContain(KEY_PH)
    fireEvent.click(toggle()!)
    expect(screen.getByTestId('transcript-prompt').textContent).toContain(`deploy with ${KEY_PH}`)
    expect(masked()).toHaveLength(0)
  })

  // worfy-polish ticket 290: after a restart the chat of a Product Session draws an answered question from its call.
  describe('on a question card read back from the transcript of a Product Session', () => {
    const question = `Who writes to ${EMAIL_PH}?`
    const events: AgentEvent[] = [
      { type: 'tool_use', id: 'ask-1', name: 'AskUserQuestion', input: { questions: [{ question, header: 'Mail', multiSelect: false, options: [{ label: 'Nobody', description: '' }] }] }, parentToolUseId: null, at: 1 },
      { type: 'tool_result', toolUseId: 'ask-1', content: `The user answered: "${question}"="the holder of ${KEY_PH}". Read the answers carefully.`, isError: false, parentToolUseId: null, at: 2 },
    ]
    const chat = () =>
      render(
        <ProductSessionContext value={true}>
          <Transcript events={events} projectId="p1" masking={SESSION} />
        </ProductSessionContext>,
      )

    it('shows the real values, and the placeholders with «As the model saw it»', async () => {
      chat()
      await waitFor(() =>
        expect(masked().map((value) => [value.textContent, value.title])).toEqual([
          [EMAIL, EMAIL_PH],
          [KEY, KEY_PH],
        ]),
      )
      expect(screen.getByTestId('question-answer-text').textContent).toBe(`the holder of ${KEY}`)
      fireEvent.click(toggle()!)
      expect(screen.getByTestId('question-answer').textContent).toBe(`Mail${question}the holder of ${KEY_PH}`)
    })

    it('asks for the table for a placeholder in the answer alone', async () => {
      const plain = events.map((event) => JSON.parse(JSON.stringify(event).replaceAll(EMAIL_PH, 'us')) as AgentEvent)
      render(
        <ProductSessionContext value={true}>
          <Transcript events={plain} projectId="p1" masking={SESSION} />
        </ProductSessionContext>,
      )
      await waitFor(() => expect(screen.getByTestId('question-answer-text').textContent).toBe(`the holder of ${KEY}`))
    })

    it('is a tool call in any other chat, which shows what the agent ran: no table is asked for', async () => {
      render(<Transcript events={events} sessionId="s1" masking={SESSION} />)
      await act(async () => undefined)
      expect(screen.queryByTestId('question-card')).toBeNull()
      expect(tableCalls()).toHaveLength(0)
      expect(toggle()).toBeNull()
    })

    it('keeps the placeholders in a window on a Linked machine, and asks for no table', async () => {
      window.history.replaceState(null, '', '/?machine=alpha-machine')
      chat()
      await act(async () => undefined)
      expect(screen.getByTestId('question-answer').textContent).toBe(`Mail${question}the holder of ${KEY_PH}`)
      expect(tableCalls()).toHaveLength(0)
    })
  })

  it('asks again when a placeholder its table lacks comes, and not again for one the table still lacks', async () => {
    const { rerender } = render(<Transcript events={TALK} sessionId="s1" masking={SESSION} />)
    await waitFor(() => expect(masked()).not.toHaveLength(0))
    expect(tableCalls()).toHaveLength(1)
    table['‹PASSWORD_1›'] = 'hunter2-made-up'
    rerender(<Transcript events={[...TALK, says('and ‹PASSWORD_1› and ‹HOST_9›', 'm2')]} sessionId="s1" masking={SESSION} />)
    await waitFor(() => expect(log()).toContain('hunter2-made-up'))
    expect(tableCalls()).toHaveLength(2)
    // ‹HOST_9› is no value of this Session: shown as it is, and no third call.
    expect(log()).toContain('‹HOST_9›')
    rerender(<Transcript events={[...TALK, says('and ‹PASSWORD_1› and ‹HOST_9›', 'm2'), says('more', 'm3')]} sessionId="s1" masking={SESSION} />)
    await act(async () => undefined)
    expect(tableCalls()).toHaveLength(2)
  })

  it('has no toggle and asks for nothing when no text holds a placeholder', async () => {
    render(<Transcript events={[prompt('hello'), says('hi')]} sessionId="s1" masking={SESSION} />)
    await act(async () => undefined)
    expect(tableCalls()).toHaveLength(0)
    expect(toggle()).toBeNull()
  })

  it('keeps the placeholders in a window on a Linked machine: the table is never asked for there', async () => {
    window.history.replaceState(null, '', '/?machine=alpha-machine')
    render(<Transcript events={TALK} sessionId="s1" masking={SESSION} />)
    await act(async () => undefined)
    expect(tableCalls()).toHaveLength(0)
    expect(masked()).toHaveLength(0)
    expect(log()).toContain(KEY_PH)
    expect(log()).not.toContain(KEY)
    expect(toggle()).toBeNull()
  })

  it('keeps the placeholders without a Session to ask for', async () => {
    render(<Transcript events={TALK} sessionId="s1" />)
    await act(async () => undefined)
    expect(tableCalls()).toHaveLength(0)
    expect(log()).toContain(KEY_PH)
  })

  it('copies a message with the real values, and with the placeholders while «As the model saw it» is on', async () => {
    const written: string[] = []
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => Promise.resolve(void written.push(text)) } })
    try {
      render(<Transcript events={TALK} sessionId="s1" masking={SESSION} />)
      await waitFor(() => expect(masked()).not.toHaveLength(0))
      const copy = () => screen.getAllByRole('button', { name: 'Copy' })[0] as HTMLElement
      await act(async () => void fireEvent.click(copy()))
      fireEvent.click(toggle()!)
      await act(async () => void fireEvent.click(copy()))
      expect(written).toEqual([`deploy with ${KEY}`, `deploy with ${KEY_PH}`])
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard')
    }
  })
})

describe('an own word written as in a URL (worfy-polish ticket 571)', () => {
  const CLIENT = 'Caf\u00e9 Zorblax'
  const texts = [`open https://example.com/?q=${encodeURIComponent(CLIENT)}`, `call ${CLIENT} now`]
  it.each([
    ['the encoded one first', texts],
    ['the plain one first', texts.toReversed()],
  ])('is shown and copied as each message had it, %s', async (_order, sent) => {
    const values = new PlaceholderTable()
    const events = sent.map((text) => prompt(maskText(text, { level: 'secrets', ownWords: [CLIENT] }, values).text))
    table = values.snapshot().values
    const written: string[] = []
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => Promise.resolve(void written.push(text)) } })
    try {
      render(<Transcript events={events} sessionId="s1" masking={SESSION} />)
      await waitFor(() => expect(masked()).toHaveLength(2))
      expect(screen.getAllByTestId('transcript-prompt').map((each) => sent.find((text) => each.textContent?.includes(text)))).toEqual(sent)
      for (const button of screen.getAllByRole('button', { name: 'Copy' })) await act(async () => void fireEvent.click(button))
      expect(written).toEqual(sent)
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard')
    }
  })
})

describe('the substitution', () => {
  const values = new Map([[KEY_PH, KEY]])
  it('splits a text at the placeholders of the table and leaves any other one as it is', () => {
    expect(maskedParts(`a ${KEY_PH} b ‹HOST_2› c`, values)).toEqual(['a ', { placeholder: KEY_PH, value: KEY }, ' b ‹HOST_2› c'])
    expect(maskedParts('nothing here', values)).toEqual(['nothing here'])
  })

  it('puts the real values in place for a copy', () => {
    expect(unmask(`x=${KEY_PH}; y=‹HOST_2›`, values)).toBe(`x=${KEY}; y=‹HOST_2›`)
  })
})
