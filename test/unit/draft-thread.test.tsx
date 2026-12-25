// The draft replies of a PR in the Pull requests view (worfy-pr-inbox ticket 05, src/renderer/pr-inbox/DraftThread.tsx):
// - DraftThread: Send is off on an empty text;
// - PrDrafts over a fake main: the drafts of the file, an edit kept on blur, Discard; Send carries the text shown;
//   Send all opens a dialog with every text, Cancel sends nothing, Send all in the dialog sends them in one call, and
//   sends what the dialog showed although a read of the file brought other texts meanwhile;
// - a save on blur never holds Send: the click that blurred the field still sends;
// - the typed text stays with its thread (a conversation reply: with its text) when the Session's new drafts move the
//   replies in the file;
// - Ask the Session to rewrite is off for a reply the user changed; a post the file does not record and a refusal of
//   the whole call show under the reply, and a read of the file does not wipe them.
// Nothing reaches main's Send without a click: every test that does not press Send checks no `prInbox.send` went.
// main is a fake preload bridge; owners, repositories, logins and texts are invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { PrReplyDrafts, PrReplyItem } from '../../src/shared/ipc/pr-inbox'
import { expectFocusKeptIn, flush } from './kit-window'

const API = 'example-org/api'
const PROJECT = 'web-00000001'

const item = (index: number, over: Partial<PrReplyItem> = {}): PrReplyItem => ({
  index,
  kind: 'thread',
  threadId: `T${index}`,
  replyTo: 100 + index,
  label: 'needs answer',
  body: `Draft ${index}`,
  fixPlan: null,
  state: 'draft',
  sentUrl: null,
  error: null,
  edited: false,
  ...over,
})

const draftsOf = (items: PrReplyItem[]): PrReplyDrafts => ({ repo: API, pr: 118, headOid: 'abc1234', items, problem: null })

interface FakeMain {
  calls: { channel: string; input: unknown }[]
  drafts: PrReplyDrafts
}

let main: FakeMain

function preload(drafts: PrReplyDrafts): void {
  const fake: FakeMain = { calls: [], drafts }
  const answer = (channel: string, input: unknown): IpcResult<unknown> => {
    switch (channel) {
      case 'prInbox.drafts':
        return { ok: true, value: fake.drafts }
      case 'prInbox.saveDraft': {
        const { item: ref, body } = input as { item: { index: number }; body: string }
        fake.drafts = { ...fake.drafts, items: fake.drafts.items.map((each) => (each.index === ref.index ? { ...each, body, edited: true } : each)) }
        return { ok: true, value: fake.drafts }
      }
      case 'prInbox.discard': {
        const { item: ref } = input as { item: { index: number } }
        fake.drafts = { ...fake.drafts, items: fake.drafts.items.map((each) => (each.index === ref.index ? { ...each, state: 'discarded' } : each)) }
        return { ok: true, value: fake.drafts }
      }
      case 'prInbox.send': {
        const { items } = input as { items: { index: number; body: string }[] }
        fake.drafts = { ...fake.drafts, items: fake.drafts.items.map((each) => (items.some((sent) => sent.index === each.index) ? { ...each, body: items.find((sent) => sent.index === each.index)!.body, state: 'sent', sentUrl: `https://github.com/${API}/pull/118#r${each.index}` } : each)) }
        return { ok: true, value: { results: items.map((sent) => ({ index: sent.index, outcome: 'sent', reason: null, sentUrl: `https://github.com/${API}/pull/118#r${sent.index}` })), drafts: fake.drafts } }
      }
      default:
        return { ok: false, error: `${channel}: not expected here` }
    }
  }
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      fake.calls.push({ channel, input })
      return Promise.resolve(answer(channel, input) as never)
    },
    on: () => 1,
    off: () => undefined,
  }
  main = fake
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
}

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

/** main's file changes, and the view reads it again, as on its poll or the window's focus. */
async function reread(items: PrReplyItem[]): Promise<void> {
  main.drafts = draftsOf(items)
  const before = main.calls.filter((call) => call.channel === 'prInbox.drafts').length
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  await waitFor(() => expect(main.calls.filter((call) => call.channel === 'prInbox.drafts').length).toBeGreaterThan(before))
}

const sends = (): unknown[] => main.calls.filter((call) => call.channel === 'prInbox.send').map((call) => call.input)

/** The shell shows the Pull requests view: PrDrafts reads the drafts only then (worfy-polish 141). */
async function showView(view: 'pull-requests' | 'canvas' = 'pull-requests'): Promise<void> {
  const { setView } = await import('../../src/renderer/session/navigation')
  await act(async () => setView(view))
}

const draftReads = (): number => main.calls.filter((call) => call.channel === 'prInbox.drafts').length

async function drafts(items: PrReplyItem[], readOnly: string | null = null): Promise<void> {
  preload(draftsOf(items))
  await showView()
  const { PrDrafts } = await import('../../src/renderer/pr-inbox/DraftThread')
  render(
    <PrDrafts projectId={PROJECT} repo={API} number={118} readOnly={readOnly} threads={[0, 1, 2].map((index) => ({ id: `T${index}`, path: `src/f${index}.ts`, line: index }))}>
      {(renderItem, list) => <div data-testid="threads">{renderItem === null ? null : list.map(renderItem)}</div>}
    </PrDrafts>,
  )
  await waitFor(() => expect(screen.getAllByTestId('pr-draft').length).toBeGreaterThan(0))
}

const draftAt = (index: number): HTMLElement => {
  const found = screen.getAllByTestId('pr-draft').find((each) => each.dataset.index === String(index))
  if (!found) throw new Error(`no draft ${index}`)
  return found
}
const field = (index: number): HTMLTextAreaElement => within(draftAt(index)).getByTestId('pr-draft-field') as HTMLTextAreaElement
const sendButton = (index: number): HTMLButtonElement => within(draftAt(index)).getByTestId('pr-draft-send') as HTMLButtonElement
const ofThread = (thread: string): HTMLElement => {
  const found = screen.getAllByTestId('pr-draft').find((each) => each.dataset.thread === thread)
  if (!found) throw new Error(`no draft of ${thread}`)
  return found
}

describe('DraftThread', () => {
  it('Send is off on an empty text or one of spaces, on with a text', async () => {
    const { DraftThread } = await import('../../src/renderer/pr-inbox/DraftThread')
    const onSend = vi.fn()
    const props = { item: item(0), place: 'src/a.ts:3', busy: false, result: null, disabled: null, rewriteOff: null, onText: () => undefined, onSave: () => undefined, onSend, onDiscard: () => undefined, onAskRewrite: () => undefined }
    const { rerender } = render(<DraftThread {...props} text="" />)
    expect((screen.getByTestId('pr-draft-send') as HTMLButtonElement).disabled).toBe(true)
    rerender(<DraftThread {...props} text={'  \n '} />)
    expect((screen.getByTestId('pr-draft-send') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByTestId('pr-draft-send'))
    expect(onSend).not.toHaveBeenCalled()
    rerender(<DraftThread {...props} text="Three tries: the server drops the first." />)
    expect((screen.getByTestId('pr-draft-send') as HTMLButtonElement).disabled).toBe(false)
  })

  it('a sent reply shows its text and link, no field and no Send; a reply with the reason of a failed Send shows it', async () => {
    const { DraftThread } = await import('../../src/renderer/pr-inbox/DraftThread')
    const props = { place: 'src/a.ts:3', busy: false, result: null, disabled: null, rewriteOff: null, onText: () => undefined, onSave: () => undefined, onSend: () => undefined, onDiscard: () => undefined, onAskRewrite: () => undefined }
    const { rerender } = render(<DraftThread {...props} item={item(0, { state: 'sent', sentUrl: 'https://github.com/example-org/api/pull/118#r1' })} text="Draft 0" />)
    expect(screen.getByTestId('pr-draft-sent').textContent).toContain('View on GitHub')
    expect(screen.queryByTestId('pr-draft-field')).toBeNull()
    expect(screen.queryByTestId('pr-draft-send')).toBeNull()
    rerender(<DraftThread {...props} item={item(0, { error: 'GitHub did not confirm the reply: HTTP 500' })} text="Draft 0" />)
    expect(screen.getByTestId('pr-draft-result').textContent).toBe('GitHub did not confirm the reply: HTTP 500')
  })

  it('the comments a reply answers and a sent reply read as GitHub markdown; the field of a draft stays its text as written (worfy-polish ticket 104)', async () => {
    const { DraftThread } = await import('../../src/renderer/pr-inbox/DraftThread')
    const props = { place: 'src/a.ts:3', repo: API, busy: false, result: null, disabled: null, rewriteOff: null, onText: () => undefined, onSave: () => undefined, onSend: () => undefined, onDiscard: () => undefined, onAskRewrite: () => undefined }
    const asked = { id: 'C1', databaseId: 1, author: 'dev-ana', body: 'Why **three** tries? See #4', createdAt: '2026-11-10T10:00:00Z', url: `https://github.com/${API}/pull/118#discussion_C1` }
    const sentBody = 'Because:\n\n- the server drops one\n- `retry()` waits'
    const { rerender } = render(<DraftThread {...props} comments={[asked]} item={item(0, { state: 'sent', body: sentBody, sentUrl: `https://github.com/${API}/pull/118#r1` })} text={sentBody} />)
    const answered = screen.getByRole('list', { name: 'Comments it answers' })
    expect(answered.querySelector('strong')?.textContent).toBe('three')
    expect(within(answered).getByText('#4').getAttribute('href')).toBe(`https://github.com/${API}/issues/4`)
    const sent = screen.getByTestId('pr-draft-sent-text')
    expect([...sent.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['the server drops one', 'retry() waits'])
    expect(sent.textContent).not.toContain('- ')
    // A draft: the field holds the markdown source, not its rendering.
    rerender(<DraftThread {...props} item={item(0, { body: sentBody })} text={sentBody} />)
    expect((screen.getByTestId('pr-draft-field') as HTMLTextAreaElement).value).toBe(sentBody)
  })

  it('a sent reply whose change was not posted: the text on GitHub with its link, and the change in a field to copy from (worfy-polish 328)', async () => {
    const url = `https://github.com/${API}/pull/118#r0`
    await drafts([item(0, { state: 'sent', body: 'The change', sentBody: 'What **went**', sentUrl: url, edited: true }), item(1, { state: 'sent', body: 'As sent', sentUrl: url })])
    const box = within(draftAt(0))
    expect(box.getByTestId('pr-draft-sent-text').textContent).toBe('What went')
    expect(box.getByText('View on GitHub').getAttribute('href')).toBe(url)
    const change = box.getByLabelText('Your change is not on GitHub. Copy it from here:') as HTMLTextAreaElement
    expect([change.value, change.readOnly]).toEqual(['The change', true])
    expect(box.queryByTestId('pr-draft-send')).toBeNull()
    // Sent as written: its text once, no field.
    expect(within(draftAt(1)).getByTestId('pr-draft-sent-text').textContent).toBe('As sent')
    expect(within(draftAt(1)).queryByTestId('pr-draft-unsent')).toBeNull()
  })

  it("through PrDrafts, a #N in a sent reply links into the PR's repository", async () => {
    await drafts([item(0, { state: 'sent', body: 'Moved to #7', sentUrl: `https://github.com/${API}/pull/118#r0` })])
    expect(within(draftAt(0)).getByText('#7').getAttribute('href')).toBe(`https://github.com/${API}/issues/7`)
  })

  it('the read-only hint turns Send, Discard and Ask off', async () => {
    await drafts([item(0)], 'Linked machines can only view the Projects of Alpha')
    for (const id of ['pr-draft-send', 'pr-draft-discard', 'pr-draft-rewrite']) expect((within(draftAt(0)).getByTestId(id) as HTMLButtonElement).disabled, id).toBe(true)
  })
})

describe('the drafts of a PR', () => {
  it('shows the draft replies of the file; a discarded one is not shown; an edit is kept on blur; Discard discards — and nothing is sent', async () => {
    await drafts([item(0), item(1, { kind: 'conversation', threadId: null, replyTo: null }), item(2, { state: 'discarded' })])
    expect(screen.getAllByTestId('pr-draft').map((each) => each.dataset.index)).toEqual(['0', '1'])
    expect(field(0).value).toBe('Draft 0')
    fireEvent.change(field(0), { target: { value: 'Three tries: the server drops the first.' } })
    fireEvent.blur(field(0))
    await waitFor(() => expect(main.calls.filter((call) => call.channel === 'prInbox.saveDraft').map((call) => call.input)).toEqual([{ projectId: PROJECT, repo: API, number: 118, item: { index: 0, kind: 'thread', threadId: 'T0', base: 'Draft 0' }, body: 'Three tries: the server drops the first.' }]))
    // A blur without a change saves nothing.
    fireEvent.blur(field(1))
    fireEvent.click(within(draftAt(1)).getByTestId('pr-draft-discard'))
    await waitFor(() => expect(screen.getAllByTestId('pr-draft').map((each) => each.dataset.index)).toEqual(['0']))
    expect(main.calls.filter((call) => call.channel === 'prInbox.saveDraft')).toHaveLength(1)
    expect(main.calls.filter((call) => call.channel === 'prInbox.discard').map((call) => call.input)).toEqual([{ projectId: PROJECT, repo: API, number: 118, item: { index: 1, kind: 'conversation', threadId: null, base: 'Draft 1' }, body: 'Draft 1' }])
    expect(sends()).toEqual([])
  })

  it('reads no drafts while the Pull requests view is hidden, on its timer or on the focus of the window; reads them at once when it is shown (worfy-polish 141)', async () => {
    // Only the interval is fake: waitFor keeps its real setTimeout.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      preload(draftsOf([item(0)]))
      await showView('canvas')
      const { PrDrafts } = await import('../../src/renderer/pr-inbox/DraftThread')
      render(
        <PrDrafts projectId={PROJECT} repo={API} number={118} readOnly={null} threads={[{ id: 'T0', path: 'src/a.ts', line: 1 }]}>
          {(renderItem, list) => <div>{renderItem === null ? null : list.map(renderItem)}</div>}
        </PrDrafts>,
      )
      const idle = async (): Promise<void> =>
        act(async () => {
          vi.advanceTimersByTime(15_000)
          window.dispatchEvent(new Event('focus'))
        })
      await idle()
      expect(draftReads()).toBe(0)
      // Shown: one read at once, then one each 5 seconds.
      await showView()
      await waitFor(() => expect(screen.getAllByTestId('pr-draft')).toHaveLength(1))
      expect(draftReads()).toBe(1)
      await act(async () => {
        vi.advanceTimersByTime(5_000)
      })
      expect(draftReads()).toBe(2)
      // Hidden again: the timer and the focus read nothing.
      await showView('canvas')
      await idle()
      expect(draftReads()).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('Send on one reply sends the text in its field, once; the reply then shows as sent', async () => {
    await drafts([item(0), item(1)])
    fireEvent.change(field(0), { target: { value: 'Edited text\nwith a second line' } })
    fireEvent.click(sendButton(0))
    await waitFor(() => expect(within(draftAt(0)).queryByTestId('pr-draft-sent')).not.toBeNull())
    expect(sends()).toEqual([{ projectId: PROJECT, repo: API, number: 118, items: [{ index: 0, kind: 'thread', threadId: 'T0', base: 'Draft 0', body: 'Edited text\nwith a second line' }] }])
    // The other reply is still a draft.
    expect(field(1).value).toBe('Draft 1')
  })

  it('Send all opens a dialog with every text as it goes; Cancel sends nothing; Send all in the dialog sends them in one call', async () => {
    await drafts([item(0), item(1, { kind: 'conversation', threadId: null, replyTo: null }), item(2, { state: 'sent', sentUrl: 'https://github.com/x' })])
    fireEvent.change(field(1), { target: { value: 'Typed, not saved yet' } })
    fireEvent.click(screen.getByTestId('pr-drafts-send-all'))
    const dialog = screen.getByRole('dialog', { name: `Send 2 replies to ${API}#118?` })
    expect(within(dialog).getAllByTestId('pr-send-all-text').map((each) => each.textContent)).toEqual(['Draft 0', 'Typed, not saved yet'])
    expect(within(dialog).getAllByTestId('pr-send-all-reply').map((each) => each.firstChild?.textContent)).toEqual(['src/f0.ts:0', 'Conversation'])
    fireEvent.click(within(dialog).getByTestId('pr-send-all-cancel'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sends()).toEqual([])

    // Escape closes it the same way.
    fireEvent.click(screen.getByTestId('pr-drafts-send-all'))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sends()).toEqual([])

    fireEvent.click(screen.getByTestId('pr-drafts-send-all'))
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByTestId('pr-send-all-confirm'))
    })
    await waitFor(() => expect(sends()).toHaveLength(1))
    expect(sends()[0]).toEqual({
      projectId: PROJECT,
      repo: API,
      number: 118,
      items: [
        { index: 0, kind: 'thread', threadId: 'T0', base: 'Draft 0', body: 'Draft 0' },
        { index: 1, kind: 'conversation', threadId: null, base: 'Draft 1', body: 'Typed, not saved yet' },
      ],
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Send all is off while a reply is empty, and absent with one reply only', async () => {
    await drafts([item(0), item(1)])
    fireEvent.change(field(1), { target: { value: '' } })
    expect((screen.getByTestId('pr-drafts-send-all') as HTMLButtonElement).disabled).toBe(true)
    expect(sendButton(1).disabled).toBe(true)
    cleanup()
    await drafts([item(0)])
    expect(screen.queryByTestId('pr-drafts-send-all')).toBeNull()
    expect(sends()).toEqual([])
  })

  it('a refusal of Send shows its reason under the reply, which stays a draft', async () => {
    preload(draftsOf([item(0)]))
    const reason = 'Not sent: review-draft-lint found workflow trace ".scratch"'
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const invoke = bridge.invoke
    bridge.invoke = ((channel: string, input: unknown) => {
      if (channel !== 'prInbox.send') return invoke(channel as never, input as never)
      main.calls.push({ channel, input })
      main.drafts = draftsOf([item(0, { error: reason })])
      return Promise.resolve({ ok: true, value: { results: [{ index: 0, outcome: 'refused', reason, sentUrl: null }], drafts: main.drafts } })
    }) as WorfyBridge['invoke']
    await showView()
    const { PrDrafts } = await import('../../src/renderer/pr-inbox/DraftThread')
    render(
      <PrDrafts projectId={PROJECT} repo={API} number={118} readOnly={null} threads={[{ id: 'T0', path: 'src/a.ts', line: 1 }]}>
        {(renderItem, list) => <div>{renderItem === null ? null : list.map(renderItem)}</div>}
      </PrDrafts>,
    )
    await waitFor(() => expect(screen.getAllByTestId('pr-draft')).toHaveLength(1))
    fireEvent.click(sendButton(0))
    await waitFor(() => expect(screen.getByTestId('pr-draft-result').textContent).toBe(reason))
    expect(screen.getByTestId('pr-draft').dataset.state).toBe('draft')
  })

  it('a save on blur does not hold Send: the click that blurred the field sends the text, once', async () => {
    await drafts([item(0)])
    fireEvent.change(field(0), { target: { value: 'Typed and sent at once' } })
    // The click on Send blurs the field first: the save starts, and the click must still reach Send.
    fireEvent.blur(field(0))
    fireEvent.click(sendButton(0))
    await waitFor(() => expect(sends()).toHaveLength(1))
    expect(sends()[0]).toMatchObject({ items: [{ index: 0, threadId: 'T0', base: 'Draft 0', body: 'Typed and sent at once' }] })
  })

  it('the typed text stays with its thread when a new read moves the replies in the file, and Send names that thread', async () => {
    await drafts([item(0), item(1)])
    fireEvent.change(field(1), { target: { value: 'Text meant for thread T1' } })
    // The Session wrote the drafts again: T1 first now, with a new text of its own, T0 second.
    await reread([item(0, { threadId: 'T1', body: 'Draft 1, drafted again' }), item(1, { threadId: 'T0', body: 'Draft 0' })])
    expect((within(ofThread('T1')).getByTestId('pr-draft-field') as HTMLTextAreaElement).value).toBe('Text meant for thread T1')
    expect((within(ofThread('T0')).getByTestId('pr-draft-field') as HTMLTextAreaElement).value).toBe('Draft 0')
    fireEvent.click(within(ofThread('T1')).getByTestId('pr-draft-send'))
    await waitFor(() => expect(sends()).toHaveLength(1))
    expect(sends()[0]).toMatchObject({ items: [{ index: 0, kind: 'thread', threadId: 'T1', base: 'Draft 1, drafted again', body: 'Text meant for thread T1' }] })
  })

  it('a reply in the conversation keeps its typed text by the text it was typed over, not by its place', async () => {
    const conversation = (index: number, body: string, over: Partial<PrReplyItem> = {}) => item(index, { kind: 'conversation', threadId: null, replyTo: null, body, ...over })
    await drafts([conversation(0, 'Alpha'), conversation(1, 'Beta', { edited: true })])
    fireEvent.change(field(0), { target: { value: 'Alpha, typed' } })
    // The edited reply is kept first; a new one is appended after it.
    await reread([conversation(0, 'Beta', { edited: true }), conversation(1, 'Alpha')])
    expect(field(0).value).toBe('Beta')
    expect(field(1).value).toBe('Alpha, typed')
  })

  it('Ask the Session to rewrite is off, with the reason, for a reply the user edited or is typing in', async () => {
    await drafts([item(0, { edited: true }), item(1)])
    const rewrite = (index: number): HTMLButtonElement => within(draftAt(index)).getByTestId('pr-draft-rewrite') as HTMLButtonElement
    expect(rewrite(0).disabled).toBe(true)
    expect(rewrite(0).title).toMatch(/^You changed this reply: the Session keeps your text/u)
    expect(rewrite(1).title).toMatch(/^No Session of Draft replies runs/u)
    fireEvent.change(field(1), { target: { value: 'Draft 1, changed' } })
    expect(rewrite(1).disabled).toBe(true)
    expect(rewrite(1).title).toMatch(/^You changed this reply/u)
  })

  it('Ask the Session to rewrite is off, with the reason, for a reply GitHub did not confirm: the skill keeps it (worfy-polish 328)', async () => {
    await drafts([item(0, { error: 'GitHub did not confirm the reply: HTTP 500', sentBody: 'Draft 0' })])
    const rewrite = within(draftAt(0)).getByTestId('pr-draft-rewrite') as HTMLButtonElement
    expect(rewrite.disabled).toBe(true)
    expect(rewrite.title).toMatch(/^GitHub did not confirm this reply/u)
  })

  it('Ask the Session to rewrite names the reply by its thread: two threads at one path:line get different requests', async () => {
    // Audit finding 167: the request named the reply only by `path:line`, so the Session could not tell two threads
    // at the same place apart and could rewrite the other one.
    preload(draftsOf([item(0), item(1)]))
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const invoke = bridge.invoke
    bridge.invoke = ((channel: string, input: unknown) => {
      if (channel === 'actions.prReply') {
        main.calls.push({ channel, input })
        return Promise.resolve({ ok: true, value: { sessionId: 'S-draft' } })
      }
      if (channel === 'agent.list') return Promise.resolve({ ok: true, value: [{ sessionId: 'S-draft', state: 'idle' }] })
      if (channel === 'agent.send') {
        main.calls.push({ channel, input })
        return Promise.resolve({ ok: true, value: undefined })
      }
      return invoke(channel as never, input as never)
    }) as WorfyBridge['invoke']
    await showView()
    const { DraftRepliesButton, PrDrafts } = await import('../../src/renderer/pr-inbox/DraftThread')
    // Both threads sit on the same line of the same file.
    const samePlace = [
      { id: 'T0', path: 'src/same.ts', line: 7 },
      { id: 'T1', path: 'src/same.ts', line: 7 },
    ]
    render(
      <>
        <DraftRepliesButton projectId={PROJECT} repo={API} number={118} readOnly={null} />
        <PrDrafts projectId={PROJECT} repo={API} number={118} readOnly={null} threads={samePlace}>
          {(renderItem, list) => <div data-testid="threads">{renderItem === null ? null : list.map(renderItem)}</div>}
        </PrDrafts>
      </>,
    )
    await waitFor(() => expect(screen.getAllByTestId('pr-draft')).toHaveLength(2))
    fireEvent.click(screen.getByTestId('pr-inbox-draft-replies'))
    const rewrite = (index: number): HTMLButtonElement => within(draftAt(index)).getByTestId('pr-draft-rewrite') as HTMLButtonElement
    await waitFor(() => expect(rewrite(1).disabled).toBe(false))
    await act(async () => {
      fireEvent.click(rewrite(1))
    })
    const asked = (): { sessionId: string; text: string }[] => main.calls.filter((call) => call.channel === 'agent.send').map((call) => call.input as { sessionId: string; text: string })
    await waitFor(() => expect(asked()).toHaveLength(1))
    expect(asked()[0]!.sessionId).toBe('S-draft')
    expect(asked()[0]!.text).toContain('T1')
    expect(asked()[0]!.text).not.toContain('T0')
    await act(async () => {
      fireEvent.click(rewrite(0))
    })
    await waitFor(() => expect(asked()).toHaveLength(2))
    expect(asked()[1]!.text).toContain('T0')
    expect(asked()[1]!.text).not.toContain('T1')
    expect(sends()).toEqual([])
  })

  // worfy-polish ticket 319.
  it.each([
    ['the link lost the answer', 'agent.send: Mini is unreachable', 'May have been sent: check the transcript before sending again'],
    ['the answer came too late', 'agent.send: Mini did not answer in time', 'May have been sent: check the transcript before sending again'],
    ['main refused it', 'The Session is closed', 'The Session is closed'],
  ])('Ask the Session to rewrite, %s: the line says what is known', async (_name, error, line) => {
    preload(draftsOf([item(0)]))
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const invoke = bridge.invoke
    bridge.invoke = ((channel: string, input: unknown) => {
      if (channel === 'actions.prReply') return Promise.resolve({ ok: true, value: { sessionId: 'S-draft' } })
      if (channel === 'agent.list') return Promise.resolve({ ok: true, value: [{ sessionId: 'S-draft', state: 'idle' }] })
      if (channel === 'agent.send') return Promise.resolve({ ok: false, error })
      return invoke(channel as never, input as never)
    }) as WorfyBridge['invoke']
    await showView()
    const { DraftRepliesButton, PrDrafts } = await import('../../src/renderer/pr-inbox/DraftThread')
    render(
      <>
        <DraftRepliesButton projectId={PROJECT} repo={API} number={118} readOnly={null} />
        <PrDrafts projectId={PROJECT} repo={API} number={118} readOnly={null} threads={[{ id: 'T0', path: 'src/same.ts', line: 7 }]}>
          {(renderItem, list) => <div>{renderItem === null ? null : list.map(renderItem)}</div>}
        </PrDrafts>
      </>,
    )
    await waitFor(() => expect(screen.getAllByTestId('pr-draft')).toHaveLength(1))
    fireEvent.click(screen.getByTestId('pr-inbox-draft-replies'))
    const rewrite = (): HTMLButtonElement => within(draftAt(0)).getByTestId('pr-draft-rewrite') as HTMLButtonElement
    await waitFor(() => expect(rewrite().disabled).toBe(false))
    await act(async () => {
      fireEvent.click(rewrite())
    })
    await waitFor(() => expect(screen.getByTestId('pr-drafts-asked').textContent).toBe(line))
  })

  it('Send all sends what its dialog showed, though a read of the file brought another text meanwhile', async () => {
    await drafts([item(0), item(1)])
    fireEvent.click(screen.getByTestId('pr-drafts-send-all'))
    expect(within(screen.getByRole('dialog')).getAllByTestId('pr-send-all-text').map((each) => each.textContent)).toEqual(['Draft 0', 'Draft 1'])
    await reread([item(0), item(1, { body: 'Rewritten by the Session' })])
    expect(within(screen.getByRole('dialog')).getAllByTestId('pr-send-all-text').map((each) => each.textContent)).toEqual(['Draft 0', 'Draft 1'])
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByTestId('pr-send-all-confirm'))
    })
    await waitFor(() => expect(sends()).toHaveLength(1))
    expect(sends()[0]).toMatchObject({
      items: [
        { index: 0, base: 'Draft 0', body: 'Draft 0' },
        { index: 1, base: 'Draft 1', body: 'Draft 1' },
      ],
    })
  })

  it('a post the draft file does not record shows under the reply, and Send stays off', async () => {
    await drafts([item(0)])
    const reason = 'Posted, but the draft file does not say so: the reply is not in the draft file any more'
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const invoke = bridge.invoke
    bridge.invoke = ((channel: string, input: unknown) => {
      if (channel !== 'prInbox.send') return invoke(channel as never, input as never)
      main.calls.push({ channel, input })
      return Promise.resolve({ ok: true, value: { results: [{ index: 0, outcome: 'sent', reason, sentUrl: 'https://github.com/example-org/api/pull/118#discussion_r9001' }], drafts: main.drafts } })
    }) as WorfyBridge['invoke']
    fireEvent.click(sendButton(0))
    await waitFor(() => expect(within(draftAt(0)).getByTestId('pr-draft-result').textContent).toBe(reason))
    expect(sendButton(0).disabled).toBe(true)
    expect(sendButton(0).title).toBe('Posted already: https://github.com/example-org/api/pull/118#discussion_r9001')
    await reread([item(0)])
    expect(within(draftAt(0)).getByTestId('pr-draft-result').textContent).toBe(reason)
    expect(sends()).toHaveLength(1)
  })

  it('a refusal of the whole Send shows under the reply, and a read of the file does not wipe it', async () => {
    await drafts([item(0)])
    const error = "prInbox.send failed: Not sent: the Project's Profile names no GitHub account (github.account)"
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const invoke = bridge.invoke
    bridge.invoke = ((channel: string, input: unknown) => {
      if (channel !== 'prInbox.send') return invoke(channel as never, input as never)
      main.calls.push({ channel, input })
      return Promise.resolve({ ok: false, error })
    }) as WorfyBridge['invoke']
    fireEvent.click(sendButton(0))
    await waitFor(() => expect(within(draftAt(0)).getByTestId('pr-draft-result').textContent).toBe(error))
    await reread([item(0)])
    expect(within(draftAt(0)).getByTestId('pr-draft-result').textContent).toBe(error)
    expect(screen.queryByTestId('pr-drafts-error')).toBeNull()
    // Not posted: Send stays on for another try.
    expect(sendButton(0).disabled).toBe(false)
  })
})

// worfy-ui-kit ticket 07: the dialog of Send all is a modal window of the kit (theme/kit/Dialog.tsx).
// The pane goes away with the field still typed in: the PR left the list, another Project (worfy-polish 429).
describe('a reply typed when its field goes away', () => {
  const saves = (): unknown[] => main.calls.filter((call) => call.channel === 'prInbox.saveDraft').map((call) => call.input)
  const toastsNow = async () => (await import('../../src/renderer/toast/toasts')).toasts.getState().toasts
  const typeIn = (index: number, value: string): void => void fireEvent.change(field(index), { target: { value } })

  it('is kept in the draft file, each reply by its thread, and a toast says so; one not typed in is not written', async () => {
    await drafts([item(0), item(1), item(2)])
    typeIn(0, 'Typed over zero')
    typeIn(2, 'Typed over two')
    cleanup()
    await flush()
    const pull = { projectId: PROJECT, repo: API, number: 118 }
    expect(saves()).toEqual([
      { ...pull, item: { index: 0, kind: 'thread', threadId: 'T0', base: 'Draft 0' }, body: 'Typed over zero' },
      { ...pull, item: { index: 2, kind: 'thread', threadId: 'T2', base: 'Draft 2' }, body: 'Typed over two' },
    ])
    expect((await toastsNow()).map((toast) => toast.text)).toEqual([`Your reply to ${API}#118 is kept in its draft`])
    expect(sends()).toEqual([])
  })

  it('nothing is written when nothing is left to keep: no text typed, the text of the draft typed back, a text a blur kept', async () => {
    await drafts([item(0), item(1)])
    typeIn(0, 'Changed')
    typeIn(0, 'Draft 0')
    typeIn(1, 'Kept on blur')
    fireEvent.blur(field(1))
    await flush()
    expect(saves()).toHaveLength(1)
    cleanup()
    await flush()
    expect(saves()).toHaveLength(1)
    expect(await toastsNow()).toEqual([])
  })

  it.each([
    ['a blur', 'prInbox.saveDraft', () => fireEvent.blur(field(0))],
    ['a Send', 'prInbox.send', () => fireEvent.click(sendButton(0))],
    ['a Discard', 'prInbox.discard', () => fireEvent.click(within(draftAt(0)).getByTestId('pr-draft-discard'))],
  ])('a text %s has just taken to main is not sent there again', async (_name, channel, act_) => {
    await drafts([item(0)])
    typeIn(0, 'On its way')
    act_()
    cleanup()
    await flush()
    expect(main.calls.filter((call) => ['prInbox.saveDraft', 'prInbox.send', 'prInbox.discard'].includes(call.channel)).map((call) => call.channel)).toEqual([channel])
  })

  it('a text typed after the blur that took the older one is kept', async () => {
    await drafts([item(0)])
    typeIn(0, 'First')
    fireEvent.blur(field(0))
    typeIn(0, 'First and more')
    cleanup()
    await flush()
    expect(saves().map((input) => (input as { body: string }).body)).toEqual(['First', 'First and more'])
  })

  it('a text whose save on blur main refused is tried again, so its loss is not silent', async () => {
    await drafts([item(0)])
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    ;(globalThis as { worfy?: WorfyBridge }).worfy = { ...bridge, invoke: (channel, input) => (channel === 'prInbox.saveDraft' ? (main.calls.push({ channel, input }), Promise.resolve({ ok: false, error: 'disk full' } as never)) : bridge.invoke(channel, input)) }
    typeIn(0, 'Refused twice')
    fireEvent.blur(field(0))
    await flush()
    cleanup()
    await flush()
    expect(saves()).toHaveLength(2)
    expect((await toastsNow()).map((toast) => toast.text)).toEqual([`Your reply to ${API}#118 was not kept: disk full`])
  })

  it('a text main refuses is said with the reason and can be copied', async () => {
    await drafts([item(0)])
    typeIn(0, 'Typed too late')
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    ;(globalThis as { worfy?: WorfyBridge }).worfy = { ...bridge, invoke: () => Promise.resolve({ ok: false, error: 'prInbox.saveDraft failed: This reply is sent: it is not edited any more' } as never) }
    cleanup()
    await flush()
    const [toast] = await toastsNow()
    expect(toast?.text).toBe(`Your reply to ${API}#118 was not kept: This reply is sent: it is not edited any more`)
    const copied = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: copied } })
    toast?.actions?.[0].run()
    vi.unstubAllGlobals()
    expect(copied).toHaveBeenCalledWith('Typed too late')
  })
})

describe('the dialog of Send all as a window of the kit', () => {
  it('takes the focus on opening, keeps Tab inside, and gives the focus back to Send all… on Esc and on Cancel', async () => {
    await drafts([item(0), item(1)])
    const opener = screen.getByTestId('pr-drafts-send-all')
    opener.focus()
    fireEvent.click(opener)
    await flush()
    const dialog = screen.getByRole('dialog', { name: `Send 2 replies to ${API}#118?` })
    expect(dialog.dataset.testid).toBe('pr-send-all-dialog')
    expect(document.activeElement).toBe(dialog)
    await expectFocusKeptIn(dialog)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await flush()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)

    fireEvent.click(opener)
    await flush()
    fireEvent.click(screen.getByTestId('pr-send-all-cancel'))
    await flush()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
    expect(sends()).toEqual([])
  })
})
