// A note's text main did not take (worfy-polish ticket 394; src/renderer/canvas/nodes/note-unsaved.ts, NoteNode.tsx),
// on the real Canvas over a fake main: of a Linked machine whose link breaks, and of this Machine. A window that loads
// again is a fresh set of modules over the same localStorage.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { replacesUnseen } from '../../src/shared/layout/types'

const M = '0b7c4a52-3c1e-4f6e-9a4b-6d2f0c1e8a11'
const PROJECT = 'shop-00000000'
const SEND_MS = 200
const RESEND_MS = 5000
const CHANGED = 'The note was changed elsewhere meanwhile'

/** The main that has the note: on Linked machine M, or this Machine's own. */
class Main {
  text = 'saved'
  /** What the last write of a window of a Linked machine named itself; it stays when an agent changes the text. */
  textWrite: string | undefined
  revision = 1
  gone = false
  /** Why every call fails; the Machine is out of reach when it says so. */
  refusal: string | null = null
  /** Only the writes fail. */
  refusesWrites: string | null = null
  /** Only the next write fails, for this reason. */
  refusesNext: string | null = null
  /** The next write is done, and its answer is lost. */
  losesAnswer = false
  /** The window closes as soon as its next write is done: neither that nor a later call of it is answered. */
  closes = false
  closed = false
  /** Runs once, right before the next write. */
  beforeWrite: (() => void) | null = null
  /** A worfy that does not know `textOver`: it writes whatever the note has. */
  old = false
  /** Calls wait, as in a drop of less than 10 seconds. */
  held: (() => void)[] | null = null
  readonly calls: string[] = []
  readonly written: unknown[] = []
  /** The data of the last write, as it was sent. */
  sent: unknown
  readonly handlers = new Map<number, { channel: string; handler: (payload: unknown) => void }>()

  state() {
    const note = { id: 'n', kind: 'note', x: 0, y: 0, w: 200, h: 100, hidden: false, locked: false, pinned: false, tags: [], data: { text: this.text, textWrite: this.textWrite } }
    return { projectId: PROJECT, revision: this.revision, layout: { nodes: this.gone ? [] : [note], viewport: { x: 0, y: 0, zoom: 1 } } }
  }

  async answer(channel: string, input: unknown): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> {
    if (channel === 'layout.get' || channel === 'layout.apply') this.calls.push(channel)
    if (this.closed) await new Promise(() => undefined)
    if (this.held !== null) await new Promise<void>((resolve) => this.held?.push(resolve))
    if (this.refusal !== null) return { ok: false, error: `${channel}: ${this.refusal}` }
    if (channel === 'layout.get') return { ok: true, value: this.state() }
    if (channel !== 'layout.apply') return { ok: false, error: 'not in this test' }
    if (this.refusesWrites !== null) return { ok: false, error: this.refusesWrites }
    if (this.refusesNext !== null) {
      const error = this.refusesNext
      this.refusesNext = null
      return { ok: false, error }
    }
    const { op } = input as { op: { op: string; data: { text: string; textWrite?: string }; textOver?: string[] } }
    expect(op.op).toBe('patchData')
    this.sent = op.data
    this.beforeWrite?.()
    this.beforeWrite = null
    // As src/main/layout/store.ts does (test/contract/layout-store.test.ts).
    if (!this.old && op.textOver !== undefined && replacesUnseen(this.text, op.data.text, op.textOver)) return { ok: false, error: CHANGED }
    this.written.push(op.data.text)
    this.text = op.data.text
    if (op.data.textWrite !== undefined) this.textWrite = op.data.textWrite
    this.revision += 1
    if (this.closes) {
      this.closed = true
      await new Promise(() => undefined)
    }
    if (this.losesAnswer) {
      this.losesAnswer = false
      return { ok: false, error: `${channel}: Mini is unreachable` }
    }
    return { ok: true, value: this.state() }
  }

  /** The calls that wait go on, in the order they were made. */
  release(): void {
    const waiting = this.held ?? []
    this.held = null
    for (const go of waiting) go()
  }

  /** The window hears of the Layout as it is now. */
  tell(): void {
    const payload = { ...this.state(), screen: null, op: { op: 'patchData', id: 'n', data: { text: this.text } } }
    this.fire('layout.changed', payload)
    this.fire('linked.event', { machine: M, channel: 'layout.changed', payload })
  }

  /** Someone else writes the note; a window whose link is broken does not hear of it. */
  other(text: string): void {
    this.text = text
    this.revision += 1
  }

  fire(channel: string, payload: unknown): void {
    for (const each of [...this.handlers.values()]) if (each.channel === channel) each.handler(payload)
  }

  bridge(): WorfyBridge {
    let next = 1
    return {
      invoke: async (channel: string, input: unknown) => {
        if (channel !== 'linked.invoke') return channel.startsWith('layout.') ? this.answer(channel, input) : { ok: false, error: 'not in this test' }
        const call = input as { channel: string; input: unknown }
        return { ok: true, value: await this.answer(call.channel, call.input) }
      },
      on: (channel: string, handler: (payload: unknown) => void) => {
        this.handlers.set(next, { channel, handler })
        return next++
      },
      off: (id: number) => void this.handlers.delete(id),
    } as unknown as WorfyBridge
  }
}

let main: Main
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const linked = (online: boolean, epoch: number, revision: number) => ({ revision, machines: [{ id: M, online, sharing: 'yes' as const, readOnly: false, epoch }] })

/** Loads the window: fresh modules, the Canvas of the Project. */
async function load() {
  cleanup()
  main.handlers.clear()
  main.closes = main.closed = false
  vi.resetModules()
  const projects = await import('../../src/renderer/projects/useProjects')
  const { toasts, pressToastAction, dismissToast } = await import('../../src/renderer/toast/toasts')
  const { Canvas } = await import('../../src/renderer/canvas/Canvas')
  if (window.location.search !== '') projects.acceptLinkedState(linked(true, 1, 1))
  const view = render(<Canvas projectId={PROJECT} />)
  await pass(50)
  return { ...view, projects, pressToastAction, dismissToast, toasts: () => toasts.getState().toasts }
}

const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note text' })
const mark = () => screen.queryByTestId('note-unsaved')
const why = () => mark()?.getAttribute('data-kit-hint')
async function type(value: string) {
  fireEvent.change(field(), { target: { value } })
  await pass(SEND_MS)
}
const storedText = () => (JSON.parse(localStorage.getItem(storedNotes()[0]!)!) as { text: string }).text
const storedNotes = () => Object.keys(localStorage).filter((name) => name.startsWith('worfy.noteUnsaved:'))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly report: (entries: { target: Element; contentRect: DOMRect }[], observer: unknown) => void) {}
      observe(target: Element) {
        queueMicrotask(() => this.report([{ target, contentRect: target.getBoundingClientRect() }], this))
      }
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('DOMMatrixReadOnly', class { readonly m22 = 1 })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1200)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(800)
  localStorage.clear()
  main = new Main()
  vi.stubGlobal('worfy', main.bridge())
  window.history.replaceState(null, '', `/?machine=${M}&project=${PROJECT}`)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

describe('a note of a Linked machine whose link breaks', () => {
  it('keeps the text it could not save, says so, and sends it again until main has it', async () => {
    const window = await load()
    main.refusal = 'Mini is unreachable'
    await type('saved, and a paragraph typed since')
    expect(field().value).toBe('saved, and a paragraph typed since')
    expect(mark()?.textContent).toBe('Not saved')
    expect(why()).toBe('Mini is unreachable')
    // The note says it itself: the Canvas shows no toast of it (worfy-polish ticket 542).
    expect(window.toasts().filter(({ testId }) => testId === 'layout-refused')).toEqual([])
    // Typing goes on.
    await type('saved, and two paragraphs typed since')
    await pass(RESEND_MS)
    expect(main.written).toEqual([])
    main.refusal = null
    await pass(RESEND_MS)
    expect(main.text).toBe('saved, and two paragraphs typed since')
    expect(field().value).toBe('saved, and two paragraphs typed since')
    expect(mark()).toBeNull()
    expect(storedNotes()).toEqual([])
    // Nothing is asked for once it is saved, and typing goes to main as before.
    main.calls.length = 0
    await pass(3 * RESEND_MS)
    expect(main.calls).toEqual([])
    await type('and a third')
    expect(main.calls).toEqual(['layout.apply'])
  })

  it('has the text again after the window loads again, and saves it', async () => {
    await load()
    main.refusal = 'Mini is unreachable'
    await type('typed before the drop')
    // The window loads again while main still does not take writes: the text is on screen, not only on its way.
    main.refusal = null
    main.refusesWrites = 'the disk is full'
    await load()
    expect(field().value).toBe('typed before the drop')
    expect(why()).toBe('the disk is full')
    main.refusesWrites = null
    await load()
    expect(main.text).toBe('typed before the drop')
    expect(field().value).toBe('typed before the drop')
    expect(mark()).toBeNull()
    expect(storedNotes()).toEqual([])
  })

  it('writes nothing over a text someone else gave the note meanwhile, and Keep both saves the two', async () => {
    await load()
    main.refusal = 'Mini is unreachable'
    await type('mine')
    main.other('theirs')
    main.refusal = null
    await load()
    await pass(3 * RESEND_MS)
    expect(main.written).toEqual([])
    expect(main.text).toBe('theirs')
    expect(field().value).toBe('mine')
    expect(mark()?.textContent).toBe('Not saved')
    expect(screen.getByTestId('note-elsewhere').textContent).toContain('Changed elsewhere')
    // Typing on does not decide it either.
    await type('mine, longer')
    expect(main.written).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Keep both' }))
    await pass(0)
    expect(main.text).toBe('theirs\n\nmine, longer')
    expect(field().value).toBe('theirs\n\nmine, longer')
    expect(mark()).toBeNull()
    expect(screen.queryByTestId('note-elsewhere')).toBeNull()
  })

  it('does not ask over a note emptied meanwhile: there is nothing to lose', async () => {
    await load()
    main.refusal = 'Mini is unreachable'
    await type('mine')
    main.other('')
    main.refusal = null
    await load()
    expect(main.text).toBe('mine')
    expect(mark()).toBeNull()
  })

  it('reads the note first when it is typed into while the Machine is known to be away: a call may wait and run after a change of someone else', async () => {
    const { projects } = await load()
    main.calls.length = 0
    act(() => projects.acceptLinkedState(linked(false, 1, 2)))
    main.held = []
    await type('mine')
    expect(main.calls).toEqual(['layout.get'])
    main.other('theirs')
    act(() => projects.acceptLinkedState(linked(true, 1, 3)))
    main.release()
    await pass(0)
    expect(main.written).toEqual([])
    expect(field().value).toBe('mine')
    expect(screen.getByTestId('note-elsewhere')).toBeTruthy()
  })

  it.each(['while the window asks the Machine that came back', 'as the window begins to load again'])('reads the note first %s', async (when) => {
    const { projects } = await load()
    main.other('theirs')
    if (when.startsWith('while')) main.held = []
    act(() => projects.acceptLinkedState(linked(true, 2, 2)))
    main.held = null
    await pass(0)
    fireEvent.change(field(), { target: { value: 'mine' } })
    fireEvent(window, new Event('beforeunload'))
    await pass(0)
    expect(main.written).toEqual([])
    expect(field().value).toBe('mine')
    await load()
    expect(main.written).toEqual([])
    expect(screen.getByTestId('note-elsewhere')).toBeTruthy()
  })

  it('a write main did whose answer the link lost is not a change of someone else', async () => {
    await load()
    main.losesAnswer = true
    main.held = []
    await type('one')
    // More is typed before the answer is known to be lost.
    fireEvent.change(field(), { target: { value: 'one two' } })
    main.release()
    await pass(SEND_MS)
    await pass(RESEND_MS)
    expect(main.text).toBe('one two')
    expect(mark()).toBeNull()
  })

  it('nor is one sent again whose answer was lost', async () => {
    await load()
    main.refusesWrites = 'the disk is full'
    await type('one')
    main.refusesWrites = null
    main.losesAnswer = true
    await pass(RESEND_MS)
    expect(main.text).toBe('one')
    expect(why()).toBe('Mini is unreachable')
    await type('one two')
    await pass(RESEND_MS)
    expect(main.text).toBe('one two')
    expect(mark()).toBeNull()
  })

  it('once main tells the text, the note is saved, and a later change of someone else is only shown', async () => {
    await load()
    main.losesAnswer = true
    main.held = []
    await type('mine')
    const answered = main.held
    // The resend waits: only the event tells what became of the write.
    main.held = []
    answered[0]!()
    await pass(0)
    expect(mark()?.textContent).toBe('Not saved')
    act(() => main.tell())
    await pass(0)
    expect(mark()).toBeNull()
    expect(storedNotes()).toEqual([])
    main.other('theirs')
    act(() => main.tell())
    await pass(0)
    expect(field().value).toBe('theirs')
    expect(mark()).toBeNull()
  })

  it('a refused text does not come back over a later one main took', async () => {
    await load()
    main.held = []
    await type('one')
    await type('one two')
    main.refusesNext = 'busy'
    main.release()
    await pass(0)
    await pass(RESEND_MS)
    expect(main.written).toEqual(['one two'])
    expect(field().value).toBe('one two')
    expect(mark()).toBeNull()
  })

  it('keeps what is typed while the text is sent again, and asks main once at a time', async () => {
    await load()
    main.refusesWrites = 'the disk is full'
    await type('one')
    main.refusesWrites = null
    main.calls.length = 0
    main.held = []
    await pass(3 * RESEND_MS)
    expect(main.calls).toEqual(['layout.get'])
    main.release()
    main.held = []
    await pass(0)
    expect(main.calls).toEqual(['layout.get', 'layout.apply'])
    await type('one two')
    main.release()
    await pass(0)
    expect(main.text).toBe('one')
    expect(field().value).toBe('one two')
    expect(mark()?.textContent).toBe('Not saved')
    await pass(RESEND_MS)
    expect(main.text).toBe('one two')
    expect(mark()).toBeNull()
  })

  it('keeps what is typed while the text is sent again and refused', async () => {
    await load()
    main.refusesWrites = 'the disk is full'
    await type('one')
    await pass(RESEND_MS - SEND_MS - 100)
    main.held = []
    await pass(100 + SEND_MS)
    main.release()
    main.held = []
    await pass(0)
    expect(main.calls.at(-1)).toBe('layout.apply')
    await type('one two')
    main.release()
    await pass(0)
    expect(field().value).toBe('one two')
    expect(storedText()).toBe('one two')
  })

  it('says why a note could not be read again without the name of the channel', async () => {
    await load()
    main.refusesWrites = 'the disk is full'
    await type('one')
    await pass(SEND_MS)
    main.refusal = 'the link service has not started yet'
    await pass(RESEND_MS)
    expect(main.calls.at(-1)).toBe('layout.get')
    expect(why()).toBe('the link service has not started yet')
  })

  it('keeps what is typed while the note is read again and the link breaks', async () => {
    await load()
    main.refusesWrites = 'the disk is full'
    await type('one')
    await pass(RESEND_MS - SEND_MS - 100)
    main.calls.length = 0
    main.held = []
    await pass(100 + SEND_MS)
    expect(main.calls).toEqual(['layout.get'])
    await type('one two')
    main.refusal = 'Mini is unreachable'
    main.release()
    await pass(0)
    expect(why()).toBe('Mini is unreachable')
    expect(field().value).toBe('one two')
    expect(storedText()).toBe('one two')
  })

  it("goes on in a text of someone else the person has seen: it is saved when the link is back, and nothing is asked", async () => {
    await load()
    main.other('theirs')
    act(() => main.tell())
    await pass(0)
    expect(field().value).toBe('theirs')
    main.refusal = 'Mini is unreachable'
    await type('theirs, and mine')
    main.refusal = null
    await pass(RESEND_MS)
    expect(main.text).toBe('theirs, and mine')
    expect(mark()).toBeNull()
  })

  it('a text saved on a Machine whose worfy started again stays on screen, and typing on goes over it', async () => {
    main.revision = 50
    await load()
    main.refusal = 'Mini is unreachable'
    await type('one')
    // Started again, it counts from the beginning: the window takes no Layout of it until it loads again.
    main.revision = 1
    main.refusal = null
    await pass(RESEND_MS)
    expect(main.text).toBe('one')
    expect(field().value).toBe('one')
    await type('one two')
    expect(screen.queryByTestId('note-elsewhere')).toBeNull()
    await pass(RESEND_MS)
    expect(main.text).toBe('one two')
    expect(field().value).toBe('one two')
    await load()
    expect(field().value).toBe('one two')
    expect(mark()).toBeNull()
    expect(storedNotes()).toEqual([])
  })

  it('a window that saved its text leaves the newer one of another window in the storage', async () => {
    await load()
    main.refusal = 'Mini is unreachable'
    await type('mine')
    const newer = JSON.stringify({ text: 'mine, from the other window', known: ['saved'] })
    localStorage.setItem(storedNotes()[0]!, newer)
    main.refusal = null
    await pass(RESEND_MS)
    expect(main.text).toBe('mine')
    expect(mark()).toBeNull()
    expect(storedText()).toBe('mine, from the other window')
  })

  it('what is typed while the text is saved on a Machine whose worfy started again stays on screen and is saved too', async () => {
    main.revision = 50
    await load()
    main.refusal = 'Mini is unreachable'
    await type('one')
    main.revision = 1
    main.refusal = null
    await pass(RESEND_MS - 100)
    main.held = []
    await pass(100)
    main.release()
    main.held = []
    await pass(0)
    expect(main.calls.at(-1)).toBe('layout.apply')
    await type('one two')
    main.release()
    await pass(0)
    expect(main.text).toBe('one')
    expect(field().value).toBe('one two')
    expect(storedText()).toBe('one two')
    await pass(RESEND_MS)
    expect(main.text).toBe('one two')
  })

  it('a change of someone else between the read and the write of a repeat stays, and Keep both saves the two', async () => {
    await load()
    main.refusal = 'Mini is unreachable'
    await type('mine')
    main.refusal = null
    main.beforeWrite = () => main.other('theirs')
    await pass(RESEND_MS)
    expect(main.calls.at(-1)).toBe('layout.apply')
    expect(main.written).toEqual([])
    expect(field().value).toBe('mine')
    expect(mark()?.textContent).toBe('Not saved')
    await pass(RESEND_MS)
    expect(main.text).toBe('theirs')
    expect(screen.getByTestId('note-elsewhere')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Keep both' }))
    await pass(0)
    expect(main.text).toBe('theirs\n\nmine')
    expect(mark()).toBeNull()
  })

  it('a change of someone else this window has not heard of yet stays when the text is typed and sent as always', async () => {
    await load()
    // Online again after a short drop: the events of the drop are still on their way.
    main.other('theirs')
    await type('mine')
    expect(main.written).toEqual([])
    expect(field().value).toBe('mine')
    expect(screen.getByTestId('note-elsewhere')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Keep both' }))
    await pass(0)
    expect(main.text).toBe('theirs\n\nmine')
  })

  it('a change of someone else shown while typing goes on is not typed over', async () => {
    await load()
    fireEvent.change(field(), { target: { value: 'mine' } })
    main.other('theirs')
    act(() => main.tell())
    await pass(SEND_MS)
    expect(main.text).toBe('theirs')
    expect(field().value).toBe('mine')
    expect(screen.getByTestId('note-elsewhere')).toBeTruthy()
  })

  it('a Machine with an older worfy, which does not compare, takes the text as before', async () => {
    main.old = true
    await load()
    main.other('theirs')
    await type('typed')
    expect(main.text).toBe('typed')
    main.refusal = 'Mini is unreachable'
    await type('typed again')
    main.refusal = null
    main.beforeWrite = () => main.other('theirs')
    await pass(RESEND_MS)
    expect(main.text).toBe('typed again')
    expect(mark()).toBeNull()
  })

  it('what is typed while the text is sent again goes over it at once: the text is of this window', async () => {
    await load()
    main.refusal = 'Mini is unreachable'
    await type('one')
    await type('one two')
    main.refusal = null
    await pass(RESEND_MS - 2 * SEND_MS - 100)
    main.held = []
    await pass(100 + SEND_MS)
    fireEvent.change(field(), { target: { value: 'one two three' } })
    main.release()
    await pass(0)
    expect(main.text).toBe('one two')
    await pass(SEND_MS)
    expect(main.written).toEqual(['one two', 'one two three'])
    expect(mark()).toBeNull()
  })

  it('a text put back after main cleared the note and the answer was lost is not saved yet, and is sent again', async () => {
    await load()
    main.losesAnswer = true
    main.held = []
    await type('')
    const answered = main.held
    // The repeat waits; the window still has the text from before the note was cleared.
    main.held = []
    answered[0]!()
    await pass(0)
    expect(main.text).toBe('')
    await type('saved')
    expect(mark()?.textContent).toBe('Not saved')
    expect(storedText()).toBe('saved')
    main.release()
    await pass(RESEND_MS)
    expect(main.text).toBe('saved')
    expect(mark()).toBeNull()
    await load()
    expect(field().value).toBe('saved')
    expect(storedNotes()).toEqual([])
  })

  it('nor is it saved when it was sent as well, and only the write that cleared the note was done', async () => {
    await load()
    main.held = []
    await type('')
    await type('saved')
    main.losesAnswer = true
    main.beforeWrite = () => (main.refusesNext = 'Mini is unreachable')
    const both = main.held
    main.held = []
    for (const go of both) go()
    await pass(0)
    expect(main.text).toBe('')
    expect(mark()?.textContent).toBe('Not saved')
    main.release()
    await pass(RESEND_MS)
    expect(main.text).toBe('saved')
    expect(mark()).toBeNull()
  })

  it('what is typed while a repeat finds the text saved goes over it: the write whose answer was lost was of this window', async () => {
    await load()
    main.refusal = 'Mini is unreachable'
    await type('one')
    await type('one two')
    main.refusal = null
    main.losesAnswer = true
    await pass(RESEND_MS - SEND_MS)
    expect(main.text).toBe('one two')
    expect(mark()?.textContent).toBe('Not saved')
    await pass(RESEND_MS - 100)
    main.held = []
    await pass(100)
    fireEvent.change(field(), { target: { value: 'one two three' } })
    main.release()
    await pass(0)
    expect(mark()).toBeNull()
    await pass(SEND_MS)
    expect(main.written).toEqual(['one two', 'one two three'])
    expect(mark()).toBeNull()
  })

  it('nor is it saved when main tells of an earlier write of the same text', async () => {
    await load()
    main.held = []
    await type('one')
    await type('')
    main.refusal = 'Mini did not answer in time'
    main.release()
    await pass(0)
    main.held = []
    await type('one')
    // Both writes were done after all, and main tells of them one after the other.
    for (const text of ['one', '']) {
      main.other(text)
      act(() => main.tell())
      await pass(0)
      expect(field().value).toBe('one')
      expect(mark()?.textContent).toBe('Not saved')
    }
    main.refusal = null
    main.release()
    await pass(RESEND_MS)
    expect(main.text).toBe('one')
    expect(mark()).toBeNull()
  })

  it('Keep both takes what was typed last too, before the pause that sends it', async () => {
    await load()
    main.refusal = 'Mini is unreachable'
    await type('mine')
    main.other('theirs')
    main.refusal = null
    await load()
    fireEvent.change(field(), { target: { value: 'mine, longer' } })
    fireEvent.click(screen.getByRole('button', { name: 'Keep both' }))
    await pass(SEND_MS)
    await pass(RESEND_MS)
    expect(main.text).toBe('theirs\n\nmine, longer')
    expect(field().value).toBe('theirs\n\nmine, longer')
  })

  it('typing on over a text just sent again is not over a change of someone else', async () => {
    await load()
    main.refusesWrites = 'the disk is full'
    await type('zero')
    await type('one')
    main.refusesWrites = null
    await pass(RESEND_MS - SEND_MS - 100)
    main.held = []
    await pass(100)
    fireEvent.change(field(), { target: { value: 'one two' } })
    main.release()
    await pass(0)
    expect(main.text).toBe('one')
    main.refusesNext = 'busy'
    await pass(SEND_MS)
    await pass(RESEND_MS)
    expect(main.text).toBe('one two')
    expect(mark()).toBeNull()
  })

  it('a note scrolled off the screen before main refused keeps the text too', async () => {
    await load()
    main.held = []
    await type('mine')
    cleanup()
    main.refusal = 'Mini is unreachable'
    main.release()
    await pass(0)
    main.refusal = null
    await load()
    expect(main.text).toBe('mine')
  })

  it('a window left before main answered keeps the text, and forgets it once the note has it', async () => {
    await load()
    main.held = []
    fireEvent.change(field(), { target: { value: 'typed just before' } })
    fireEvent(window, new Event('pagehide'))
    expect(storedNotes()).toHaveLength(1)
    main.held = null
    await load()
    expect(main.text).toBe('typed just before')
    expect(storedNotes()).toEqual([])
  })

  it.each([
    ['added to', 'typed just before\n\nthe agent’s line'],
    ['rewrote', 'the agent’s own text'],
    ['put back the earlier text of', 'saved'],
  ])('a text main took before the window closed is saved, also when an agent %s the note since', async (_what, now) => {
    await load()
    main.closes = true
    fireEvent.change(field(), { target: { value: 'typed just before' } })
    fireEvent(window, new Event('beforeunload'))
    await pass(0)
    expect(main.text).toBe('typed just before')
    expect(storedText()).toBe('typed just before')
    main.other(now)
    main.written.length = 0
    await load()
    await pass(RESEND_MS)
    expect(field().value).toBe(now)
    expect(mark()).toBeNull()
    expect(screen.queryByTestId('note-elsewhere')).toBeNull()
    expect(storedNotes()).toEqual([])
    expect(main.written).toEqual([])
  })

  it('a text that did not reach main is not saved by the one before it, which did', async () => {
    await load()
    await type('one')
    main.refusal = 'Mini is unreachable'
    fireEvent.change(field(), { target: { value: 'one two' } })
    fireEvent(window, new Event('beforeunload'))
    main.other('one, and theirs')
    main.refusal = null
    await load()
    await pass(RESEND_MS)
    expect(main.text).toBe('one, and theirs')
    expect(field().value).toBe('one two')
    expect(screen.getByTestId('note-elsewhere')).toBeTruthy()
    expect(storedText()).toBe('one two')
  })

  it('nor is what was typed over a text whose answer was lost', async () => {
    await load()
    main.losesAnswer = true
    main.held = []
    await type('one')
    const answered = main.held
    main.held = []
    answered[0]!()
    await pass(0)
    expect(main.text).toBe('one')
    await type('one two')
    main.refusal = 'Mini is unreachable'
    main.release()
    await pass(0)
    main.other('one, and theirs')
    main.refusal = null
    await load()
    await pass(RESEND_MS)
    expect(main.text).toBe('one, and theirs')
    expect(field().value).toBe('one two')
    expect(screen.getByTestId('note-elsewhere')).toBeTruthy()
  })

  it('nor is what is typed in the pause while main tells that it has the text before', async () => {
    await load()
    main.losesAnswer = true
    main.held = []
    await type('one')
    const answered = main.held
    main.held = []
    answered[0]!()
    await pass(0)
    expect(mark()?.textContent).toBe('Not saved')
    fireEvent.change(field(), { target: { value: 'one two' } })
    main.held = null
    main.other('one, and theirs')
    act(() => main.tell())
    await pass(SEND_MS)
    expect(main.text).toBe('one, and theirs')
    expect(field().value).toBe('one two')
    expect(screen.getByTestId('note-elsewhere')).toBeTruthy()
  })

  it('nor is what was typed after it, when worfy stops before the pause ends', async () => {
    await load()
    main.losesAnswer = true
    main.held = []
    await type('one')
    fireEvent.change(field(), { target: { value: 'one two' } })
    const answered = main.held
    main.held = []
    answered[0]!()
    await pass(0)
    expect(storedText()).toBe('one two')
    // Nothing of the window runs any more: the next one finds what the storage has now.
    const [name] = storedNotes()
    const left = localStorage.getItem(name!)!
    cleanup()
    localStorage.setItem(name!, left)
    main.held = null
    main.other('one, and theirs')
    await load()
    await pass(RESEND_MS)
    expect(field().value).toBe('one two')
    expect(screen.getByTestId('note-elsewhere')).toBeTruthy()
  })

  it('a repeat does not write a text main took over the earlier one an agent put back', async () => {
    await load()
    main.losesAnswer = true
    main.held = []
    await type('mine')
    const answered = main.held
    main.held = []
    answered[0]!()
    await pass(0)
    main.other('saved')
    main.release()
    await pass(RESEND_MS)
    expect(main.written).toEqual(['mine'])
    expect(field().value).toBe('saved')
    expect(mark()).toBeNull()
  })

  it('a text sent again and taken before the window closed is saved too', async () => {
    await load()
    main.refusesWrites = 'the disk is full'
    await type('mine')
    // Typed while the one before waits: only the repeat sends it.
    await type('mine, longer')
    main.refusesWrites = null
    main.closes = true
    await pass(RESEND_MS)
    expect(main.text).toBe('mine, longer')
    main.other('theirs')
    await load()
    expect(field().value).toBe('theirs')
    expect(mark()).toBeNull()
    expect(storedNotes()).toEqual([])
  })

  it('a text saved on a Machine whose worfy started again is not asked about when an agent changed the note before the window loads', async () => {
    main.revision = 50
    await load()
    main.refusal = 'Mini is unreachable'
    await type('one')
    main.revision = 1
    main.refusal = null
    await pass(RESEND_MS)
    expect(main.text).toBe('one')
    main.other('theirs')
    await pass(RESEND_MS)
    expect(field().value).toBe('one')
    await load()
    expect(field().value).toBe('theirs')
    expect(mark()).toBeNull()
  })

  it('a note deleted meanwhile offers its unsaved text to copy', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    await load()
    main.refusal = 'Mini is unreachable'
    await type('mine')
    main.gone = true
    main.revision += 1
    main.refusal = null
    const window = await load()
    expect(window.toasts()).toMatchObject([{ text: 'A note was deleted before its last text was saved', actions: [{ label: 'Copy text' }] }])
    window.pressToastAction(window.toasts()[0]!.id, 0)
    expect(writeText).toHaveBeenCalledWith('mine')
    expect(storedNotes()).toEqual([])
    Reflect.deleteProperty(navigator, 'clipboard')
  })

  it('says when the storage does not take the text', async () => {
    const window = await load()
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full')
    })
    main.refusal = 'Mini is unreachable'
    await type('mine')
    expect(field().value).toBe('mine')
    const told = () => window.toasts().map((toast) => toast.text)
    const FULL = 'The unsaved text of a note could not be stored: it stays in this window until it closes'
    expect(told()).toEqual([FULL])
    // Closed, it does not come back while the text is not saved.
    window.dismissToast(window.toasts()[0]!.id)
    main.refusal = null
    main.refusesWrites = 'the disk is full'
    await pass(3 * RESEND_MS)
    await type('mine, longer')
    expect(told()).toEqual([])
    // The next unsaved text says it again.
    main.refusesWrites = null
    await pass(RESEND_MS)
    expect(mark()).toBeNull()
    main.refusesWrites = 'the disk is full'
    await type('another')
    expect(setItem).toHaveBeenCalled()
    expect(told()).toEqual([FULL])
  })
})

describe('a note of this Machine', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'))

  it('keeps the text main refused for any reason, with the reason', async () => {
    await load()
    main.refusesWrites = 'the disk is full'
    await type('mine')
    expect(field().value).toBe('mine')
    expect(why()).toBe('the disk is full')
    main.refusesWrites = null
    await pass(RESEND_MS)
    expect(main.text).toBe('mine')
    expect(mark()).toBeNull()
  })

  it('is saved as before: one write, nothing read or stored, also when the window goes', async () => {
    await load()
    main.calls.length = 0
    await type('typed')
    expect(main.calls).toEqual(['layout.apply'])
    // No id of the write beside the text: only the window of a Linked machine sends one.
    expect(main.sent).toStrictEqual({ text: 'typed' })
    expect(mark()).toBeNull()
    fireEvent.change(field(), { target: { value: 'typed just before' } })
    fireEvent(window, new Event('pagehide'))
    expect(storedNotes()).toEqual([])
    await pass(0)
    expect(main.text).toBe('typed just before')
  })

  it('a window that goes while someone else changes the note keeps what was typed for the next time', async () => {
    await load()
    fireEvent.change(field(), { target: { value: 'mine' } })
    main.other('theirs')
    act(() => main.tell())
    fireEvent(window, new Event('pagehide'))
    expect(storedText()).toBe('mine')
    await load()
    expect(main.text).toBe('theirs')
    expect(field().value).toBe('mine')
    expect(screen.getByTestId('note-elsewhere')).toBeTruthy()
  })

  it('the same text sent twice: the answer to the first does not make the text between them of someone else', async () => {
    await load()
    main.held = []
    await type('one')
    await type('two')
    fireEvent.change(field(), { target: { value: 'one' } })
    // The page asks to stay, and the window goes on.
    fireEvent(window, new Event('beforeunload'))
    const answers = main.held
    main.held = null
    answers[0]!()
    await pass(0)
    answers[1]!()
    await pass(0)
    // The repeat then finds 'two' in main.
    main.refusesNext = 'busy'
    answers[2]!()
    await pass(0)
    expect(main.written).toEqual(['one', 'two', 'one'])
    expect(main.text).toBe('one')
    expect(mark()).toBeNull()
  })

  it('a refused text that waited for an answer is kept with the rest', async () => {
    await load()
    main.held = []
    await type('one')
    await type('two')
    await type('three')
    main.refusesWrites = 'the disk is full'
    main.release()
    await pass(0)
    expect(main.written).toEqual([])
    expect(storedText()).toBe('three')
    main.refusesWrites = null
    await pass(RESEND_MS)
    expect(main.written).toEqual(['three'])
    expect(mark()).toBeNull()
  })

  /** Two texts are on their way as someone else writes the note; the first is refused. Returns what lets the second be answered. */
  async function secondOnItsWay() {
    await load()
    main.held = []
    await type('mine')
    await type('mine, longer')
    const answers = main.held
    main.held = null
    main.other('theirs')
    act(() => main.tell())
    answers[0]!()
    await pass(0)
    expect(screen.getByTestId('note-elsewhere')).toBeTruthy()
    return answers[1]!
  }

  it('Keep both holds when an earlier write is refused after it', async () => {
    const answer = await secondOnItsWay()
    fireEvent.click(screen.getByRole('button', { name: 'Keep both' }))
    await pass(0)
    expect(main.text).toBe('theirs\n\nmine, longer')
    answer()
    await pass(0)
    await pass(2 * RESEND_MS)
    expect(main.text).toBe('theirs\n\nmine, longer')
    expect(field().value).toBe('theirs\n\nmine, longer')
    expect(mark()).toBeNull()
  })

  it('Keep both shows the two at once, with the caret where it was, and typing goes on in them', async () => {
    const answer = await secondOnItsWay()
    field().setSelectionRange(1, 4)
    fireEvent.click(screen.getByRole('button', { name: 'Keep both' }))
    const both = 'theirs\n\nmine, longer'
    expect(field().value).toBe(both)
    expect(both.slice(field().selectionStart, field().selectionEnd)).toBe('ine')
    fireEvent.change(field(), { target: { value: `${field().value}, and on` } })
    answer()
    await pass(SEND_MS)
    await pass(2 * RESEND_MS)
    expect(main.text).toBe(`${both}, and on`)
    expect(field().value).toBe(`${both}, and on`)
    expect(mark()).toBeNull()
  })

  it('does not take the texts of a Linked machine for its own', async () => {
    window.history.replaceState(null, '', `/?machine=${M}&project=${PROJECT}`)
    await load()
    main.refusal = 'Mini is unreachable'
    await type('for Mini')
    window.history.replaceState(null, '', '/')
    main.refusal = null
    await load()
    await pass(RESEND_MS)
    expect(field().value).toBe('saved')
    expect(main.written).toEqual([])
    expect(storedNotes()).toHaveLength(1)
  })
})
