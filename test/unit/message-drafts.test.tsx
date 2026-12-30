// The draft of a chat input field (worfy-polish ticket 95, src/renderer/session/drafts.ts): kept in
// memory at once and in the window's localStorage after a delay, cut to DRAFT_LIMIT there, cleared at
// once by a send, dropped with a Node that leaves the Layout or is archived; the Session view's field
// (MessageInput.tsx) opens with its draft and clears it when the message goes. Its Masking choices (worfy-polish ticket
// 309) are kept and dropped with it; the field with them: test/unit/masking-input-field.test.tsx.
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { Layout, LayoutNode } from '../../src/shared/layout/types'
import type { OutgoingMessage } from '../../src/renderer/session/MessageInput'
import { noteWindowListeners } from './window-listeners'

const STORED = 'worfy.draft:'
const STORED_MASKING = 'worfy.draftMasking:'

const node = (id: string, archived = false): LayoutNode => ({
  id,
  kind: 'session',
  x: 0,
  y: 0,
  w: 100,
  h: 50,
  hidden: false,
  locked: false,
  pinned: false,
  tags: [],
  data: {},
  ...(archived ? { archived: { at: 1, rule: 'idle' as const, batch: 'b1' } } : {}),
})
const layout = (...nodes: LayoutNode[]): Layout => ({ nodes, viewport: { x: 0, y: 0, zoom: 1 } })

const stored = (): Record<string, string> =>
  Object.fromEntries(
    Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index) ?? '')
      .filter((name) => name.startsWith(STORED))
      .map((name) => [name.slice(STORED.length), localStorage.getItem(name) ?? '']),
  )

const forgetListeners = noteWindowListeners()

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  const answers: Record<string, unknown> = {
    'agent.commands': { commands: [] },
    'agent.controls': { settings: { model: null, effort: null, permissionMode: 'bypassPermissions' }, queue: { items: [], paused: false } },
    'agent.models': { models: [] },
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string) => Promise.resolve(channel in answers ? { ok: true, value: answers[channel] } : { ok: false, error: `no ${channel}` }),
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(async () => {
  // The module of this test writes what it still holds now: its timer must not write into the next test's storage.
  ;(await import('../../src/renderer/session/drafts')).flushDrafts()
  vi.useRealTimers()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  forgetListeners()
})

describe('the drafts module', () => {
  it('keeps a draft in memory at once and in the storage after the delay, several lines whole; an emptied draft leaves the storage', async () => {
    vi.useFakeTimers()
    const drafts = await import('../../src/renderer/session/drafts')
    const key = drafts.draftKey('chat', 'p1', 'n1')
    expect(key).toBe('chat:p1/n1')
    drafts.keepDraft(key, 'first line\nsecond line')
    expect(drafts.readDraft(key)).toBe('first line\nsecond line')
    expect(stored()).toEqual({})
    vi.advanceTimersByTime(drafts.DRAFT_DELAY_MS - 1)
    expect(stored()).toEqual({})
    vi.advanceTimersByTime(1)
    expect(stored()).toEqual({ 'chat:p1/n1': 'first line\nsecond line' })
    drafts.keepDraft(key, '')
    vi.advanceTimersByTime(drafts.DRAFT_DELAY_MS)
    expect(stored()).toEqual({})
  })

  it('a later window reads the stored drafts; each field of a Node has its own', async () => {
    localStorage.setItem(`${STORED}chat:p1/n1`, 'in the Session view')
    localStorage.setItem(`${STORED}node:p1/n1`, 'on the Canvas')
    const drafts = await import('../../src/renderer/session/drafts')
    expect(drafts.readDraft(drafts.draftKey('chat', 'p1', 'n1'))).toBe('in the Session view')
    expect(drafts.readDraft(drafts.draftKey('node', 'p1', 'n1'))).toBe('on the Canvas')
    expect(drafts.readDraft(drafts.draftKey('chat', 'p1', 'n2'))).toBe('')
  })

  it('clearDraft empties memory and the storage at once, and a pending write does not bring the text back', async () => {
    vi.useFakeTimers()
    const drafts = await import('../../src/renderer/session/drafts')
    const key = drafts.draftKey('chat', 'p1', 'n1')
    drafts.keepDraft(key, 'kept')
    vi.advanceTimersByTime(drafts.DRAFT_DELAY_MS)
    drafts.keepDraft(key, 'kept and more')
    drafts.clearDraft(key)
    expect(drafts.readDraft(key)).toBe('')
    expect(stored()).toEqual({})
    vi.advanceTimersByTime(drafts.DRAFT_DELAY_MS * 2)
    expect(stored()).toEqual({})
  })

  it('cuts a draft past DRAFT_LIMIT in the storage; the window keeps it whole', async () => {
    const drafts = await import('../../src/renderer/session/drafts')
    const key = drafts.draftKey('chat', 'p1', 'n1')
    const long = 'x'.repeat(drafts.DRAFT_LIMIT + 10)
    expect(drafts.DRAFT_LIMIT).toBe(100_000)
    drafts.keepDraft(key, long)
    drafts.flushDrafts()
    expect(stored()[key]).toHaveLength(drafts.DRAFT_LIMIT)
    expect(drafts.readDraft(key)).toBe(long)
  })

  it('writes the pending drafts when the page goes', async () => {
    vi.useFakeTimers()
    const drafts = await import('../../src/renderer/session/drafts')
    drafts.keepDraft(drafts.draftKey('node', 'p1', 'n1'), 'typed just before the quit')
    window.dispatchEvent(new Event('pagehide'))
    expect(stored()).toEqual({ 'node:p1/n1': 'typed just before the quit' })
  })

  it('a storage that refuses the write keeps the draft in the window', async () => {
    const drafts = await import('../../src/renderer/session/drafts')
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    try {
      drafts.keepDraft(drafts.draftKey('chat', 'p1', 'n1'), 'held here')
      drafts.flushDrafts()
    } finally {
      setItem.mockRestore()
    }
    expect(error).toHaveBeenCalled()
    expect(drafts.readDraft(drafts.draftKey('chat', 'p1', 'n1'))).toBe('held here')
    const { toasts } = await import('../../src/renderer/toast/toasts')
    expect(toasts.getState().toasts.map((toast) => [toast.kind, toast.text])).toEqual([['error', 'The message being written could not be saved: it stays in this window until it closes']])
  })

  it("drops the drafts of a Node that left the Layout or was archived, of this Project only; a Node never seen keeps its draft", async () => {
    const drafts = await import('../../src/renderer/session/drafts')
    for (const [field, project, id] of [
      ['chat', 'p1', 'deleted'],
      ['node', 'p1', 'deleted'],
      ['chat', 'p1', 'archived'],
      ['chat', 'p1', 'kept'],
      ['chat', 'p1', 'unseen'],
      ['chat', 'p2', 'deleted'],
    ] as const) {
      drafts.keepDraft(drafts.draftKey(field, project, id), `${field} ${project} ${id}`)
    }
    drafts.flushDrafts()
    drafts.dropGoneDrafts('p1', layout(node('deleted'), node('archived'), node('kept')), layout(node('archived', true), node('kept')))
    expect(stored()).toEqual({ 'chat:p1/kept': 'chat p1 kept', 'chat:p1/unseen': 'chat p1 unseen', 'chat:p2/deleted': 'chat p2 deleted' })
    expect(drafts.readDraft(drafts.draftKey('chat', 'p1', 'deleted'))).toBe('')
    expect(drafts.readDraft(drafts.draftKey('chat', 'p1', 'archived'))).toBe('')
  })

  it('the Masking choices of a draft go with its Node, those of a field with no text yet too', async () => {
    const drafts = await import('../../src/renderer/session/drafts')
    const masking = { sessionId: 's', conversation: 's', levelOf: null, reveal: ['‹API_KEY_1›'] }
    const keys = ['typed', 'empty', 'kept'].map((id) => drafts.draftKey('chat', 'p1', id))
    const [typed, , kept] = keys as [string, string, string]
    drafts.keepDraft(typed, 'text')
    drafts.keepDraft(kept, 'text')
    for (const key of keys) drafts.keepDraftMasking(key, masking)
    drafts.flushDrafts()
    // The storage has the choices of a draft alone.
    expect(Object.keys(localStorage).filter((name) => name.startsWith(STORED_MASKING)).sort()).toEqual([STORED_MASKING + kept, STORED_MASKING + typed])
    drafts.dropGoneDrafts('p1', layout(node('typed'), node('empty'), node('kept')), layout(node('kept')))
    expect(keys.map(drafts.readDraftMasking)).toEqual([null, null, masking])
    expect(Object.keys(localStorage).filter((name) => name.startsWith(STORED_MASKING))).toEqual([STORED_MASKING + kept])
  })

  it('a storage with no room for the Masking choices keeps no newer text without them', async () => {
    const drafts = await import('../../src/renderer/session/drafts')
    const key = drafts.draftKey('chat', 'p1', 'n1')
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const write = Storage.prototype.setItem
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, name: string, value: string) {
      if (name.startsWith(STORED_MASKING)) throw new Error('quota')
      write.call(this, name, value)
    })
    try {
      drafts.keepDraft(key, 'a text under a level')
      drafts.keepDraftMasking(key, { sessionId: 's', conversation: 's', override: { level: 'allPersonal', mode: 'mask' }, levelOf: null, reveal: [] })
      drafts.flushDrafts()
    } finally {
      setItem.mockRestore()
      error.mockRestore()
    }
    expect({ ...localStorage }).toEqual({})
  })

  it("the renderer's Layout copy drops the drafts as it takes a Layout (canvas/useLayout.ts)", async () => {
    const drafts = await import('../../src/renderer/session/drafts')
    const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
    drafts.keepDraft(drafts.draftKey('chat', 'p1', 'gone'), 'about to go')
    drafts.keepDraft(drafts.draftKey('chat', 'p1', 'archived'), 'about to be archived')
    acceptLayoutState({ projectId: 'p1', layout: layout(node('gone'), node('archived')), revision: 1 })
    expect(drafts.readDraft(drafts.draftKey('chat', 'p1', 'gone'))).toBe('about to go')
    acceptLayoutState({ projectId: 'p1', layout: layout(node('archived', true)), revision: 2 })
    expect(drafts.readDraft(drafts.draftKey('chat', 'p1', 'gone'))).toBe('')
    expect(drafts.readDraft(drafts.draftKey('chat', 'p1', 'archived'))).toBe('')
  })
})

describe('two copies of one field share its draft (focus mode draws a Node in a tile while the Canvas keeps its copy)', () => {
  async function mount() {
    const drafts = await import('../../src/renderer/session/drafts')
    const key = drafts.draftKey('node', 'p1', 'n1')
    // A field as a Session Node draws it (canvas/nodes/SessionNode.tsx): sending empties it and clears the draft.
    function Field({ name }: { name: string }) {
      const [text, setText] = drafts.useDraft(key)
      const send = () => {
        setText('')
        drafts.clearDraft(key)
      }
      return (
        <>
          <textarea aria-label={name} value={text} onChange={(event) => setText(event.target.value)} />
          <button type="button" onClick={send}>
            {`Send from ${name}`}
          </button>
        </>
      )
    }
    const field = (name: string) => screen.getByRole('textbox', { name }) as HTMLTextAreaElement
    const type = async (name: string, value: string) => {
      await act(async () => {
        fireEvent.change(field(name), { target: { value } })
      })
    }
    const send = async (name: string) => {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: `Send from ${name}` }))
      })
    }
    const canvas = render(<Field name="canvas" />)
    const tile = render(<Field name="tile" />)
    return { drafts, key, canvas, tile, field, type, send }
  }

  it('what is typed in the tile is in the Canvas copy too, and stays when focus mode closes', async () => {
    const { drafts, key, tile, field, type } = await mount()
    await type('tile', 'typed in focus mode')
    expect(field('canvas').value).toBe('typed in focus mode')
    tile.unmount()
    expect(field('canvas').value).toBe('typed in focus mode')
    expect(drafts.readDraft(key)).toBe('typed in focus mode')
  })

  it('after focus mode closes, the Canvas copy still follows what is typed in it', async () => {
    const { drafts, key, tile, field, type } = await mount()
    await type('tile', 'typed in focus mode')
    tile.unmount()
    await type('canvas', 'typed on the Canvas after the tile closed')
    expect(field('canvas').value).toBe('typed on the Canvas after the tile closed')
    expect(drafts.readDraft(key)).toBe('typed on the Canvas after the tile closed')
  })

  it('a message sent from the tile leaves the Canvas copy too, and the next change there does not bring it back', async () => {
    const { drafts, key, field, type, send } = await mount()
    await type('canvas', 'typed on the Canvas')
    expect(field('tile').value).toBe('typed on the Canvas')
    await send('tile')
    expect(field('canvas').value).toBe('')
    expect(drafts.readDraft(key)).toBe('')
    await type('canvas', 'next')
    expect(field('tile').value).toBe('next')
    expect(drafts.readDraft(key)).toBe('next')
  })

  it('a draft dropped with its Node empties the fields that show it', async () => {
    const { drafts, field, type } = await mount()
    await type('tile', 'about to go')
    await act(async () => {
      drafts.dropGoneDrafts('p1', layout(node('n1')), layout())
    })
    expect(field('canvas').value).toBe('')
    expect(field('tile').value).toBe('')
  })
})

describe('the Session view field keeps its draft', () => {
  async function mount(onSend: (message: OutgoingMessage) => Promise<string | null> = () => Promise.resolve(null)) {
    const drafts = await import('../../src/renderer/session/drafts')
    const { MessageInput } = await import('../../src/renderer/session/MessageInput')
    const send = vi.fn(onSend)
    const key = drafts.draftKey('chat', 'p1', 'n1')
    const view = render(<MessageInput nodeId="n1" draft={key} sessionId="s" busy={false} history={[]} recipient="Orchestrator" onSend={send} onInterrupt={() => undefined} />)
    const field = () => screen.getByRole('textbox', { name: 'Message Orchestrator' }) as HTMLTextAreaElement
    const type = async (value: string) => {
      await act(async () => {
        fireEvent.change(field(), { target: { value } })
      })
    }
    const clickSend = async () => {
      await act(async () => {
        fireEvent.click(screen.getByTestId('input-send'))
      })
    }
    return { drafts, key, view, field, type, clickSend, send }
  }

  it('a field made again shows what was typed in the one before, several lines whole', async () => {
    const { drafts, key, view, type } = await mount()
    await type('one\ntwo')
    expect(drafts.readDraft(key)).toBe('one\ntwo')
    view.unmount()
    const again = await mount()
    expect(again.field().value).toBe('one\ntwo')
  })

  it('sending clears the draft at once; a failed send brings the text back as the draft', async () => {
    let answer: string | null = 'The Session is not running'
    const { drafts, key, type, clickSend, field } = await mount(() => Promise.resolve(answer))
    await type('not sent yet')
    drafts.flushDrafts()
    await clickSend()
    expect(field().value).toBe('not sent yet')
    expect(drafts.readDraft(key)).toBe('not sent yet')
    answer = null
    await clickSend()
    expect(field().value).toBe('')
    expect(drafts.readDraft(key)).toBe('')
    expect(stored()).toEqual({})
  })

  it('a refused message comes back before what was typed meanwhile, with an empty line between; the caret stays where it was', async () => {
    let fail: (reason: string) => void = () => undefined
    const { drafts, key, type, clickSend, field } = await mount(() => new Promise<string | null>((done) => (fail = done)))
    await type('the message being sent')
    await clickSend()
    expect(field().value).toBe('')
    await type('typed while it was sending')
    field().setSelectionRange(5, 5)
    await act(async () => {
      fail('The Session is not running')
    })
    const whole = 'the message being sent\n\ntyped while it was sending'
    expect(field().value).toBe(whole)
    expect(drafts.readDraft(key)).toBe(whole)
    expect(field().selectionStart).toBe(whole.indexOf(' while'))
  })

  it('and also with the field gone by then', async () => {
    let fail: (reason: string) => void = () => undefined
    const { drafts, key, type, clickSend, view } = await mount(() => new Promise<string | null>((done) => (fail = done)))
    await type('the first')
    await clickSend()
    await type('the next')
    view.unmount()
    await act(async () => {
      fail('The Session is not running')
    })
    expect(drafts.readDraft(key)).toBe('the first\n\nthe next')
  })

  // worfy-polish ticket 377. The first field goes while its message is on its way; the one made again sends the second.
  describe('two messages refused one after the other', () => {
    const two = async () => {
      const refusals: (() => void)[] = []
      const onSend = () => new Promise<string | null>((done) => refusals.push(() => done('The Session is not running')))
      const one = await mount(onSend)
      await one.type('the first')
      await one.clickSend()
      one.view.unmount()
      const again = await mount(onSend)
      await again.type('the second')
      await again.clickSend()
      return { ...again, refuse: (index: number) => act(async () => refusals[index]?.()) }
    }

    it.each([[[0, 1]], [[1, 0]]])('come back in the order they were sent, before what was typed since (answers in the order %j)', async (order) => {
      const { type, field, refuse } = await two()
      await type('typed')
      for (const index of order) await refuse(index)
      expect(field().value).toBe('the first\n\nthe second\n\ntyped')
    })

    it('and into an empty field', async () => {
      const { field, refuse } = await two()
      await refuse(0)
      await refuse(1)
      expect(field().value).toBe('the first\n\nthe second')
    })

    it.each([
      ['edited', 'the FIRST\n\ntyped'],
      ['gone on with', 'the first and more'],
    ])('the first one %s by then: the second comes before it, and splits nothing', async (_name, now) => {
      const { type, field, refuse } = await two()
      await refuse(0)
      await type(now)
      await refuse(1)
      expect(field().value).toBe(`the second\n\n${now}`)
    })
  })

  // worfy-polish ticket 377: a command goes alone.
  describe('a refused message and a command', () => {
    const REFUSED = 'The Session is not running'
    const MAY = 'May have been sent: check the transcript before sending again'
    const apart = () => screen.queryByTestId('apart-message')
    const button = () => screen.getByTestId('apart-message-back')
    const putBack = () => act(async () => void fireEvent.click(button()))
    /** `message` is refused, with `reason`, once `typed` is in the field; what is sent later goes. */
    const refuse = async (message: string, typed: string, reason = REFUSED) => {
      let fail: ((reason: string) => void) | null = null
      const field = await mount(() => (fail === null ? new Promise<string | null>((done) => (fail = done)) : Promise.resolve(null)))
      await field.type(message)
      await field.clickSend()
      await field.type(typed)
      await act(async () => fail?.(reason))
      return field
    }

    it('typed meanwhile: the command goes alone, the message waits beside the reason and comes back by one button', async () => {
      const { type, clickSend, field, send } = await refuse('look at the logs', ' /compact')
      expect(field().value).toBe(' /compact')
      expect(screen.getByTestId('input-error').textContent).toBe(REFUSED)
      expect(screen.getByTestId('apart-message-why').textContent).toBe('Not sent')
      expect(screen.getByTestId('apart-message-text').textContent).toBe('look at the logs')
      // Not into the command: the button says why it is off.
      expect(button().getAttribute('aria-disabled')).toBe('true')
      expect(button().title).toBe('A command goes alone: send what is in the field first, or clear it')
      await putBack()
      expect(field().value).toBe(' /compact')
      await clickSend()
      expect(send.mock.calls.map(([message]) => message.text)).toEqual(['look at the logs', ' /compact'])
      await type('and the tests')
      expect(button().getAttribute('aria-disabled')).toBeNull()
      await putBack()
      expect(field().value).toBe('look at the logs\n\nand the tests')
      expect(apart()).toBeNull()
      // At once: a crash now loses nothing.
      expect(stored()).toEqual({ 'chat:p1/n1': 'look at the logs\n\nand the tests' })
    })

    it('a command refused with a text typed meanwhile waits too: neither becomes a part of the other', async () => {
      const { field, clickSend } = await refuse('/compact', 'look at the logs')
      expect(field().value).toBe('look at the logs')
      await clickSend()
      await putBack()
      expect(field().value).toBe('/compact')
    })

    it('the message waits over a reload, and goes with its Node', async () => {
      const { view, drafts } = await refuse('look at the logs', '/compact')
      drafts.flushDrafts()
      view.unmount()
      vi.resetModules()
      const again = await mount()
      expect(again.field().value).toBe('/compact')
      expect(screen.getByTestId('apart-message-text').textContent).toBe('look at the logs')
      act(() => again.drafts.dropGoneDrafts('p1', layout(node('n1')), layout()))
      expect(apart()).toBeNull()
      expect(localStorage.length).toBe(0)
    })

    /** Sends each message from a field made again, then holds the answers: `answer(index, reason)` gives one; what is sent later goes. */
    const several = async (...messages: string[]) => {
      const fails: ((reason: string) => void)[] = []
      const onSend = () => (fails.length < messages.length ? new Promise<string | null>((done) => fails.push(done)) : Promise.resolve(null))
      for (const message of messages) {
        const one = await mount(onSend)
        await one.type(message)
        await one.clickSend()
        one.view.unmount()
      }
      const last = await mount(onSend)
      return { ...last, answer: (index: number, reason = REFUSED) => act(async () => fails[index]?.(reason)) }
    }
    const waiting = () => screen.queryAllByTestId('apart-message-text').map((each) => each.textContent)
    const putBackAt = (index: number) => act(async () => void fireEvent.click(screen.getAllByTestId('apart-message-back')[index] as HTMLElement))

    it('a command and a text that both wait never join: each has its own button', async () => {
      const { type, clickSend, field, answer, send, drafts, view } = await several('/clear', 'look at it')
      await type('look at it')
      await answer(0)
      await type('/compact')
      await answer(1)
      expect(field().value).toBe('/compact')
      expect(waiting()).toEqual(['/clear', 'look at it'])
      await type('')
      await putBackAt(1)
      expect(field().value).toBe('look at it')
      expect(waiting()).toEqual(['/clear'])
      expect(button().getAttribute('aria-disabled')).toBe('true')
      await clickSend()
      await putBackAt(0)
      expect(field().value).toBe('/clear')
      expect(waiting()).toEqual([])
      await clickSend()
      expect(send.mock.calls.map(([message]) => message.text)).toEqual(['look at it', '/clear'])
      view.unmount()
      drafts.flushDrafts()
      expect(stored()).toEqual({})
    })

    it('read back in any order of the storage, they stand as they came, and one more never takes the place of another', async () => {
      const KEY = `${STORED}chat:p1/n1`
      localStorage.setItem(`${KEY}#apart-10`, 'the tenth')
      localStorage.setItem(`${KEY}#apart-9`, 'the ninth')
      await refuse('one more', '/compact')
      expect(waiting()).toEqual(['the ninth', 'the tenth', 'one more'])
    })

    it('a message that waits and a second one that may have been sent: each keeps its text, and the second alone is marked', async () => {
      const { type, answer } = await several('look at the logs', 'and the tests')
      await type('/compact')
      await answer(0)
      await answer(1, 'agent.send: Mini is unreachable')
      expect(waiting()).toEqual(['look at the logs', 'and the tests'])
      expect(screen.getAllByTestId('apart-message-why').map((each) => each.textContent)).toEqual(['Not sent', MAY])
    })

    it.each([
      ['before one sent later that is back', 0, 1],
      ['after one sent earlier that is back', 1, 0],
    ])('«Put back» puts it %s: in the order they were sent', async (_name, waits, back) => {
      const { type, field, answer } = await several('the first', 'the second')
      await type('/compact')
      await answer(waits)
      await type('typed')
      await answer(back)
      await putBack()
      expect(field().value).toBe('the first\n\nthe second\n\ntyped')
    })

    it('one that may have been sent says so beside the field, and still once it is back in it', async () => {
      const { type, field } = await refuse('look at the logs', '/compact', 'agent.send: Mini is unreachable')
      expect(screen.getByTestId('apart-message-why').textContent).toBe(MAY)
      expect(screen.queryByTestId('input-error')).toBeNull()
      await type('')
      await putBack()
      expect(field().value).toBe('look at the logs')
      expect(screen.getByTestId('input-error').textContent).toBe(MAY)
    })
  })

  // A message to a Session of a Linked machine whose answer the link lost (worfy-polish ticket 319).
  describe('when the link lost the answer to a send', () => {
    const MAY = 'May have been sent: check the transcript before sending again'
    const LOST = 'agent.send: Mini is unreachable'
    const line = () => screen.queryByTestId('input-error')?.textContent ?? null
    /** The window loads again: what it held in memory is gone, the storage stays. */
    const reload = async (view: { unmount: () => void }) => {
      view.unmount()
      window.dispatchEvent(new Event('pagehide'))
      vi.resetModules()
      return mount()
    }

    it.each([LOST, 'agent.send: Mini did not answer in time'])('«%s»: the field keeps the text and says it may have been sent, also after the window loaded again', async (error) => {
      const { type, clickSend, field, view } = await mount(() => Promise.resolve(error))
      await type('deploy it')
      await clickSend()
      expect(field().value).toBe('deploy it')
      expect(line()).toBe(MAY)
      const again = await reload(view)
      expect(again.field().value).toBe('deploy it')
      expect(line()).toBe(MAY)
    })

    it.each([
      ['main refused it', 'The Session is not running'],
      ['a step before the send lost its answer', 'agent.attach: Mini is unreachable'],
    ])('%s: the reason as it is, and nothing of it after the window loaded again', async (_name, error) => {
      const { type, clickSend, view } = await mount(() => Promise.resolve(error))
      await type('deploy it')
      await clickSend()
      expect(line()).toBe(error)
      const again = await reload(view)
      expect(again.field().value).toBe('deploy it')
      expect(line()).toBeNull()
    })

    it('the line goes with the next send, and with the text', async () => {
      let answer: string | null = LOST
      const { type, clickSend, view } = await mount(() => Promise.resolve(answer))
      await type('deploy it')
      await clickSend()
      answer = null
      await clickSend()
      expect(line()).toBeNull()
      answer = LOST
      await type('deploy it')
      await clickSend()
      expect(line()).toBe(MAY)
      await type('')
      expect(line()).toBeNull()
      await type('another message')
      expect(line()).toBeNull()
      const again = await reload(view)
      expect(again.field().value).toBe('another message')
      expect(line()).toBeNull()
    })

    it('a second send that main refused leaves the doubt about the first, beside the refusal', async () => {
      let answer = LOST
      const { type, clickSend, view } = await mount(() => Promise.resolve(answer))
      await type('deploy it')
      await clickSend()
      answer = 'The Session is not running'
      await clickSend()
      expect(line()).toBe(`${MAY}\nThe Session is not running`)
      await reload(view)
      expect(line()).toBe(MAY)
    })

    it('a text typed meanwhile is not marked: the line is about the message that went', async () => {
      let fail: (reason: string) => void = () => undefined
      const { type, clickSend, field, view } = await mount(() => new Promise<string | null>((done) => (fail = done)))
      await type('deploy it')
      await clickSend()
      await type('typed while it was sending')
      await act(async () => {
        fail(LOST)
      })
      expect(field().value).toBe('typed while it was sending')
      expect(line()).toBe(`Previous message: ${MAY}`)
      const again = await reload(view)
      expect(again.field().value).toBe('typed while it was sending')
      expect(line()).toBeNull()
    })

    it('the line about the previous message goes with an emptied field; a refusal stays', async () => {
      let fail: (reason: string) => void = () => undefined
      const { type, clickSend } = await mount(() => new Promise<string | null>((done) => (fail = done)))
      const lose = async (reason: string) => {
        await type('deploy it')
        await clickSend()
        await type('typed while it was sending')
        await act(async () => {
          fail(reason)
        })
      }
      await lose(LOST)
      expect(line()).toBe(`Previous message: ${MAY}`)
      await type('')
      await type('a third one')
      expect(line()).toBeNull()
      await lose('The Session is not running')
      await type('')
      expect(line()).toBe('The Session is not running')
    })

    it.each([
      ['an edit of it keeps the line', 'Please deploy it now', MAY],
      ['one word of it is left', 'deploy', MAY],
      ['another text in its place in one go', 'Check the logs', null],
    ])('the sent text changed, %s: also after the window loaded again', async (_name, now, shown) => {
      const { type, clickSend, view } = await mount(() => Promise.resolve(LOST))
      await type('deploy it')
      await clickSend()
      await type(now)
      expect(line()).toBe(shown)
      const again = await reload(view)
      expect(again.field().value).toBe(now)
      expect(line()).toBe(shown)
      // Read from the storage, the mark still knows the words of the message.
      await again.type('Check the logs')
      expect(line()).toBeNull()
    })

    it('an edited text whose second send main refused: the doubt is about the words of the first send only', async () => {
      let answer = LOST
      const { type, clickSend } = await mount(() => Promise.resolve(answer))
      await type('deploy it')
      await clickSend()
      await type('deploy it after the tests')
      answer = 'The Session is not running'
      await clickSend()
      expect(line()).toBe(`${MAY}\nThe Session is not running`)
      await type('after the tests')
      expect(line()).toBe('The Session is not running')
    })

    it('and one refused while another text was typed: the words of the first send are in the field, so is the doubt', async () => {
      let fail: (reason: string) => void = () => undefined
      const { type, clickSend, field } = await mount(() => new Promise<string | null>((done) => (fail = done)))
      await type('deploy it')
      await clickSend()
      await act(async () => fail(LOST))
      await clickSend()
      await type('and the tests')
      await act(async () => fail('The Session is not running'))
      expect(field().value).toBe('deploy it\n\nand the tests')
      expect(line()).toBe(`${MAY}\nThe Session is not running`)
      await type('and the tests')
      expect(line()).toBe('The Session is not running')
    })

    it('a storage with no room for the mark keeps the text', async () => {
      const { drafts, key, type, clickSend } = await mount(() => Promise.resolve(LOST))
      await type('deploy it')
      await clickSend()
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const write = Storage.prototype.setItem
      const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, name: string, value: string) {
        if (name.startsWith('worfy.draftMayBeSent:')) throw new Error('quota')
        write.call(this, name, value)
      })
      try {
        drafts.flushDrafts()
      } finally {
        setItem.mockRestore()
        error.mockRestore()
      }
      expect(stored()).toEqual({ [key]: 'deploy it' })
      const { toasts } = await import('../../src/renderer/toast/toasts')
      expect(toasts.getState().toasts).toEqual([])
    })

    it('the answer lost after the field went away: the field made again says so', async () => {
      let fail: (reason: string) => void = () => undefined
      const { type, clickSend, view } = await mount(() => new Promise<string | null>((done) => (fail = done)))
      await type('deploy it')
      await clickSend()
      view.unmount()
      await act(async () => {
        fail(LOST)
      })
      const again = await mount()
      expect(again.field().value).toBe('deploy it')
      expect(line()).toBe(MAY)
    })

    it('a field without a draft says it too', async () => {
      const { MessageInput } = await import('../../src/renderer/session/MessageInput')
      render(<MessageInput sessionId="s" busy={false} history={[]} recipient="Orchestrator" onSend={() => Promise.resolve(LOST)} onInterrupt={() => undefined} />)
      const field = screen.getByRole('textbox', { name: 'Message Orchestrator' }) as HTMLTextAreaElement
      fireEvent.change(field, { target: { value: 'deploy it' } })
      await act(async () => {
        fireEvent.click(screen.getByTestId('input-send'))
      })
      expect(field.value).toBe('deploy it')
      expect(line()).toBe(MAY)
    })

    it('an empty field says that the messages of a closed Session may be lost, until the next send (worfy-polish 581)', async () => {
      const { drafts, key, type, clickSend } = await mount()
      act(() => drafts.queueClosed(key, { queue: null }, undefined, true))
      expect(line()).toBe('Messages that waited in the queue may be lost: check the transcript')
      await type('deploy it')
      expect(line()).toBe('Messages that waited in the queue may be lost: check the transcript')
      await clickSend()
      expect(screen.queryByTestId('input-error')).toBeNull()
    })

    it('a Node that left the Layout takes the mark out of the storage with its draft', async () => {
      const { drafts, key, type, clickSend } = await mount(() => Promise.resolve(LOST))
      await type('deploy it')
      await clickSend()
      drafts.flushDrafts()
      expect(Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).filter((name) => name?.endsWith(key)).sort()).toEqual([`${STORED}${key}`, `worfy.draftBacks:${key}`, `worfy.draftMayBeSent:${key}`])
      act(() => drafts.dropGoneDrafts('p1', layout(node('n1')), layout()))
      expect(localStorage.length).toBe(0)
      expect(line()).toBeNull()
    })
  })
})

describe('the messages of a closed Session\'s queue (worfy-polish ticket 568)', () => {
  const load = async () => {
    const drafts = await import('../../src/renderer/session/drafts')
    const { chipOf } = await import('../../src/renderer/session/draft-attachments')
    const key = drafts.draftKey('node', 'p1', 'n1')
    const file = (name: string) => chipOf({ attachment: { kind: 'file', name, path: `/data/${name}`, size: 1, copied: true }, ref: undefined })
    const shown = (from: string) => ({ text: drafts.readDraft(from), files: drafts.readAttachments(from).map((chip) => chip.attachment.name) })
    return { drafts, key, file, shown }
  }

  it('come back in their order before what is typed, with their files, and are in the storage at once', async () => {
    const { drafts, key, file, shown } = await load()
    drafts.keepDraft(key, 'typed')
    drafts.returnQueue(key, [{ text: 'first\nin two lines', chips: [file('a.txt')] }, { text: 'second', chips: [] }, { text: '', chips: [file('b.txt')] }])
    expect(shown(key)).toEqual({ text: 'first\nin two lines\n\nsecond\n\ntyped', files: ['a.txt', 'b.txt'] })
    expect(stored()).toEqual({ [key]: 'first\nin two lines\n\nsecond\n\ntyped' })
    expect(drafts.readMayBeSent(key)).toBeUndefined()
  })

  it('a command, and a message whose files the field has no room for, wait beside it: each goes alone, none is lost', async () => {
    const { drafts, key, file, shown } = await load()
    const many = Array.from({ length: 15 }, (_, index) => file(`f${String(index)}`))
    drafts.returnQueue(key, [{ text: 'first', chips: many }, { text: '/compact', chips: [] }, { text: 'third', chips: many }, { text: 'fourth', chips: [] }])
    expect(shown(key)).toEqual({ text: 'first\n\nfourth', files: many.map((chip) => chip.attachment.name) })
    expect(shown(`${key}#apart-1`)).toEqual({ text: '/compact', files: [] })
    expect(shown(`${key}#apart-2`)).toEqual({ text: 'third', files: many.map((chip) => chip.attachment.name) })
  })

  it('of a close whose answer the link lost: marked as maybe sent, and not put in twice by a second try', async () => {
    const { drafts, key, shown } = await load()
    for (let press = 0; press < 2; press += 1) drafts.returnQueue(key, [{ text: 'first', chips: [] }, { text: '/compact', chips: [] }], true)
    expect(shown(key).text).toBe('first')
    expect(shown(`${key}#apart-1`).text).toBe('/compact')
    expect(shown(`${key}#apart-2`).text).toBe('')
    expect(drafts.readMayBeSent(key)).toEqual(['first'])
  })

  it('two equal messages both come back, from a close whose answer was lost too; one the person typed is none of them', async () => {
    const { drafts, key, shown } = await load()
    const twice = [{ text: 'continue', chips: [] }, { text: 'continue', chips: [] }]
    for (let press = 0; press < 2; press += 1) drafts.returnQueue(key, twice, true)
    expect(shown(key).text).toBe('continue\n\ncontinue')
    // One more was queued before the next close: that one comes.
    drafts.returnQueue(key, [...twice, twice[0]!])
    expect(shown(key).text).toBe('continue\n\ncontinue\n\ncontinue')
    const other = drafts.draftKey('node', 'p1', 'n2')
    drafts.keepDraft(other, 'continue')
    drafts.returnQueue(other, twice)
    expect(shown(other).text).toBe('continue\n\ncontinue\n\ncontinue')
  })

  it('a text the storage has no room for waits beside the field, so none of it is cut', async () => {
    const { drafts, key } = await load()
    const long = `${'b'.repeat(60_000)}END`
    drafts.keepDraft(key, 'typed')
    drafts.returnQueue(key, [{ text: 'a'.repeat(60_000), chips: [] }, { text: long, chips: [] }])
    expect(stored()[key]).toBe(`${'a'.repeat(60_000)}\n\ntyped`)
    expect(stored()[`${key}#apart-1`]).toBe(long)
  })

  it('«Put back» waits until the field has room for the files of the message, and says so', async () => {
    const { drafts, key, file, shown } = await load()
    const many = (from: string) => Array.from({ length: 15 }, (_, index) => file(`${from}${String(index)}`))
    drafts.returnQueue(key, [{ text: 'first', chips: many('a') }, { text: 'second', chips: many('b') }])
    const { ApartMessages } = await import('../../src/renderer/session/ApartMessage')
    render(<ApartMessages draft={key} />)
    const button = screen.getByTestId('apart-message-back')
    expect([button.getAttribute('aria-disabled'), button.title]).toEqual(['true', 'No room for it in the field: send or remove what is there first'])
    act(() => fireEvent.click(button))
    expect(shown(key).files).toHaveLength(15)
    act(() => drafts.clearDraft(key))
    act(() => fireEvent.click(screen.getByTestId('apart-message-back')))
    expect(shown(key).text).toBe('second')
    expect(shown(key).files).toHaveLength(15)
    expect(screen.queryByTestId('apart-message')).toBeNull()
  })

  it('of such a close: a message whose words stand inside another text is not taken for one that is back already', async () => {
    const { drafts, key, shown } = await load()
    drafts.keepDraft(key, 'look at it')
    drafts.returnQueue(key, [{ text: 'ok', chips: [] }], true)
    expect(shown(key).text).toBe('ok\n\nlook at it')
  })

  /** What a close brings after the window loaded again: `lost` came back from one whose answer the link lost, `next` from the one after. */
  const reloaded = async (lost: string[], between: () => void = () => undefined) => {
    const before = await load()
    before.drafts.returnQueue(before.key, lost.map((text) => ({ text, chips: [] })), true)
    between()
    vi.resetModules()
    return load()
  }

  it.each([['in the same window', false], ['after the window loaded again', true]])('a message that is a paragraph of a longer one is not taken for it, %s (worfy-polish ticket 581)', async (_name, again) => {
    const long = 'then the docs\n\nand the tests'
    const { drafts, key, shown } = again ? await reloaded([long]) : await load()
    if (!again) drafts.returnQueue(key, [{ text: long, chips: [] }], true)
    // Queued since then; the long one went to the agent before the next close.
    drafts.returnQueue(key, [{ text: 'and the tests', chips: [] }])
    expect(shown(key).text).toBe(`${long}\n\nand the tests`)
  })

  it('and in a draft of an older worfy, with no record of its messages, the longest takes its place first', async () => {
    const long = 'then the docs\n\nand the tests'
    const { drafts, key, shown } = await reloaded([long], () => localStorage.removeItem('worfy.draftBacks:node:p1/n1'))
    drafts.returnQueue(key, [{ text: 'and the tests', chips: [] }, { text: long, chips: [] }])
    expect(shown(key).text).toBe(`and the tests\n\n${long}`)
  })

  it('after the window loaded again a message that comes back stands after the ones sent before it, and before what was typed; a draft of an older worfy is read as before', async () => {
    const three = ['one', 'two', 'three'].map((text) => ({ text, chips: [] }))
    const now = await reloaded(['one', 'two'], () => localStorage.setItem(`${STORED}node:p1/n1`, 'one\n\ntwo\n\ntyped'))
    now.drafts.returnQueue(now.key, three)
    expect(now.shown(now.key).text).toBe('one\n\ntwo\n\nthree\n\ntyped')
    now.drafts.clearDraft(now.key)
    vi.resetModules()
    const old = await reloaded(['one', 'two'], () => localStorage.removeItem('worfy.draftBacks:node:p1/n1'))
    old.drafts.returnQueue(old.key, three)
    expect(old.shown(old.key).text).toBe('three\n\none\n\ntwo')
  })

  it.each([
    ['a text and its file', 'look at it\n\nAttached files: /data/a.txt', { text: 'look at it', files: ['a.txt'] }, 'look at it\n\ntyped'],
    ['a file alone', 'Attached files: /data/a.txt', { text: '', files: ['a.txt'] }, 'typed'],
    ['two files, one named in the text as Masking changed its path', 'look at it\n\nAttached files: /data/a.txt, /data/masked.txt', { text: 'look at it\n\nAttached files: /data/masked.txt', files: ['a.txt'] }, 'look at it\n\nAttached files: /data/masked.txt\n\ntyped'],
  ])('the line that names the files goes once the files come: %s', async (_name, seen, came, text) => {
    const { drafts, key, file, shown } = await reloaded([seen, 'then the docs'], () => localStorage.setItem(`${STORED}node:p1/n1`, `${seen}\n\nthen the docs\n\ntyped`))
    drafts.returnQueue(key, [{ text: came.text, chips: came.files.map(file) }, { text: 'then the docs', chips: [] }])
    expect(shown(key)).toEqual({ text: text.replace('typed', 'then the docs\n\ntyped'), files: came.files })
    // The place of each message is known after it: one more comes after both.
    drafts.returnQueue(key, [{ text: 'and the tests', chips: [] }])
    expect(shown(key).text).toBe(text.replace('typed', 'then the docs\n\nand the tests\n\ntyped'))
  })

  it.each([
    ['a name with a comma', 'look at it', 'Invoice, March.pdf'],
    ['a text that ends with a line break', 'look at it\n', 'a.txt'],
    ['a text that ends with such a line of its own', 'look at it\n\nAttached files: /own/b.txt', 'a.txt'],
  ])('a message whose lines do not read back is known by its text and its file, and comes no second time: %s', async (_name, text, name) => {
    const { messageText } = await import('../../src/shared/agent/attachments')
    const path = `/data/${name}`
    const { drafts, key, file, shown } = await reloaded([messageText(text, [{ kind: 'file', name, path, size: 1, copied: true }]), 'then the docs'])
    drafts.returnQueue(key, [{ text, chips: [file(name)] }, { text: 'then the docs', chips: [] }])
    expect(shown(key)).toEqual({ text: `${text}\n\nthen the docs`, files: [name] })
  })

  it.each([
    ['in the same window', false],
    ['after the window loaded again', true],
  ])('of a message and a longer one that ends with it, the person deleted the first: the next close brings that one alone, in its place (%s)', async (_name, again) => {
    const [short, long] = ['and the tests', 'then the docs\n\nand the tests']
    const queue = [short, long].map((text) => ({ text, chips: [] }))
    const before = await load()
    before.drafts.returnQueue(before.key, queue, true)
    before.drafts.keepDraft(before.key, long)
    before.drafts.flushDrafts()
    if (again) vi.resetModules()
    const { drafts, key, shown } = await load()
    drafts.returnQueue(key, queue)
    expect(shown(key).text).toBe(`${short}\n\n${long}`)
  })

  it('one sent later comes after those that still stand, also once the first of them was deleted', async () => {
    const { drafts, key, shown } = await load()
    drafts.returnQueue(key, ['one', 'two'].map((text) => ({ text, chips: [] })))
    drafts.keepDraft(key, 'two')
    drafts.returnQueue(key, [{ text: 'three', chips: [] }])
    expect(shown(key).text).toBe('two\n\nthree')
  })

  describe.each([['in the same window', false], ['after the window loaded again', true]])('%s (worfy-polish ticket 592)', (_name, again) => {
    const plain = (...texts: string[]) => texts.map((text) => ({ text, chips: [] }))
    /** The window goes on, or loads again with what the storage has. */
    const next = async (before: Awaited<ReturnType<typeof load>>) => {
      before.drafts.flushDrafts()
      if (again) vi.resetModules()
      return load()
    }

    it('a paragraph of a message back that the person edited is not taken for a message of the queue', async () => {
      const before = await load()
      before.drafts.returnQueue(before.key, plain('then the docs\n\nand the tests'), true)
      before.drafts.keepDraft(before.key, 'then docs\n\nand the tests')
      const { drafts, key, shown } = await next(before)
      drafts.returnQueue(key, plain('and the tests'))
      expect(shown(key).text).toBe('and the tests\n\nthen docs\n\nand the tests')
    })

    it('the same words queued once more, after a close gave the first back for certain, are a message of their own', async () => {
      const before = await load()
      before.drafts.returnQueue(before.key, plain('run it', 'and again'), true)
      before.drafts.returnQueue(before.key, plain('run it', 'and again'))
      const { drafts, key, shown } = await next(before)
      expect(shown(key).text).toBe('run it\n\nand again')
      drafts.returnQueue(key, plain('run it'))
      expect(shown(key).text).toBe('run it\n\nand again\n\nrun it')
    })

    it('one sent later comes after those that still stand, also once the person edited the first of them', async () => {
      const before = await load()
      before.drafts.returnQueue(before.key, plain('one', 'two'))
      before.drafts.keepDraft(before.key, 'one more\n\ntwo\n\ntyped')
      const { drafts, key, shown } = await next(before)
      drafts.returnQueue(key, plain('three'))
      expect(shown(key).text).toBe('one more\n\ntwo\n\nthree\n\ntyped')
    })

    describe('messages whose send lost its answer, and then the close (worfy-polish ticket 595)', () => {
      const PATHS = ['notes', 'notes.txt', 'notes, old.txt']
      /** `sent` is back from sends that lost their answer; then `between`; then a close, lost or of an older worfy, brings each as the queue shows it. */
      const closed = async (sent: { text: string; files: string[] }[], between: (drafts: Awaited<ReturnType<typeof load>>) => void, lost: boolean, queue = sent) => {
        const { messageText } = await import('../../src/shared/agent/attachments')
        const before = await load()
        sent.forEach(({ text, files }, index) => before.drafts.giveBack({ key: before.key, text: text !== '' }, { text, chips: files.map(before.file), turn: index + 1, lost: true, earlier: undefined }))
        between(before)
        const after = await next(before)
        after.drafts.returnQueue(after.key, plain(...queue.map(({ text, files }) => messageText(text, files.map((name) => after.file(name).attachment)))), lost)
        return after
      }
      const remove = (name: string) => ({ drafts, key }: Awaited<ReturnType<typeof load>>) => {
        const { result, unmount } = renderHook(() => drafts.useAttachments(key))
        act(() => result.current.remove(result.current.chips.find((chip) => chip.attachment.name === name)!.key))
        unmount()
      }

      it.each([
        ['the longer path in the second', [{ text: 'first', files: [PATHS[0]!] }, { text: 'second', files: [PATHS[1]!] }]],
        ['a path with a comma in it', [{ text: 'first', files: [PATHS[0]!] }, { text: 'second', files: [PATHS[2]!] }, { text: 'third', files: [PATHS[1]!, PATHS[0]!] }]],
        ['files alone', [{ text: '', files: [PATHS[1]!] }, { text: '', files: [PATHS[0]!] }]],
        ['files alone, with a comma', [{ text: '', files: [PATHS[0]!] }, { text: '', files: [PATHS[2]!] }]],
        ['a path the text names too', [{ text: 'see /data/notes', files: [PATHS[1]!] }, { text: '', files: [PATHS[0]!] }]],
      ])('a file whose path begins another one is told from it: %s', async (_case, sent) => {
        // The last: the record is one of a worfy that did not note the files yet.
        for (const [lost, noted] of [[true, true], [false, true], [true, false]] as const) {
          localStorage.clear()
          vi.resetModules()
          const { key, shown } = await closed(sent, ({ drafts, key: field }) => {
            if (noted) return
            drafts.flushDrafts()
            const record = `worfy.draftBacks:${field}`
            const stored = localStorage.getItem(record)
            if (stored !== null) localStorage.setItem(record, JSON.stringify((JSON.parse(stored) as unknown[][]).map((each) => each.slice(0, 3))))
          }, lost)
          expect(shown(key)).toEqual({ text: sent.map(({ text }) => text).filter((text) => text !== '').join('\n\n'), files: sent.flatMap(({ files }) => files) })
        }
      })

      it('a file the person took away brings no second copy of its text, and stays away', async () => {
        const sent = [{ text: 'look at it', files: ['a.txt', 'b.txt'] }]
        const { key, shown } = await closed(sent, remove('a.txt'), true)
        expect(shown(key)).toEqual({ text: 'look at it', files: ['b.txt'] })
      })

      it('also the only one it had', async () => {
        const { key, shown } = await closed([{ text: 'look at it', files: ['a.txt'] }], remove('a.txt'), true)
        expect(shown(key)).toEqual({ text: 'look at it', files: [] })
      })

      it('another message with the same words and another file still comes', async () => {
        const { key, shown } = await closed([{ text: 'look at it', files: ['a.txt'] }], remove('a.txt'), true, [{ text: 'look at it', files: ['b.txt'] }])
        expect(shown(key).text).toBe('look at it\n\nlook at it\n\nAttached files: /data/b.txt')
      })

      describe.each([['in the same window', false], ['after the window loaded again', true]])('%s', (_when, again) => {
        /** As `closed`, but main answers the close: each message comes with its files beside the text. */
        const answered = async (sent: { text: string; files: string[] }[], between: (drafts: Awaited<ReturnType<typeof load>>) => void, queue = sent, older = false) => {
          const before = await load()
          sent.forEach(({ text, files }, index) => before.drafts.giveBack({ key: before.key, text: text !== '' }, { text, chips: files.map(before.file), turn: index + 1, lost: true, earlier: undefined }))
          between(before)
          before.drafts.flushDrafts()
          if (older) localStorage.setItem(RECORD, JSON.stringify((JSON.parse(localStorage.getItem(RECORD)!) as unknown[][]).map((each) => each.slice(0, 3))))
          const after = again ? await next(before) : before
          // A field on the screen has read its draft before a close is answered.
          after.shown(after.key)
          after.drafts.returnQueue(after.key, queue.map(({ text, files }) => ({ text, chips: files.map(after.file) })))
          return after
        }
        const RECORD = 'worfy.draftBacks:node:p1/n1'
        const nothing = () => undefined

        it.each([
          ['with another file', ['a.txt'], ['b.txt'], ['a.txt', 'b.txt']],
          ['with no file', ['a.txt'], [], ['a.txt']],
          ['with a file, the one in the field without', [], ['b.txt'], ['b.txt']],
          ['with one file more', ['a.txt'], ['a.txt', 'b.txt'], ['a.txt', 'b.txt']],
        ])('the same words %s are a message of their own once main answers the close', async (_case, inField, queued, files) => {
          const { key, shown } = await answered([{ text: 'look at it', files: inField }], nothing, [{ text: 'look at it', files: queued }])
          expect(shown(key)).toEqual({ text: 'look at it\n\nlook at it', files })
        })

        it.each([['', false], [', back since an older worfy', true]])('and the same message comes once%s', async (_case, older) => {
          const { key, shown } = await answered([{ text: 'look at it', files: ['a.txt'] }, { text: 'go on', files: [] }], nothing, undefined, older)
          expect(shown(key)).toEqual({ text: 'look at it\n\ngo on', files: ['a.txt'] })
        })

        // A pasted picture has no name of its own: each is image.png, and the hash of its bytes tells them apart.
        it.each([
          ['another picture of the same name is another message', '1', '2', 2],
          ['the same picture is the same message', '1', '1', 1],
          ['so is one the field had no copy of yet', undefined, '1', 1],
          ['so is one main has no copy of', '1', undefined, 1],
        ])('of the same words with a pasted picture, %s once main answers the close', async (_case, inField, queued, times) => {
          const { chipOf } = await import('../../src/renderer/session/draft-attachments')
          const picture = (hash: string | undefined) => chipOf({ attachment: { kind: 'image', name: 'image.png', mediaType: 'image/png', data: 'QQ==', size: 1 }, ref: hash?.repeat(64) })
          const before = await load()
          before.drafts.giveBack({ key: before.key, text: true }, { text: 'look at it', chips: [picture(inField)], turn: 1, lost: true, earlier: undefined })
          before.drafts.flushDrafts()
          const { drafts, key, shown } = again ? await next(before) : before
          expect(shown(key).text).toBe('look at it')
          drafts.returnQueue(key, [{ text: 'look at it', chips: [picture(queued)] }])
          expect(shown(key).text).toBe(Array.from({ length: times }, () => 'look at it').join('\n\n'))
          if (times === 2) expect(shown(key).files).toEqual(['image.png', 'image.png'])
        })

        it('a file the person took away stays away once main answers the close', async () => {
          const { key, shown } = await answered([{ text: 'look at it', files: ['a.txt', 'b.txt'] }, { text: 'go on', files: [] }], remove('a.txt'))
          expect(shown(key)).toEqual({ text: 'look at it\n\ngo on', files: ['b.txt'] })
        })

        it('also from a text without a word', async () => {
          const { key, shown } = await answered([{ text: '?', files: ['a.txt'] }], remove('a.txt'))
          expect(shown(key)).toEqual({ text: '?', files: [] })
        })
      })

      it('a text without a word comes once when the person took its file away', async () => {
        const { key, shown } = await closed([{ text: '?', files: ['a.txt'] }], remove('a.txt'), true)
        expect(shown(key)).toEqual({ text: '?', files: [] })
      })

      it.each([PATHS[1]!, PATHS[2]!])('the file %s the person took away does not take the file its path begins with', async (name) => {
        const { key, shown } = await closed([{ text: 'look', files: [name] }, { text: '', files: [PATHS[0]!] }], remove(name), true)
        expect(shown(key)).toEqual({ text: 'look', files: [PATHS[0]!] })
      })

      it('the same words with the file of another message still come', async () => {
        const { key, shown } = await closed([{ text: 'look', files: ['a.txt'] }, { text: 'go on', files: ['b.txt'] }], remove('a.txt'), true, [{ text: 'look', files: ['b.txt'] }])
        expect(shown(key).text.split('\n\n').sort()).toEqual(['Attached files: /data/b.txt', 'go on', 'look', 'look'])
        expect(shown(key).files).toEqual(['b.txt'])
      })

      // Main names such a file in the text of the message, as the queue there does: a chip of that path could not be sent (returnedForLinked).
      describe('a file whose path Masking changes for this Machine (worfy-polish ticket 599)', () => {
        const back = async (sent: { text: string; files: string[] }[], queue: { text: string; files?: string[] }[], lost: boolean, between: (drafts: Awaited<ReturnType<typeof load>>) => void = () => undefined) => {
          const before = await load()
          sent.forEach(({ text, files }, index) => before.drafts.giveBack({ key: before.key, text: text !== '' }, { text, chips: files.map(before.file), turn: index + 1, lost: true, earlier: undefined }))
          between(before)
          const after = await next(before)
          after.drafts.returnQueue(after.key, queue.map(({ text, files = [] }) => ({ text, chips: files.map(after.file) })), lost)
          return after.shown(after.key)
        }
        const line = (...paths: string[]): string => `Attached files: ${paths.join(', ')}`

        it.each([['main answered the close', false], ['the close lost its answer', true]])('stands once with its text, when %s', async (_case, lost) => {
          const sent = [{ text: 'look at it', files: ['quill/plan.txt'] }, { text: 'and here', files: ['quill-notes.txt', 'b.txt'] }]
          const queue = lost
            ? [{ text: `look at it\n\n${line('/data/\u2039WORD_1\u203a/plan.txt')}` }, { text: `and here\n\n${line('/data/\u2039WORD_1\u203a-notes.txt', '/data/b.txt')}` }]
            : [{ text: `look at it\n\n${line('/data/\u2039WORD_1\u203a/plan.txt')}` }, { text: `and here\n\n${line('/data/\u2039WORD_1\u203a-notes.txt')}`, files: ['b.txt'] }]
          expect(await back(sent, queue, lost)).toEqual({ text: 'look at it\n\nand here', files: ['quill/plan.txt', 'quill-notes.txt', 'b.txt'] })
        })

        it('a file alone stands once too', async () => {
          expect(await back([{ text: '', files: ['quill/plan.txt'] }, { text: 'go on', files: [] }], [{ text: line('/data/\u2039WORD_1\u203a/plan.txt') }, { text: 'go on' }], false)).toEqual({ text: 'go on', files: ['quill/plan.txt'] })
        })

        it('one the person took away stays away', async () => {
          expect(await back([{ text: 'look at it', files: ['quill/plan.txt'] }], [{ text: `look at it\n\n${line('/data/\u2039WORD_1\u203a/plan.txt')}` }], false, remove('quill/plan.txt'))).toEqual({ text: 'look at it', files: [] })
        })

        it('queued once more, after a close gave the first back for certain, it is a message of its own', async () => {
          const queue = [{ text: `look at it\n\n${line('/data/\u2039WORD_1\u203a/plan.txt')}` }]
          const sent = [{ text: 'look at it', files: ['quill/plan.txt'] }]
          expect((await back(sent, queue, false, ({ drafts, key, file }) => drafts.returnQueue(key, [{ text: 'look at it', chips: [file('quill/plan.txt')] }], false))).text).toBe(`look at it\n\n${queue[0]!.text}`)
        })

        it('beside one with the same file named in full, which takes the place in the field, it is a message of its own', async () => {
          const masked = `look at it\n\n${line('/data/\u2039WORD_1\u203a/plan.txt')}`
          const { text } = await back([{ text: 'look at it', files: ['quill/plan.txt'] }], [{ text: 'look at it', files: ['quill/plan.txt'] }, { text: masked }], false)
          expect(text.split('\n\n').sort()).toEqual([...masked.split('\n\n'), 'look at it'].sort())
        })

        it('with another picture it is a message of its own', async () => {
          const queue = [{ text: `look at it\n\n${line('/data/\u2039WORD_1\u203a/plan.txt')}\n\nAttached images: other.png` }]
          expect((await back([{ text: 'look at it', files: ['quill/plan.txt'] }], queue, true)).text).toBe(`look at it\n\n${queue[0]!.text}`)
        })

        // Rather a text twice than a message lost.
        it.each<[string, string[], string[]]>([
          ['a file of another name', ['quill/plan.txt'], ['/data/\u2039WORD_1\u203a/notes.txt']],
          ['a name of which nothing is left', ['quill.txt'], ['/data/\u2039WORD_1\u203a.txt']],
          ['two that may each be the one in the field', ['quill/plan.txt'], ['/data/\u2039WORD_1\u203a/plan.txt', '/data/\u2039WORD_2\u203a/plan.txt']],
          ['one file more', ['quill/plan.txt'], ['/data/\u2039WORD_1\u203a/plan.txt, /data/b.txt']],
          ['two files, each of which may be either of those in the field', ['a-quill.txt', 'a-heron.txt'], ['/data/a-\u2039WORD_1\u203a.txt, /data/a-\u2039WORD_2\u203a.txt']],
          ['two files, one of which is none of those in the field', ['a-quill.txt', 'a-heron.txt'], ['/data/a-\u2039WORD_1\u203a.txt, /data/b-\u2039WORD_2\u203a.txt']],
        ])('the same words with %s come', async (_case, files, paths) => {
          const queue = paths.map((path) => ({ text: `look at it\n\n${line(path)}` }))
          expect((await back([{ text: 'look at it', files }], queue, false)).text).toBe([...queue.map(({ text }) => text), 'look at it'].sort().join('\n\n'))
        })
      })

      it('and one that waited beside the field is still known once it is put back without its file', async () => {
        const put = (before: Awaited<ReturnType<typeof load>>) => {
          before.drafts.keepDraft(before.key, '')
          remove('a.txt')({ ...before, key: `${before.key}#apart-1` })
          before.drafts.putApartBack(`${before.key}#apart-1`)
        }
        const before = await load()
        before.drafts.keepDraft(before.key, '/compact')
        before.drafts.returnQueue(before.key, [{ text: 'look at it', chips: [before.file('a.txt')] }], true)
        expect(before.shown(`${before.key}#apart-1`)).toEqual({ text: 'look at it', files: ['a.txt'] })
        put(before)
        const { drafts, key, shown } = await next(before)
        drafts.returnQueue(key, plain('look at it\n\nAttached files: /data/a.txt'), true)
        expect(shown(key)).toEqual({ text: 'look at it', files: [] })
      })
    })

    it('a message main gave back for certain while it waited beside the field stays so once it is put back: the same words queued since come (worfy-polish ticket 595)', async () => {
      const before = await load()
      before.drafts.keepDraft(before.key, 'typed')
      for (const lost of [true, false]) before.drafts.returnQueue(before.key, plain('/compact'), lost)
      const apart = `${before.key}#apart-1`
      expect(before.shown(apart).text).toBe('/compact')
      before.drafts.keepDraft(before.key, '')
      before.drafts.putApartBack(apart)
      expect(before.shown(before.key).text).toBe('/compact')
      const { drafts, key, shown } = await next(before)
      drafts.returnQueue(key, plain('/compact'))
      expect(shown(key).text).toBe('/compact')
      expect(shown(apart).text).toBe('/compact')
    })

    it.each([
      ['a text and its file', 'look at it', 'look at it'],
      ['a text with such a line of its own', 'look at it\n\nAttached files: /own/b.txt', 'look at it\n\nAttached files: /own/b.txt'],
      ['a file alone', '', ''],
    ])('a message whose send lost its answer has its file once after the closes that bring it too: %s', async (_case, text, shownText) => {
      const { messageText } = await import('../../src/shared/agent/attachments')
      const before = await load()
      const sent = before.file('a, b.txt')
      before.drafts.giveBack({ key: before.key, text: text !== '' }, { text, chips: [sent], turn: 1, lost: true, earlier: undefined })
      const { drafts, key, file, shown } = await next(before)
      const once = { text: shownText, files: ['a, b.txt'] }
      // The answer to the first close is lost: the window knows the message by its text alone, with the line of its file.
      drafts.returnQueue(key, plain(messageText(text, [sent.attachment])), true)
      expect(shown(key)).toEqual(once)
      drafts.returnQueue(key, [{ text, chips: [file('a, b.txt')] }])
      expect(shown(key)).toEqual(once)
    })
  })

  it('an older worfy closed for certain: the message whose send lost its answer is settled with its file, and the same one queued since comes (worfy-polish ticket 592)', async () => {
    const { messageText } = await import('../../src/shared/agent/attachments')
    const { drafts, key, file, shown } = await load()
    const sent = file('a.txt')
    drafts.giveBack({ key, text: true }, { text: 'look at it', chips: [sent], turn: 1, lost: true, earlier: undefined })
    const seen = [{ text: messageText('look at it', [sent.attachment]), chips: [] }]
    drafts.returnQueue(key, seen)
    expect(shown(key)).toEqual({ text: 'look at it', files: ['a.txt'] })
    drafts.returnQueue(key, seen)
    expect(shown(key).text).toBe(`look at it\n\n${seen[0]!.text}`)
  })

  it('two images of one name that main could keep no copy of both come: the name does not tell them apart (worfy-polish ticket 592)', async () => {
    const { drafts, key, shown } = await load()
    const { chipOf } = await import('../../src/renderer/session/draft-attachments')
    const image = (data: string) => chipOf({ attachment: { kind: 'image', name: 'image.png', mediaType: 'image/png', data, size: 1 }, ref: undefined })
    drafts.giveBack({ key, text: true }, { text: 'the first', chips: [image('QQ==')], turn: 1, lost: true, earlier: undefined })
    drafts.returnQueue(key, [{ text: 'the second', chips: [image('Qg==')] }])
    expect(shown(key).files).toEqual(['image.png', 'image.png'])
  })

  it('a message that waits beside the field for want of room there has its file with it (worfy-polish ticket 592)', async () => {
    const { drafts, key, file, shown } = await load()
    drafts.giveBack({ key, text: true }, { text: 'x'.repeat(drafts.DRAFT_LIMIT - 10), chips: [file('a.txt')], turn: 1, lost: true, earlier: undefined })
    drafts.returnQueue(key, [{ text: 'and then the docs', chips: [file('a.txt')] }])
    expect(shown(`${key}#apart-1`)).toEqual({ text: 'and then the docs', files: ['a.txt'] })
  })

  it('a message of the queue with a file of its own keeps it beside the same file of another message', async () => {
    const { drafts, key, file, shown } = await load()
    drafts.returnQueue(key, [{ text: 'first', chips: [file('a.txt')] }, { text: 'second', chips: [file('a.txt')] }])
    expect(shown(key)).toEqual({ text: 'first\n\nsecond', files: ['a.txt', 'a.txt'] })
  })

  it('of two messages with one text, the line goes from the one whose file came', async () => {
    const { drafts, key, file, shown } = await load()
    drafts.returnQueue(key, ['again', 'again\n\nAttached files: /data/a.txt'].map((text) => ({ text, chips: [] })), true)
    drafts.returnQueue(key, [{ text: 'again', chips: [file('a.txt')] }, { text: 'again', chips: [] }])
    expect(shown(key)).toEqual({ text: 'again\n\nagain', files: ['a.txt'] })
  })

  it('a record that does not read, or does not fit its text, is no record', async () => {
    const stays = 'worfy.draftBacks:node:p1/n1'
    for (const damaged of ['{', '[[1,0,"3"]]', '[[1,0,2],[2,900,3]]']) {
      localStorage.clear()
      vi.resetModules()
      const { drafts, key, shown } = await reloaded(['one', 'two'], () => localStorage.setItem(stays, damaged))
      drafts.returnQueue(key, [{ text: 'three', chips: [] }])
      expect(shown(key).text).toBe('three\n\none\n\ntwo')
    }
  })

  it('a queue that may be lost is noted under an empty field too, over a reload, until the next send, or until its Node goes', async () => {
    const ends: ((drafts: Awaited<ReturnType<typeof load>>['drafts'], key: string) => void)[] = [
      (drafts, key) => drafts.clearDraft(key),
      (drafts) => drafts.dropGoneDrafts('p1', layout(node('n1')), layout()),
    ]
    for (const end of ends) {
      const before = await load()
      before.drafts.queueClosed(before.key, { queue: null }, undefined, true)
      vi.resetModules()
      const { drafts, key } = await load()
      const { renderHook } = await import('@testing-library/react')
      const { result, unmount } = renderHook(() => drafts.useQueueLost(key))
      expect(result.current).toBe(true)
      // A close that brings a queue says nothing of the one before it: the Session may have been resumed under its id since.
      act(() => drafts.queueClosed(key, { queue: null }, [], false))
      expect(result.current).toBe(true)
      act(() => end(drafts, key))
      expect(result.current).toBe(false)
      drafts.flushDrafts()
      expect(localStorage.length).toBe(0)
      unmount()
      vi.resetModules()
    }
  })
})
