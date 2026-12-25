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
// - The choices live with the draft (worfy-polish ticket 309): back with it in a field made again and after a restart,
//   gone with it. The level goes with the draft to whichever Session the Node has next, Send as is stays of the Session
//   it was made in. A send takes the ones it carries and leaves the next message's.
//   One that fails gives its level back only with a text or a file that came back, and never opens what stands in the
//   field by then. A window on a Linked machine has no choice; the shield follows the Project's settings as saved.
// - Preview for the model shows main's answer for the field's text and choices.
// - The boundary hints (ticket 09): the shield's menu says what Masking does not cover; a pasted image and a file named
//   with `@` each get their line under the attachments.
// The keys are put together when the test runs: scripts/check-personal.mjs would see a whole one in the file.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MessageMaskingChoice } from '../../src/shared/ipc/agent'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { maskText, type MaskingSettings } from '../../src/shared/masking/engine'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { NOT_MASKED_THERE } from '../../src/shared/masking/unreadable'
import type { ProjectMasking } from '../../src/shared/projects/action-templates'
import type { OutgoingMessage } from '../../src/renderer/session/MessageInput'

/** A GitHub token of the right shape, made up. */
const KEY = `gh${'p'}_${'m4N5b6V7'.repeat(5).slice(0, 36)}`
const EMAIL = 'anna.made-up@example.com'
const LOG = `2026-12-01 12:00:01 ERROR sync failed: token ${KEY} rejected for ${EMAIL}`
const DRAFT_KEY = 'chat:p-00000001/node-1'

let project: ProjectMasking
let nextId = 1
let words: string[]
let table: PlaceholderTable
let sent: OutgoingMessage[]
/** While set, main answers a paste only once it settles: the person types meanwhile. */
let pasteHeld: Promise<void> | null = null
/** While set, main answers Mask of a selection only once it settles. */
let pieceHeld: Promise<void> | null = null
/** While set, main answers the field's Masking, or an attached file, only once it settles. */
let inputHeld: Promise<void> | null = null
let attachHeld: Promise<void> | null = null
const asked: string[] = []
/** The handlers the fields put on the window's events, by the name of the channel; a handler goes with its field. */
let heard: { id: number; channel: string; handler: (payload: unknown) => void }[] = []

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
    case 'agent.attachPick':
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
  heard = []
  sent = []
  pasteHeld = null
  pieceHeld = null
  inputHeld = null
  attachHeld = null
  project = { level: 'secrets', mode: 'mask' }
  words = []
  table = new PlaceholderTable()
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: async (channel: string, input: Record<string, unknown>) => {
      asked.push(channel)
      if (channel === 'agent.maskPaste' && pasteHeld !== null) await pasteHeld
      if (channel === 'agent.maskPiece' && pieceHeld !== null) await pieceHeld
      if (channel === 'agent.maskingInput' && inputHeld !== null) await inputHeld
      if ((channel === 'agent.attach' || channel === 'agent.attachPick') && attachHeld !== null) await attachHeld
      try {
        return Promise.resolve({ ok: true, value: answer(channel, input) })
      } catch (error) {
        return Promise.resolve({ ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      const id = nextId++
      heard.push({ id, channel, handler })
      return id
    },
    off: (id: number) => {
      heard = heard.filter((each) => each.id !== id)
    },
  } as unknown as WorfyBridge
})

// The modules a test loaded stop listening to the window after it, as in session-view.test.tsx: the window would keep every
// one of them in memory (vi.resetModules).
const onPageGone: [string, EventListenerOrEventListenerObject][] = []
const listenOnWindow = window.addEventListener.bind(window)
beforeAll(() => {
  window.addEventListener = (type: string, listener: EventListenerOrEventListenerObject, options?: AddEventListenerOptions | boolean) => {
    if (type === 'pagehide' || type === 'beforeunload') onPageGone.push([type, listener])
    listenOnWindow(type, listener, options)
  }
})
afterAll(() => void (window.addEventListener = listenOnWindow))

afterEach(async () => {
  // The draft of this test is written now: its timer must not write into the next test's storage.
  ;(await import('../../src/renderer/session/drafts')).flushDrafts()
  for (const [type, listener] of onPageGone.splice(0)) window.removeEventListener(type, listener)
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  vi.restoreAllMocks()
})

interface Field {
  sessionId?: string
  conversation?: string
  recipient?: string
  draft?: string
  /** While set, the sends are answered only once it settles. */
  until?: Promise<void>
  /** The comments that go with the message. */
  comments?: number
  /** False: a window with no shield, on a Linked machine. */
  shielded?: boolean
}

/** Main saved the settings of a Project, with `masking` in them when given: every window hears it. */
async function settingsSaved(masking?: ProjectMasking, id = 'p-00000001') {
  await act(async () => {
    for (const each of heard.filter(({ channel }) => channel === 'projects.settings.changed')) each.handler({ id, settings: masking === undefined ? {} : { masking } })
  })
}

/** A promise the test settles itself: `settle()` answers the sends held by it. */
function held() {
  let release = () => undefined as void
  const until = new Promise<void>((done) => {
    release = done
  })
  const settle = () =>
    act(async () => {
      release()
      await until
    })
  return { until, settle }
}

/** Pastes an image into `field`, and waits for its chip. */
async function pasteImage(field: HTMLElement) {
  await act(async () => {
    fireEvent.paste(field, { clipboardData: { files: [new File([new Uint8Array([137, 80, 78, 71])], '', { type: 'image/png' })], types: ['Files'], getData: () => '' } })
  })
  await vi.waitFor(() => expect(screen.getAllByTestId('attachment-chip')).not.toEqual([]))
}

/** `failures`: what the sends answer, in turn (a string — not sent); once they run out, every send goes. */
async function mount(failures: (string | null)[] = [], { sessionId = 's', conversation, recipient = 'Session', draft = DRAFT_KEY, until, comments = 0, shielded = true }: Field = {}) {
  const { MessageInput } = await import('../../src/renderer/session/MessageInput')
  const { flushDrafts } = await import('../../src/renderer/session/drafts')
  const element = ({ sessionId, conversation, draft: at = draft }: Field) => (
    <MessageInput
      sessionId={sessionId ?? 's'}
      {...(conversation === undefined ? {} : { conversation })}
      draft={at}
      busy={false}
      history={[]}
      recipient={recipient}
      comments={comments}
      onSend={async (message) => {
        sent.push(message)
        const answered = failures.shift() ?? null
        await until
        return answered
      }}
      onInterrupt={() => undefined}
    />
  )
  const view = render(element({ sessionId, ...(conversation === undefined ? {} : { conversation }) }))
  const field = within(view.container).getByRole('textbox', { name: `Message ${recipient}` }) as HTMLTextAreaElement
  // Ready once main answered: the shield shows.
  if (shielded) await vi.waitFor(() => expect(within(view.container).getByTestId('masking-shield')).toBeTruthy())
  const paste = async (text: string) => {
    await act(async () => {
      fireEvent.paste(field, { clipboardData: { files: [], types: ['text/plain'], getData: (type: string) => (type === 'text/plain' ? text : '') } })
    })
  }
  const type = async (text: string) => {
    await act(async () => {
      fireEvent.change(field, { target: { value: text } })
    })
  }
  const send = async () => {
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
  }
  /** What the shield says the message goes by: `Masking: 0 masked, Secrets`. */
  const shield = () => within(view.container).getByTestId('masking-shield').getAttribute('aria-label')
  /** Chooses the level at `value` of the slider in the shield's menu, and closes the menu. */
  const choose = async (value: number) => {
    await act(async () => {
      fireEvent.click(within(view.container).getByTestId('masking-shield'))
    })
    const menu = await screen.findByTestId('masking-menu')
    await act(async () => {
      fireEvent.change(within(menu).getByRole('slider', { name: 'Masking level' }), { target: { value: String(value) } })
    })
    await act(async () => {
      fireEvent.click(within(view.container).getByTestId('masking-shield'))
    })
    await vi.waitFor(() => expect(screen.queryByTestId('masking-menu')).toBeNull())
  }
  /** Send as is, in the menu of the placeholder in the field. */
  const asIs = async (placeholder: string) => {
    const at = field.value.indexOf(placeholder) + 3
    await act(async () => {
      field.setSelectionRange(at, at)
      fireEvent.click(field)
    })
    const menu = await screen.findByTestId('masked-piece-menu')
    await act(async () => {
      fireEvent.click(within(menu).getByTestId('masked-piece-as-is'))
    })
  }
  /** The Node shows another Session, or the same one under another id: the field stays. */
  const become = async (next: Field) => {
    await act(async () => view.rerender(element(next)))
    if (next.shielded !== false) await vi.waitFor(() => expect(within(view.container).getByTestId('masking-shield')).toBeTruthy())
  }
  return { view, field, paste, type, send, shield, choose, asIs, become, flushDrafts }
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

  describe('Send while main still masks the selection (worfy-polish ticket 432)', () => {
    const said = () => screen.queryByTestId('input-error')?.textContent ?? null
    const maskNightjar = async (field: HTMLTextAreaElement) => {
      await act(async () => {
        field.setSelectionRange(4, 12)
        fireEvent.select(field)
      })
      await act(async () => void fireEvent.click(screen.getByTestId('masking-mask-selection')))
    }

    it('sends nothing and says why; then the line goes, and Send takes the placeholder', async () => {
      const { until, settle } = held()
      pieceHeld = until
      const { field, type, send } = await mount()
      await type('ask Nightjar')
      await maskNightjar(field)
      await send()
      expect(sent).toEqual([])
      expect(field.value).toBe('ask Nightjar')
      expect(said()).toBe('Wait for the selected text to be masked.')
      await settle()
      await vi.waitFor(() => expect(field.value).toBe('ask ‹SECRET_1›'))
      expect(said()).toBeNull()
      await send()
      expect(sent.map(({ text }) => text)).toEqual(['ask ‹SECRET_1›'])
    })

    it('another field of the draft says the same, and its line goes with the answer', async () => {
      const { until, settle } = held()
      pieceHeld = until
      const { field, type } = await mount()
      const other = await mount()
      const line = () => within(other.view.container).queryByTestId('input-error')?.textContent ?? null
      await type('ask Nightjar')
      await act(async () => {
        field.setSelectionRange(4, 12)
        fireEvent.select(field)
      })
      await act(async () => void fireEvent.click(screen.getByTestId('masking-mask-selection')))
      await other.send()
      expect(sent).toEqual([])
      expect(line()).toBe('Wait for the selected text to be masked.')
      await settle()
      await vi.waitFor(() => expect(other.field.value).toBe('ask ‹SECRET_1›'))
      expect(line()).toBeNull()
    })

    it('a selection main could not mask holds Send no longer, and the field says what went wrong', async () => {
      let fail: (reason: Error) => void = () => undefined
      pieceHeld = new Promise((_, reject) => (fail = reject))
      const { field, type, send } = await mount()
      await type('ask Nightjar')
      await maskNightjar(field)
      await send()
      expect(sent).toEqual([])
      await act(async () => fail(new Error('main is busy')))
      await vi.waitFor(() => expect(said()).toContain('main is busy'))
      await send()
      expect(sent.map(({ text }) => text)).toEqual(['ask Nightjar'])
    })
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

describe('the spellings of one value (worfy-polish ticket 427)', () => {
  it('count as one, and Send as is on one of them sends all of them as is; clicked again on another, none', async () => {
    // What main gives a paste of `Zorblax` and `ZORBLAX`: a placeholder for each spelling.
    for (const spelling of ['Zorblax', 'ZORBLAX']) table.spelled('WORD', spelling)
    const { type, asIs, send } = await mount()
    await type('ask ‹WORD_1› and ‹WORD_2›')
    expect(count()).toBe('1')
    await asIs('‹WORD_2›')
    expect(screen.queryByTestId('masking-count')).toBeNull()
    await asIs('‹WORD_1›')
    expect(count()).toBe('1')
    await asIs('‹WORD_1›')
    await send()
    expect(sent.map((each) => each.masking)).toEqual([{ reveal: ['‹WORD_1›'] }])
  })
})

describe('a message main refused as the Masking settings cannot be read (worfy-polish ticket 427)', () => {
  const REFUSED = 'Not sent: worfy could not read the Masking settings of the Project: settings.json was damaged'
  const button = () => screen.queryByTestId('input-send-as-is')

  it('is back in the field with the reason and «Send as is», which sends all of it unmasked, that message alone', async () => {
    const { field, type, send, shield } = await mount([REFUSED])
    await type(`deploy with ${KEY}`)
    expect(button()).toBeNull()
    await send()
    expect(field.value).toBe(`deploy with ${KEY}`)
    expect(screen.getByTestId('input-error').textContent).toBe(`${REFUSED}Send as is`)
    expect(button()!.textContent).toBe('Send as is')
    await act(async () => {
      fireEvent.click(button()!)
    })
    expect(sent.map(({ text, masking }) => ({ text, masking }))).toEqual([
      { text: `deploy with ${KEY}`, masking: undefined },
      { text: `deploy with ${KEY}`, masking: { override: { level: 'off', mode: 'mask' }, reveal: [] } },
    ])
    expect(field.value).toBe('')
    expect(screen.queryByTestId('input-error')).toBeNull()
    expect(button()).toBeNull()
    // The next message goes by the Project again.
    expect(shield()).toBe(BY_PROJECT)
    await type('hello')
    await send()
    expect(sent[2]?.masking).toBeUndefined()
  })

  it('refused again, for another reason: the text is back under that one, without the button, and Enter goes by the Project', async () => {
    const { field, type, send, shield } = await mount([REFUSED, 'Session is not running'])
    await type('hello')
    await send()
    await act(async () => {
      fireEvent.click(button()!)
    })
    expect(sent).toHaveLength(2)
    expect(field.value).toBe('hello')
    expect(screen.getByTestId('input-error').textContent).toBe('Session is not running')
    expect(button()).toBeNull()
    expect(shield()).toBe(BY_PROJECT)
    await send()
    expect(sent[2]?.masking).toBeUndefined()
  })

  it('a value pasted before stays closed unless the person opened it', async () => {
    const { field, paste, send } = await mount([REFUSED])
    await paste(LOG)
    await vi.waitFor(() => expect(field.value).toContain('‹API_KEY_1›'))
    await send()
    await act(async () => {
      fireEvent.click(button()!)
    })
    expect(sent[1]?.text).toContain('‹API_KEY_1›')
    expect(sent[1]?.text).not.toContain(KEY)
    expect(sent[1]?.masking).toEqual({ override: { level: 'off', mode: 'mask' }, reveal: [] })
  })

  it('comes back into the draft it was sent from: a field that shows another one by then has no «Send as is» for its text', async () => {
    const { until, settle } = held()
    const { field, type, send, become } = await mount([REFUSED], { until })
    await type('hello')
    await send()
    await become({ draft: 'chat:p-00000001/node-2' })
    await type('for another Session')
    await settle()
    expect(screen.getByTestId('input-error').textContent).toBe(REFUSED)
    expect(button()).toBeNull()
    await become({ draft: DRAFT_KEY })
    expect(field.value).toBe('hello')
    expect(button()).not.toBeNull()
  })

  it('any other failure has no «Send as is»', async () => {
    const { type, send } = await mount(['Session is not running'])
    await type('hello')
    await send()
    expect(screen.getByTestId('input-error').textContent).toBe('Session is not running')
    expect(button()).toBeNull()
  })
})

/** The level at 2 of the slider, as a message carries it. */
const CONTACTS = { level: 'secretsContacts', mode: 'mask' }
const ALL = { level: 'allPersonal', mode: 'mask' } as const
const BY_PROJECT = 'Masking: 0 masked, Secrets'
const BY_CHOICE = 'Masking: 0 masked, Secrets + contacts'
const MASKING_STORED = `worfy.draftMasking:${DRAFT_KEY}`

describe("the choices live with the message's draft (worfy-polish ticket 309)", () => {
  it('a field made again has the level chosen for its draft, and the send carries it', async () => {
    const first = await mount()
    await first.choose(2)
    await first.type(`ask ${EMAIL}`)
    first.view.unmount()
    const again = await mount()
    expect(again.field.value).toBe(`ask ${EMAIL}`)
    expect(again.shield()).toBe(BY_CHOICE)
    await again.send()
    expect(sent.map((each) => each.masking)).toEqual([{ override: CONTACTS, reveal: [] }])
  })

  it('a restart of worfy keeps the level and Send as is with the draft, and the storage holds no real value', async () => {
    const before = await mount()
    await before.choose(2)
    await before.paste(LOG)
    await vi.waitFor(() => expect(before.field.value).toContain('‹API_KEY_1›'))
    await before.asIs('‹API_KEY_1›')
    before.flushDrafts()
    before.view.unmount()
    const stored = JSON.stringify({ ...localStorage })
    expect(stored).toContain('‹API_KEY_1›')
    for (const value of [KEY, EMAIL]) expect(stored).not.toContain(value)
    vi.resetModules()
    // The resumed Session has a temporary id until its first init; its conversation is the one of before.
    const after = await mount([], { sessionId: 'pending-1', conversation: 's' })
    expect(after.shield()).toBe('Masking: 1 masked, Secrets + contacts')
    await after.send()
    expect(sent.map((each) => each.masking)).toEqual([{ override: CONTACTS, reveal: ['‹API_KEY_1›'] }])
    // Sent: the draft and its choices are gone from the storage too.
    expect({ ...localStorage }).toEqual({})
  })

  it('a level chosen while the message before is on its way stays for the next one, which takes only its own', async () => {
    let release = () => undefined as void
    const until = new Promise<void>((done) => {
      release = done
    })
    const { type, send, choose, shield } = await mount([], { until })
    await choose(3)
    await type('first')
    await send()
    // The choice went with the message: the next one goes by the Project's until the person chooses.
    expect(shield()).toBe(BY_PROJECT)
    await type(`ask ${EMAIL}`)
    await choose(2)
    await act(async () => {
      release()
      await until
    })
    expect(shield()).toBe(BY_CHOICE)
    await send()
    expect(sent.map((each) => each.masking)).toEqual([
      { override: { level: 'allPersonal', mode: 'mask' }, reveal: [] },
      { override: CONTACTS, reveal: [] },
    ])
    expect(shield()).toBe(BY_PROJECT)
  })

  it('a send that fails gives its choices back with its text, under what hides more of its level and one chosen meanwhile', async () => {
    let release = () => undefined as void
    const until = new Promise<void>((done) => {
      release = done
    })
    const { field, paste, send, choose, asIs } = await mount(['Session is not running'], { until })
    await choose(3)
    await paste(LOG)
    await vi.waitFor(() => expect(field.value).toContain('‹API_KEY_1›'))
    await asIs('‹API_KEY_1›')
    await send()
    await choose(2)
    await act(async () => {
      release()
      await until
    })
    await vi.waitFor(() => expect(field.value).toContain('‹API_KEY_1›'))
    await send()
    expect(sent[1]?.masking).toEqual({ override: { level: 'allPersonal', mode: 'mask' }, reveal: ['‹API_KEY_1›'] })
  })

  it('a send that fails after the next message was typed gives that one no choice of its own', async () => {
    let release = () => undefined as void
    const until = new Promise<void>((done) => {
      release = done
    })
    const { field, paste, type, send, choose, asIs } = await mount(['Session is not running'], { until })
    await choose(0)
    await paste(`‹API_KEY_1› of ${EMAIL}`)
    await vi.waitFor(() => expect(field.value).toContain('‹API_KEY_1›'))
    await asIs('‹API_KEY_1›')
    await send()
    await type('the next one, with ‹API_KEY_1›')
    await act(async () => {
      release()
      await until
    })
    await send()
    expect(sent.map((each) => each.masking)).toEqual([{ override: { level: 'off', mode: 'mask' }, reveal: ['‹API_KEY_1›'] }, undefined])
  })

  it('a send that fails with a file gives the file its level back, whatever was typed meanwhile, and that text no Send as is', async () => {
    let release = () => undefined as void
    const until = new Promise<void>((done) => {
      release = done
    })
    const { field, type, send, choose, asIs } = await mount(['Session is not running'], { until })
    await choose(2)
    await type('see ‹API_KEY_1›')
    await asIs('‹API_KEY_1›')
    await act(async () => {
      fireEvent.paste(field, { clipboardData: { files: [new File([new Uint8Array([137, 80, 78, 71])], '', { type: 'image/png' })], types: ['Files'], getData: () => '' } })
    })
    await vi.waitFor(() => expect(screen.getByTestId('attachment-chip')).toBeTruthy())
    await send()
    await type('the next one, with ‹API_KEY_1›')
    await act(async () => {
      release()
      await until
    })
    await send()
    expect(sent[1]?.attachments).toHaveLength(1)
    expect(sent[1]?.masking).toEqual({ override: CONTACTS, reveal: [] })
  })

  it('a new Session on the Node has the draft under its level, and none of its Send as is; the Session of those has them again', async () => {
    const first = await mount()
    await first.choose(2)
    await first.type(`see ‹API_KEY_1›, ask ${EMAIL}`)
    await first.asIs('‹API_KEY_1›')
    first.view.unmount()
    const other = await mount(['Session is not running'], { sessionId: 'other' })
    expect(other.shield()).toBe('Masking: 1 masked, Secrets + contacts')
    await other.send()
    expect(sent[0]?.masking).toEqual({ override: CONTACTS, reveal: [] })
    // The person changes the level there: the draft's, wherever it goes next.
    await other.choose(3)
    other.view.unmount()
    const back = await mount()
    await back.send()
    expect(sent[1]?.masking).toEqual({ override: { level: 'allPersonal', mode: 'mask' }, reveal: ['‹API_KEY_1›'] })
  })

  it('a new Session that takes the Node under an open field has the level of the text in it, also once that is typed anew', async () => {
    const { type, send, choose, asIs, become, shield } = await mount()
    await choose(2)
    await type('see ‹API_KEY_1›')
    await asIs('‹API_KEY_1›')
    await become({ sessionId: 'other' })
    expect(shield()).toBe('Masking: 1 masked, Secrets + contacts')
    await type('')
    expect(shield()).toBe(BY_CHOICE)
    await type(`ask ${EMAIL} about ‹API_KEY_1›`)
    await send()
    expect(sent[0]?.masking).toEqual({ override: CONTACTS, reveal: [] })
  })

  it('a Session with no turn yet gets another id after a restart of worfy: its draft keeps the level, and opens nothing', async () => {
    const before = await mount([], { sessionId: 'no-turn' })
    await before.choose(2)
    await before.type(`see ‹API_KEY_1›, ask ${EMAIL}`)
    await before.asIs('‹API_KEY_1›')
    before.flushDrafts()
    before.view.unmount()
    vi.resetModules()
    const after = await mount([], { sessionId: 'anew' })
    expect(after.field.value).toBe(`see ‹API_KEY_1›, ask ${EMAIL}`)
    expect(after.shield()).toBe('Masking: 1 masked, Secrets + contacts')
    await after.send()
    expect(sent.map((each) => each.masking)).toEqual([{ override: CONTACTS, reveal: [] }])
  })

  it('a level chosen in an empty field is not the next Session’s: what is typed there goes by the Project', async () => {
    const { type, send, choose, become, shield } = await mount()
    await choose(0)
    await become({ sessionId: 'other' })
    expect(shield()).toBe(BY_PROJECT)
    await type(`ask ${EMAIL}`)
    expect(shield()).toBe(BY_PROJECT)
    await send()
    expect(sent.map((each) => each.masking)).toEqual([undefined])
  })

  it('a file in the field with no text keeps its level under the next Session', async () => {
    const { field, send, choose, become } = await mount()
    await choose(2)
    await act(async () => {
      fireEvent.paste(field, { clipboardData: { files: [new File([new Uint8Array([137, 80, 78, 71])], '', { type: 'image/png' })], types: ['Files'], getData: () => '' } })
    })
    await vi.waitFor(() => expect(screen.getByTestId('attachment-chip')).toBeTruthy())
    await become({ sessionId: 'other' })
    await send()
    expect(sent[0]?.masking).toEqual({ override: CONTACTS, reveal: [] })
  })

  it('a level chosen in an empty field stays as its Session gets another id, though the view has the id first', async () => {
    const { acceptAgentEvent } = await import('../../src/renderer/session/store')
    const { type, choose, become, shield } = await mount([], { sessionId: 'first-id' })
    await choose(2)
    await become({ sessionId: 'thread-1' })
    act(() => acceptAgentEvent({ sessionId: 'thread-1', event: { type: 'renamed', from: 'first-id' } }))
    expect(shield()).toBe(BY_CHOICE)
    await type(`ask ${EMAIL}`)
    expect(shield()).toBe(BY_CHOICE)
  })

  it('another Node has nothing of the choice', async () => {
    const first = await mount()
    await first.choose(2)
    await first.type(`ask ${EMAIL}`)
    const other = await mount([], { recipient: 'other', draft: 'chat:p-00000001/node-2' })
    await other.type(`ask ${EMAIL}`)
    expect(other.shield()).toBe(BY_PROJECT)
    await other.send()
    expect(sent[0]?.masking).toBeUndefined()
    expect(first.shield()).toBe(BY_CHOICE)
  })

  it('a send that fails after another Session took the open field gives that one the text under its level', async () => {
    let release = () => undefined as void
    const until = new Promise<void>((done) => {
      release = done
    })
    const { field, type, send, choose, asIs, become } = await mount(['Session is not running'], { until })
    await choose(2)
    await type(`see ‹API_KEY_1›, ask ${EMAIL}`)
    await asIs('‹API_KEY_1›')
    await send()
    await become({ sessionId: 'other' })
    await act(async () => {
      release()
      await until
    })
    expect(field.value).toBe(`see ‹API_KEY_1›, ask ${EMAIL}`)
    await send()
    expect(sent[1]?.masking).toEqual({ override: CONTACTS, reveal: [] })
  })

  it('a send that fails after another Session took the Node leaves the choices made there', async () => {
    let release = () => undefined as void
    const until = new Promise<void>((done) => {
      release = done
    })
    const { field, type, send, choose, asIs, become } = await mount(['Session is not running'], { until })
    await choose(0)
    await type('see ‹API_KEY_1›')
    await asIs('‹API_KEY_1›')
    await send()
    await become({ sessionId: 'other' })
    await choose(2)
    await type('‹API_KEY_2› here')
    await asIs('‹API_KEY_2›')
    await type('')
    await act(async () => {
      release()
      await until
    })
    expect(field.value).toBe('see ‹API_KEY_1›')
    await send()
    expect(sent[1]?.masking).toEqual({ override: CONTACTS, reveal: ['‹API_KEY_2›'] })
  })

  it('two fields of one draft that show two Sessions for a moment both have its level', async () => {
    const one = await mount([], { recipient: 'one' })
    await one.choose(2)
    await one.type(`ask ${EMAIL}`)
    const two = await mount([], { recipient: 'two', sessionId: 'other' })
    await two.type(`ask ${EMAIL} again`)
    expect([one.shield(), two.shield()]).toEqual([BY_CHOICE, BY_CHOICE])
  })

  it('a send that fails before the resumed Session is there loses no choice of the draft', async () => {
    const first = await mount()
    await first.choose(2)
    await first.type('see ‹API_KEY_1›')
    await first.asIs('‹API_KEY_1›')
    first.view.unmount()
    // The Node shows a Session of no id yet: a message to it is refused.
    const starting = await mount(['no such Session'], { sessionId: 'starting-node-1' })
    await starting.send()
    expect(sent[0]?.masking).toEqual({ override: CONTACTS, reveal: [] })
    starting.view.unmount()
    const resumed = await mount([], { sessionId: 'pending-1', conversation: 's' })
    await resumed.send()
    expect(sent[1]?.masking).toEqual({ override: CONTACTS, reveal: ['‹API_KEY_1›'] })
  })

  it('a Session that gets another id keeps the choices of its draft', async () => {
    const { acceptAgentEvent } = await import('../../src/renderer/session/store')
    const first = await mount([], { sessionId: 'pending-1' })
    await first.choose(2)
    await first.type('see ‹API_KEY_1›')
    await first.asIs('‹API_KEY_1›')
    act(() => acceptAgentEvent({ sessionId: 'thread-1', event: { type: 'renamed', from: 'pending-1' } }))
    // The view still has the id of before, or has the new one already: the same Session either way.
    expect(first.shield()).toBe(BY_CHOICE)
    first.view.unmount()
    const renamed = await mount([], { sessionId: 'thread-1' })
    expect(renamed.shield()).toBe(BY_CHOICE)
    await renamed.send()
    expect(sent[0]?.masking).toEqual({ override: CONTACTS, reveal: ['‹API_KEY_1›'] })
  })

  it('two fields of one draft show and send one choice', async () => {
    const one = await mount([], { recipient: 'one' })
    const two = await mount([], { recipient: 'two' })
    await one.choose(2)
    await two.type(`ask ${EMAIL}`)
    expect([one.shield(), two.shield()]).toEqual([BY_CHOICE, BY_CHOICE])
    await two.send()
    expect(sent.map((each) => each.masking)).toEqual([{ override: CONTACTS, reveal: [] }])
    expect([one.shield(), two.shield()]).toEqual([BY_PROJECT, BY_PROJECT])
  })

  it('a text emptied by hand keeps the choice while the field is there; a field left without a draft leaves none', async () => {
    const first = await mount()
    await first.choose(2)
    await first.type('typed')
    await first.type('')
    first.flushDrafts()
    expect({ ...localStorage }).toEqual({})
    expect(first.shield()).toBe(BY_CHOICE)
    first.view.unmount()
    expect((await mount()).shield()).toBe(BY_PROJECT)
  })

  it.each([
    ['no JSON', '{"override"'],
    ['a level nobody knows', JSON.stringify({ sessionId: 's', conversation: 's', override: { level: 'paranoid', mode: 'mask' }, reveal: [] })],
    ['a real value for a placeholder', JSON.stringify({ sessionId: 's', conversation: 's', reveal: [KEY] })],
    ['no Session', JSON.stringify({ override: CONTACTS, reveal: [] })],
  ])('a stored choice that does not read — %s — is no choice, and the draft stays', async (_name, stored) => {
    localStorage.setItem(`worfy.draft:${DRAFT_KEY}`, 'typed before')
    localStorage.setItem(MASKING_STORED, stored)
    const { field, send, shield } = await mount()
    expect(field.value).toBe('typed before')
    expect(shield()).toBe(BY_PROJECT)
    await send()
    expect(sent.map((each) => each.masking)).toEqual([undefined])
  })
})

describe('a send that fails never weakens the Masking of what stands in the field (worfy-polish ticket 309)', () => {
  const OFF = { level: 'off', mode: 'mask' } as const
  const masking = () => sent.map((each) => each.masking)

  it('a file sent at Off comes back under a text typed meanwhile by the Project: the text keeps the Project’s level', async () => {
    project = { level: 'secretsContacts', mode: 'mask' }
    const { until, settle } = held()
    const { field, type, send, choose, shield } = await mount(['Session is not running'], { until })
    await choose(0)
    await pasteImage(field)
    await send()
    await type(`ask ${EMAIL}`)
    await settle()
    expect(shield()).toBe(BY_CHOICE)
    await send()
    expect(sent[1]?.attachments).toHaveLength(1)
    expect(masking()).toEqual([{ override: OFF, reveal: [] }, undefined])
  })

  it('a file sent at a level that hides more brings it to the text typed meanwhile, chosen or by the Project', async () => {
    const { until, settle } = held()
    const { field, type, send, choose } = await mount(['Session is not running'], { until })
    await choose(2)
    await pasteImage(field)
    await send()
    await choose(0)
    await type(`ask ${EMAIL}`)
    await settle()
    await send()
    expect(masking()).toEqual([{ override: CONTACTS, reveal: [] }, { override: CONTACTS, reveal: [] }])
  })

  it.each([
    ['a weaker level chosen meanwhile does not open the text that comes back', 2, 0, CONTACTS],
    ['a stricter level chosen meanwhile hides more in it', 0, 2, CONTACTS],
    ['a weaker level chosen meanwhile does not open a text sent by the Project’s level', null, 0, undefined],
  ])('in the empty field %s', async (_name, sentAt, meanwhile, override) => {
    const { until, settle } = held()
    const { field, type, send, choose } = await mount(['Session is not running'], { until })
    if (sentAt !== null) await choose(sentAt)
    await type(`ask ${EMAIL}`)
    await send()
    await choose(meanwhile)
    await settle()
    expect(field.value).toBe(`ask ${EMAIL}`)
    await send()
    expect(sent[1]?.masking).toEqual(override === undefined ? undefined : { override, reveal: [] })
  })

  it('a file sent by the Project’s level comes back under a text typed at Off: the message goes by the Project again', async () => {
    const { until, settle } = held()
    const { field, type, send, choose, shield } = await mount(['Session is not running'], { until })
    await pasteImage(field)
    await send()
    await choose(0)
    await type(`the key ${KEY}`)
    await settle()
    expect(shield()).toBe(BY_PROJECT)
    await send()
    expect(masking()).toEqual([undefined, undefined])
  })

  it('two levels that each hide what the other does not: the message hides what either would', async () => {
    project = { level: 'off', categories: { people: true }, mode: 'mask' }
    const { until, settle } = held()
    const { field, type, send, choose } = await mount(['Session is not running'], { until })
    await choose(1)
    await pasteImage(field)
    await send()
    await type('ask Anna')
    await settle()
    await send()
    expect(sent[1]?.masking?.override).toEqual({ level: 'secrets', categories: { people: true }, mode: 'mask' })
  })

  it('names what it hides by the highest level all of it covers: the shield says that level, not Off', async () => {
    project = { level: 'secretsContacts', categories: { network: false }, mode: 'mask' }
    localStorage.setItem(`worfy.draft:${DRAFT_KEY}`, 'see the file')
    localStorage.setItem(MASKING_STORED, JSON.stringify({ sessionId: 's', conversation: 's', override: { ...CONTACTS, categories: { contacts: false } }, reveal: [] }))
    const { until, settle } = held()
    const { field, type, send, shield } = await mount(['Session is not running'], { until })
    await pasteImage(field)
    await send()
    await type(`ask ${EMAIL}`)
    await settle()
    expect(shield()).toBe(BY_CHOICE)
    await send()
    expect(sent[1]?.masking).toEqual({ override: CONTACTS, reveal: [] })
  })

  it.each([
    ['one that hides something: everything is hidden', CONTACTS, { override: { level: 'allPersonal', categories: { identifiers: true }, mode: 'mask' }, reveal: [] }],
    ['Off: the message goes by the Project', { level: 'off', mode: 'mask' }, undefined],
  ])('while main has not told the Project’s settings they count as the strictest, beside %s', async (_name, override, expected) => {
    localStorage.setItem(`worfy.draft:${DRAFT_KEY}`, 'see the file')
    localStorage.setItem(MASKING_STORED, JSON.stringify({ sessionId: 's', conversation: 's', override, reveal: [] }))
    inputHeld = new Promise(() => undefined)
    const { until, settle } = held()
    const { field, type, send } = await mount(['Session is not running'], { until, shielded: false })
    await pasteImage(field)
    await send()
    await type(`ask ${EMAIL}`)
    await settle()
    await send()
    expect(masking()).toEqual([{ override, reveal: [] }, expected])
  })

  it('a Session main has not answered for yet has the settings it told last: another one of the same Node', async () => {
    const { until, settle } = held()
    const { field, type, send, choose, become } = await mount(['Session is not running'], { until })
    await choose(2)
    await pasteImage(field)
    await send()
    inputHeld = new Promise(() => undefined)
    await become({ sessionId: 'other', shielded: false })
    await type(`ask ${EMAIL}`)
    await settle()
    await send()
    expect(sent[1]?.masking).toEqual({ override: CONTACTS, reveal: [] })
  })

  it.each([
    ['this Project', 'p-00000001', { override: ALL, reveal: [] }],
    ['another Project', 'p-00000002', { override: CONTACTS, reveal: [] }],
  ])('goes by the settings just saved for %s before main answers the field again', async (_name, id, expected) => {
    const { until, settle } = held()
    const { field, type, send, choose } = await mount(['Session is not running'], { until })
    await choose(2)
    await pasteImage(field)
    await send()
    await type(`ask Anna, ${EMAIL}`)
    inputHeld = new Promise(() => undefined)
    await settingsSaved({ level: 'allPersonal', mode: 'mask' }, id)
    await settle()
    await send()
    expect(sent[1]?.masking).toEqual(expected)
  })

  it.each(['pasted', 'picked in the dialog'])('a file %s and still being attached stands in the field as one that is there does', async (how) => {
    const { until, settle } = held()
    const attach = held()
    const { field, type, send, choose, shield } = await mount(['Session is not running', 'Session is not running'], { until })
    await choose(0)
    await type(`ask ${EMAIL}`)
    await send()
    attachHeld = attach.until
    await act(async () => {
      if (how === 'pasted') fireEvent.paste(field, { clipboardData: { files: [new File([new Uint8Array([137, 80, 78, 71])], '', { type: 'image/png' })], types: ['Files'], getData: () => '' } })
      else fireEvent.click(screen.getByTestId('input-attach'))
    })
    expect(screen.queryByTestId('attachment-chip')).toBeNull()
    await settle()
    await attach.settle()
    await vi.waitFor(() => expect(screen.getByTestId('attachment-chip')).toBeTruthy())
    expect(field.value).toBe(`ask ${EMAIL}`)
    expect(shield()).toBe(BY_PROJECT)
    // Removed again, with nothing under way: the next refusal finds the field empty.
    await act(async () => {
      fireEvent.click(screen.getByTestId('attachment-remove'))
    })
    await choose(0)
    await send()
    expect(field.value).toBe(`ask ${EMAIL}`)
    expect(shield()).toBe('Masking: 0 masked, Off')
  })

  it('Detect only hides nothing: a file sent so does not open the text typed meanwhile', async () => {
    localStorage.setItem(`worfy.draft:${DRAFT_KEY}`, 'see the file')
    localStorage.setItem(MASKING_STORED, JSON.stringify({ sessionId: 's', conversation: 's', override: { level: 'allPersonal', mode: 'detect' }, reveal: [] }))
    const { until, settle } = held()
    const { field, type, send, shield } = await mount(['Session is not running'], { until })
    await pasteImage(field)
    await send()
    await type(`the key ${KEY}`)
    await settle()
    expect(shield()).toBe(BY_PROJECT)
    await send()
    expect(masking()).toEqual([{ override: { level: 'allPersonal', mode: 'detect' }, reveal: [] }, undefined])
  })

  it('a file added meanwhile stands in the field as a text does: the text that comes back at Off does not open it', async () => {
    const { until, settle } = held()
    const { field, type, send, choose, shield } = await mount(['Session is not running'], { until })
    await choose(0)
    await type(`ask ${EMAIL}`)
    await send()
    await pasteImage(field)
    await settle()
    expect(field.value).toBe(`ask ${EMAIL}`)
    expect(shield()).toBe(BY_PROJECT)
    await send()
    expect(masking()).toEqual([{ override: OFF, reveal: [] }, undefined])
  })

  it('so does a file in another field of the same draft', async () => {
    const { until, settle } = held()
    const one = await mount(['Session is not running'], { recipient: 'one', until })
    const two = await mount([], { recipient: 'two' })
    await one.choose(0)
    await one.type(`ask ${EMAIL}`)
    await one.send()
    await pasteImage(two.field)
    await settle()
    expect(two.field.value).toBe(`ask ${EMAIL}`)
    expect([one.shield(), two.shield()]).toEqual([BY_PROJECT, BY_PROJECT])
  })

  it('goes by the Project’s settings of now, not of when the message went', async () => {
    const { until, settle } = held()
    const { field, type, send, choose, shield } = await mount(['Session is not running'], { until })
    await choose(2)
    await pasteImage(field)
    await send()
    await type(`ask Anna, ${EMAIL}`)
    project = { level: 'allPersonal', mode: 'mask' }
    await settingsSaved()
    await settle()
    expect(shield()).toBe('Masking: 0 masked, All personal')
    await send()
    expect(sent[1]?.masking).toEqual({ override: ALL, reveal: [] })
  })

  // worfy-polish ticket 377.
  it.each([
    ['a file sent', 'saved with the field open'],
    ['a file sent', 'saved with the view closed'],
    ['the text typed meanwhile', 'saved with the field open'],
    ['the text typed meanwhile', 'saved with the view closed'],
  ])('a level chosen for %s stays, though the Project hides more: weaker settings %s later open nothing', async (chosenFor, saved) => {
    project = { level: 'allPersonal', mode: 'mask' }
    const { until, settle } = held()
    const one = await mount(['Session is not running'], { until })
    if (chosenFor === 'a file sent') await one.choose(2)
    await pasteImage(one.field)
    await one.send()
    if (chosenFor !== 'a file sent') await one.choose(2)
    await one.type(`ask ${EMAIL}`)
    await settle()
    const weaker = { level: 'off', mode: 'mask' } as const
    if (saved.endsWith('closed')) one.view.unmount()
    project = weaker
    await settingsSaved(weaker)
    const now = saved.endsWith('closed') ? await mount() : one
    expect(now.field.value).toBe(`ask ${EMAIL}`)
    await now.send()
    expect(sent[1]?.masking).toEqual({ override: ALL, reveal: [] })
  })

  it('a message that waits beside a command keeps its level there, and brings it back: the command goes by the Project', async () => {
    const { until, settle } = held()
    const { field, type, send, choose, shield } = await mount(['Session is not running'], { until })
    await choose(2)
    await type(`ask ${EMAIL}`)
    await send()
    await type('/compact')
    await settle()
    expect(shield()).toBe(BY_PROJECT)
    await send()
    await type('and Anna')
    await act(async () => void fireEvent.click(screen.getByTestId('apart-message-back')))
    expect(field.value).toBe(`ask ${EMAIL}\n\nand Anna`)
    await send()
    expect(masking()).toEqual([{ override: CONTACTS, reveal: [] }, undefined, { override: CONTACTS, reveal: [] }])
  })

  it('and its Send as is, into an empty field alone', async () => {
    const { until, settle } = held()
    const { type, send, paste, asIs } = await mount(['Session is not running'], { until })
    await paste(LOG)
    await asIs('‹API_KEY_1›')
    await send()
    await type('/compact')
    await settle()
    await send()
    await act(async () => void fireEvent.click(screen.getByTestId('apart-message-back')))
    await send()
    expect(masking()).toEqual([{ reveal: ['‹API_KEY_1›'] }, undefined, { reveal: ['‹API_KEY_1›'] }])
  })
})

describe('a send that fails gives its level back only with what came back (worfy-polish ticket 309)', () => {
  it('a file that went with its view brings no level: an empty field starts by the Project, in the same Session and a new one', async () => {
    const { until, settle } = held()
    const first = await mount(['Session is not running'], { until })
    await first.choose(0)
    await pasteImage(first.field)
    await first.send()
    first.view.unmount()
    const same = await mount()
    const other = await mount([], { sessionId: 'other', recipient: 'other' })
    await settle()
    expect([same.shield(), other.shield()]).toEqual([BY_PROJECT, BY_PROJECT])
    await other.type(`ask ${EMAIL}`)
    expect([same.shield(), other.shield()]).toEqual([BY_PROJECT, BY_PROJECT])
  })

  it('a message of comments alone brings no level back', async () => {
    const { until, settle } = held()
    const { send, choose, shield } = await mount(['Session is not running'], { until, comments: 1 })
    await choose(0)
    await send()
    expect(sent).toHaveLength(1)
    await settle()
    expect(shield()).toBe(BY_PROJECT)
  })

  it('a file back in the field keeps the level of the Session it was chosen in: the empty field of another starts by the Project', async () => {
    const { until, settle } = held()
    const { field, send, choose, shield, become } = await mount(['Session is not running'], { until })
    await choose(2)
    await pasteImage(field)
    await send()
    await settle()
    expect(shield()).toBe(BY_CHOICE)
    await act(async () => {
      fireEvent.click(screen.getByTestId('attachment-remove'))
    })
    expect(shield()).toBe(BY_CHOICE)
    await become({ sessionId: 'other' })
    expect(shield()).toBe(BY_PROJECT)
  })

  it('a file back in the open field another Session took meanwhile has its level there', async () => {
    const { until, settle } = held()
    const { field, send, choose, shield, become } = await mount(['Session is not running'], { until })
    await choose(2)
    await pasteImage(field)
    await send()
    await become({ sessionId: 'other' })
    await settle()
    await vi.waitFor(() => expect(screen.getByTestId('attachment-chip')).toBeTruthy())
    expect(shield()).toBe(BY_CHOICE)
    await send()
    expect(sent[1]?.masking).toEqual({ override: CONTACTS, reveal: [] })
  })

  it('a file back in the empty field and removed there leaves no trace either', async () => {
    const { until, settle } = held()
    const { field, type, send, choose, shield, become } = await mount(['Session is not running'], { until })
    await choose(0)
    await pasteImage(field)
    await send()
    await settle()
    await act(async () => {
      fireEvent.click(await screen.findByTestId('attachment-remove'))
    })
    await become({ sessionId: 'other' })
    await type(`ask ${EMAIL}`)
    expect(shield()).toBe(BY_PROJECT)
  })

  it('a file back beside a text brings its level to the Session that has the text: emptied by hand, the field keeps it', async () => {
    project = { level: 'off', mode: 'mask' }
    const { until, settle } = held()
    const { field, type, send, choose, shield, become } = await mount(['Session is not running'], { until })
    await choose(2)
    await pasteImage(field)
    await send()
    await choose(1)
    await type('the next one')
    await become({ sessionId: 'other' })
    await settle()
    await act(async () => {
      fireEvent.click(await screen.findByTestId('attachment-remove'))
    })
    await type('')
    expect(shield()).toBe(BY_CHOICE)
  })

  it('a refusal that comes at once finds the field empty, whatever is drawn yet: the file and the text have their level back', async () => {
    const { field, type, send, choose, shield } = await mount(['Session is not running'])
    await choose(0)
    await type(`ask ${EMAIL}`)
    await pasteImage(field)
    await send()
    expect(field.value).toBe(`ask ${EMAIL}`)
    expect(shield()).toBe('Masking: 0 masked, Off')
  })

  it.each(['a text', 'a file'])('files back beside %s leave no trace: what the next Session writes into the emptied field goes by the Project', async (beside) => {
    const { until, settle } = held()
    const { field, type, send, choose, shield, become } = await mount(['Session is not running'], { until })
    await choose(0)
    await pasteImage(field)
    await send()
    if (beside === 'a text') await type('the next one')
    else await pasteImage(field)
    await settle()
    for (let left = screen.queryAllByTestId('attachment-remove').length; left > 0; left -= 1) {
      await act(async () => {
        fireEvent.click(screen.getAllByTestId('attachment-remove')[0]!)
      })
    }
    await type('')
    await choose(0)
    await become({ sessionId: 'other' })
    await type(`ask ${EMAIL}`)
    expect(shield()).toBe(BY_PROJECT)
  })

  it.each([null, 0])('a view left just as the refusal of its file comes: the file waits in the draft under its level, for whichever Session has it next (chosen meanwhile: %s; worfy-polish ticket 368)', async (meanwhile) => {
    const { readDraftMasking } = await import('../../src/renderer/session/drafts')
    let release = () => undefined as void
    const until = new Promise<void>((done) => {
      release = done
    })
    const one = await mount(['Session is not running'], { recipient: 'one', until })
    await one.choose(2)
    await pasteImage(one.field)
    await one.send()
    if (meanwhile !== null) await one.choose(meanwhile)
    await act(async () => {
      release()
      // Up to the refusal, and no further: the file is not drawn yet.
      for (let turn = 0; turn < 50 && readDraftMasking(DRAFT_KEY)?.override?.level !== 'secretsContacts'; turn += 1) await Promise.resolve()
      one.view.unmount()
    })
    expect(readDraftMasking(DRAFT_KEY)?.override).toEqual(CONTACTS)
    const other = await mount([], { recipient: 'other', sessionId: 'other' })
    expect(screen.getAllByTestId('attachment-chip')).toHaveLength(1)
    expect(other.shield()).toBe(BY_CHOICE)
  })

  it('a view left with its file on the way: the refusal gives the file its level back in the draft (worfy-polish ticket 368)', async () => {
    const { readDraftMasking } = await import('../../src/renderer/session/drafts')
    const { until, settle } = held()
    const one = await mount(['Session is not running'], { recipient: 'one', until })
    await one.choose(2)
    await pasteImage(one.field)
    await one.send()
    await act(async () => one.view.unmount())
    expect(readDraftMasking(DRAFT_KEY)).toBeNull()
    await settle()
    expect(readDraftMasking(DRAFT_KEY)?.override).toEqual(CONTACTS)
    const again = await mount([], { recipient: 'again' })
    expect(screen.getAllByTestId('attachment-chip')).toHaveLength(1)
    expect(again.shield()).toBe(BY_CHOICE)
  })

  it.each(['goes', 'is made again'])('a view that %s with a file still being attached: a text refused at Off does not open the file (worfy-polish ticket 368)', async (then) => {
    const { readDraftMasking } = await import('../../src/renderer/session/drafts')
    project = { level: 'allPersonal', mode: 'mask' }
    const { until, settle } = held()
    const attach = held()
    const one = await mount(['Session is not running'], { recipient: 'one', until })
    await one.choose(0)
    await one.type(`ask ${EMAIL}`)
    await one.send()
    attachHeld = attach.until
    await act(async () => {
      fireEvent.paste(one.field, { clipboardData: { files: [new File([new Uint8Array([137, 80, 78, 71])], '', { type: 'image/png' })], types: ['Files'], getData: () => '' } })
    })
    await act(async () => one.view.unmount())
    if (then === 'is made again') await mount([], { recipient: 'again' })
    await settle()
    await attach.settle()
    expect(readDraftMasking(DRAFT_KEY)?.override).toBeUndefined()
    if (then === 'goes') await mount([], { recipient: 'again' })
    await vi.waitFor(() => expect(screen.getAllByTestId('attachment-chip')).toHaveLength(1))
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    await vi.waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toMatchObject({ text: `ask ${EMAIL}`, attachments: [{ kind: 'image' }] })
    expect(sent[1]?.masking).toBeUndefined()
  })

  it.each([
    ['the message went at Off', 0, null, undefined],
    ['the message went stricter', 2, null, CONTACTS],
    ['the next one is stricter', 0, 2, CONTACTS],
    ['the next one is at Off', 2, 0, CONTACTS],
  ])('a refused text joins the one typed meanwhile, and the stricter of the two levels stands: %s', async (_name, first, next, expected) => {
    const { until, settle } = held()
    const { field, type, send, choose } = await mount(['Session is not running'], { until })
    await choose(first)
    await type('the first')
    await send()
    await type(`ask ${EMAIL}`)
    if (next !== null) await choose(next)
    await settle()
    expect(field.value).toBe(`the first\n\nask ${EMAIL}`)
    await send()
    expect(sent[1]?.masking).toEqual(expected === undefined ? undefined : { override: expected, reveal: [] })
  })

  it('a level chosen meanwhile in an empty field another Session took is not the text’s that comes back', async () => {
    const { until, settle } = held()
    const { field, type, send, choose, become } = await mount(['Session is not running'], { until })
    await choose(0)
    await type(`ask ${EMAIL}`)
    await send()
    await choose(2)
    await become({ sessionId: 'other' })
    await settle()
    expect(field.value).toBe(`ask ${EMAIL}`)
    await send()
    expect(sent[1]?.masking).toEqual({ override: { level: 'off', mode: 'mask' }, reveal: [] })
  })
})

describe('a window on a Linked machine (worfy-polish ticket 309)', () => {
  afterEach(() => window.history.replaceState(null, '', '/'))

  it('neither reads nor sends a kept choice: there is no shield there, and main refuses it', async () => {
    localStorage.setItem(`worfy.draft:${DRAFT_KEY}`, 'typed before')
    localStorage.setItem(MASKING_STORED, JSON.stringify({ sessionId: 's', conversation: 's', override: CONTACTS, reveal: ['‹API_KEY_1›'] }))
    window.history.replaceState(null, '', '/?machine=machine-a')
    const { field, send } = await mount([], { shielded: false })
    expect(field.value).toBe('typed before')
    expect(screen.queryByTestId('masking-shield')).toBeNull()
    await send()
    expect(sent.map((each) => [each.text, each.masking])).toEqual([['typed before', undefined]])
  })

  it('says why a message was refused and where it can be sent, with no «Send as is», which main would refuse (worfy-polish tickets 427 and 459)', async () => {
    window.history.replaceState(null, '', '/?machine=machine-a')
    const { field, type, send } = await mount([NOT_MASKED_THERE], { shielded: false })
    await type('hello')
    await send()
    expect(field.value).toBe('hello')
    expect(screen.getByTestId('input-error').textContent).toBe(NOT_MASKED_THERE)
    expect(NOT_MASKED_THERE).toBe('Not sent: worfy could not read the Masking settings of the Project. In worfy on the Machine of the Project it can be sent as is, or Masking saved again')
    expect(screen.queryByTestId('input-send-as-is')).toBeNull()
  })
})

describe('the Project’s settings saved while the field is open (worfy-polish ticket 309)', () => {
  it('the shield and the preview follow them; the level chosen for the message stays; a closed field listens no more', async () => {
    const { type, shield, choose, view } = await mount()
    await type(`ask ${EMAIL}`)
    await act(async () => {
      fireEvent.click(screen.getByTestId('masking-shield'))
    })
    await act(async () => {
      fireEvent.click(within(await screen.findByTestId('masking-menu')).getByRole('checkbox', { name: 'Preview for the model' }))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('masking-shield'))
    })
    await vi.waitFor(() => expect(screen.getByTestId('masking-preview-text').textContent).toContain(EMAIL))
    expect(shield()).toBe(BY_PROJECT)
    project = { level: 'secretsContacts', mode: 'mask' }
    await settingsSaved()
    await vi.waitFor(() => expect(shield()).toBe(BY_CHOICE))
    await vi.waitFor(() => expect(screen.getByTestId('masking-preview-text').textContent).toContain('‹EMAIL_1›'))
    await choose(0)
    project = { level: 'secrets', mode: 'mask' }
    await settingsSaved()
    expect(shield()).toBe('Masking: 0 masked, Off')
    view.unmount()
    expect(heard.filter(({ channel }) => channel === 'projects.settings.changed')).toEqual([])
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

  it('goes where the paste was when a refused message comes back before the typed text meanwhile', async () => {
    const { until, settle } = held()
    const { field, type, send, paste } = await mount(['Session is not running'], { until })
    await type('the first')
    await send()
    await type('see ')
    field.setSelectionRange(4, 4)
    const pasted = held()
    pasteHeld = pasted.until
    await paste(LOG)
    await settle()
    expect(field.value).toBe('the first\n\nsee ')
    await pasted.settle()
    await vi.waitFor(() => expect(field.value).toBe(`the first\n\nsee ${LOG.replace(KEY, '‹API_KEY_1›')}`))
  })

  // worfy-polish ticket 377: the message was sent from a field that is gone.
  it.each([
    ['the field made again', 'see ', false],
    ['a field left before main answered', 'see ', true],
    ['an empty field: parted from the message', '', false],
  ])('and so in %s', async (_name, typed, leaves) => {
    const { until, settle } = held()
    const one = await mount(['Session is not running'], { recipient: 'one', until })
    await one.type('the first')
    await one.send()
    await act(async () => one.view.unmount())
    const again = await mount([], { recipient: 'again' })
    if (typed !== '') await again.type(typed)
    again.field.setSelectionRange(typed.length, typed.length)
    const pasted = held()
    pasteHeld = pasted.until
    await again.paste(LOG)
    if (leaves) await act(async () => again.view.unmount())
    await settle()
    await pasted.settle()
    const { readDraft } = await import('../../src/renderer/session/drafts')
    await vi.waitFor(() => expect(readDraft(DRAFT_KEY)).toBe(`the first\n\n${typed}${LOG.replace(KEY, '‹API_KEY_1›')}`))
    if (!leaves) expect(again.field.selectionStart).toBe(again.field.value.length)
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
