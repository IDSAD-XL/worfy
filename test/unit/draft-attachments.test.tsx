// The files and images attached to a message not sent yet (worfy-polish ticket 368; src/renderer/session/drafts.ts,
// draft-attachments.ts): they stay in the field over a change of Session and of Project and over a reload, and go with
// the message once. The window's storage has no bytes: main keeps those of an image, and hears which images the drafts
// have. What is gone from the disk is shown with its reason, and Send says so. main is a fake here; the real one:
// test/contract/agent-draft-images.test.ts and agent-attachments.test.ts. The field of a Session Node on the Canvas:
// session-node-drop.test.tsx.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Attachment, AttachmentSource, AttachResult } from '../../src/shared/agent/attachments'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { Layout, LayoutNode } from '../../src/shared/layout/types'
import type { MessageInputHandle, OutgoingMessage } from '../../src/renderer/session/MessageInput'

// Compiles the field while the file loads; each test evaluates a fresh copy (vi.resetModules).
await import('../../src/renderer/session/MessageInput')

const ONE = 'chat:p1/n1'
const TWO = 'chat:p1/n2'
const OTHER_PROJECT = 'chat:p2/n1'
const STORED = 'worfy.draftAttachments:'

/** main's disk: the copies of images by their hash, and the files by their path. */
let copies: Map<string, string>
let disk: Set<string>
/** What reached main, in order. */
let calls: { channel: string; input: Record<string, unknown> }[]
/** Set: `agent.attach` fails as a whole, as it does while the link is down. */
let attachFails: string | null
const refOf = (data: string) => [...atob(data)].map((byte) => byte.charCodeAt(0).toString(16).padStart(2, '0')).join('').padEnd(64, '0').slice(0, 64)

function attachInMain(sources: AttachmentSource[], holder: unknown): AttachResult[] {
  return sources.map((source): AttachResult => {
    if (source.kind === 'kept') {
      const data = copies.get(source.ref)
      return data === undefined ? { ok: false, name: source.name, error: `${source.name} is no longer kept: attach it again` } : { ok: true, attachment: { kind: 'image', name: source.name, mediaType: source.mediaType, size: atob(data).length, data } }
    }
    if (source.kind === 'attached') return disk.has(source.path) ? { ok: true, attachment: { kind: 'file', name: source.name, path: source.path, size: 5, copied: source.copied } } : { ok: false, name: source.name, error: `${source.name} cannot be sent: ${source.path} was not found` }
    if (source.kind === 'path') throw new Error('not in this test')
    if (!source.name.endsWith('.png')) {
      disk.add(`/data/attachments/${source.name}`)
      return { ok: true, attachment: { kind: 'file', name: source.name, path: `/data/attachments/${source.name}`, size: 5, copied: true } }
    }
    const attachment: Attachment = { kind: 'image', name: source.name, mediaType: 'image/png', size: atob(source.data).length, data: source.data }
    if (holder === undefined) return { ok: true, attachment }
    copies.set(refOf(source.data), source.data)
    return { ok: true, attachment, ref: refOf(source.data) }
  })
}

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  copies = new Map()
  disk = new Set()
  calls = []
  attachFails = null
  const answers: Record<string, unknown> = {
    'agent.commands': { commands: [] },
    'agent.controls': { settings: { model: null, effort: null, permissionMode: 'bypassPermissions' }, queue: { items: [], paused: false } },
    'agent.models': { models: [] },
    'agent.draftImages': {},
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: Record<string, unknown>) => {
      calls.push({ channel, input })
      if (channel === 'agent.attach') return Promise.resolve(attachFails === null ? { ok: true, value: { results: attachInMain(input['sources'] as AttachmentSource[], input['holder']) } } : { ok: false, error: attachFails })
      return Promise.resolve(channel in answers ? { ok: true, value: answers[channel] } : { ok: false, error: `no ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(async () => {
  cleanup()
  // The module of this test writes what it still holds now: its timer must not write into the next test's storage.
  ;(await import('../../src/renderer/session/drafts')).flushDrafts()
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const handle = createRef<MessageInputHandle>()
type Send = (message: OutgoingMessage) => Promise<string | null>
const sentAll: OutgoingMessage[] = []
const accepts: Send = (message) => {
  sentAll.push(message)
  return Promise.resolve(null)
}
beforeEach(() => void (sentAll.length = 0))

/** The field of the draft `draft` (null: a field with none); `sessionId` null: no Session runs there. */
async function mount(draft: string | null = ONE, { sessionId = 's', onSend = accepts }: { sessionId?: string | null; onSend?: Send } = {}) {
  const { MessageInput } = await import('../../src/renderer/session/MessageInput')
  const view = render(<MessageInput ref={handle} {...(draft === null ? {} : { draft })} sessionId={sessionId} busy={false} history={[]} recipient="Session" onSend={onSend} onInterrupt={() => undefined} />)
  await act(async () => void (await new Promise((done) => setTimeout(done, 0))))
  return view
}
/** The field goes, as it does when another Session, Project or view is shown. */
const leave = () => cleanup()
/** The window loads again, or worfy starts again: only the storage and main's disk stay. */
function reload() {
  cleanup()
  window.dispatchEvent(new Event('pagehide'))
  vi.resetModules()
}
const drafts = () => import('../../src/renderer/session/drafts')

const png = (name: string, fill: number) => new File([new Uint8Array([fill, 80, 78, 71])], name, { type: 'image/png' })
const text = (name: string) => new File(['notes'], name, { type: 'text/plain' })
const chips = () => screen.queryAllByTestId('attachment-chip')
const names = () => chips().map((chip) => /^[a-z0-9]+\.[a-z]+?(?=\d+ B)/u.exec(chip.textContent ?? '')?.[0])
async function attach(...files: File[]) {
  const before = chips().length
  await act(async () => handle.current?.drop(files))
  await vi.waitFor(() => expect(chips()).toHaveLength(before + files.length))
}
const field = () => screen.getByRole('textbox') as HTMLTextAreaElement
const type = (value: string) => act(async () => void fireEvent.change(field(), { target: { value } }))
const send = () => act(async () => void fireEvent.keyDown(field(), { key: 'Enter' }))
const line = () => screen.queryByTestId('input-error')?.textContent ?? null
const stored = () => Object.fromEntries(Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!).filter((name) => name.startsWith(STORED)).map((name) => [name.slice(STORED.length), localStorage.getItem(name)!]))
/** The images main was last told the drafts have; undefined while it was told nothing. */
const told = () => calls.filter((each) => each.channel === 'agent.draftImages').at(-1)?.input['refs']
const dataOf = (fill: number) => btoa(String.fromCharCode(fill, 80, 78, 71))
const both = [
  { kind: 'image', name: 'shot.png', mediaType: 'image/png', size: 4, data: dataOf(1) },
  { kind: 'file', name: 'notes.txt', path: '/data/attachments/notes.txt', size: 5, copied: true },
]

describe('what is attached to a message not sent yet', () => {
  it('is there again after another Session and another Project; each has its own', async () => {
    await mount(ONE)
    await attach(png('shot.png', 1), text('notes.txt'))
    leave()
    await mount(TWO)
    expect(chips()).toEqual([])
    await attach(png('second.png', 2))
    leave()
    await mount(OTHER_PROJECT)
    expect(chips()).toEqual([])
    leave()
    await mount(ONE)
    expect(names()).toEqual(['shot.png', 'notes.txt'])
    leave()
    await mount(TWO)
    expect(names()).toEqual(['second.png'])
  })

  it('is there after a reload, and goes with the message once, with the bytes main kept', async () => {
    await mount()
    await attach(png('shot.png', 1), text('notes.txt'))
    await type('look')
    reload()
    await mount()
    expect(names()).toEqual(['shot.png', 'notes.txt'])
    expect(line()).toBeNull()
    await send()
    expect(sentAll).toEqual([{ text: 'look', attachments: both }])
    expect(chips()).toEqual([])
    reload()
    expect(stored()).toEqual({})
    await mount()
    expect(chips()).toEqual([])
    await send()
    expect(sentAll).toHaveLength(1)
  })

  it('leaves no bytes of an image in the storage of the window', async () => {
    const bytes = new Uint8Array(3000).map((_, index) => index % 251)
    await mount()
    await attach(new File([bytes], 'big.png', { type: 'image/png' }))
    ;(await drafts()).flushDrafts()
    expect(JSON.parse(stored()[ONE]!)).toEqual([{ kind: 'image', name: 'big.png', mediaType: 'image/png', size: 3000, ref: expect.stringMatching(/^[0-9a-f]{64}$/) }])
    const all = Array.from({ length: localStorage.length }, (_, index) => localStorage.getItem(localStorage.key(index)!)!).join('')
    expect(all).not.toContain(btoa(String.fromCharCode(...bytes.slice(0, 30))))
    expect(all.length).toBeLessThan(1000)
  })

  it('a chip removed is gone after a reload too', async () => {
    await mount()
    await attach(png('shot.png', 1), text('notes.txt'))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove shot.png' })))
    reload()
    await mount()
    expect(names()).toEqual(['notes.txt'])
  })

  it('two copies of one field show the same ones, and a send from either empties both', async () => {
    const { MessageInput } = await import('../../src/renderer/session/MessageInput')
    render(<MessageInput draft={ONE} sessionId="s" busy={false} history={[]} recipient="Session" onSend={accepts} onInterrupt={() => undefined} />)
    const [other] = screen.getAllByRole('textbox')
    await mount()
    await act(async () => handle.current?.drop([text('notes.txt')]))
    await vi.waitFor(() => expect(chips()).toHaveLength(2))
    await act(async () => void fireEvent.keyDown(other!, { key: 'Enter' }))
    expect(sentAll).toEqual([{ text: '', attachments: [both[1]] }])
    expect(chips()).toEqual([])
  })

  it('a field with no draft keeps its attachments to itself, writes nothing and asks main for no copy', async () => {
    await mount(null)
    await attach(png('shot.png', 1))
    expect(calls.find((each) => each.channel === 'agent.attach')!.input).not.toHaveProperty('holder')
    ;(await drafts()).flushDrafts()
    expect(localStorage).toHaveLength(0)
    await send()
    expect(sentAll).toEqual([{ text: '', attachments: [both[0]] }])
    expect(chips()).toEqual([])
    await attach(png('shot.png', 1))
    leave()
    // The key of the first field of the window with none of its own: its bytes are not kept past it.
    expect((await drafts()).readAttachments('own:0')).toEqual([])
    await mount(null)
    expect(chips()).toEqual([])
  })

  it('a send that failed after the field went away: they are back in it, with the text', async () => {
    let answer: (failure: string) => void = () => undefined
    await mount(ONE, { onSend: () => new Promise((done) => (answer = done)) })
    await attach(png('shot.png', 1), text('notes.txt'))
    await type('look')
    await send()
    leave()
    await mount(ONE)
    expect(chips()).toEqual([])
    await act(async () => answer('The Session is not running'))
    expect(names()).toEqual(['shot.png', 'notes.txt'])
    expect(field().value).toBe('look')
  })

  it('a file attached while a message is on its way, and then a refusal: both are in the field, the returned ones first', async () => {
    let answer: (failure: string) => void = () => undefined
    await mount(ONE, { onSend: () => new Promise((done) => (answer = done)) })
    await attach(png('shot.png', 1), text('notes.txt'))
    await send()
    await attach(text('later.txt'))
    await act(async () => answer('The Session is not running'))
    expect(names()).toEqual(['shot.png', 'notes.txt', 'later.txt'])
  })

  it('a message on its way counts against the 20 of a field made again meanwhile', async () => {
    let answer: (failure: string | null) => void = () => undefined
    await mount(ONE, { onSend: () => new Promise((done) => (answer = done)) })
    await attach(...Array.from({ length: 15 }, (_, index) => text(`a${index}.txt`)))
    await send()
    leave()
    await mount(ONE)
    await act(async () => handle.current?.drop(Array.from({ length: 10 }, (_, index) => text(`b${index}.txt`))))
    await vi.waitFor(() => expect(chips()).toHaveLength(5))
    expect(line()).toContain('A message takes up to 20 attachments')
    await act(async () => answer(null))
  })

  it('files alone whose send lost its answer: the field made again after a reload says they may have been sent, until the last is removed', async () => {
    const MAY = 'May have been sent: check the transcript before sending again'
    await mount(ONE, { onSend: () => Promise.resolve('agent.send: Mini is unreachable') })
    await attach(png('shot.png', 1), text('notes.txt'))
    await send()
    expect(line()).toBe(MAY)
    reload()
    await mount()
    expect(line()).toBe(MAY)
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove shot.png' })))
    expect(line()).toBe(MAY)
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove notes.txt' })))
    expect(line()).toBeNull()
  })

  // worfy-polish ticket 377.
  it('files whose send lost its answer join a text typed meanwhile, marked: also after a reload, until the last is removed', async () => {
    const MAY = 'May have been sent: check the transcript before sending again'
    let answer: (failure: string) => void = () => undefined
    await mount(ONE, { onSend: () => new Promise((done) => (answer = done)) })
    await attach(png('shot.png', 1), text('notes.txt'))
    await type('look')
    await send()
    await type('the next one')
    await act(async () => answer('agent.send: Mini is unreachable'))
    expect(field().value).toBe('the next one')
    expect(names()).toEqual(['shot.png', 'notes.txt'])
    expect(line()).toBe(`Previous message: ${MAY}`)
    reload()
    await mount()
    expect(line()).toBe(MAY)
    await type('another text')
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove shot.png' })))
    expect(line()).toBe(MAY)
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove notes.txt' })))
    expect(line()).toBeNull()
  })

  it('files of two messages that may have been sent are both marked: the line stays until the last of either is removed', async () => {
    const answers: ((failure: string) => void)[] = []
    for (const name of ['one.txt', 'two.txt']) {
      await mount(ONE, { onSend: () => new Promise((done) => answers.push(done)) })
      await attach(text(name))
      await send()
      leave()
    }
    await mount(ONE)
    for (const answer of answers) await act(async () => answer('agent.send: Mini is unreachable'))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove two.txt' })))
    expect(line()).toBe('May have been sent: check the transcript before sending again')
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove one.txt' })))
    expect(line()).toBeNull()
  })

  it('files of two refused messages come back in the order they were sent', async () => {
    const refusals: (() => void)[] = []
    const onSend: Send = () => new Promise((done) => refusals.push(() => done('The Session is not running')))
    for (const name of ['one.txt', 'two.txt']) {
      await mount(ONE, { onSend })
      await attach(text(name))
      await send()
      leave()
    }
    await mount(ONE)
    await attach(text('three.txt'))
    for (const refuse of refusals) await act(async () => refuse())
    expect(names()).toEqual(['one.txt', 'two.txt', 'three.txt'])
  })

  it('files of a message refused while a command was typed do not go with it: they wait beside the field, count against the 20, and come back by the button', async () => {
    let answer: ((failure: string) => void) | null = null
    await mount(ONE, { onSend: (message) => (answer === null ? new Promise((done) => (answer = done)) : accepts(message)) })
    await attach(png('shot.png', 1), text('notes.txt'))
    await send()
    await type('/compact')
    await act(async () => answer?.('The Session is not running'))
    expect(names()).toEqual([])
    expect(screen.getByTestId('apart-message-files').textContent).toBe('shot.png, notes.txt')
    // Main keeps the image for the message that waits.
    ;(await drafts()).flushDrafts()
    expect(told()).toHaveLength(1)
    await send()
    expect(sentAll.map(({ text, attachments }) => ({ text, attachments }))).toEqual([{ text: '/compact', attachments: [] }])
    await act(async () => handle.current?.drop(Array.from({ length: 20 }, (_, index) => text(`b${index}.txt`))))
    await vi.waitFor(() => expect(chips()).toHaveLength(18))
    await act(async () => void fireEvent.click(screen.getByTestId('apart-message-back')))
    expect(names().slice(0, 3)).toEqual(['shot.png', 'notes.txt', 'b0.txt'])
    expect(chips()).toHaveLength(20)
    expect(screen.queryByTestId('apart-message')).toBeNull()
  })

  it.each([
    ['not JSON', '{not json', []],
    ['no list', '{"kind":"file"}', []],
    ['one item of a wrong shape', JSON.stringify([{ kind: 'file', name: 'x' }, both[1]]), ['notes.txt']],
    ['a hash that is none', JSON.stringify([{ kind: 'image', name: 'a.png', mediaType: 'image/png', size: 1, ref: '../../x' }]), []],
  ])('a stored entry that does not read (%s) is dropped alone', async (_name, value, left) => {
    disk.add('/data/attachments/notes.txt')
    localStorage.setItem(STORED + ONE, value)
    localStorage.setItem(`worfy.draft:${ONE}`, 'text stays')
    await mount()
    expect(names()).toEqual(left)
    expect(field().value).toBe('text stays')
  })
})

describe('an attachment that is gone from the disk', () => {
  const NOT_SENT = 'Not sent: remove what is gone from the message, or attach it again'
  const IMAGE_GONE = 'shot.png is no longer kept: attach it again'
  const FILE_GONE = 'notes.txt cannot be sent: /data/attachments/notes.txt was not found'
  const gone = () => chips().map((chip) => chip.dataset['gone'])

  it('an image: its chip is marked, the reason stands under the field, Send says so and sends nothing; without it the message goes', async () => {
    await mount()
    await attach(png('shot.png', 1), text('notes.txt'))
    await type('look')
    reload()
    copies.clear()
    await mount()
    expect(gone()).toEqual(['true', undefined])
    expect(chips()[0]!.title).toBe(IMAGE_GONE)
    expect(line()).toContain(IMAGE_GONE)
    expect(line()).not.toContain(NOT_SENT)
    await send()
    expect(sentAll).toEqual([])
    expect(line()).toContain(IMAGE_GONE)
    expect(line()).toContain(NOT_SENT)
    expect(field().value).toBe('look')
    expect(names()).toEqual(['shot.png', 'notes.txt'])
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove shot.png' })))
    expect(line()).toBeNull()
    await send()
    expect(sentAll).toEqual([{ text: 'look', attachments: [both[1]] }])
  })

  it('a file: the same; there again by the time of Send, it goes', async () => {
    await mount()
    await attach(text('notes.txt'))
    await type('read it')
    leave()
    disk.clear()
    await mount()
    expect(gone()).toEqual(['true'])
    expect(line()).toBe(FILE_GONE)
    await send()
    expect(sentAll).toEqual([])
    disk.add('/data/attachments/notes.txt')
    await send()
    expect(sentAll).toEqual([{ text: 'read it', attachments: [both[1]] }])
    expect(line()).toBeNull()
  })

  it('an image main kept no copy of (an older worfy there): gone after a reload, and said so; before it, it goes', async () => {
    await mount()
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const invoke = bridge.invoke as (channel: string, input: Record<string, unknown>) => Promise<unknown>
    bridge.invoke = ((channel: string, input: Record<string, unknown>) => (channel === 'agent.attach' ? invoke(channel, { ...input, holder: undefined }) : invoke(channel, input))) as typeof bridge.invoke
    await attach(png('shot.png', 1))
    leave()
    await mount()
    expect(line()).toBeNull()
    reload()
    await mount()
    expect(gone()).toEqual(['true'])
    expect(line()).toBe(IMAGE_GONE)
    await send()
    expect(sentAll).toEqual([])
  })

  it('main did not answer about them (the link is down): an image says why, a file stays as it is, and both go once it answers', async () => {
    await mount()
    await attach(png('shot.png', 1), text('notes.txt'))
    reload()
    attachFails = 'agent.attach: Mini is unreachable'
    await mount()
    expect(gone()).toEqual(['true', undefined])
    expect(line()).toBe('agent.attach: Mini is unreachable')
    attachFails = null
    await send()
    expect(sentAll).toEqual([{ text: '', attachments: both }])
  })

  it('no Session runs there: the picture is main’s copy, and one that does not load is marked; a Session that starts gives the bytes', async () => {
    await mount()
    await attach(png('shot.png', 1), png('second.png', 2))
    reload()
    const view = await mount(ONE, { sessionId: null })
    expect(calls.filter((each) => each.channel === 'agent.attach')).toHaveLength(1)
    const pictures = () => chips().map((chip) => chip.querySelector('img')?.getAttribute('src'))
    expect(pictures()).toEqual([1, 2].map((fill) => `worfy-image://attachments/${refOf(dataOf(fill))}.png`))
    await act(async () => void fireEvent.error(chips()[0]!.querySelector('img')!))
    expect(gone()).toEqual(['true', undefined])
    expect(line()).toBe(IMAGE_GONE)
    view.unmount()
    await mount()
    expect(gone()).toEqual([undefined, undefined])
    await send()
    expect(sentAll[0]!.attachments.map((each) => (each.kind === 'image' ? each.data : null))).toEqual([dataOf(1), dataOf(2)])
  })
})

describe('a window whose storage refuses them', () => {
  const refusing = async (name: string, work: () => void | Promise<void>) => {
    const write = Storage.prototype.setItem
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key.startsWith(name)) throw new Error('quota')
      write.call(this, key, value)
    })
    try {
      await work()
    } finally {
      setItem.mockRestore()
      error.mockRestore()
    }
  }

  it('says so once, keeps them in the field, and says it again only after a write went through', async () => {
    const { toasts, dismissToast } = await import('../../src/renderer/toast/toasts')
    const shown = () => toasts.getState().toasts.map((toast) => [toast.testId, toast.kind, toast.text])
    const notice = ['draft-store-error-toast', 'error', 'The message being written could not be saved: it stays in this window until it closes']
    await mount(ONE)
    const module = await drafts()
    await refusing(STORED, async () => {
      await attach(text('notes.txt'))
      act(() => module.flushDrafts())
      expect(shown()).toEqual([notice])
      act(() => dismissToast('draft-store-error'))
      await type('more')
      act(() => module.flushDrafts())
      expect(shown()).toEqual([])
    })
    expect(names()).toEqual(['notes.txt'])
    await type('more of it')
    module.flushDrafts()
    expect(Object.keys(stored())).toEqual([ONE])
    await refusing(STORED, async () => {
      await type('and more')
      act(() => module.flushDrafts())
    })
    expect(shown()).toEqual([notice])
  })
})

describe('what main hears of the images', () => {
  const REF = refOf(dataOf(1))
  const SECOND = refOf(dataOf(2))
  const node = (id: string, archived = false): LayoutNode => ({ id, kind: 'session', x: 0, y: 0, w: 1, h: 1, hidden: false, locked: false, pinned: false, tags: [], data: {}, ...(archived ? { archived: { at: 1, rule: 'idle' as const, batch: 'b' } } : {}) })
  const layout = (...nodes: LayoutNode[]): Layout => ({ nodes, viewport: { x: 0, y: 0, zoom: 1 } })

  it('one removed from the field: the others every draft has', async () => {
    await mount(TWO)
    await attach(png('second.png', 2))
    leave()
    await mount(ONE)
    await attach(png('shot.png', 1))
    expect(told()).toBeUndefined()
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove shot.png' })))
    ;(await drafts()).flushDrafts()
    expect(told()).toEqual([SECOND])
    expect(calls.at(-1)!.input['holder']).toBe(calls.find((each) => each.channel === 'agent.attach')!.input['holder'])
  })

  it('a message on its way still has its images: they come back if it is not sent', async () => {
    await mount(ONE, { onSend: () => new Promise(() => undefined) })
    await attach(png('shot.png', 1))
    await send()
    ;(await drafts()).flushDrafts()
    expect(told()).toEqual([REF])
  })

  it.each([
    ['deleted', layout(node('n2'))],
    ['archived', layout(node('n1', true), node('n2'))],
  ])('a Node %s takes them along with its text, in the storage too; another Node keeps its own', async (_name, after) => {
    await mount(ONE)
    await attach(png('shot.png', 1), text('notes.txt'))
    leave()
    await mount(TWO)
    await attach(png('second.png', 2))
    const module = await drafts()
    module.flushDrafts()
    act(() => module.dropGoneDrafts('p1', layout(node('n1'), node('n2')), after))
    module.flushDrafts()
    expect(Object.keys(stored())).toEqual([TWO])
    expect(told()).toEqual([SECOND])
    leave()
    await mount(ONE)
    expect(chips()).toEqual([])
  })

  describe('a Node that goes while something of it is under way', () => {
    const goes = async () => {
      const module = await drafts()
      act(() => module.dropGoneDrafts('p1', layout(node('n1'), node('n2')), layout(node('n2'))))
      leave()
      module.flushDrafts()
      calls = []
      return module
    }
    /** Holds main's answers to `agent.attach` until `release`. */
    const heldAttach = () => {
      const bridge = (globalThis as { worfy?: WorfyBridge }).worfy as unknown as { invoke: (channel: string, input: unknown) => Promise<unknown> }
      const invoke = bridge.invoke
      let release: () => void = () => undefined
      const until = new Promise<void>((done) => (release = done))
      bridge.invoke = async (channel, input) => {
        const answered = await invoke(channel, input)
        if (channel === 'agent.attach') await until
        return answered
      }
      return async () => {
        await act(async () => {
          release()
          await new Promise((done) => setTimeout(done, 0))
        })
      }
    }

    it('an image main still attaches: no draft of the gone Node has it, and main hears that it is not needed', async () => {
      const release = heldAttach()
      await mount(ONE)
      await act(async () => handle.current?.drop([png('shot.png', 1)]))
      await vi.waitFor(() => expect(calls.some((each) => each.channel === 'agent.attach')).toBe(true))
      const module = await goes()
      await release()
      expect(module.readAttachments(ONE)).toEqual([])
      expect(told()).toBeUndefined()
      await vi.waitFor(() => expect(told()).toEqual([]))
      expect(stored()).toEqual({})
    })

    it('one that stays has it, with another Node gone', async () => {
      const release = heldAttach()
      await mount(TWO)
      await act(async () => handle.current?.drop([png('shot.png', 1)]))
      await vi.waitFor(() => expect(calls.some((each) => each.channel === 'agent.attach')).toBe(true))
      ;(await drafts()).keepDraft(ONE, 'typed there')
      const module = await goes()
      await release()
      expect(module.readDraft(ONE)).toBe('')
      expect(module.readAttachments(TWO).map((chip) => chip.attachment.name)).toEqual(['shot.png'])
    })

    it.each([
      ['refused', 'The Session is not running'],
      ['taken', null],
    ])('a message %s after that: nothing of it comes back to the gone Node, and main hears that its image is not needed', async (_name, outcome) => {
      let answer: (failure: string | null) => void = () => undefined
      await mount(ONE, { onSend: () => new Promise((done) => (answer = done)) })
      await attach(png('shot.png', 1))
      await type('look')
      await send()
      const module = await goes()
      await act(async () => answer(outcome))
      expect(module.readAttachments(ONE)).toEqual([])
      expect(module.readDraft(ONE)).toBe('')
      await vi.waitFor(() => expect(told()).toEqual([]))
      expect(Object.keys(localStorage)).toEqual(['worfy.draftHolder'])
    })
  })

  it('a storage that cannot be read whole: main is told nothing, so it deletes nothing', async () => {
    await mount(ONE)
    await attach(png('shot.png', 1), png('second.png', 2))
    const module = await drafts()
    module.flushDrafts()
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove shot.png' })))
    const key = vi.spyOn(Storage.prototype, 'key').mockImplementation(() => {
      throw new Error('unreadable')
    })
    module.flushDrafts()
    key.mockRestore()
    expect(told()).toBeUndefined()
  })

  it('the window that loads tells the ones it has: what a crash left is deleted; a window that never had one tells nothing', async () => {
    await mount()
    expect(localStorage.getItem('worfy.draftHolder')).toBeNull()
    await attach(png('shot.png', 1))
    reload()
    calls = []
    await mount()
    await vi.waitFor(() => expect(told()).toEqual([REF]))
    reload()
    localStorage.clear()
    calls = []
    await mount()
    ;(await drafts()).flushDrafts()
    expect(told()).toBeUndefined()
  })

  it('the draft another window of the same storage wrote counts too', async () => {
    await mount(ONE)
    await attach(png('shot.png', 1))
    localStorage.setItem(STORED + TWO, JSON.stringify([{ kind: 'image', name: 'second.png', mediaType: 'image/png', size: 4, ref: SECOND }]))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove shot.png' })))
    ;(await drafts()).flushDrafts()
    expect(told()).toEqual([SECOND])
  })
})
