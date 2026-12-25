// The review sheet of a long paste (worfy-prompt-privacy ticket 07; composer/MaskingSheet.tsx, MessageInput.tsx). A
// paste from LONG_PASTE characters opens the sheet instead of going into the field: the original with what was found
// marked, the text for the model, the categories with their counts. Behind the window's bridge stands a stand-in of
// main's handlers of the field's `local` channels over the shared engine and a table in memory, as in
// masking-input-field.test.tsx; what main itself answers is test/unit/masking-input.test.ts.
// - A paste of 299 characters goes into the field masked, with no sheet.
// - A category turned off or on in the sheet changes the text for the model; Insert masked puts the paste in by the
//   sheet's categories, and a value the send would mask but the sheet left open goes as is.
// - Insert as is gives the model the original; closing the sheet puts nothing in and asks main nothing.
// The keys are put together when the test runs: scripts/check-personal.mjs would see a whole one in the file.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentSend, MAX_SENT_AS_IS } from '../../src/shared/ipc/agent'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { CATEGORIES, type MaskingCategory } from '../../src/shared/masking/categories'
import { maskText, type MaskingSettings } from '../../src/shared/masking/engine'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import type { ProjectMasking } from '../../src/shared/projects/action-templates'
import type { OutgoingMessage } from '../../src/renderer/session/MessageInput'
import { isTicked } from './own-fields'

/** A GitHub token of the right shape, made up. */
const KEY = `gh${'p'}_${'k3L4m5N6'.repeat(5).slice(0, 36)}`
const EMAIL = 'boris.made-up@example.com'
const DUMP = ` id | email                     | detail\n----+---------------------------+-------\n  1 | ${EMAIL} | ${KEY}\n(1 row)\n`

/** `DUMP` and a log line after it, `length` characters long. */
const pasteOf = (length: number): string => `${DUMP}${'2026-12-01 12:00:01 INFO sync done '.repeat(20)}`.slice(0, length)

let project: ProjectMasking
/** Why main does not know the own words; null: it does. */
let ownWordsLost: string | null
let table: PlaceholderTable
let sent: OutgoingMessage[]
/** While set, main answers a paste only once it settles. */
let pasteHeld: Promise<void> | null = null
const asked: string[] = []
let mounts = 0

const only = (categories: readonly MaskingCategory[]): MaskingSettings => ({ level: 'off', categories: Object.fromEntries(categories.map((category) => [category, true])), mode: 'detect' })

/** A stand-in of main's handlers of the field's channels (src/main/ipc/agent.ts). */
function answer(channel: string, input: Record<string, unknown>): unknown {
  switch (channel) {
    case 'agent.maskingInput':
      return { settings: project, values: table.snapshot().values }
    case 'agent.maskPaste':
      return { text: maskText(input.text as string, (input.override as ProjectMasking | undefined) ?? project, table).text }
    case 'agent.maskReview': {
      const text = input.text as string
      const copy = PlaceholderTable.restore(table.snapshot())
      const place = ({ start, end, category }: { start: number; end: number; category: MaskingCategory }) => ({ start, end, category })
      return {
        ...(ownWordsLost === null ? {} : { ownWordsLost }),
        found: maskText(text, only(CATEGORIES), copy).found.map(place),
        planned: maskText(text, only(input.categories as MaskingCategory[]), copy).found.map((value) => ({ ...place(value), placeholder: copy.placeholderFor(value.type, value.value) })),
      }
    }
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
  ownWordsLost = null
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

async function mount({ busy = false, onInterrupt = () => undefined, answer = () => Promise.resolve(null), node = ++mounts }: { busy?: boolean; onInterrupt?: () => void; answer?: () => Promise<string | null>; node?: number } = {}) {
  const { MessageInput } = await import('../../src/renderer/session/MessageInput')
  const view = render(
    <MessageInput
      sessionId="s"
      // A draft key of its own: a draft a test before this one still has to write (drafts.ts writes after a delay, in a
      // module vi.resetModules left behind) never reaches this field.
      draft={`chat:p-00000001/node-${node}`}
      busy={busy}
      history={[]}
      recipient="Session"
      onSend={(message) => {
        sent.push(message)
        return answer()
      }}
      onInterrupt={onInterrupt}
    />,
  )
  const field = screen.getByRole('textbox', { name: 'Message Session' }) as HTMLTextAreaElement
  await vi.waitFor(() => expect(screen.getByTestId('masking-shield')).toBeTruthy())
  const paste = async (text: string, files: File[] = []) => {
    await act(async () => {
      fireEvent.paste(field, { clipboardData: { files, types: ['text/plain'], getData: (type: string) => (type === 'text/plain' ? text : '') } })
    })
  }
  const send = async () => {
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
  }
  return { view, field, paste, send }
}

/** The sheet, once main answered what the paste holds. */
async function openSheet(): Promise<HTMLElement> {
  const sheet = await screen.findByRole('dialog', { name: 'Review the paste' })
  await vi.waitFor(() => expect(within(sheet).getByTestId('masking-sheet-model').textContent).not.toBe(''))
  return sheet
}

const model = (sheet: HTMLElement) => within(sheet).getByTestId('masking-sheet-model').textContent ?? ''
const category = (sheet: HTMLElement, name: string) => within(sheet).getByRole('checkbox', { name: new RegExp(`^${name}`, 'u') })
const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element)
  })
}
/** The field's text as the driver gets it: the placeholders sent as is opened to their values. */
const forDriver = (text: string, reveal: readonly string[]) => reveal.reduce((out, placeholder) => out.replaceAll(placeholder, table.valueOf(placeholder) ?? placeholder), text)

describe('a paste shorter than LONG_PASTE', () => {
  it('opens no sheet: 299 characters go into the field masked at once', async () => {
    const { field, paste } = await mount()
    const text = pasteOf(299)
    expect(text).toHaveLength(299)
    await paste(text)
    await vi.waitFor(() => expect(field.value).toContain('‹API_KEY_1›'))
    expect(screen.queryByRole('dialog', { name: 'Review the paste' })).toBeNull()
    expect(asked).not.toContain('agent.maskReview')
  })
})

describe('cells of a spreadsheet, with a picture of them beside their text (worfy-polish ticket 432)', () => {
  const picture = () => new File(['x'], 'image.png', { type: 'image/png' })

  it('go into the field as text, masked; the picture, which Masking does not check, is not attached', async () => {
    const { field, paste } = await mount()
    await paste(`Owner\tToken\r\nboris\t${KEY}\r\n`, [picture()])
    await vi.waitFor(() => expect(field.value).toContain('boris\t'))
    expect(field.value).toMatch(/^Owner\tToken\r?\nboris\t‹[A-Z_]+_1›\r?\n$/u)
    expect(asked).not.toContain('agent.attach')
  })

  it('a long table opens the review sheet', async () => {
    const { paste } = await mount()
    await paste(pasteOf(400), [picture()])
    expect(await openSheet()).toBeTruthy()
  })
})

describe('Send while main still masks a pasted text (worfy-polish ticket 432)', () => {
  const said = () => screen.queryByTestId('input-error')?.textContent ?? null

  it('sends nothing, keeps the text and says why; then the line goes, and Send takes both', async () => {
    let release: () => void = () => undefined
    pasteHeld = new Promise((done) => (release = done))
    const { field, paste, send } = await mount()
    await act(async () => void fireEvent.change(field, { target: { value: 'Use this: ' } }))
    field.setSelectionRange(10, 10)
    await paste(KEY)
    await send()
    expect(sent).toEqual([])
    expect(field.value).toBe('Use this: ')
    expect(said()).toBe('Wait for the pasted text to be masked.')
    await act(async () => release())
    await vi.waitFor(() => expect(field.value).toMatch(/^Use this: ‹[A-Z_]+_1›$/u))
    expect(said()).toBeNull()
    await send()
    expect(sent.map(({ text }) => text)).toEqual([expect.stringMatching(/^Use this: ‹[A-Z_]+_1›$/u)])
  })

  it('a paste main could not mask holds Send no longer', async () => {
    let fail: (reason: Error) => void = () => undefined
    pasteHeld = new Promise((_, reject) => (fail = reject))
    const { field, paste, send } = await mount()
    await paste('plain words')
    await send()
    expect(said()).toBe('Wait for the pasted text to be masked.')
    await act(async () => fail(new Error('main is busy')))
    await vi.waitFor(() => expect(field.value).toBe('plain words'))
    expect(said()).toBeNull()
    await send()
    expect(sent.map(({ text }) => text)).toEqual(['plain words'])
  })
})

describe('the most values a message sends as is (worfy-polish ticket 432)', () => {
  const rows = (from: number, count: number) => `id,email\n${Array.from({ length: count }, (_, index) => `${from + index},user${from + index}@example.com`).join('\n')}\n`
  const press = async (name: string) => click(within(await openSheet()).getByRole('button', { name }))
  /** A field with `count` placeholders in it, from ‹EMAIL_10000› on, that go as is already. */
  const mountAsIs = async (count: number) => {
    const node = ++mounts
    const mounted = await mount({ node })
    const { keepDraftMasking } = await import('../../src/renderer/session/drafts')
    const reveal = Array.from({ length: count }, (_, index) => `‹EMAIL_${index + 10_000}›`)
    await act(async () => void fireEvent.change(mounted.field, { target: { value: reveal.join(' ') } }))
    await act(async () => keepDraftMasking(`chat:p-00000001/node-${node}`, { sessionId: 's', conversation: 's', levelOf: null, reveal }))
    return mounted
  }
  beforeEach(() => {
    project = { level: 'secretsContacts', mode: 'mask' }
  })

  it('Insert as is of as many gives a message main takes', async () => {
    const { field, paste, send } = await mount()
    await paste(rows(1, MAX_SENT_AS_IS))
    await press('Insert as is')
    await vi.waitFor(() => expect(field.value).not.toBe(''))
    await send()
    expect(sent[0]?.masking?.reveal).toHaveLength(MAX_SENT_AS_IS)
    expect(agentSend.input.safeParse({ sessionId: 's', text: sent[0]?.text, attachments: [], masking: sent[0]?.masking }).success).toBe(true)
  })

  it('one more, counted with those of an earlier paste, is refused in the sheet, which says why and still inserts it masked', async () => {
    const { field, paste, send } = await mount()
    await paste(rows(1, MAX_SENT_AS_IS))
    await press('Insert as is')
    await vi.waitFor(() => expect(field.value).not.toBe(''))
    const before = field.value
    field.setSelectionRange(before.length, before.length)
    await paste(`${rows(MAX_SENT_AS_IS + 1, 1)}${'and nothing else to hide '.repeat(20)}`)
    await press('Insert as is')
    const alert = await within(screen.getByRole('dialog', { name: 'Review the paste' })).findByRole('alert')
    expect(alert.textContent).toBe(
      `The message would send ${MAX_SENT_AS_IS + 1} hidden values as they are, and it takes ${MAX_SENT_AS_IS} at most. Insert the paste masked, or cancel, choose Off on the shield and paste again.`,
    )
    expect(field.value).toBe(before)
    await press('Insert masked')
    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: 'Review the paste' })).toBeNull())
    expect(field.value).toContain(`‹EMAIL_${MAX_SENT_AS_IS + 1}›`)
    await send()
    expect(sent[0]?.masking?.reveal).toHaveLength(MAX_SENT_AS_IS)
  })

  it.each([
    ['the field was cleared', async (field: HTMLTextAreaElement) => void (await act(async () => void fireEvent.change(field, { target: { value: '' } })))],
    ['the paste goes in place of them', async (field: HTMLTextAreaElement) => field.setSelectionRange(0, field.value.length)],
  ])('the values of an earlier paste do not count, nor go with the message, once their text is not in the field: %s', async (_name, leave) => {
    const { field, paste, send } = await mountAsIs(MAX_SENT_AS_IS)
    await leave(field)
    await paste(rows(1, 40))
    await press('Insert as is')
    await vi.waitFor(() => expect(field.value).toContain('‹EMAIL_40›'))
    expect(field.value).not.toContain('‹EMAIL_10000›')
    await send()
    expect(sent[0]?.masking?.reveal).toEqual(Array.from({ length: 40 }, (_, index) => `‹EMAIL_${index + 1}›`))
  })

  it('a text cut out of the field and pasted back through the sheet still goes as is', async () => {
    const { field, paste, send } = await mount()
    await paste(rows(1, 40))
    await press('Insert as is')
    await vi.waitFor(() => expect(field.value).toContain('‹EMAIL_1›'))
    const cut = field.value
    await act(async () => void fireEvent.change(field, { target: { value: '' } }))
    await paste(cut)
    await press('Insert masked')
    await vi.waitFor(() => expect(field.value).toBe(cut))
    await send()
    expect(sent[0]?.masking?.reveal).toHaveLength(40)
  })

  it('a masked paste is never refused, though more than that go as is already by hand', async () => {
    const { field, paste } = await mountAsIs(MAX_SENT_AS_IS + 1)
    field.setSelectionRange(0, 0)
    await paste(pasteOf(400))
    await press('Insert masked')
    await vi.waitFor(() => expect(field.value).toContain('‹EMAIL_1›'))
  })

  it('main takes one more by hand', () => {
    const reveal = Array.from({ length: MAX_SENT_AS_IS + 1 }, (_, index) => `‹EMAIL_${index + 1}›`)
    expect(agentSend.input.safeParse({ sessionId: 's', text: 'x', attachments: [], masking: { reveal } }).success).toBe(true)
  })
})

describe('the review sheet of a long paste', () => {
  it('opens at 300 characters: the original marked, the text for the model, the categories with their counts; the field waits', async () => {
    const { field, paste } = await mount()
    await paste(pasteOf(300))
    const sheet = await openSheet()
    expect(field.value).toBe('')
    const marks = [...within(sheet).getByTestId('masking-sheet-original').querySelectorAll('mark')]
    expect(marks.map((mark) => [mark.textContent, mark.dataset.category, mark.dataset.on])).toEqual([
      [EMAIL, 'contacts', 'false'],
      [KEY, 'secrets', 'true'],
    ])
    expect(model(sheet)).toContain('‹API_KEY_1›')
    expect(model(sheet)).not.toContain(KEY)
    expect(model(sheet)).toContain(EMAIL)
    expect(isTicked(category(sheet, 'Secrets'))).toBe(true)
    expect(isTicked(category(sheet, 'Contacts'))).toBe(false)
    expect(within(sheet).getByTestId('masking-sheet-category-secrets').textContent).toContain('1')
    expect(within(sheet).getByTestId('masking-sheet-category-contacts').textContent).toContain('1')
  })

  it('a category turned on or off for this paste changes the text for the model; Insert masked puts it in so', async () => {
    const { field, paste, send } = await mount()
    const text = pasteOf(320)
    await paste(text)
    const sheet = await openSheet()
    await click(category(sheet, 'Contacts'))
    await vi.waitFor(() => expect(model(sheet)).toContain('‹EMAIL_1›'))
    expect(model(sheet)).not.toContain(EMAIL)
    await click(category(sheet, 'Secrets'))
    await vi.waitFor(() => expect(model(sheet)).toContain(KEY))
    expect(model(sheet)).not.toContain('‹API_KEY_1›')
    await click(within(sheet).getByRole('button', { name: 'Insert masked' }))
    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: 'Review the paste' })).toBeNull())
    // The key the send would mask stands as a placeholder sent as is; the email is masked though the level leaves it.
    expect(field.value).toContain('‹API_KEY_1›')
    expect(field.value).toContain('‹EMAIL_1›')
    expect(field.value).not.toContain(KEY)
    expect(screen.getByTestId('masking-count').textContent).toBe('1')
    await send()
    expect(sent[0]?.masking).toEqual({ reveal: ['‹API_KEY_1›'] })
    const driver = forDriver(sent[0]?.text ?? '', sent[0]?.masking?.reveal ?? [])
    expect(driver).toBe(text.replace(EMAIL, '‹EMAIL_1›'))
  })

  it('says that the own words were not looked for when they are lost, and why; nothing of it otherwise (worfy-polish ticket 437)', async () => {
    project = { level: 'secrets', mode: 'detect' }
    const { paste } = await mount()
    await paste(pasteOf(300))
    expect(within(await openSheet()).queryByRole('status')).toBeNull()
    await click(screen.getByRole('button', { name: 'Cancel' }))
    ownWordsLost = 'masking/store.json was damaged'
    await paste(pasteOf(300))
    const sheet = await openSheet()
    expect(within(sheet).getByRole('status').textContent).toBe('Own words were not looked for: masking/store.json was damaged')
    expect(model(sheet)).toContain('‹API_KEY_1›')
  })

  it('Insert as is gives the model the original: whatever the send would mask goes as is', async () => {
    const { field, paste, send } = await mount()
    const text = pasteOf(400)
    await paste(text)
    const sheet = await openSheet()
    await click(within(sheet).getByRole('button', { name: 'Insert as is' }))
    await vi.waitFor(() => expect(field.value).not.toBe(''))
    expect(screen.queryByRole('dialog', { name: 'Review the paste' })).toBeNull()
    expect(screen.queryByTestId('masking-count')).toBeNull()
    await send()
    expect(forDriver(sent[0]?.text ?? '', sent[0]?.masking?.reveal ?? [])).toBe(text)
  })

  it('closed without a choice — Escape or Cancel — puts nothing in and masks nothing', async () => {
    const { field, paste } = await mount()
    await paste(pasteOf(300))
    await openSheet()
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('dialog', { name: 'Review the paste' }), { key: 'Escape' })
    })
    expect(screen.queryByRole('dialog', { name: 'Review the paste' })).toBeNull()
    await paste(pasteOf(300))
    const again = await openSheet()
    await click(within(again).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'Review the paste' })).toBeNull()
    expect(field.value).toBe('')
    expect(asked).not.toContain('agent.maskPaste')
    expect(table.snapshot().values).toEqual({})
  })
})

describe('the sheet is modal (review round 1)', () => {
  it('is a modal window of the kit, and the field takes no typing while it is open', async () => {
    const { field, paste } = await mount()
    await paste(pasteOf(300))
    const sheet = await openSheet()
    expect(sheet.getAttribute('aria-modal')).toBe('true')
    expect(sheet.hasAttribute('data-kit-dialog')).toBe(true)
    expect(field.readOnly).toBe(true)
    await click(within(sheet).getByRole('button', { name: 'Cancel' }))
    expect(field.readOnly).toBe(false)
  })

  it('puts the paste in place of the selection the field had', async () => {
    const { field, paste } = await mount()
    await act(async () => {
      fireEvent.change(field, { target: { value: 'abc def ghi' } })
    })
    await act(async () => {
      field.setSelectionRange(4, 7)
      fireEvent.select(field)
    })
    const text = pasteOf(300)
    await paste(text)
    const sheet = await openSheet()
    await click(within(sheet).getByRole('button', { name: 'Insert masked' }))
    await vi.waitFor(() => expect(field.value).toBe(`abc ${text.replace(KEY, '‹API_KEY_1›')} ghi`))
  })

  it('and still in its place when a refused message comes back before it while the sheet is open (worfy-polish ticket 367)', async () => {
    let refuse: () => void = () => undefined
    const { field, paste, send } = await mount({ answer: () => new Promise((done) => (refuse = () => done('Session is not running'))) })
    const type = (value: string) => act(async () => void fireEvent.change(field, { target: { value } }))
    await type('the first')
    await send()
    await type('see old, thanks')
    await act(async () => {
      field.setSelectionRange(4, 7)
      fireEvent.select(field)
    })
    const text = pasteOf(300)
    await paste(text)
    const sheet = await openSheet()
    await act(async () => refuse())
    await click(within(sheet).getByRole('button', { name: 'Insert masked' }))
    await vi.waitFor(() => expect(field.value).toBe(`the first\n\nsee ${text.replace(KEY, '‹API_KEY_1›')}, thanks`))
  })

  // worfy-polish ticket 377: the message was sent from a field that is gone, so the one with the sheet has not sent it.
  it.each([
    ['in place of the selection', 'see old, thanks', (pasted: string) => `the first\n\nsee ${pasted}, thanks`],
    ['into an empty field: parted from the message', '', (pasted: string) => `the first\n\n${pasted}`],
  ])('and in the field made again: %s', async (_name, typed, whole) => {
    let refuse: () => void = () => undefined
    const node = ++mounts
    const one = await mount({ node, answer: () => new Promise((done) => (refuse = () => done('Session is not running'))) })
    const type = (field: HTMLTextAreaElement, value: string) => act(async () => void fireEvent.change(field, { target: { value } }))
    await type(one.field, 'the first')
    await one.send()
    await act(async () => one.view.unmount())
    const { field, paste } = await mount({ node })
    if (typed !== '') await type(field, typed)
    await act(async () => {
      if (typed !== '') field.setSelectionRange(4, 7)
      fireEvent.select(field)
    })
    const text = pasteOf(300)
    await paste(text)
    const sheet = await openSheet()
    await act(async () => refuse())
    await click(within(sheet).getByRole('button', { name: 'Insert masked' }))
    await vi.waitFor(() => expect(field.value).toBe(whole(text.replace(KEY, '‹API_KEY_1›'))))
  })

  it('a message that comes back into the middle of the selection is not taken out by the paste', async () => {
    const drafts = await import('../../src/renderer/session/drafts')
    const refusals: (() => void)[] = []
    const answer = () => new Promise<string | null>((done) => refusals.push(() => done('Session is not running')))
    const node = ++mounts
    for (const message of ['the first', 'the second']) {
      const { view, field, send } = await mount({ node, answer })
      await act(async () => void fireEvent.change(field, { target: { value: message } }))
      await send()
      await act(async () => view.unmount())
    }
    const { field, paste } = await mount({ node })
    await act(async () => void fireEvent.change(field, { target: { value: 'typed' } }))
    await act(async () => refusals[0]?.())
    await act(async () => {
      field.setSelectionRange(0, field.value.length)
      fireEvent.select(field)
    })
    const text = pasteOf(300)
    await paste(text)
    const sheet = await openSheet()
    await act(async () => refusals[1]?.())
    await click(within(sheet).getByRole('button', { name: 'Insert masked' }))
    await vi.waitFor(() => expect(drafts.readDraft(`chat:p-00000001/node-${node}`)).toBe(`${text.replace(KEY, '‹API_KEY_1›')}\n\nthe second\n\ntyped`))
  })

  it('Esc with the focus in the field closes the sheet and leaves a busy agent running', async () => {
    const interrupted = vi.fn()
    const { field, paste } = await mount({ busy: true, onInterrupt: interrupted })
    await paste(pasteOf(300))
    await openSheet()
    await act(async () => {
      field.focus()
      fireEvent.keyDown(field, { key: 'Escape' })
    })
    expect(screen.queryByRole('dialog', { name: 'Review the paste' })).toBeNull()
    expect(interrupted).not.toHaveBeenCalled()
    expect(field.value).toBe('')
  })

  it('a paste cancelled while main masks it never lands in the field', async () => {
    let release = () => undefined as void
    pasteHeld = new Promise<void>((done) => {
      release = done
    })
    const { field, paste } = await mount()
    await paste(pasteOf(300))
    const sheet = await openSheet()
    await click(within(sheet).getByRole('button', { name: 'Insert masked' }))
    await click(within(sheet).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'Review the paste' })).toBeNull()
    await act(async () => {
      release()
      await pasteHeld
    })
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0))
    })
    expect(field.value).toBe('')
  })

  it('takes the focus to the button of the mode: Insert masked in Mask, Insert as is in Detect only', async () => {
    const { paste } = await mount()
    await paste(pasteOf(300))
    const sheet = await openSheet()
    expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Insert masked' }))
  })

  it('in Detect only the focus is on Insert as is', async () => {
    project = { level: 'secrets', mode: 'detect' }
    const { paste } = await mount()
    await paste(pasteOf(300))
    const sheet = await openSheet()
    expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Insert as is' }))
  })
})

describe('Masking off', () => {
  it('opens no sheet for a long paste: it goes into the field as it is', async () => {
    project = { level: 'off', mode: 'mask' }
    const { field, paste } = await mount()
    const text = pasteOf(400)
    await paste(text)
    await vi.waitFor(() => expect(field.value).toBe(text))
    expect(screen.queryByRole('dialog', { name: 'Review the paste' })).toBeNull()
    expect(asked).not.toContain('agent.maskReview')
  })
})
