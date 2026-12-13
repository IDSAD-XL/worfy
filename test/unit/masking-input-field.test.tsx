// The input field with Masking (worfy-prompt-privacy ticket 06; composer/Masking.tsx, composer/masking-input.ts,
// MessageInput.tsx). Behind the window's bridge stands a stand-in of main's handlers of the field's `local` channels
// over the shared engine (src/shared/masking/engine.ts) and a table in memory; what main itself does with them —
// SessionMasker, the preview as the driver gets it — is test/unit/masking-input.test.ts. `agent.send` is kept as sent.
// - A pasted log with a key: the field and its draft on disk hold the placeholder, never the key; the shield counts it.
// - The level of the shield's menu masks this message's paste and goes with its send; the Project's setting stays as
//   it was, and no settings channel is called.
// - A click on a placeholder: Send as is puts it on the message's list of placeholders sent as is; Always mask asks
//   main to put the value on the own word list. A selection: Mask gives it a placeholder, wherever it stands.
//   A send that fails keeps the message's choices with the text it puts back, so the retry carries them.
// - Preview for the model shows main's answer for the field's text and choices.
// - The boundary hints (ticket 09): the shield's menu says what Masking does not cover; a pasted image and a file named
//   with `@` each get their line under the attachments.
// The keys are put together when the test runs: scripts/check-personal.mjs would see a whole one in the file.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MessageMaskingChoice } from '../../src/shared/ipc/agent'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { maskText, type MaskingSettings } from '../../src/shared/masking/engine'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import type { ProjectMasking } from '../../src/shared/projects/action-templates'
import type { OutgoingMessage } from '../../src/renderer/session/MessageInput'

/** A GitHub token of the right shape, made up. */
const KEY = `gh${'p'}_${'m4N5b6V7'.repeat(5).slice(0, 36)}`
const EMAIL = 'anna.made-up@example.com'
const LOG = `2026-12-01 12:00:01 ERROR sync failed: token ${KEY} rejected for ${EMAIL}`
const DRAFT_KEY = 'chat:p-00000001/node-1'

let project: ProjectMasking
let words: string[]
let table: PlaceholderTable
let sent: OutgoingMessage[]
/** While set, main answers a paste only once it settles: the person types meanwhile. */
let pasteHeld: Promise<void> | null = null
const asked: string[] = []

/** The text masked by `settings` into `into`, with the placeholders of `reveal` opened. */
function masked(text: string, settings: MaskingSettings, into: PlaceholderTable, reveal: readonly string[] = []): string {
  let out = maskText(text, settings, into).text
  for (const placeholder of reveal) out = out.replaceAll(placeholder, into.valueOf(placeholder) ?? placeholder)
  return out
}

/** A stand-in of main's handlers of the field's channels (src/main/ipc/agent.ts). */
function answer(channel: string, input: Record<string, unknown>): unknown {
  switch (channel) {
    case 'agent.maskingInput':
      return { settings: project, values: table.snapshot().values }
    case 'agent.maskPaste':
      return { text: masked(input.text as string, (input.override as ProjectMasking | undefined) ?? project, table) }
    case 'agent.maskPiece':
      return { placeholder: table.placeholderFor('SECRET', input.value as string) }
    case 'agent.maskAlways': {
      const value = table.valueOf(input.placeholder as string)
      if (value === undefined) throw new Error('not a masked value of this Session')
      words.push(value)
      return {}
    }
    case 'agent.maskPreview': {
      const choice = (input.masking ?? {}) as MessageMaskingChoice
      return { text: `for the model: ${masked(input.text as string, choice.override ?? project, PlaceholderTable.restore(table.snapshot()), choice.reveal)}` }
    }
    case 'agent.attach':
      // A pasted image, taken as main takes it (src/main/agent/attachments.ts): a chip of kind image.
      return { results: [{ ok: true, attachment: { kind: 'image', name: 'image.png', mediaType: 'image/png', size: 4, data: 'iVBORw==' } }] }
    default:
      throw new Error(`no ${channel}`)
  }
}

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  asked.length = 0
  sent = []
  pasteHeld = null
  project = { level: 'secrets', mode: 'mask' }
  words = []
  table = new PlaceholderTable()
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: async (channel: string, input: Record<string, unknown>) => {
      asked.push(channel)
      if (channel === 'agent.maskPaste' && pasteHeld !== null) await pasteHeld
      try {
        return Promise.resolve({ ok: true, value: answer(channel, input) })
      } catch (error) {
        return Promise.resolve({ ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  vi.restoreAllMocks()
})

/** `failures`: what the sends answer, in turn (a string — not sent); once they run out, every send goes. */
async function mount(failures: (string | null)[] = []) {
  const { MessageInput } = await import('../../src/renderer/session/MessageInput')
  const { flushDrafts } = await import('../../src/renderer/session/drafts')
  render(
    <MessageInput
      sessionId="s"
      draft={DRAFT_KEY}
      busy={false}
      history={[]}
      recipient="Session"
      onSend={(message) => {
        sent.push(message)
        return Promise.resolve(failures.shift() ?? null)
      }}
      onInterrupt={() => undefined}
    />,
  )
  const field = screen.getByRole('textbox', { name: 'Message Session' }) as HTMLTextAreaElement
  // Ready once main answered: the shield shows.
  await vi.waitFor(() => expect(screen.getByTestId('masking-shield')).toBeTruthy())
  const paste = async (text: string) => {
    await act(async () => {
      fireEvent.paste(field, { clipboardData: { files: [], types: ['text/plain'], getData: (type: string) => (type === 'text/plain' ? text : '') } })
    })
  }
  return { field, paste, flushDrafts }
}

const count = () => screen.getByTestId('masking-count').textContent

describe('the shield', () => {
  it('sits on Send, not beside it: the send group holds the hint and Send alone, and the shield shows no number at 0', async () => {
    await mount()
    const group = screen.getByTestId('input-send-group')
    expect([...group.children].map((child) => child.className)).toEqual(['w-composer__hint w-composer__send-hint', 'w-masking__on-send'])
    const onSend = screen.getByTestId('masking-shield').closest('.w-masking__on-send')
    expect(onSend?.contains(screen.getByTestId('input-send'))).toBe(true)
    expect(screen.queryByTestId('masking-count')).toBeNull()
  })
})

describe('a paste into the field', () => {
  it('puts the placeholder in, never the key: in the field and in the draft on disk; the shield counts it', async () => {
    const { field, paste, flushDrafts } = await mount()
    await paste(LOG)
    await vi.waitFor(() => expect(field.value).toContain('‹API_KEY_1›'))
    expect(field.value).not.toContain(KEY)
    flushDrafts()
    const stored = localStorage.getItem(`worfy.draft:${DRAFT_KEY}`)
    expect(stored).toContain('‹API_KEY_1›')
    expect(stored).not.toContain(KEY)
    expect(count()).toBe('1')
  })

  it('takes the level of the shield for this message only: the Project setting stays, and the send carries the level', async () => {
    const { field, paste } = await mount()
    await act(async () => {
      fireEvent.click(screen.getByTestId('masking-shield'))
    })
    const menu = await screen.findByTestId('masking-menu')
    await act(async () => {
      fireEvent.change(within(menu).getByRole('slider', { name: 'Masking level' }), { target: { value: '2' } })
    })
    expect(within(menu).getByTestId('masking-level').textContent).toBe('Secrets + contacts')
    expect(within(menu).getByTestId('masking-scope').textContent).toBe('This message only; the Project keeps Secrets')
    await paste(LOG)
    await vi.waitFor(() => expect(field.value).toContain('‹EMAIL_1›'))
    expect(count()).toBe('2')
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.masking).toEqual({ override: { level: 'secretsContacts', mode: 'mask' }, reveal: [] })
    expect(project).toEqual({ level: 'secrets', mode: 'mask' })
    // The next message goes by the Project's level again.
    await vi.waitFor(() => expect(screen.getByTestId('masking-shield').getAttribute('aria-label')).toBe('Masking: 0 masked, Secrets'))
    expect(asked.filter((channel) => channel.startsWith('projects.'))).toEqual([])
  })
})

describe('a masked piece and a selection', () => {
  it('Send as is puts the placeholder on the message; Always mask puts the value on the own word list', async () => {
    const { field, paste } = await mount()
    await paste(LOG)
    await vi.waitFor(() => expect(field.value).toContain('‹API_KEY_1›'))
    const at = field.value.indexOf('‹API_KEY_1›') + 3
    await act(async () => {
      field.setSelectionRange(at, at)
      fireEvent.click(field)
    })
    const menu = await screen.findByTestId('masked-piece-menu')
    expect(within(menu).getByTestId('masked-piece-category').textContent).toBe('Category: Secrets')
    await vi.waitFor(() => expect(within(menu).getByTestId('masked-piece-value').textContent).toBe(KEY))
    await act(async () => {
      fireEvent.click(within(menu).getByTestId('masked-piece-as-is'))
    })
    expect(screen.queryByTestId('masking-count')).toBeNull()
    await act(async () => {
      fireEvent.click(within(menu).getByTestId('masked-piece-always'))
    })
    await vi.waitFor(() => expect(words).toEqual([KEY]))
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
    // The message keeps the placeholder; main opens it for the agent by the list (masking-input.test.ts).
    expect(sent[0]?.text).toContain('‹API_KEY_1›')
    expect(sent[0]?.text).not.toContain(KEY)
    expect(sent[0]?.masking).toEqual({ reveal: ['‹API_KEY_1›'] })
  })

  it('a send that fails keeps Send as is with the text: the retry carries the same choice', async () => {
    const { field, paste } = await mount(['Session is not running'])
    await paste(LOG)
    await vi.waitFor(() => expect(field.value).toContain('‹API_KEY_1›'))
    const at = field.value.indexOf('‹API_KEY_1›') + 3
    await act(async () => {
      field.setSelectionRange(at, at)
      fireEvent.click(field)
    })
    const menu = await screen.findByTestId('masked-piece-menu')
    await act(async () => {
      fireEvent.click(within(menu).getByTestId('masked-piece-as-is'))
    })
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.masking).toEqual({ reveal: ['‹API_KEY_1›'] })
    // Not sent: the text is back in the field.
    await vi.waitFor(() => expect(field.value).toContain('‹API_KEY_1›'))
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
    expect(sent).toHaveLength(2)
    expect(sent[1]?.text).toBe(sent[0]?.text)
    expect(sent[1]?.masking).toEqual({ reveal: ['‹API_KEY_1›'] })
  })

  it('Mask on a selection gives the piece a placeholder wherever it stands in the field', async () => {
    const { field } = await mount()
    await act(async () => {
      fireEvent.change(field, { target: { value: 'ask Nightjar team; Nightjar owns it' } })
    })
    const start = field.value.indexOf('Nightjar')
    await act(async () => {
      field.setSelectionRange(start, start + 'Nightjar'.length)
      fireEvent.select(field)
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('masking-mask-selection'))
    })
    await vi.waitFor(() => expect(field.value).toBe('ask ‹SECRET_1› team; ‹SECRET_1› owns it'))
    expect(count()).toBe('1')
  })

  it('Mask never cuts a placeholder: a selection inside one is refused, and the text inside one stays whole', async () => {
    const { field } = await mount()
    await act(async () => {
      fireEvent.change(field, { target: { value: 'see ‹API_KEY_1› and API here' } })
    })
    const select = async (start: number, end: number) => {
      await act(async () => {
        field.setSelectionRange(start, end)
        fireEvent.select(field)
      })
    }
    const inside = field.value.indexOf('KEY_1')
    await select(inside, inside + 'KEY_1'.length)
    expect(screen.queryByTestId('masking-mask-selection')).toBeNull()
    // A selection from inside the placeholder to the text after it.
    await select(inside, field.value.indexOf(' and'))
    expect(screen.queryByTestId('masking-mask-selection')).toBeNull()
    const outside = field.value.lastIndexOf('API')
    await select(outside, outside + 'API'.length)
    await act(async () => {
      fireEvent.click(screen.getByTestId('masking-mask-selection'))
    })
    await vi.waitFor(() => expect(field.value).toBe('see ‹API_KEY_1› and ‹SECRET_1› here'))
  })
})

describe('a paste main has not answered yet', () => {
  it('keeps what the person types meanwhile: the masked text goes where the paste was, the typed text after it', async () => {
    let release = () => undefined as void
    pasteHeld = new Promise<void>((done) => {
      release = done
    })
    const { field, paste } = await mount()
    await act(async () => {
      fireEvent.change(field, { target: { value: 'see old' } })
    })
    await act(async () => {
      field.setSelectionRange(4, 7)
      fireEvent.select(field)
    })
    await paste(LOG)
    // The paste replaces the selection at once; the person types on.
    expect(field.value).toBe('see ')
    await act(async () => {
      fireEvent.change(field, { target: { value: 'see !' } })
    })
    await act(async () => {
      release()
      await pasteHeld
    })
    await vi.waitFor(() => expect(field.value).toBe(`see ${LOG.replace(KEY, '‹API_KEY_1›')}!`))
    expect(field.value).not.toContain(KEY)
  })
})

// The boundary hints (worfy-prompt-privacy ticket 09, advisor's decision 8): what Masking does not cover, said where it
// matters — in the shield's menu, under a pasted image, and for a file the prompt names with `@`.
describe('the boundary hints', () => {
  const boundary = () => screen.queryByTestId('masking-boundary')?.textContent ?? null

  it("the shield's menu says Masking does not cover what the agent reads itself, and that it can miss things", async () => {
    await mount()
    await act(async () => {
      fireEvent.click(screen.getByTestId('masking-shield'))
    })
    const menu = await screen.findByTestId('masking-menu')
    const limits = within(menu).getByTestId('masking-limits')
    expect(limits.textContent).toContain('Masking does not cover what the agent reads itself')
    expect(limits.textContent).toContain('Masking can miss things')
  })

  it('a pasted image in the field shows «Images are not checked»; with the image removed the hint goes', async () => {
    const { field } = await mount()
    expect(boundary()).toBeNull()
    const image = new File([new Uint8Array([137, 80, 78, 71])], '', { type: 'image/png' })
    await act(async () => {
      fireEvent.paste(field, { clipboardData: { files: [image], types: ['Files'], getData: () => '' } })
    })
    await vi.waitFor(() => expect(screen.getByTestId('attachment-chip')).toBeTruthy())
    expect(boundary()).toContain('Images are not checked')
    await act(async () => {
      fireEvent.click(screen.getByTestId('attachment-remove'))
    })
    expect(boundary()).toBeNull()
  })

  it('a file named with @ shows that the agent reads it itself, without Masking; an email or a bare @name does not', async () => {
    const { field } = await mount()
    await act(async () => {
      fireEvent.change(field, { target: { value: `write to ${EMAIL}, ask @anna. and look at @team` } })
    })
    expect(boundary()).toBeNull()
    await act(async () => {
      fireEvent.change(field, { target: { value: 'why does @src/config/prod.env fail? see @README.md.' } })
    })
    const hint = boundary()
    // The full stop that ends the sentence is not part of the name.
    expect(hint).toContain('reads @src/config/prod.env, @README.md itself, without Masking')
    expect(hint).not.toContain('Images')
  })

  it('with Masking off for the message nothing is checked, and no hint is shown', async () => {
    project = { level: 'off', mode: 'mask' }
    const { field } = await mount()
    await act(async () => {
      fireEvent.change(field, { target: { value: 'look at @src/config/prod.env' } })
    })
    expect(boundary()).toBeNull()
  })
})

describe('Preview for the model', () => {
  it('shows the text as the driver would get it', async () => {
    const { field, paste } = await mount()
    await paste(LOG)
    await vi.waitFor(() => expect(field.value).toContain('‹API_KEY_1›'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('masking-shield'))
    })
    const menu = await screen.findByTestId('masking-menu')
    await act(async () => {
      fireEvent.click(within(menu).getByRole('checkbox', { name: 'Preview for the model' }))
    })
    const preview = await screen.findByTestId('masking-preview-text')
    await vi.waitFor(() => expect(preview.textContent).toBe(`for the model: ${field.value}`))
    expect(preview.textContent).toContain('‹API_KEY_1›')
    expect(preview.textContent).not.toContain(KEY)
  })
})
