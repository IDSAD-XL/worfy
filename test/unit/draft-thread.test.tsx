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
    const reason = "Not sent: the Project's Profile names no GitHub account (github.account)"
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const invoke = bridge.invoke
    bridge.invoke = ((channel: string, input: unknown) => {
      if (channel !== 'prInbox.send') return invoke(channel as never, input as never)
      main.calls.push({ channel, input })
      return Promise.resolve({ ok: false, error: `prInbox.send failed: ${reason}` })
    }) as WorfyBridge['invoke']
    fireEvent.click(sendButton(0))
    // Without the name of the channel (readableReason, worfy-polish 622).
    await waitFor(() => expect(within(draftAt(0)).getByTestId('pr-draft-result').textContent).toBe(reason))
    await reread([item(0)])
    expect(within(draftAt(0)).getByTestId('pr-draft-result').textContent).toBe(reason)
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

// PR #3441, review round 1: what a call under way, or a read without the draft, made of a typed text was not said.
describe('a typed text whose field is gone and that no file holds', () => {
  const REWRITTEN = 'The drafts changed meanwhile (the Session wrote new ones): look at them again'
  const toastsNow = async () => (await import('../../src/renderer/toast/toasts')).toasts.getState().toasts
  const texts = async () => (await toastsNow()).map((toast) => toast.text)
  const typeIn = (index: number, value: string): void => void fireEvent.change(field(index), { target: { value } })
  const notKept = (reason: string): string => `Your reply to ${API}#118 was not kept: ${reason}`

  /** From now on main answers these channels only when the test says so, and with what it says. */
  function hold(...channels: string[]): Record<string, (answer: IpcResult<unknown>) => Promise<void>> {
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const waiting: Record<string, ((answer: IpcResult<unknown>) => void)[]> = {}
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      ...bridge,
      invoke: (channel, input) => {
        if (!channels.includes(channel)) return bridge.invoke(channel, input)
        main.calls.push({ channel, input })
        return new Promise((resolve) => (waiting[channel] ??= []).push(resolve as never))
      },
    }
    return Object.fromEntries(
      channels.map((channel) => [
        channel,
        async (answer: IpcResult<unknown>) => {
          waiting[channel]!.shift()!(answer)
          await flush()
        },
      ]),
    )
  }
  const refusal = (channel: string, reason: string): IpcResult<unknown> => ({ ok: false, error: `${channel} failed: ${reason}` })
  const made = (channel: string): number => main.calls.filter((call) => call.channel === channel).length

  it.each([
    ['a save on blur', 'prInbox.saveDraft', () => fireEvent.blur(field(0))],
    ['a Send', 'prInbox.send', () => fireEvent.click(sendButton(0))],
    ['a Discard', 'prInbox.discard', () => fireEvent.click(within(draftAt(0)).getByTestId('pr-draft-discard'))],
  ])('%s refused after the panel went: one toast with the reason, and the text can be copied', async (_name, channel, press) => {
    await drafts([item(0)])
    const answer = hold(channel)
    typeIn(0, 'Typed over the old draft')
    press()
    cleanup()
    await flush()
    expect(await texts()).toEqual([])
    await answer[channel]!(refusal(channel, REWRITTEN))
    expect(await texts()).toEqual([notKept(REWRITTEN)])
    expect(made(channel)).toBe(1)
    const copied = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: copied } })
    ;(await toastsNow())[0]?.actions?.[0].run()
    vi.unstubAllGlobals()
    expect(copied).toHaveBeenCalledWith('Typed over the old draft')
  })

  it('a save on blur and the Send of the same text, both refused: said once, after the last of them', async () => {
    await drafts([item(0)])
    const answer = hold('prInbox.saveDraft', 'prInbox.send')
    typeIn(0, 'Typed')
    fireEvent.blur(field(0))
    fireEvent.click(sendButton(0))
    cleanup()
    await answer['prInbox.saveDraft']!(refusal('prInbox.saveDraft', REWRITTEN))
    expect(await texts()).toEqual([])
    await answer['prInbox.send']!(refusal('prInbox.send', 'no account'))
    expect(await texts()).toEqual([notKept('no account')])
  })

  it.each([
    ['the save kept it, then the Send was refused', ['prInbox.saveDraft', 'prInbox.send']],
    ['the Send was refused, then the save kept it', ['prInbox.send', 'prInbox.saveDraft']],
  ])('%s: the text is not said to be lost, only that it was not sent', async (_name, order) => {
    await drafts([item(0)])
    const answer = hold('prInbox.saveDraft', 'prInbox.send')
    typeIn(0, 'Typed')
    fireEvent.blur(field(0))
    fireEvent.click(sendButton(0))
    cleanup()
    for (const channel of order) await answer[channel]!(channel === 'prInbox.send' ? refusal(channel, 'Not sent: no account') : { ok: true, value: draftsOf([item(0, { body: 'Typed', edited: true })]) })
    expect(await texts()).toEqual([`Your reply to ${API}#118 was not sent: no account`])
  })

  it.each<[string, string, PrReplyItem, string[]]>([
    ['the reply is refused and the file holds another text', 'refused', item(0, { body: 'New from the Session' }), [notKept(REWRITTEN)]],
    ['GitHub failed and the file holds the text', 'failed', item(0, { body: 'Typed', edited: true }), []],
    ['the reply is on GitHub, though the file does not say so', 'sent', item(0), []],
    ['the reply was on GitHub already', 'already-sent', item(0), []],
  ])('a Send answered after the panel went, %s', async (_name, outcome, after, said) => {
    await drafts([item(0)])
    const answer = hold('prInbox.send')
    typeIn(0, 'Typed')
    fireEvent.click(sendButton(0))
    cleanup()
    await answer['prInbox.send']!({ ok: true, value: { results: [{ index: 0, outcome, reason: REWRITTEN, sentUrl: null }], drafts: draftsOf([after]) } })
    expect(await texts()).toEqual(said)
  })

  it('Send all refused after the panel went, its texts as the file has them: one toast with the reason', async () => {
    await drafts([item(0), item(1)])
    const answer = hold('prInbox.send')
    fireEvent.click(screen.getByTestId('pr-drafts-send-all'))
    fireEvent.click(within(screen.getByRole('dialog')).getByTestId('pr-send-all-confirm'))
    cleanup()
    await answer['prInbox.send']!(refusal('prInbox.send', 'Not sent: no account'))
    expect(await texts()).toEqual([`Your replies to ${API}#118 were not sent: no account`])
  })

  it('a Send refused while its panel is shown says so under the reply only', async () => {
    await drafts([item(0)])
    const answer = hold('prInbox.send')
    fireEvent.click(sendButton(0))
    await act(async () => answer['prInbox.send']!(refusal('prInbox.send', 'Not sent: no account')))
    expect(draftAt(0).textContent).toContain('Not sent: no account')
    expect(await texts()).toEqual([])
  })

  it('an older text whose save is refused is not said: the newer one is kept', async () => {
    await drafts([item(0)])
    const answer = hold('prInbox.saveDraft')
    typeIn(0, 'First')
    fireEvent.blur(field(0))
    typeIn(0, 'First and more')
    cleanup()
    await answer['prInbox.saveDraft']!(refusal('prInbox.saveDraft', 'disk full'))
    expect(await texts()).toEqual([])
    await answer['prInbox.saveDraft']!({ ok: true, value: draftsOf([item(0, { body: 'First and more' })]) })
    expect(await texts()).toEqual([`Your reply to ${API}#118 is kept in its draft`])
  })

  const talk = (body: string): PrReplyItem => item(0, { kind: 'conversation', threadId: null, body })
  it.each<[string, PrReplyItem, () => Promise<void>]>([
    ['the last read failed and has no draft', item(0, { body: 'Old draft' }), async () => {
      main.drafts = { ...draftsOf([]), problem: 'The Project has no Profile folder' }
      await act(async () => void window.dispatchEvent(new Event('focus')))
      await waitFor(() => expect(screen.queryAllByTestId('pr-draft')).toEqual([]))
    }],
    ['the Session rewrote the reply in the conversation', talk('Old draft'), async () => {
      await reread([talk('New from the Session')])
      await waitFor(() => expect(field(0).value).toBe('New from the Session'))
    }],
  ])('%s: main is asked for the draft it was typed over; refused, the text is said once and can be copied', async (_name, before, change) => {
    await drafts([before])
    typeIn(0, 'Typed over the old draft')
    await change()
    const answer = hold('prInbox.saveDraft')
    cleanup()
    await flush()
    expect(main.calls.at(-1)).toEqual({ channel: 'prInbox.saveDraft', input: { projectId: PROJECT, repo: API, number: 118, item: { index: 0, kind: before.kind, threadId: before.threadId, base: 'Old draft' }, body: 'Typed over the old draft' } })
    await answer['prInbox.saveDraft']!(refusal('prInbox.saveDraft', REWRITTEN))
    expect(await texts()).toEqual([notKept(REWRITTEN)])
    const copied = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: copied } })
    ;(await toastsNow())[0]?.actions?.[0].run()
    vi.unstubAllGlobals()
    expect(copied).toHaveBeenCalledWith('Typed over the old draft')
  })

  it('the same text typed over two drafts, both gone: refused twice, said once', async () => {
    await drafts([talk('Old draft')])
    typeIn(0, 'Typed')
    await reread([talk('New from the Session')])
    await waitFor(() => expect(field(0).value).toBe('New from the Session'))
    typeIn(0, 'Typed')
    await reread([talk('Newest from the Session')])
    await waitFor(() => expect(field(0).value).toBe('Newest from the Session'))
    const answer = hold('prInbox.saveDraft')
    cleanup()
    await flush()
    expect(made('prInbox.saveDraft')).toBe(2)
    for (let left = made('prInbox.saveDraft'); left > 0; left -= 1) await answer['prInbox.saveDraft']!(refusal('prInbox.saveDraft', REWRITTEN))
    expect(await texts()).toEqual([notKept(REWRITTEN)])
  })

  it('a character typed and removed, the reply of the thread rewritten meanwhile: the new text of the Session stays', async () => {
    await drafts([item(0, { body: 'Old draft' })])
    typeIn(0, 'Old draft!')
    typeIn(0, 'Old draft')
    await reread([item(0, { body: 'New from the Session' })])
    cleanup()
    await flush()
    expect(made('prInbox.saveDraft')).toBe(0)
    expect(main.drafts.items[0]!.body).toBe('New from the Session')
    expect(await texts()).toEqual([])
  })

  it('a text the file holds already is not written again', async () => {
    await drafts([item(0)])
    typeIn(0, 'The very words')
    await reread([item(0, { body: 'The very words' })])
    cleanup()
    await flush()
    expect(made('prInbox.saveDraft')).toBe(0)
    expect(await texts()).toEqual([])
  })

  it('the same words typed again over the rewritten reply of the conversation: written once, over the new one, and said to be kept', async () => {
    await drafts([talk('Old draft')])
    typeIn(0, 'Typed')
    await reread([talk('New from the Session')])
    await waitFor(() => expect(field(0).value).toBe('New from the Session'))
    typeIn(0, 'Typed')
    // As main does: a save over a draft the file does not have is refused.
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const inFile = (input: unknown): boolean => main.drafts.items.some((each) => [(input as { item: { base: string } }).item.base, (input as { body: string }).body].includes(each.body))
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      ...bridge,
      invoke: (channel, input) => {
        if (channel !== 'prInbox.saveDraft' || inFile(input)) return bridge.invoke(channel, input)
        main.calls.push({ channel, input })
        return Promise.resolve(refusal(channel, REWRITTEN) as never)
      },
    }
    cleanup()
    await flush()
    expect(made('prInbox.saveDraft')).toBe(1)
    expect(main.drafts.items[0]!.body).toBe('Typed')
    expect(await texts()).toEqual([`Your reply to ${API}#118 is kept in its draft`])
  })

  it('the draft typed back, then gone from the file: there is nothing to keep', async () => {
    await drafts([talk('Old draft')])
    typeIn(0, 'Typed')
    typeIn(0, 'Old draft')
    await reread([talk('New from the Session')])
    await waitFor(() => expect(field(0).value).toBe('New from the Session'))
    cleanup()
    await flush()
    expect(made('prInbox.saveDraft')).toBe(0)
    expect(await texts()).toEqual([])
  })
})

describe('a reply the user typed in and left as it was, while the Session rewrote it (worfy-polish ticket 461)', () => {
  const saves = (): unknown[] => main.calls.filter((call) => call.channel === 'prInbox.saveDraft').map((call) => (call.input as { body: string }).body)
  const typeIn = (value: string): void => void fireEvent.change(field(0), { target: { value } })
  const REWRITTEN_BODY = 'New from the Session'

  it('typed and erased, then rewritten: the field shows the new text, and a blur writes nothing', async () => {
    await drafts([item(0, { body: 'Old draft' })])
    typeIn('Old draft!')
    typeIn('Old draft')
    await reread([item(0, { body: REWRITTEN_BODY })])
    await waitFor(() => expect(field(0).value).toBe(REWRITTEN_BODY))
    fireEvent.blur(field(0))
    await flush()
    expect(saves()).toEqual([])
    expect(main.drafts.items[0]!.body).toBe(REWRITTEN_BODY)
  })

  it('typed, then rewritten, then erased: a blur writes nothing, and the next read shows the new text', async () => {
    await drafts([item(0, { body: 'Old draft' })])
    typeIn('Old draft!')
    await reread([item(0, { body: REWRITTEN_BODY })])
    await flush()
    expect(field(0).value).toBe('Old draft!')
    typeIn('Old draft')
    fireEvent.blur(field(0))
    await flush()
    expect(saves()).toEqual([])
    await reread([item(0, { body: REWRITTEN_BODY })])
    await waitFor(() => expect(field(0).value).toBe(REWRITTEN_BODY))
  })

  it.each([
    ['each drawn', false],
    ['before one draw', true],
  ])('the old text typed back while a save of another one is on its way is an edit: it is kept, and a blur writes it (the read and the answer of the save %s)', async (_how, together) => {
    await drafts([item(0, { body: 'Old draft' })])
    // The answers of these channels wait in `land` until the test lets them go.
    const waits = new Set(['prInbox.saveDraft', ...(together ? ['prInbox.drafts'] : [])])
    const land: (() => void)[] = []
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      ...bridge,
      invoke: (channel, input) => {
        const answer = bridge.invoke(channel, input)
        return waits.has(channel) ? new Promise((resolve) => void answer.then((value) => land.push(() => resolve(value as never)))) : (answer as never)
      },
    }
    typeIn('Another text')
    fireEvent.blur(field(0))
    typeIn('Old draft')
    // The file has the other text already, the answer of its save is still on its way.
    await reread([item(0, { body: 'Another text' })])
    await flush()
    expect(field(0).value).toBe('Old draft')
    // The read first, then the save: in one turn, with no draw between them.
    await act(async () => {
      for (const each of [...land].reverse()) each()
      waits.clear()
    })
    await flush()
    expect(field(0).value).toBe('Old draft')
    fireEvent.blur(field(0))
    await flush()
    expect(saves()).toEqual(['Another text', 'Old draft'])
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
