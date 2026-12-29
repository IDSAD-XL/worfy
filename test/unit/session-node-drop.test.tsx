// A file or an image dropped on a Session Node (src/renderer/canvas/nodes/SessionNode.tsx): the
// Node of a Session worfy runs takes it the way the input field of the Session view does —
// `agent.attach` checks it, it shows as a chip above the Node's input field, and the next message
// carries it. A read-only Node takes nothing.
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CanvasNodeProps } from '../../src/renderer/canvas/nodes/index'
import { FILE_COPY_LIMIT_BYTES, fileTooLarge, imageTooLarge, tooManyAttachments, type Attachment, type AttachmentSource } from '../../src/shared/agent/attachments'
import type { QueuedMessage } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'
import { ms } from '../time-scale'
import { installHeaderLayout, menuItems } from './session-header-layout'

// Imported once while the file is collected, as its static imports are: the first import
// transforms the Node and every renderer module it reaches, which took more than the 5 s of a test
// on a loaded Mac when the first test did it. Each test still evaluates a fresh copy after
// vi.resetModules(), from the transforms this import left behind.
await import('../../src/renderer/canvas/nodes/SessionNode')

const ROOT = '/Users/test/projects/demo'
const PROJECT = { id: 'demo-0000000a', name: 'demo', path: ROOT, branch: 'main' }
const NODE = 'session-node-1'
const SAVED = 'dddddddd-0000-4000-8000-000000000004'

const view = (sessionId: string, version = 1): SessionNodeView => ({
  projectId: PROJECT.id,
  nodeId: NODE,
  vendor: 'claude',
  sessionId,
  sdkSessionId: null,
  state: 'idle',
  error: null,
  cwd: ROOT,
  model: null,
  version,
})

/** Every call that reached the preload, in order. */
let calls: { channel: string; input: unknown }[]
/** main's views of the Node's Session when the window asks: none means the Session is not running. */
let views: SessionNodeView[]
/** What `agent.send` answers; a test may hold it back. */
let sendAnswer: () => Promise<unknown>
/** What `sessions.start` (Resume) answers; a test may hold it back. */
let startAnswer: () => Promise<unknown>
/** What `sessions.close` answers; a test may hold it back. */
let closeAnswer: () => Promise<unknown>
/** The queue of the Session, as `agent.controls` answers it; null: it does not answer. */
let queued: QueuedMessage[] | null

/** What of the attachments of a draft is not on the disk any more, by name. */
const gone = new Set<string>()

/** main's answer to `agent.attach`: an image block for an image, a copy for any other file. */
function attachInMain(sources: AttachmentSource[]) {
  return {
    results: sources.map((source) => {
      const name = source.kind === 'path' ? source.path : source.name
      if (gone.has(name)) return { ok: false, name, error: `${name} is gone` } as unknown as { ok: true; attachment: Attachment }
      const attachment: Attachment = name.endsWith('.png')
        ? { kind: 'image', name, mediaType: 'image/png', size: 4, data: 'AAAA' }
        : { kind: 'file', name, path: `/data/attachments/${name}`, size: 5, copied: true }
      return { ok: true, attachment }
    }),
  }
}

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  gone.clear()
  calls = []
  views = [view('live-1')]
  sendAnswer = () => Promise.resolve({ ok: true, value: undefined })
  startAnswer = () => Promise.resolve({ ok: true, value: view('started-1', 2) })
  closeAnswer = () => Promise.resolve({ ok: false, error: 'no sessions.close' })
  queued = []
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      calls.push({ channel, input })
      if (channel === 'agent.send') return sendAnswer()
      if (channel === 'sessions.start') return startAnswer()
      if (channel === 'sessions.close') return closeAnswer()
      if (channel === 'agent.controls' && queued !== null) return Promise.resolve({ ok: true, value: { queue: { items: queued, paused: false }, settings: { model: null, effort: null, permissionMode: 'default' } } })
      const value: unknown =
        channel === 'projects.list'
          ? { projects: [PROJECT], activeId: PROJECT.id, revision: 1 }
          : channel === 'claudeHome.sessions'
            ? { live: [], history: [] }
            : channel === 'claudeHome.live'
              ? { live: [] }
              : channel === 'sessions.views'
                ? { views }
                : channel === 'agent.attach'
                  ? attachInMain((input as { sources: AttachmentSource[] }).sources)
                  : undefined
      return Promise.resolve(value === undefined ? { ok: false, error: `no ${channel}` } : { ok: true, value })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(async () => {
  // The draft of this test is written now: its timer must not write into the next test's storage.
  ;(await import('../../src/renderer/session/drafts')).flushDrafts()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  vi.doUnmock('../../src/renderer/ipc')
  vi.restoreAllMocks()
})

const called = (channel: string) => calls.filter((each) => each.channel === channel).map((each) => each.input)

/**
 * Renders a Session Node with `data` inside a parent that records the drops reaching it, and
 * answers the Node once its status chip says `status` (the Node is drawn again once the Project
 * is known).
 */
async function mount(data: Record<string, unknown>, status: string | null, onParentDrop = vi.fn()): Promise<HTMLElement> {
  const { default: SessionNode } = await import('../../src/renderer/canvas/nodes/SessionNode')
  const props = { id: NODE, data: { node: { id: NODE, kind: 'session', data } }, selected: false } as unknown as CanvasNodeProps
  render(
    <ReactFlowProvider>
      <div data-testid="canvas" onDrop={onParentDrop}>
        <SessionNode {...props} />
      </div>
    </ReactFlowProvider>,
  )
  await vi.waitFor(() => expect(screen.getByTestId('session-node').getAttribute('data-status')).toBe(status))
  return screen.getByTestId('session-node')
}

/** A live Node whose Session runs, once the Node shows it running. */
async function mountRunning(onParentDrop = vi.fn()) {
  return mount({ origin: 'worfy' }, 'idle', onParentDrop)
}

const png = (name = 'shot.png') => new File([new Uint8Array([137, 80, 78, 71])], name, { type: 'image/png' })
const text = (name = 'notes.txt', body = 'hello') => new File([body], name, { type: 'text/plain' })
const sized = (file: File, size: number) => {
  Object.defineProperty(file, 'size', { value: size })
  return file
}

/** Drops `files` on `target`, as the OS drag from Finder does; answers whether the default was prevented. */
async function drop(target: HTMLElement, files: File[]): Promise<boolean> {
  let prevented = false
  await act(async () => {
    prevented = !fireEvent.drop(target, { dataTransfer: { types: ['Files'], files, dropEffect: 'none' } })
  })
  return prevented
}

const chips = () => screen.queryAllByTestId('attachment-chip')

/** A `dragleave` of `node` toward `to`: jsdom has no DragEvent, so the target is set by hand. */
function leave(node: HTMLElement, dataTransfer: object, to: Element) {
  const event = createEvent.dragLeave(node, { dataTransfer })
  Object.defineProperty(event, 'relatedTarget', { value: to })
  act(() => {
    fireEvent(node, event)
  })
}

describe('a file dropped on the Node of a Session worfy runs', () => {
  it('an image and a text file become two chips, and Send carries them with the text', async () => {
    const node = await mountRunning()
    await drop(node, [png(), text()])
    await vi.waitFor(() => expect(chips()).toHaveLength(2))
    expect(chips().map((chip) => chip.getAttribute('data-kind'))).toEqual(['image', 'file'])
    expect(called('agent.attach')).toEqual([
      {
        sessionId: 'live-1',
        sources: [
          { kind: 'dropped', name: 'shot.png', data: btoa(String.fromCharCode(137, 80, 78, 71)) },
          { kind: 'dropped', name: 'notes.txt', data: btoa('hello') },
        ],
        holder: localStorage.getItem('worfy.draftHolder'),
      },
    ])

    fireEvent.change(screen.getByTestId('session-node-input'), { target: { value: 'look at this' } })
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-node-send'))
    })
    await vi.waitFor(() => expect(called('agent.send')).toHaveLength(1))
    const attached = attachInMain([
      { kind: 'dropped', name: 'shot.png', data: '' },
      { kind: 'dropped', name: 'notes.txt', data: '' },
    ]).results.map((result) => result.attachment)
    expect(called('agent.send')).toEqual([{ sessionId: 'live-1', text: 'look at this', attachments: attached }])
    // Sent: the chips are gone with the text.
    await vi.waitFor(() => expect(chips()).toHaveLength(0))
    expect((screen.getByTestId('session-node-input') as HTMLInputElement).value).toBe('')
  })

  it('a message of attachments only is sent too', async () => {
    const node = await mountRunning()
    await drop(node, [text()])
    await vi.waitFor(() => expect(chips()).toHaveLength(1))
    const button = screen.getByTestId('session-node-send') as HTMLButtonElement
    expect(button.disabled).toBe(false)
    await act(async () => {
      fireEvent.click(button)
    })
    await vi.waitFor(() => expect(called('agent.send')).toEqual([{ sessionId: 'live-1', text: '', attachments: [{ kind: 'file', name: 'notes.txt', path: '/data/attachments/notes.txt', size: 5, copied: true }] }]))
  })

  it('keeps the chips when the message was not sent', async () => {
    sendAnswer = () => Promise.resolve({ ok: false, error: 'the Session is gone' })
    const node = await mountRunning()
    await drop(node, [text()])
    await vi.waitFor(() => expect(chips()).toHaveLength(1))
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-node-send'))
    })
    await vi.waitFor(() => expect(screen.getByTestId('session-node-error').textContent).toBe('the Session is gone'))
    expect(chips()).toHaveLength(1)
  })

  it('while a message is on its way, the next one waits in the field for Send again', async () => {
    let answer: (value: unknown) => void = () => undefined
    sendAnswer = () => new Promise((resolve) => (answer = resolve))
    const node = await mountRunning()
    await drop(node, [text()])
    await vi.waitFor(() => expect(chips()).toHaveLength(1))
    const form = screen.getByTestId('session-node-input').closest('form') as HTMLFormElement
    await act(async () => {
      fireEvent.submit(form)
      fireEvent.submit(form)
    })
    // Typed and sent while the first is still on its way: it stays in the field.
    fireEvent.change(screen.getByTestId('session-node-input'), { target: { value: 'two' } })
    await act(async () => {
      fireEvent.submit(form)
    })
    expect(called('agent.send')).toHaveLength(1)
    expect((screen.getByTestId('session-node-input') as HTMLInputElement).value).toBe('two')
    await act(async () => {
      answer({ ok: true, value: undefined })
    })
    expect(called('agent.send')).toHaveLength(1)
    sendAnswer = () => Promise.resolve({ ok: true, value: undefined })
    await act(async () => {
      fireEvent.submit(form)
    })
    await vi.waitFor(() => expect(called('agent.send').map((each) => (each as { text: string }).text)).toEqual(['', 'two']))
  })

  it('Send while a dropped file is still being checked sends nothing and says why, also with no text; then it carries the file (worfy-polish ticket 432)', async () => {
    let checked: () => void = () => undefined
    const until = new Promise<void>((done) => (checked = done))
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy as unknown as { invoke: (channel: string, input: unknown) => Promise<unknown> }
    const { invoke } = bridge
    bridge.invoke = async (channel, input) => {
      if (channel === 'agent.attach') await until
      return invoke(channel, input)
    }
    const node = await mountRunning()
    const field = screen.getByTestId<HTMLInputElement>('session-node-input')
    const send = () => act(async () => void fireEvent.submit(field.closest('form')!))
    await drop(node, [png()])
    await send()
    expect(screen.getByTestId('session-node-error').textContent).toBe('Wait for the images to be read.')
    fireEvent.change(field, { target: { value: 'look' } })
    await send()
    expect(called('agent.send')).toEqual([])
    expect(field.value).toBe('look')
    await act(async () => checked())
    await vi.waitFor(() => expect(chips()).toHaveLength(1))
    expect(screen.queryByTestId('session-node-error')).toBeNull()
    await send()
    expect(called('agent.send')).toMatchObject([{ text: 'look', attachments: [{ name: 'shot.png' }] }])
  })

  it('a chip removed with × does not go with the message', async () => {
    const node = await mountRunning()
    await drop(node, [png(), text()])
    await vi.waitFor(() => expect(chips()).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: 'Remove shot.png' }))
    expect(chips()).toHaveLength(1)
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-node-send'))
    })
    await vi.waitFor(() => expect(called('agent.send')).toHaveLength(1))
    expect((called('agent.send')[0] as { attachments: Attachment[] }).attachments.map((each) => each.name)).toEqual(['notes.txt'])
  })

  it('shows an image as a square thumbnail from its bytes, as the Session view does; × revokes its URL (worfy-polish ticket 223)', async () => {
    const URLs = URL as unknown as { createObjectURL?: (blob: Blob) => string; revokeObjectURL?: (url: string) => void }
    const made: Blob[] = []
    const revoked: string[] = []
    URLs.createObjectURL = (blob) => {
      made.push(blob)
      return `blob:node/${made.length}`
    }
    URLs.revokeObjectURL = (url) => {
      revoked.push(url)
    }
    try {
      const node = await mountRunning()
      await drop(node, [png(), text()])
      await vi.waitFor(() => expect(chips()).toHaveLength(2))
      const [image, file] = chips()
      expect(image?.classList.contains('w-attachment-thumb')).toBe(true)
      // The picture comes a render after its chip, once its URL is made.
      await vi.waitFor(() => expect(image?.querySelector('img')?.getAttribute('src')).toBe('blob:node/1'))
      // main's image block carried 'AAAA': three zero bytes.
      expect([...new Uint8Array(await made[0]!.arrayBuffer())]).toEqual([0, 0, 0])
      expect(file?.classList.contains('w-attachment')).toBe(true)
      expect(file?.querySelector('img')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Remove shot.png' }))
      expect(revoked).toEqual(['blob:node/1'])
    } finally {
      cleanup()
      delete URLs.createObjectURL
      delete URLs.revokeObjectURL
    }
  })

  it('refuses a file over the limit in the problem line: no chip, and main never sees it', async () => {
    const node = await mountRunning()
    await drop(node, [sized(text('big.bin'), FILE_COPY_LIMIT_BYTES + 1)])
    await vi.waitFor(() => expect(screen.getByTestId('session-node-error').textContent).toBe(fileTooLarge('big.bin')))
    expect(chips()).toHaveLength(0)
    expect(called('agent.attach')).toEqual([])

    await drop(node, [sized(png('huge.png'), FILE_COPY_LIMIT_BYTES + 1), text('small.txt')])
    await vi.waitFor(() => expect(chips()).toHaveLength(1))
    expect(screen.getByTestId('session-node-error').textContent).toBe(imageTooLarge('huge.png'))
    expect(called('agent.attach').flatMap((each) => (each as { sources: AttachmentSource[] }).sources.map((source) => (source.kind === 'path' ? source.path : source.name)))).toEqual(['small.txt'])
  })

  it('of 21 files takes 20 and names the last in the problem line', async () => {
    const node = await mountRunning()
    await drop(
      node,
      Array.from({ length: 21 }, (_, index) => text(`f${index}.txt`)),
    )
    await vi.waitFor(() => expect(chips()).toHaveLength(20))
    expect(screen.getByTestId('session-node-error').textContent).toBe(tooManyAttachments(['f20.txt']))
    // The 21st is neither read nor sent to main: `agent.attach` takes 20 sources at most.
    expect(called('agent.attach').map((each) => (each as { sources: AttachmentSource[] }).sources.length)).toEqual([20])
  })

  it('counts the chips already there against the 20', async () => {
    const node = await mountRunning()
    await drop(
      node,
      Array.from({ length: 19 }, (_, index) => text(`f${index}.txt`)),
    )
    await vi.waitFor(() => expect(chips()).toHaveLength(19))
    await drop(node, [text('a.txt'), text('b.txt')])
    await vi.waitFor(() => expect(screen.getByTestId('session-node-error').textContent).toBe(tooManyAttachments(['b.txt'])))
    expect(chips()).toHaveLength(20)
    expect(called('agent.attach').map((each) => (each as { sources: AttachmentSource[] }).sources.length)).toEqual([19, 1])
  })

  it('lights the Node while files are over it, and takes the drop away from the Canvas', async () => {
    const onParentDrop = vi.fn()
    const node = await mountRunning(onParentDrop)
    let allowed = false
    const dataTransfer = { types: ['Files'], files: [], dropEffect: 'none' }
    act(() => {
      allowed = !fireEvent.dragOver(node, { dataTransfer })
    })
    expect(allowed).toBe(true)
    expect(dataTransfer.dropEffect).toBe('copy')
    expect(node.hasAttribute('data-dragging')).toBe(true)
    leave(node, dataTransfer, document.body)
    expect(node.hasAttribute('data-dragging')).toBe(false)

    expect(await drop(node, [text()])).toBe(true)
    expect(onParentDrop).not.toHaveBeenCalled()
    expect(node.hasAttribute('data-dragging')).toBe(false)
    // The attachment is there before the test ends: a late one is stored as the draft of a later test's Node.
    await vi.waitFor(() => expect(chips()).toHaveLength(1))
  })

  it('stays lit while the drag moves onto a child of the Node', async () => {
    const node = await mountRunning()
    const dataTransfer = { types: ['Files'], files: [], dropEffect: 'none' }
    act(() => {
      fireEvent.dragOver(node, { dataTransfer })
    })
    leave(node, dataTransfer, screen.getByTestId('session-node-input'))
    expect(node.hasAttribute('data-dragging')).toBe(true)
  })

  it('ignores a drag of text, not files', async () => {
    const node = await mountRunning()
    let allowed = false
    act(() => {
      allowed = !fireEvent.dragOver(node, { dataTransfer: { types: ['text/plain'], files: [], dropEffect: 'none' } })
    })
    expect(allowed).toBe(false)
    expect(node.hasAttribute('data-dragging')).toBe(false)
  })
})

describe('a file dropped on the Node of a Session that is not running', () => {
  it('resumes the Session first, then attaches to the Session it started', async () => {
    views = []
    const node = await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    await drop(node, [text()])
    await vi.waitFor(() => expect(chips()).toHaveLength(1))
    const order = calls.map((each) => each.channel).filter((channel) => channel === 'sessions.start' || channel === 'agent.attach')
    expect(order).toEqual(['sessions.start', 'agent.attach'])
    expect(called('sessions.start')).toEqual([{ projectId: PROJECT.id, nodeId: NODE }])
    expect(called('agent.attach')).toEqual([{ sessionId: 'started-1', sources: [{ kind: 'dropped', name: 'notes.txt', data: btoa('hello') }], holder: localStorage.getItem('worfy.draftHolder') }])
  })

  it('does not start the Session for a file it refuses anyway', async () => {
    views = []
    const node = await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    await drop(node, [sized(text('big.bin'), FILE_COPY_LIMIT_BYTES + 1)])
    await vi.waitFor(() => expect(screen.getByTestId('session-node-error').textContent).toBe(fileTooLarge('big.bin')))
    expect(called('sessions.start')).toEqual([])
    expect(called('agent.attach')).toEqual([])
  })

  it('a Session that does not start: the Node keeps saying why, and nothing is attached', async () => {
    views = []
    startAnswer = () => Promise.resolve({ ok: false, error: 'cannot start' })
    const node = await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    await drop(node, [text()])
    await vi.waitFor(() => expect(called('sessions.start')).toHaveLength(1))
    // Let the drop finish: whatever it does after the failed start happens before the check.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(screen.getByTestId('session-node-error').textContent).toBe('cannot start')
    expect(called('agent.attach')).toEqual([])
    expect(chips()).toHaveLength(0)
  })
})

describe('Close of a Session whose turn runs', () => {
  it('is inactive and says why, and a click does not close the Session', async () => {
    views = [{ ...view('live-1'), state: 'busy' }]
    await mount({ origin: 'worfy' }, 'busy')
    const close = screen.getByRole('button', { name: 'Close' })
    expect(close).toHaveProperty('disabled', true)
    expect(close.getAttribute('title')).toBe('Interrupt the turn before closing the Session')
    await act(async () => {
      fireEvent.click(close)
    })
    expect(called('sessions.close')).toEqual([])
  })
})

// worfy-polish ticket 539: Close ended the background tasks of the Session without a word.
describe('Close of a Session with live background tasks', () => {
  const question = () => screen.queryByTestId('end-tasks-question')
  const click = (element: HTMLElement) => act(async () => void fireEvent.click(element))
  const change = async (next: SessionNodeView) => {
    const { acceptSessionNodeView } = await import('../../src/renderer/session/node-sessions')
    act(() => acceptSessionNodeView(next))
  }

  it('says how many would end and closes at the second answer, with the number the person saw', async () => {
    views = [{ ...view('live-1'), backgroundTasks: 2 }]
    await mountRunning()
    await click(screen.getByTestId('session-node-close'))
    expect(question()?.textContent).toContain('2 background tasks of this Session are still running, and closing it would end them.')
    expect(called('sessions.close')).toEqual([])
    await click(screen.getByTestId('end-tasks-cancel'))
    expect(question()).toBeNull()
    expect(called('sessions.close')).toEqual([])
    await click(screen.getByTestId('session-node-close'))
    await click(screen.getByTestId('end-tasks-confirm'))
    expect(called('sessions.close')).toEqual([{ nodeId: NODE, endTasks: 2, takeQueue: true }])
    expect(question()).toBeNull()
  })

  it('the question goes when the last task has ended, and Close then closes at once', async () => {
    views = [{ ...view('live-1'), backgroundTasks: 1 }]
    await mountRunning()
    await click(screen.getByTestId('session-node-close'))
    expect(question()?.textContent).toContain('1 background task of this Session is still running, and closing it would end it.')
    await change({ ...view('live-1', 2), backgroundTasks: 0 })
    expect(question()).toBeNull()
    await click(screen.getByTestId('session-node-close'))
    expect(called('sessions.close')).toEqual([{ nodeId: NODE, takeQueue: true }])
  })
})

describe('Interrupt of a Session Node (worfy-polish ticket 443)', () => {
  // worfy-polish ticket 561.
  it('asks while a background agent works: Keep working and Esc send nothing, Interrupt sends one; the question does not reach the Canvas', async () => {
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy as unknown as { invoke: (channel: string, input: unknown) => Promise<unknown> }
    const before = bridge.invoke
    const controls = { settings: { model: null, effort: null, permissionMode: 'default' }, queue: { items: [], paused: false }, backgroundTasks: [{ taskId: 'a', taskType: 'local_agent', description: 'Fix the login' }] }
    bridge.invoke = (channel, input) => (channel === 'agent.controls' ? Promise.resolve({ ok: true, value: controls }) : before(channel, input))
    views = [{ ...view('live-1'), state: 'busy' }]
    await mount({ origin: 'worfy' }, 'busy')
    const press = (testId: string) => act(async () => void fireEvent.click(screen.getByTestId(testId)))
    await press('session-node-interrupt')
    expect(screen.getByTestId('interrupt-question-list').textContent).toBe('Fix the login')
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    fireEvent.doubleClick(screen.getByTestId('interrupt-question'))
    expect(useNavigation.getState().opened).toEqual({})
    await press('interrupt-question-keep')
    await press('session-node-interrupt')
    await act(async () => void fireEvent.keyDown(document.activeElement!, { key: 'Escape' }))
    expect(screen.queryByTestId('interrupt-question')).toBeNull()
    expect(called('agent.interrupt')).toEqual([])
    await press('session-node-interrupt')
    await press('interrupt-question-confirm')
    expect(called('agent.interrupt')).toEqual([{ sessionId: 'live-1' }])
  })

  // worfy-polish ticket 539: a turn beside the question of a background Subagent reads needs_permission.
  it('is there while the turn waits for an answer too', async () => {
    views = [{ ...view('live-1'), state: 'needs_permission' }]
    await mount({ origin: 'worfy' }, 'needs permission')
    await act(async () => void fireEvent.click(screen.getByTestId('session-node-interrupt')))
    expect(called('agent.interrupt')).toEqual([{ sessionId: 'live-1' }])
  })

  it.each([
    [{ ok: true, value: { interrupted: true } }, undefined],
    [{ ok: true, value: { interrupted: false } }, 'Nothing to interrupt: no turn runs any more'],
    [{ ok: false, error: 'the Session is gone' }, 'Interrupt did not go through: the Session is gone'],
  ])('main answers %j: the Node says %s', async (answer, said) => {
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy as unknown as { invoke: (channel: string, input: unknown) => Promise<unknown> }
    const before = bridge.invoke
    bridge.invoke = (channel, input) => (channel === 'agent.interrupt' ? (calls.push({ channel, input }), Promise.resolve(answer)) : before(channel, input))
    views = [{ ...view('live-1'), state: 'busy' }]
    await mount({ origin: 'worfy' }, 'busy')
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-node-interrupt'))
    })
    expect(called('agent.interrupt')).toEqual([{ sessionId: 'live-1' }])
    expect(screen.queryByTestId('session-node-error')?.textContent).toBe(said)
  })
})

describe('a file dropped on a Node that takes none', () => {
  it('a read-only Session Node: the cursor says no, and nothing is attached', async () => {
    const onParentDrop = vi.fn()
    const node = await mount({ origin: 'external', sessionId: SAVED, source: 'terminal', cwd: ROOT }, 'finished', onParentDrop)
    const dataTransfer = { types: ['Files'], files: [], dropEffect: 'copy' }
    act(() => {
      fireEvent.dragOver(node, { dataTransfer })
    })
    expect(dataTransfer.dropEffect).toBe('none')
    expect(node.hasAttribute('data-dragging')).toBe(false)
    // The window never opens the file in place of the app, and the Canvas does not get it either.
    expect(await drop(node, [text()])).toBe(true)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(called('agent.attach')).toEqual([])
    expect(called('sessions.start')).toEqual([])
    expect(onParentDrop).not.toHaveBeenCalled()
    expect(chips()).toHaveLength(0)
  })

  it('a Session Node with no Session: nothing is attached', async () => {
    const node = await mount({ something: 'else' }, null)
    expect(node.textContent).toBe('This Session Node has no Session')
    const dataTransfer = { types: ['Files'], files: [], dropEffect: 'copy' }
    act(() => {
      fireEvent.dragOver(node, { dataTransfer })
    })
    expect(dataTransfer.dropEffect).toBe('none')
    await drop(node, [text()])
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(called('agent.attach')).toEqual([])
  })
})

/** Holds every `sessions.start` back until `release(count)` sees `count` of them: Resume on its way. */
function holdResume(): { release: (count: number) => Promise<void> } {
  const waiting: (() => void)[] = []
  startAnswer = () => new Promise((resolve) => waiting.push(() => resolve({ ok: true, value: view('started-1', 2) })))
  return {
    release: async (count) => {
      await vi.waitFor(() => expect(waiting.length).toBe(count))
      await act(async () => {
        for (const resolve of waiting.splice(0)) resolve()
      })
    },
  }
}

const input = () => screen.getByTestId('session-node-input') as HTMLInputElement
const sentTexts = () => called('agent.send').map((each) => (each as { text: string }).text)
const sentNames = (at: number) => (called('agent.send')[at] as { attachments: Attachment[] }).attachments.map((each) => each.name)

async function submit(message?: string) {
  if (message !== undefined) fireEvent.change(input(), { target: { value: message } })
  await act(async () => {
    fireEvent.submit(input().closest('form') as HTMLFormElement)
  })
}

describe('a side question (/btw) in the Node (worfy-polish ticket 181)', () => {
  it.each([
    ['not started', [] as SessionNodeView[]],
    ['running', [view('live-1')]],
  ])('of a Session that is %s: refused with the reason, nothing is started or sent, the text stays', async (_name, current) => {
    views = current
    await mount({ origin: 'worfy', sessionId: SAVED }, current.length === 0 ? 'finished' : 'idle')
    await submit('/btw what broke?')
    expect(screen.getByTestId('session-node').textContent).toContain('Ask a side question (/btw) in the Session view')
    expect(called('sessions.start')).toEqual([])
    expect(sentTexts()).toEqual([])
    expect(input().value).toBe('/btw what broke?')
  })
})

describe('one send after another', () => {
  it('sends again once the first send has finished', async () => {
    await mountRunning()
    await submit('one')
    await vi.waitFor(() => expect(sentTexts()).toEqual(['one']))
    await submit('two')
    await vi.waitFor(() => expect(sentTexts()).toEqual(['one', 'two']))
  })

  it('after a send the bridge rejected, the text and the chips are back and the next Send carries them', async () => {
    let first = true
    sendAnswer = () => {
      if (!first) return Promise.resolve({ ok: true, value: undefined })
      first = false
      return Promise.reject(new Error('the bridge is gone'))
    }
    const node = await mountRunning()
    await drop(node, [text()])
    await vi.waitFor(() => expect(chips()).toHaveLength(1))
    await submit('hi')
    await vi.waitFor(() => expect(screen.getByTestId('session-node-error').textContent).toBe('the bridge is gone'))
    expect(chips()).toHaveLength(1)
    expect(input().value).toBe('hi')
    await submit()
    await vi.waitFor(() => expect(sentTexts()).toEqual(['hi', 'hi']))
    expect(sentNames(1)).toEqual(['notes.txt'])
    await vi.waitFor(() => expect(chips()).toHaveLength(0))
  })

  it('when agent.send throws in the renderer, the text and the chips come back and Send works again', async () => {
    let throwOnce = true
    vi.doMock('../../src/renderer/ipc', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../../src/renderer/ipc')>()
      const invoke = ((channel: string, ...args: unknown[]) => {
        if (channel === 'agent.send' && throwOnce) {
          throwOnce = false
          throw new Error('renderer broke')
        }
        return (actual.invoke as (channel: string, ...rest: unknown[]) => unknown)(channel, ...args)
      }) as typeof actual.invoke
      return { ...actual, invoke }
    })
    const node = await mountRunning()
    await drop(node, [text()])
    await vi.waitFor(() => expect(chips()).toHaveLength(1))
    await submit('hi')
    await vi.waitFor(() => expect(screen.getByTestId('session-node-error').textContent).toBe('renderer broke'))
    expect(chips()).toHaveLength(1)
    expect(input().value).toBe('hi')
    await submit()
    await vi.waitFor(() => expect(sentTexts()).toEqual(['hi']))
    expect(sentNames(0)).toEqual(['notes.txt'])
  })
})

// worfy-polish ticket 319.
// worfy-polish ticket 368: they were in the field alone, and went with it.
describe('the attachments of a message not sent yet', () => {
  const STORED = `worfy.draftAttachments:node:${PROJECT.id}/${NODE}`
  const REF = 'a'.repeat(64)
  const stored = [
    { kind: 'image', name: 'shot.png', mediaType: 'image/png', size: 4, ref: REF },
    { kind: 'file', name: 'notes.txt', path: '/data/attachments/notes.txt', size: 5, copied: true },
  ]
  const label = () => chips().map((chip) => chip.dataset['gone'] ?? 'there')
  const line = () => screen.queryByTestId('session-node-error')?.textContent ?? null

  it('stay when the Node leaves the screen, and go with the next Send', async () => {
    await drop(await mountRunning(), [png(), text()])
    await vi.waitFor(() => expect(chips()).toHaveLength(2))
    cleanup()
    await mountRunning()
    expect(chips()).toHaveLength(2)
    await submit('hi')
    await vi.waitFor(() => expect(sentNames(0)).toEqual(['shot.png', 'notes.txt']))
    expect(chips()).toHaveLength(0)
  })

  it('read back by a window that loads: main gives the image’s bytes to the running Session, and Send carries them', async () => {
    localStorage.setItem(STORED, JSON.stringify(stored))
    await mountRunning()
    await vi.waitFor(() => expect(called('agent.attach')).toHaveLength(2))
    expect(called('agent.attach')).toEqual([
      { sessionId: 'live-1', sources: [{ kind: 'kept', name: 'shot.png', ref: REF, mediaType: 'image/png' }] },
      { sessionId: 'live-1', sources: [{ kind: 'attached', name: 'notes.txt', path: '/data/attachments/notes.txt', copied: true }] },
    ])
    await submit('look')
    await vi.waitFor(() => expect(called('agent.send')).toHaveLength(1))
    expect((called('agent.send')[0] as { attachments: unknown[] }).attachments).toEqual(attachInMain([{ kind: 'dropped', name: 'shot.png', data: '' }, { kind: 'dropped', name: 'notes.txt', data: '' }]).results.map((each) => each.attachment))
  })

  it('one that is gone says why, and Send sends nothing until it is removed', async () => {
    localStorage.setItem(STORED, JSON.stringify(stored))
    gone.add('notes.txt')
    await mountRunning()
    await vi.waitFor(() => expect(label()).toEqual(['there', 'true']))
    expect(line()).toBe('notes.txt is gone')
    await submit('look')
    await vi.waitFor(() => expect(line()).toContain('Not sent: remove what is gone from the message, or attach it again'))
    expect(called('agent.send')).toEqual([])
    expect(input().value).toBe('look')
    expect(chips()).toHaveLength(2)
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove notes.txt' })))
    expect(line()).toBeNull()
    await submit()
    await vi.waitFor(() => expect(sentNames(0)).toEqual(['shot.png']))
  })

  it('on the Node of a finished Session: the picture is main’s copy; Send resumes it first, and does not send without an image that is gone', async () => {
    views = []
    localStorage.setItem(STORED, JSON.stringify(stored))
    gone.add('shot.png')
    await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    expect(chips()[0]!.querySelector('img')!.getAttribute('src')).toBe(`worfy-image://attachments/${REF}.png`)
    expect(called('agent.attach')).toEqual([])
    await submit('go')
    await vi.waitFor(() => expect(line()).toContain('Not sent: remove what is gone'))
    expect(line()).toContain('shot.png is gone')
    expect(called('sessions.start')).toHaveLength(1)
    expect(called('agent.attach')[0]).toMatchObject({ sessionId: 'started-1' })
    expect(called('agent.send')).toEqual([])
    gone.clear()
    await submit()
    await vi.waitFor(() => expect(sentNames(0)).toEqual(['shot.png', 'notes.txt']))
  })
})

describe('a send whose answer the link lost', () => {
  const MAY = 'May have been sent: check the transcript before sending again'
  const line = () => screen.queryByTestId('session-node-error')?.textContent ?? null

  // The text a failed send left is the Node's draft: none of it goes into the next test.
  afterEach(async () => {
    cleanup()
    ;(await import('../../src/renderer/session/drafts')).flushDrafts()
    localStorage.clear()
  })

  it.each(['agent.send: Mini is unreachable', 'agent.send: Mini did not answer in time'])('«%s»: the text stays, and the Node says it may have been sent, also when it is made again', async (error) => {
    sendAnswer = () => Promise.resolve({ ok: false, error })
    await mountRunning()
    await submit('deploy it')
    await vi.waitFor(() => expect(line()).toBe(MAY))
    expect(input().value).toBe('deploy it')
    cleanup()
    await mountRunning()
    expect(input().value).toBe('deploy it')
    expect(line()).toBe(MAY)
    sendAnswer = () => Promise.resolve({ ok: true, value: undefined })
    await submit()
    await vi.waitFor(() => expect(sentTexts()).toEqual(['deploy it', 'deploy it']))
    expect(line()).toBeNull()
  })

  it('a refusal of main reads as before, and is not kept', async () => {
    sendAnswer = () => Promise.resolve({ ok: false, error: 'The Session is closed' })
    await mountRunning()
    await submit('deploy it')
    await vi.waitFor(() => expect(line()).toBe('The Session is closed'))
    cleanup()
    await mountRunning()
    expect(input().value).toBe('deploy it')
    expect(line()).toBeNull()
  })

  it('a second send that main refused leaves the doubt about the first, beside the refusal', async () => {
    sendAnswer = () => Promise.resolve({ ok: false, error: 'agent.send: Mini is unreachable' })
    await mountRunning()
    await submit('deploy it')
    await vi.waitFor(() => expect(line()).toBe(MAY))
    sendAnswer = () => Promise.resolve({ ok: false, error: 'The Session is closed' })
    await submit()
    await vi.waitFor(() => expect(line()).toBe(`${MAY}\nThe Session is closed`))
  })

  it('another text typed meanwhile: the line is about the previous message, and goes with an emptied field', async () => {
    let lose: () => void = () => undefined
    sendAnswer = () => new Promise((resolve) => (lose = () => resolve({ ok: false, error: 'agent.send: Mini is unreachable' })))
    await mountRunning()
    await submit('deploy it')
    await vi.waitFor(() => expect(sentTexts()).toEqual(['deploy it']))
    fireEvent.change(input(), { target: { value: 'typed while it was sending' } })
    await act(async () => lose())
    await vi.waitFor(() => expect(line()).toBe(`Previous message: ${MAY}`))
    fireEvent.change(input(), { target: { value: '' } })
    fireEvent.change(input(), { target: { value: 'a third one' } })
    expect(line()).toBeNull()
  })

  it('the link lost the answer to Resume before it: nothing was sent, and the Node does not say it may have been', async () => {
    views = []
    startAnswer = () => Promise.resolve({ ok: false, error: 'sessions.start: Mini is unreachable' })
    await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    await submit('deploy it')
    await vi.waitFor(() => expect(line()).toBe('sessions.start: Mini is unreachable'))
    expect(sentTexts()).toEqual([])
    expect(input().value).toBe('deploy it')
  })
})

describe('a send while Resume is on its way', () => {
  it('the message leaves the field at once: its chips cannot be removed meanwhile, and a file dropped meanwhile waits for the next message', async () => {
    views = []
    const node = await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    await drop(node, [text('a.txt'), text('b.txt')])
    await vi.waitFor(() => expect(chips()).toHaveLength(2))
    const resume = holdResume()
    await submit('go')
    // Resume is on its way: the message is no longer on the field.
    expect(chips()).toHaveLength(0)
    expect(input().value).toBe('')
    await drop(node, [text('c.txt')])
    // Two Resumes: the send's, and the drop's (main answers both with the one Session).
    await resume.release(2)
    await vi.waitFor(() => expect(sentTexts()).toEqual(['go']))
    expect(sentNames(0)).toEqual(['a.txt', 'b.txt'])
    await vi.waitFor(() => expect(chips()).toHaveLength(1))
    expect(screen.getByRole('button', { name: 'Remove c.txt' })).toBeTruthy()
  })

  it('a refused message comes back before what was typed meanwhile: the field has one line, so a space parts them', async () => {
    let refuse: () => void = () => undefined
    sendAnswer = () => new Promise((resolve) => (refuse = () => resolve({ ok: false, error: 'The Session is closed' })))
    await mountRunning()
    const input = () => screen.getByTestId('session-node-input') as HTMLInputElement
    fireEvent.change(input(), { target: { value: 'deploy it' } })
    await act(async () => void fireEvent.click(screen.getByTestId('session-node-send')))
    await vi.waitFor(() => expect(called('agent.send')).toHaveLength(1))
    fireEvent.change(input(), { target: { value: 'and the tests' } })
    await act(async () => refuse())
    await vi.waitFor(() => expect(input().value).toBe('deploy it\n\nand the tests'))
    expect(screen.getByTestId('session-node-error').textContent).toBe('The Session is closed')
  })

  // worfy-polish ticket 377.
  describe('and what was typed meanwhile', () => {
    const line = () => screen.queryByTestId('session-node-error')?.textContent ?? null
    /** Holds the answers of main to the sends; `answer(index, error)` gives one. */
    const holdSends = () => {
      const waiting: ((error: string) => void)[] = []
      sendAnswer = () => new Promise((resolve) => waiting.push((error) => resolve({ ok: false, error })))
      return async (index: number, error: string) => {
        await vi.waitFor(() => expect(waiting.length).toBeGreaterThan(index))
        await act(async () => waiting[index]?.(error))
      }
    }

    it('two refused messages come back in the order they were sent', async () => {
      const answer = holdSends()
      await mountRunning()
      await submit('the first')
      cleanup()
      await mountRunning()
      await submit('the second')
      fireEvent.change(input(), { target: { value: 'typed' } })
      await answer(0, 'The Session is closed')
      await answer(1, 'The Session is closed')
      expect(input().value).toBe('the first\n\nthe second\n\ntyped')
    })

    it('files of a message that may have been sent are marked beside another text, also when the Node is made again', async () => {
      const MAY = 'May have been sent: check the transcript before sending again'
      const answer = holdSends()
      const node = await mountRunning()
      await drop(node, [text('a.txt')])
      await vi.waitFor(() => expect(chips()).toHaveLength(1))
      await submit('deploy it')
      fireEvent.change(input(), { target: { value: 'typed' } })
      await answer(0, 'agent.send: Mini is unreachable')
      expect(input().value).toBe('typed')
      expect(chips()).toHaveLength(1)
      expect(line()).toBe(`Previous message: ${MAY}`)
      cleanup()
      await mountRunning()
      expect(line()).toBe(MAY)
      fireEvent.click(screen.getByRole('button', { name: 'Remove a.txt' }))
      expect(line()).toBeNull()
    })

    it('a command goes alone: the message and its files wait on the Node, and come back by one button', async () => {
      const answer = holdSends()
      const node = await mountRunning()
      await drop(node, [text('a.txt')])
      await vi.waitFor(() => expect(chips()).toHaveLength(1))
      await submit('deploy it')
      fireEvent.change(input(), { target: { value: '/compact' } })
      await answer(0, 'The Session is closed')
      expect(input().value).toBe('/compact')
      expect(chips()).toHaveLength(0)
      expect(line()).toBe('The Session is closed')
      expect(screen.getByTestId('apart-message-text').textContent).toBe('deploy it')
      expect(screen.getByTestId('apart-message-files').textContent).toBe('a.txt')
      sendAnswer = () => Promise.resolve({ ok: true, value: undefined })
      await submit()
      await vi.waitFor(() => expect(sentTexts()).toEqual(['deploy it', '/compact']))
      expect(sentNames(1)).toEqual([])
      fireEvent.change(input(), { target: { value: 'and the tests' } })
      fireEvent.click(screen.getByTestId('apart-message-back'))
      expect(input().value).toBe('deploy it\n\nand the tests')
      expect(chips()).toHaveLength(1)
      expect(screen.queryByTestId('apart-message')).toBeNull()
    })
  })

  it('a Node deleted meanwhile: neither the text nor a file main still checks comes to its draft', async () => {
    const module = await import('../../src/renderer/session/drafts')
    const key = `node:${PROJECT.id}/${NODE}`
    let refuse: () => void = () => undefined
    sendAnswer = () => new Promise((resolve) => (refuse = () => resolve({ ok: false, error: 'The Session is closed' })))
    const node = await mountRunning()
    fireEvent.change(screen.getByTestId('session-node-input'), { target: { value: 'deploy it' } })
    await act(async () => void fireEvent.click(screen.getByTestId('session-node-send')))
    await vi.waitFor(() => expect(called('agent.send')).toHaveLength(1))
    // main answers about the file once the Node is gone.
    let checked: () => void = () => undefined
    const until = new Promise<void>((done) => (checked = done))
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy as unknown as { invoke: (channel: string, input: unknown) => Promise<unknown> }
    const { invoke } = bridge
    bridge.invoke = async (channel, input) => {
      const answered = await invoke(channel, input)
      if (channel === 'agent.attach') await until
      return answered
    }
    await drop(node, [text()])
    await vi.waitFor(() => expect(called('agent.attach')).toHaveLength(1))
    const of = (...ids: string[]) => ({ nodes: ids.map((id) => ({ id, data: {} })), viewport: { x: 0, y: 0, zoom: 1 } }) as unknown as Parameters<typeof module.dropGoneDrafts>[2]
    act(() => module.dropGoneDrafts(PROJECT.id, of(NODE), of()))
    cleanup()
    await act(async () => {
      refuse()
      checked()
      await new Promise((done) => setTimeout(done, 0))
    })
    expect(module.readDraft(key)).toBe('')
    expect(module.readAttachments(key)).toEqual([])
  })

  it('a Node deleted and put back while its file is read: the file, which comes to nobody, does not hold Send (worfy-polish ticket 432)', async () => {
    const { dropGoneDrafts } = await import('../../src/renderer/session/drafts')
    let checked: () => void = () => undefined
    const until = new Promise<void>((done) => (checked = done))
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy as unknown as { invoke: (channel: string, input: unknown) => Promise<unknown> }
    const { invoke } = bridge
    bridge.invoke = async (channel, input) => {
      const answered = await invoke(channel, input)
      if (channel === 'agent.attach') await until
      return answered
    }
    await drop(await mountRunning(), [png()])
    await vi.waitFor(() => expect(called('agent.attach')).toHaveLength(1))
    const of = (...ids: string[]) => ({ nodes: ids.map((id) => ({ id, data: {} })), viewport: { x: 0, y: 0, zoom: 1 } }) as unknown as Parameters<typeof dropGoneDrafts>[2]
    act(() => dropGoneDrafts(PROJECT.id, of(NODE), of()))
    cleanup()
    await mountRunning()
    const field = screen.getByTestId<HTMLInputElement>('session-node-input')
    fireEvent.change(field, { target: { value: 'look' } })
    await act(async () => void fireEvent.submit(field.closest('form')!))
    expect(screen.queryByTestId('session-node-error')).toBeNull()
    expect(called('agent.send')).toMatchObject([{ text: 'look', attachments: [] }])
    await act(async () => checked())
    expect(chips()).toHaveLength(0)
  })

  it('a drop meanwhile takes the room the message on its way leaves: 10 chips sent, 10 more taken', async () => {
    views = []
    const node = await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    await drop(
      node,
      Array.from({ length: 10 }, (_, index) => text(`a${index}.txt`)),
    )
    await vi.waitFor(() => expect(chips()).toHaveLength(10))
    const resume = holdResume()
    await submit('go')
    await drop(
      node,
      Array.from({ length: 10 }, (_, index) => text(`b${index}.txt`)),
    )
    // Two Resumes: the send's, and the drop's (main answers both with the one Session).
    await resume.release(2)
    await vi.waitFor(() => expect(chips()).toHaveLength(10))
    expect(screen.queryByTestId('session-node-error')).toBeNull()
    expect(sentNames(0)).toEqual(Array.from({ length: 10 }, (_, index) => `a${index}.txt`))
    expect(chips().map((chip) => chip.textContent?.split(' ')[0])).toEqual(Array.from({ length: 10 }, (_, index) => expect.stringContaining(`b${index}.txt`)))
  })

  it('the message on its way still counts against the 20: of 10 dropped beside 15 on their way, 5 are taken', async () => {
    views = []
    const node = await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    await drop(
      node,
      Array.from({ length: 15 }, (_, index) => text(`a${index}.txt`)),
    )
    await vi.waitFor(() => expect(chips()).toHaveLength(15))
    const resume = holdResume()
    await submit('go')
    const late = Array.from({ length: 10 }, (_, index) => `b${index}.txt`)
    await drop(
      node,
      late.map((name) => text(name)),
    )
    await resume.release(2)
    await vi.waitFor(() => expect(chips()).toHaveLength(5))
    expect(screen.getByTestId('session-node-error').textContent).toBe(tooManyAttachments(late.slice(5)))
  })

  it('a Resume that fails brings the text and the chips back, with its reason', async () => {
    views = []
    const node = await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    await drop(node, [text()])
    await vi.waitFor(() => expect(chips()).toHaveLength(1))
    startAnswer = () => Promise.resolve({ ok: false, error: 'the transcript is gone' })
    await submit('go')
    await vi.waitFor(() => expect(screen.getByTestId('session-node-error').textContent).toBe('the transcript is gone'))
    expect(chips()).toHaveLength(1)
    expect(input().value).toBe('go')
    expect(called('agent.send')).toEqual([])
  })
})

describe('on the screen of a Linked machine that shares its Projects read-only (worfy-link ticket 25)', () => {
  const MINI = '22222222-2222-4222-8222-222222222222'
  const HINT = 'Mini gives this Machine read-only access'
  let readOnly: boolean

  // The window shows Mini: its `project` channels go through this Machine's main as `linked.invoke`
  // and answer as above; main says Mini's level in `linked.state`.
  beforeEach(() => {
    readOnly = true
    window.history.replaceState(null, '', `/?machine=${MINI}&project=${PROJECT.id}`)
    const inner = (globalThis as unknown as { worfy: WorfyBridge }).worfy
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      ...inner,
      invoke: (channel, input) => {
        if (channel === 'linked.invoke') {
          const call = input as { channel: string; input: unknown }
          return inner.invoke(call.channel, call.input).then((value) => ({ ok: true, value }))
        }
        if (channel === 'linked.state') return Promise.resolve({ ok: true, value: { revision: 1, machines: [{ id: MINI, online: true, sharing: 'yes', readOnly, epoch: 1 }] } })
        if (channel === 'link.state') return Promise.resolve({ ok: true, value: { revision: 1, machine: null, linked: [{ id: MINI, name: 'Mini', state: 'online', certificateChanged: false, access: 'all' }] } })
        if (channel === 'linked.open') return Promise.resolve({ ok: true, value: { projectId: PROJECT.id } })
        return inner.invoke(channel, input)
      },
    }
  })

  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })

  it('a running Session: Close, Hide and Remove are inactive and say why; the field takes no message and no file', async () => {
    const node = await mountRunning()
    const close = screen.getByTestId('session-node-close')
    await vi.waitFor(() => expect(close.getAttribute('data-kit-hint')).toBe(HINT))
    for (const button of [close, screen.getByRole('button', { name: 'Hide' }), screen.getByTestId('session-node-remove')]) {
      expect(button.getAttribute('aria-disabled')).toBe('true')
      expect(button.getAttribute('data-kit-hint')).toBe(HINT)
      fireEvent.click(button)
    }
    const field = screen.getByTestId('session-node-input') as HTMLInputElement
    expect(field.readOnly).toBe(true)
    expect(field.placeholder).toBe(HINT)
    expect(screen.getByTestId('session-node-send').getAttribute('aria-disabled')).toBe('true')
    await act(async () => {
      fireEvent.submit(field.closest('form')!)
    })
    await drop(node, [text()])
    expect(screen.getByTestId('session-node-error').textContent).toBe(HINT)
    expect(calls.filter((call) => ['sessions.close', 'agent.send', 'agent.attach', 'sessions.start', 'layout.apply'].includes(call.channel))).toEqual([])
  })

  it('a narrow header: every item of the «⋯» menu is inactive with the hint, and choosing one starts nothing (worfy-polish ticket 153)', async () => {
    views = []
    const layout = installHeaderLayout(240)
    try {
      await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
      await vi.waitFor(() => expect(screen.getByTestId('session-node-input').getAttribute('placeholder')).toBe(HINT))
      fireEvent.click(screen.getByTestId('session-node-more'))
      const items = menuItems(screen.getByRole('menu', { name: 'Session actions' }))
      expect(items.map((item) => item.textContent)).toEqual(['Resume', 'Keep', 'Hide', 'Remove'])
      for (const item of items) {
        expect(item.getAttribute('aria-disabled')).toBe('true')
        expect(item.getAttribute('data-kit-hint')).toBe(HINT)
        expect(item.getAttribute('title')).toBeNull()
      }
      await act(async () => {
        fireEvent.click(items[0]!)
      })
      expect(called('sessions.start')).toEqual([])
    } finally {
      cleanup()
      layout.restore()
    }
  })

  it('a finished Session: Resume is inactive and starts nothing', async () => {
    views = []
    await mount({ origin: 'worfy', sessionId: SAVED }, 'finished')
    const resume = screen.getByTestId('session-node-resume')
    await vi.waitFor(() => expect(resume.getAttribute('data-kit-hint')).toBe(HINT))
    expect(resume.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(resume)
    expect(called('sessions.start')).toEqual([])
  })

  it('with Full access the running Session sends a message as before', async () => {
    readOnly = false
    await mountRunning()
    const field = screen.getByTestId('session-node-input') as HTMLInputElement
    await vi.waitFor(() => expect(screen.getByTestId('session-node-close').getAttribute('title')).toBe('Close the Session; the Node stays'))
    expect(field.readOnly).toBe(false)
    fireEvent.change(field, { target: { value: 'hello' } })
    await act(async () => {
      fireEvent.submit(field.closest('form')!)
    })
    await vi.waitFor(() => expect(called('agent.send')).toHaveLength(1))
  })
})

describe('Close of a Session with messages in its queue (worfy-polish ticket 568)', () => {
  const click = (element: HTMLElement) => act(async () => void fireEvent.click(element))
  const question = () => screen.queryByTestId('end-tasks-question')
  /** `sessions.close` answers when the test says so, with `answer`. */
  const holdClose = () => {
    let settle: (answer: unknown) => void = () => undefined
    closeAnswer = () => new Promise((resolve) => (settle = resolve))
    return (answer: unknown) => act(async () => settle(answer))
  }

  it('the field gets their text and attachments, in their order, before what is typed there; the next message carries them', async () => {
    closeAnswer = () =>
      Promise.resolve({
        ok: true,
        value: {
          messages: [
            { text: 'then the docs\nand the tests', attachments: [{ attachment: { kind: 'image', name: 'a.png', mediaType: 'image/png', size: 4, data: '' }, ref: 'a'.repeat(64) }] },
            { text: 'then the notes', attachments: [{ attachment: { kind: 'file', name: 'b.txt', path: '/data/attachments/b.txt', size: 5, copied: true } }] },
          ],
        },
      })
    await mountRunning()
    fireEvent.change(input(), { target: { value: 'typed' } })
    await click(screen.getByTestId('session-node-close'))
    await vi.waitFor(() => expect(input().value).toBe('then the docs\nand the tests\n\nthen the notes\n\ntyped'))
    expect(chips().map((chip) => chip.getAttribute('data-kind'))).toEqual(['image', 'file'])
    // In the storage at once: main has them no more.
    expect(localStorage.getItem(`worfy.draft:node:${PROJECT.id}/${NODE}`)).toBe('then the docs\nand the tests\n\nthen the notes\n\ntyped')
    await submit()
    await vi.waitFor(() => expect(sentTexts()).toEqual(['then the docs\nand the tests\n\nthen the notes\n\ntyped']))
    // The image's bytes are read back from main's copy first.
    expect((called('agent.send')[0] as { attachments: Attachment[] }).attachments).toMatchObject([{ name: 'a.png', data: 'AAAA' }, { name: 'b.txt' }])
  })

  it('an older worfy on the Linked machine does not give them back: the field gets what this window knows of the queue', async () => {
    views = [{ ...view('live-1'), backgroundTasks: 1 }]
    queued = [{ id: 'q1', text: 'then the docs' }, { id: 'q2', text: 'worfy: continue', own: true }]
    closeAnswer = () => Promise.resolve({ ok: true, value: undefined })
    await mountRunning()
    await click(screen.getByTestId('session-node-close'))
    await click(screen.getByTestId('end-tasks-confirm'))
    expect(input().value).toBe('then the docs')
  })

  it('the link lost the answer: the field gets them, and says they may have been sent; a second press puts in nothing more', async () => {
    views = [{ ...view('live-1'), backgroundTasks: 1 }]
    queued = [{ id: 'q1', text: 'then the docs' }]
    closeAnswer = () => Promise.resolve({ ok: false, error: 'sessions.close: Mini did not answer in time' })
    await mountRunning()
    for (let press = 0; press < 2; press += 1) {
      await click(screen.getByTestId('session-node-close'))
      await click(screen.getByTestId('end-tasks-confirm'))
      expect(input().value).toBe('then the docs')
    }
    expect(screen.getByTestId('session-node-error').textContent).toContain('May have been sent')
  })

  it.each([
    ['an older worfy on the Linked machine', { ok: true, value: undefined }, null],
    ['the link lost the answer', { ok: false, error: 'sessions.close: Mini did not answer in time' }, 'May have been sent'],
  ])('no background task, and the queue filled before this window opened: the Node asks main for it (%s)', async (_case, answer, said) => {
    queued = [{ id: 'q1', text: 'then the docs' }]
    closeAnswer = () => Promise.resolve(answer)
    await mountRunning()
    await click(screen.getByTestId('session-node-close'))
    expect(input().value).toBe('then the docs')
    if (said !== null) expect(screen.getByTestId('session-node-error').textContent).toContain(said)
  })

  it('the link lost the answer, and the next Close brings the messages: their files come, the text stands once', async () => {
    queued = [{ id: 'q1', text: 'then the docs' }]
    closeAnswer = () => Promise.resolve({ ok: false, error: 'sessions.close: Mini is unreachable' })
    await mountRunning()
    await click(screen.getByTestId('session-node-close'))
    const file = { kind: 'file', name: 'b.txt', path: '/data/attachments/b.txt', size: 5, copied: true }
    closeAnswer = () => Promise.resolve({ ok: true, value: { messages: [{ text: 'then the docs', attachments: [{ attachment: file }] }, { text: 'and the tests', attachments: [] }] } })
    await click(screen.getByTestId('session-node-close'))
    expect(input().value).toBe('then the docs\n\nand the tests')
    expect(chips()).toHaveLength(1)
  })

  it('the link lost the answers to a send with a file and to the Close after it: the text and the file stand once, then and after the next Close (worfy-polish ticket 592)', async () => {
    const own = 'look at it\n\nAttached files: /own/b.txt'
    sendAnswer = () => Promise.resolve({ ok: false, error: 'agent.send: Mini did not answer in time' })
    // It reached main all the same, and waits in the queue there.
    queued = [{ id: 'q1', text: `${own}\n\nAttached files: /data/attachments/notes.txt` }]
    closeAnswer = () => Promise.resolve({ ok: false, error: 'sessions.close: Mini is unreachable' })
    const element = await mountRunning()
    await drop(element, [text()])
    await vi.waitFor(() => expect(chips()).toHaveLength(1), { timeout: ms(10_000) })
    fireEvent.change(input(), { target: { value: own } })
    await submit()
    await vi.waitFor(() => expect(input().value).toBe(own), { timeout: ms(10_000) })
    await click(screen.getByTestId('session-node-close'))
    expect(input().value).toBe(own)
    expect(chips()).toHaveLength(1)
    closeAnswer = () => Promise.resolve({ ok: true, value: { messages: [{ text: own, attachments: [{ attachment: { kind: 'file', name: 'notes.txt', path: '/data/attachments/notes.txt', size: 5, copied: true } }] }] } })
    await click(screen.getByTestId('session-node-close'))
    expect(input().value).toBe(own)
    expect(chips()).toHaveLength(1)
  })

  // As a window loaded again after the link came back: the drafts are read from its storage.
  const loadedAgain = async () => {
    ;(await import('../../src/renderer/session/drafts')).flushDrafts()
    cleanup()
    vi.resetModules()
    await mountRunning()
  }

  it('the window loaded again between the lost answer and the next Close: the messages stand in the order they were sent, and the line of the files goes as they come (worfy-polish ticket 581)', async () => {
    const file = { kind: 'file', name: 'b.txt', path: '/data/attachments/b.txt', size: 5, copied: true }
    queued = [{ id: 'q1', text: 'one\n\nAttached files: /data/attachments/b.txt' }, { id: 'q2', text: 'two' }]
    closeAnswer = () => Promise.resolve({ ok: false, error: 'sessions.close: Mini is unreachable' })
    await mountRunning()
    await click(screen.getByTestId('session-node-close'))
    await loadedAgain()
    expect(input().value).toBe('one\n\nAttached files: /data/attachments/b.txt\n\ntwo')
    closeAnswer = () => Promise.resolve({ ok: true, value: { messages: [{ text: 'one', attachments: [{ attachment: file }] }, { text: 'two', attachments: [] }, { text: 'three', attachments: [] }] } })
    await click(screen.getByTestId('session-node-close'))
    expect(input().value).toBe('one\n\ntwo\n\nthree')
    expect(chips()).toHaveLength(1)
  })

  describe('Close before main said what waits in the queue (worfy-polish ticket 581)', () => {
    const LOST = { ok: false, error: 'sessions.close: Mini did not answer in time' }
    const MAY_BE_LOST = 'Messages that waited in the queue may be lost: check the transcript'
    const said = () => screen.queryByTestId('session-node-error')?.textContent ?? ''

    it.each([['the link lost the answer', LOST], ['an older worfy there does not give them back', { ok: true, value: undefined }]])('%s: the Node says they may be lost, also in a window loaded again, until the next message goes', async (_case, answer) => {
      queued = null
      closeAnswer = () => Promise.resolve(answer)
      await mountRunning()
      await click(screen.getByTestId('session-node-close'))
      expect(said()).toContain(MAY_BE_LOST)
      expect(input().value).toBe('')
      await loadedAgain()
      expect(said()).toBe(MAY_BE_LOST)
      fireEvent.change(input(), { target: { value: 'go on' } })
      expect(said()).toBe(MAY_BE_LOST)
      await submit()
      await vi.waitFor(() => expect(sentTexts()).toEqual(['go on']), { timeout: ms(10_000) })
      expect(said()).toBe('')
    })

    it('the line stays when the Session answers its queue again or the next Close brings one: it may have been closed and resumed under its id since', async () => {
      queued = null
      closeAnswer = () => Promise.resolve(LOST)
      await mountRunning()
      await click(screen.getByTestId('session-node-close'))
      queued = [{ id: 'q1', text: 'asked after Resume' }]
      const asked = called('agent.controls').length
      await loadedAgain()
      await vi.waitFor(() => expect(called('agent.controls').length).toBeGreaterThan(asked), { timeout: ms(10_000) })
      await act(async () => undefined)
      expect(said()).toBe(MAY_BE_LOST)
      closeAnswer = () => Promise.resolve({ ok: true, value: { messages: [{ text: 'asked after Resume', attachments: [] }] } })
      await click(screen.getByTestId('session-node-close'))
      expect([input().value, said()]).toEqual(['asked after Resume', MAY_BE_LOST])
    })

    it('main refused the close: the queue is as it was, and the Node says only why', async () => {
      queued = null
      closeAnswer = () => Promise.resolve({ ok: false, error: 'The Session is in a turn: Interrupt it before closing' })
      await mountRunning()
      await click(screen.getByTestId('session-node-close'))
      expect(said()).toBe('The Session is in a turn: Interrupt it before closing')
    })
  })

  // jsdom lays nothing out: looked at in pictures of 300x120 and 240x140, and this keeps what they rest on.
  it('on a low Node the reason has its place before the files and the field, which give way to it (worfy-polish ticket 581)', async () => {
    sendAnswer = () => Promise.resolve({ ok: false, error: 'agent.send: Mini did not answer in time' })
    await mountRunning()
    await drop(screen.getByTestId('session-node'), [text('b.txt')])
    await vi.waitFor(() => expect(chips()).toHaveLength(1), { timeout: ms(10_000) })
    fireEvent.change(input(), { target: { value: 'one\ntwo\nthree' } })
    await submit()
    const reason = await vi.waitFor(() => screen.getByTestId('session-node-error'), { timeout: ms(10_000) })
    expect(reason.textContent).toBe('May have been sent: check the transcript before sending again')
    const row = chips()[0]!.closest<HTMLElement>('.nowheel')!
    const node = screen.getByTestId('session-node')
    // Each is a row of the Node itself, so none lies over another.
    expect([reason, row, input().form!].map((each) => [...node.children].indexOf(each))).toEqual([2, 3, 4])
    const shrink = (each: HTMLElement) => Number(each.style.flexShrink)
    expect(shrink(input().form!)).toBeGreaterThan(shrink(row))
    expect(shrink(row)).toBeGreaterThan(shrink(reason))
    expect([reason, row, input().form!].map((each) => each.style.minHeight)).toEqual(['16px', '0px', '24px'])
  })

  it('files that do not fit in a low Node are counted beside Send, with their names; with room for them the count goes', async () => {
    let tell: () => void = () => undefined
    let height = 0
    vi.stubGlobal('ResizeObserver', class {
      constructor(told: () => void) {
        tell = told
      }
      observe() {}
      disconnect() {}
    })
    const clientHeight = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => height)
    try {
      await mountRunning()
      await drop(screen.getByTestId('session-node'), [text('a.txt')])
      await vi.waitFor(() => expect(chips()).toHaveLength(1), { timeout: ms(10_000) })
      act(() => tell())
      expect([screen.getByTestId('session-node-files').textContent, screen.getByTestId('session-node-files').title]).toEqual(['1 file', 'a.txt'])
      await drop(screen.getByTestId('session-node'), [text('b.txt')])
      await vi.waitFor(() => expect(chips()).toHaveLength(2), { timeout: ms(10_000) })
      expect(screen.getByTestId('session-node-files').textContent).toBe('2 files')
      height = 24
      act(() => tell())
      expect(screen.queryByTestId('session-node-files')).toBeNull()
    } finally {
      clientHeight.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  // jsdom lays nothing out: the sizes were looked at in pictures of 300x120 and 240x140, and this keeps what they rest on.
  it('on a low Node the field and the files give way to the message beside them; the wheel turns the field, the placeholder takes one line', async () => {
    const file = { kind: 'file', name: 'b.txt', path: '/data/attachments/b.txt', size: 5, copied: true }
    closeAnswer = () => Promise.resolve({ ok: true, value: { messages: [{ text: 'then the docs', attachments: [{ attachment: file }] }, { text: '/compact', attachments: [] }] } })
    await mountRunning()
    expect([input().className, input().style.whiteSpace]).toEqual(['nowheel', 'nowrap'])
    await click(screen.getByTestId('session-node-close'))
    expect(screen.getByTestId('apart-message-text').textContent).toBe('/compact')
    expect(input().style.whiteSpace).toBe('')
    const row = chips()[0]!.closest<HTMLElement>('.nowheel')!
    expect([input().form!.style, row.style].map((each) => [each.flexShrink, each.minHeight])).toEqual([['1', '24px'], ['1', '32px']])
    const { readFileSync } = await import('node:fs')
    const css = readFileSync('src/renderer/session/session.css', 'utf8')
    expect(/^\.w-aparts\[data-compact\] \{[^}]*min-height: (\d+)px/mu.exec(css)?.[1]).toBe('24')
  })

  it('refused by main, nothing comes into the field: the queue still has them', async () => {
    queued = [{ id: 'q1', text: 'then the docs' }]
    closeAnswer = () => Promise.resolve({ ok: false, error: 'The Session is in a turn: Interrupt it before closing' })
    await mountRunning()
    await click(screen.getByTestId('session-node-close'))
    expect(input().value).toBe('')
    expect(screen.getByTestId('session-node-error').textContent).toBe('The Session is in a turn: Interrupt it before closing')
  })

  it('the question names the person\'s messages, and stands alone in the Node with both buttons', async () => {
    views = [{ ...view('live-1'), backgroundTasks: 2 }]
    queued = [{ id: 'q1', text: 'one' }, { id: 'q2', text: 'worfy: continue', own: true }, { id: 'q3', text: 'two' }, { id: 'q4', text: 'a Run', run: 'run-1' }]
    await mountRunning()
    await click(screen.getByTestId('session-node-close'))
    await vi.waitFor(() => expect(screen.getByTestId('end-tasks-queue').textContent).toBe('2 queued messages go back to the field of this Node'))
    expect(screen.getByTestId('end-tasks-text').textContent).toMatch(/^2 running background tasks would end\./)
    // Nothing else shares the 112 px under the header of the smallest Node.
    const node = screen.getByTestId('session-node')
    expect([...node.children].slice([...node.children].findIndex((each) => each.getAttribute('data-testid') === 'session-node-header') + 1)).toEqual([question()])
    expect(screen.getByTestId('end-tasks-text').style.overflow).toBe('auto')
    expect((screen.getByTestId('end-tasks-confirm').parentElement as HTMLElement).style.flex).toBe('0 0 auto')
    await click(screen.getByTestId('end-tasks-cancel'))
    expect(input()).toBeDefined()
  })

  it('«Close anyway», and Close, take no second press while the close is on its way', async () => {
    views = [{ ...view('live-1'), backgroundTasks: 1 }]
    const answer = holdClose()
    await mountRunning()
    await click(screen.getByTestId('session-node-close'))
    for (let press = 0; press < 2; press += 1) await click(screen.getByTestId('end-tasks-confirm'))
    await click(screen.getByTestId('end-tasks-cancel'))
    await click(screen.getByTestId('session-node-close'))
    expect(called('sessions.close')).toHaveLength(1)
    expect(question()?.getAttribute('aria-busy')).toBe('true')
    await answer({ ok: false, error: 'not now' })
    expect(question()).toBeNull()
    expect(screen.getByTestId('session-node-error').textContent).toBe('not now')
    // It may be pressed again.
    await click(screen.getByTestId('session-node-close'))
    await click(screen.getByTestId('end-tasks-confirm'))
    expect(called('sessions.close')).toHaveLength(2)
    await answer({ ok: true, value: { messages: [] } })
  })

  it('Close without a question takes no second press either: one that came late would name a Session that is gone', async () => {
    const answer = holdClose()
    await mountRunning()
    for (let press = 0; press < 2; press += 1) await click(screen.getByTestId('session-node-close'))
    expect(called('sessions.close')).toHaveLength(1)
    await answer({ ok: true, value: { messages: [] } })
  })

  it('Enter sends from the field, Shift+Enter and a composition do not', async () => {
    await mountRunning()
    fireEvent.change(input(), { target: { value: 'go on' } })
    // Taken by the field itself (a new line, the word composed), so no send follows.
    const taken = async (init: KeyboardEventInit): Promise<boolean> => {
      let kept = false
      await act(async () => void (kept = fireEvent.keyDown(input(), { key: 'Enter', ...init })))
      return kept
    }
    expect([await taken({ shiftKey: true }), await taken({ isComposing: true })]).toEqual([true, true])
    expect(sentTexts()).toEqual([])
    expect(await taken({})).toBe(false)
    await vi.waitFor(() => expect(sentTexts()).toEqual(['go on']), { timeout: ms(10_000) })
  })
})
