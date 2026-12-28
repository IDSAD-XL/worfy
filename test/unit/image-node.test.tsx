// The image Node (src/renderer/canvas/nodes/ImageNode.tsx) and what makes it (canvas/image-drop.ts),
// worfy-canvas ticket 23: the card resizes freely and apart in width and height, the image is
// fitted inside it whole and centred (object-fit: contain) at any proportions; a new Node starts at
// the image's natural size, its longer side at most 480 px, never enlarged. An image that does not
// load says why, as main tells it (worfy-canvas ticket 24); on a Linked machine's Canvas the image
// has no resize handles and the selection's Delete leaves it alone.
import { act, render, screen } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deletableNodes } from '../../src/renderer/canvas/history'
import { IMAGE_CASCADE_STEP, IMAGE_MAX_SIDE, IMAGE_MIN_SIDE, addImages, initialImageSize, type ImageDropDeps } from '../../src/renderer/canvas/image-drop'
import type { CanvasNodeProps } from '../../src/renderer/canvas/nodes/index'
import { LayoutOpsContext, type LayoutOps } from '../../src/renderer/canvas/useLayout'
import { CANVAS_IMAGE_LIMIT_BYTES, type CanvasImageResult } from '../../src/shared/ipc/canvas-images'
import type { IpcResult } from '../../src/shared/ipc/channels'
import type { ImageStatus } from '../../src/shared/ipc/images'
import type { LinkedMachineInfo } from '../../src/shared/ipc/linked'
import type { LayoutNode, LayoutOpInput } from '../../src/shared/layout/types'

const resizer = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }))
vi.mock('../../src/renderer/canvas/NodeResizeClamp', () => ({
  NodeResizeClamp: (props: Record<string, unknown>) => {
    resizer.props.push(props)
    return null
  },
}))
vi.mock('../../src/renderer/projects/useProjects', async (original) => ({
  ...(await original<typeof import('../../src/renderer/projects/useProjects')>()),
  useProjects: () => ({ projects: [{ id: 'demo-0a1b2c3d', name: 'demo', path: '/repo' }], activeId: 'demo-0a1b2c3d' }),
}))
/** What main says of a failed image (images.status), and whether the window shows a Linked machine. */
const imageMain = vi.hoisted(() => ({ status: 'missing' as ImageStatus, asked: [] as string[], linked: false, pending: [] as Promise<ImageStatus>[] }))
vi.mock('../../src/renderer/canvas/nodes/image-url', () => ({
  imageSrc: (projectId: string, file: string) => `test-image://${projectId}/${file}`,
  imageFailure: (src: string) => {
    imageMain.asked.push(src)
    return imageMain.pending.shift() ?? Promise.resolve(imageMain.status)
  },
  imagesOfLinkedMachine: () => imageMain.linked,
}))

const { default: ImageNode } = await import('../../src/renderer/canvas/nodes/ImageNode')
const { acceptLinkedState } = await import('../../src/renderer/projects/useProjects')

const FILE = `${'a'.repeat(32)}.png`

function renderNode(w: number, h: number, data: Record<string, unknown> = { file: FILE, width: 400, height: 200, mime: 'image/png' }) {
  const sent: LayoutOpInput[] = []
  const ops: LayoutOps = {
    apply: (op) => {
      sent.push(op)
      return Promise.resolve()
    },
  }
  const props = { id: 'pic', data: { node: { id: 'pic', kind: 'image', x: 0, y: 0, w, h, data } }, selected: true, width: w, height: h } as unknown as CanvasNodeProps
  const tree = (nodeProps: CanvasNodeProps) => (
    <ReactFlowProvider>
      <LayoutOpsContext.Provider value={ops}>
        <ImageNode {...nodeProps} />
      </LayoutOpsContext.Provider>
    </ReactFlowProvider>
  )
  const view = render(tree(props))
  /** Shows the same Node with other data, as a change of the Layout does. */
  const rerender = (next: Record<string, unknown>) => view.rerender(tree({ ...props, data: { node: { ...props.data.node, data: next } } } as CanvasNodeProps))
  return { sent, rerender }
}

beforeEach(() => {
  imageMain.status = 'missing'
  imageMain.asked.length = 0
  imageMain.linked = false
  imageMain.pending.length = 0
})

afterEach(() => {
  resizer.props.length = 0
  window.history.replaceState(null, '', '/')
})

/** Makes the image fail to load and waits for main's answer to images.status. */
async function failLoad(): Promise<void> {
  await act(async () => {
    screen.getByRole('img', { name: 'Image' }).dispatchEvent(new Event('error'))
    await Promise.resolve()
  })
}

describe('the image inside the card', () => {
  for (const [w, h] of [
    [1000, 50],
    [50, 1000],
    [400, 200],
  ] as const) {
    it(`is fitted whole and centred in a ${w} × ${h} card, never stretched`, () => {
      renderNode(w, h)
      const image = screen.getByRole('img', { name: 'Image' }) as HTMLImageElement
      expect(image.style.objectFit).toBe('contain')
      expect(image.style.objectPosition).toBe('center')
      expect(image.style.width).toBe('100%')
      expect(image.style.height).toBe('100%')
      expect(image.getAttribute('src')).toBe(`test-image://demo-0a1b2c3d/${FILE}`)
      // A press drags the Node, not the picture.
      expect(image.draggable).toBe(false)
    })
  }

  it('resizes width and height apart, down to its smallest size', async () => {
    const { sent } = renderNode(400, 200)
    const props = resizer.props.at(-1)!
    expect(props.keepAspectRatio).toBeFalsy()
    expect(props).toMatchObject({ isVisible: true, minWidth: IMAGE_MIN_SIDE, minHeight: IMAGE_MIN_SIDE })
    expect(IMAGE_MIN_SIDE).toBe(48)
    const onResizeEnd = props.onResizeEnd as (event: unknown, params: { x: number; y: number; width: number; height: number }) => void
    await act(async () => onResizeEnd({}, { x: 10, y: 20, width: 1000, height: 50 }))
    expect(sent).toEqual([{ op: 'resize', id: 'pic', x: 10, y: 20, w: 1000, h: 50 }])
  })

  it('shows "Image not available" when the file does not load, and for data that names no image file', () => {
    renderNode(200, 100)
    act(() => {
      screen.getByRole('img', { name: 'Image' }).dispatchEvent(new Event('error'))
    })
    expect(screen.getByRole('img', { name: 'Image not available' })).toBeTruthy()
    expect(screen.queryByRole('img', { name: 'Image' })).toBeNull()
  })

  it('tries again when the Node comes to show another file after a failed load', () => {
    const view = renderNode(200, 100)
    act(() => {
      screen.getByRole('img', { name: 'Image' }).dispatchEvent(new Event('error'))
    })
    expect(screen.queryByRole('img', { name: 'Image' })).toBeNull()
    const other = `${'b'.repeat(32)}.png`
    view.rerender({ file: other, width: 400, height: 200, mime: 'image/png' })
    expect(screen.getByRole('img', { name: 'Image' }).getAttribute('src')).toBe(`test-image://demo-0a1b2c3d/${other}`)
  })

  it('shows "Image not available" for data that is not an image file of the store', () => {
    renderNode(200, 100, { file: '../../etc/passwd', width: 1, height: 1, mime: 'image/png' })
    expect(screen.getByRole('img', { name: 'Image not available' })).toBeTruthy()
  })
})

describe('an image that does not load says why, as main tells it', () => {
  for (const [status, text] of [
    ['missing', 'Image not available'],
    ['ok', 'Image not available'],
    ['too-large', 'Image too large'],
    ['unreachable', 'Image not available: the Linked machine is not reachable'],
  ] as const) {
    it(`${status}: the plate says "${text}", not a broken image`, async () => {
      imageMain.status = status
      renderNode(200, 100)
      await failLoad()
      expect(screen.getByRole('img', { name: text }).textContent).toBe(text)
      expect(screen.queryByRole('img', { name: 'Image' })).toBeNull()
      expect(imageMain.asked).toEqual([`test-image://demo-0a1b2c3d/${FILE}`])
    })
  }

  it('a late answer for a file the Node no longer shows changes nothing', async () => {
    let answerFirst: (status: ImageStatus) => void = () => undefined
    imageMain.pending.push(new Promise<ImageStatus>((resolve) => (answerFirst = resolve)))
    const view = renderNode(200, 100)
    act(() => {
      screen.getByRole('img', { name: 'Image' }).dispatchEvent(new Event('error'))
    })
    // The Node comes to show another file, which fails too: main says it is missing.
    view.rerender({ file: `${'b'.repeat(32)}.png`, width: 400, height: 200, mime: 'image/png' })
    await failLoad()
    expect(screen.getByRole('img', { name: 'Image not available' })).toBeTruthy()
    // Then the answer for the first file comes: the plate stays the second file's.
    await act(async () => {
      answerFirst('too-large')
      await Promise.resolve()
    })
    expect(screen.getByRole('img', { name: 'Image not available' })).toBeTruthy()
    expect(screen.queryByRole('img', { name: 'Image' })).toBeNull()
    expect(imageMain.asked).toHaveLength(2)
  })
})

describe('an image of a Linked machine that did not load while the Machine was out of reach', () => {
  const M = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b'
  const OTHER = '7a1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b'
  const PLATE = 'Image not available: the Linked machine is not reachable'
  // One counter for the file: the window keeps the state with the highest revision.
  let revision = 0
  /** main tells the window what it knows of its Linked machines (`linked.changed`). */
  const tell = (over: Partial<LinkedMachineInfo> = {}, machines: LinkedMachineInfo[] = []) =>
    act(() => acceptLinkedState({ revision: (revision += 1), machines: [{ id: M, online: true, sharing: 'yes', readOnly: false, epoch: 1, ...over }, ...machines] }))
  const picture = () => screen.queryByRole('img', { name: 'Image' })

  beforeEach(() => {
    window.history.replaceState(null, '', `/?machine=${M}`)
    imageMain.linked = true
    imageMain.status = 'unreachable'
    tell()
  })

  it('loads again by itself once the Machine is back over the same epoch, when the window does not load again', async () => {
    renderNode(200, 100)
    tell({ online: false })
    await failLoad()
    expect(screen.getByRole('img', { name: PLATE })).toBeTruthy()
    tell({ online: false })
    expect(picture()).toBeNull()
    tell()
    expect(picture()?.getAttribute('src')).toBe(`test-image://demo-0a1b2c3d/${FILE}`)
    expect(screen.queryByRole('img', { name: PLATE })).toBeNull()
    // The link broke off again: the picture that loads now is not taken away, and a second failure waits for the next return.
    tell({ online: false })
    expect(picture()).not.toBeNull()
    await failLoad()
    expect(screen.getByRole('img', { name: PLATE })).toBeTruthy()
    tell()
    expect(picture()).not.toBeNull()
  })

  it('one failure, one question to main at once', async () => {
    renderNode(200, 100)
    await failLoad()
    expect(screen.getByRole('img', { name: PLATE })).toBeTruthy()
    expect(imageMain.asked).toHaveLength(1)
  })

  describe('the Machine was silent and the link held, so no news of the link comes (worfy-polish ticket 485)', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })
    const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms))

    it('main is asked again every 30 seconds, the plate stays meanwhile, and the image loads once the Machine answers', async () => {
      renderNode(200, 100)
      await failLoad()
      await wait(29_000)
      expect(imageMain.asked).toHaveLength(1)
      await wait(31_000)
      expect(imageMain.asked).toHaveLength(3)
      expect(screen.getByRole('img', { name: PLATE })).toBeTruthy()
      imageMain.status = 'ok'
      await wait(30_000)
      expect(picture()).not.toBeNull()
      // It shows: nothing more is asked.
      await wait(90_000)
      expect(imageMain.asked).toHaveLength(4)
    })

    it('the Machine answers that the image is gone: the plate says so, and nothing more is asked', async () => {
      renderNode(200, 100)
      await failLoad()
      imageMain.status = 'missing'
      await wait(30_000)
      expect(screen.getByRole('img', { name: 'Image not available' })).toBeTruthy()
      await wait(90_000)
      expect(imageMain.asked).toHaveLength(2)
    })

    it('a question still open when the link brought the image back is not heard, and starts no other', async () => {
      let say: (status: ImageStatus) => void = () => undefined
      renderNode(200, 100)
      await failLoad()
      imageMain.pending.push(new Promise<ImageStatus>((resolve) => (say = resolve)))
      await wait(30_000)
      tell()
      expect(picture()).not.toBeNull()
      await act(async () => {
        say('unreachable')
        await Promise.resolve()
      })
      expect(picture()).not.toBeNull()
      await wait(90_000)
      expect(imageMain.asked).toHaveLength(2)
    })

    it('a Machine that is offline is not asked: its return is news of the link', async () => {
      renderNode(200, 100)
      tell({ online: false })
      await failLoad()
      await wait(90_000)
      expect(imageMain.asked).toHaveLength(1)
    })
  })

  it('a Machine that is online but stopped sharing its Projects is not asked', async () => {
    renderNode(200, 100)
    await failLoad()
    tell({ sharing: 'no' })
    expect(picture()).toBeNull()
  })

  it('another Linked machine that is online says nothing of this one', async () => {
    renderNode(200, 100)
    tell({ online: false })
    await failLoad()
    tell({ online: false }, [{ id: OTHER, online: true, sharing: 'yes', readOnly: false, epoch: 1 }])
    expect(picture()).toBeNull()
  })

  it('main serves the image a moment after the load failed: it loads once more at once, and only once', async () => {
    imageMain.status = 'ok'
    renderNode(200, 100)
    await failLoad()
    expect(picture()).not.toBeNull()
    await failLoad()
    expect(picture()).toBeNull()
    expect(screen.getByRole('img', { name: 'Image not available' })).toBeTruthy()
    expect(imageMain.asked).toHaveLength(2)
    // News of the link is a new reason to try, with one more load of its own.
    tell()
    expect(picture()).not.toBeNull()
    await failLoad()
    expect(picture()).not.toBeNull()
    await failLoad()
    expect(picture()).toBeNull()
  })

  it('the Machine came back before main said why: it loads again as soon as main has', async () => {
    let say: (status: ImageStatus) => void = () => undefined
    imageMain.pending.push(new Promise<ImageStatus>((resolve) => (say = resolve)))
    renderNode(200, 100)
    tell({ online: false })
    await failLoad()
    tell()
    expect(picture()).toBeNull()
    // The question waited for the link too, and main serves the image by then.
    await act(async () => {
      say('ok')
      await Promise.resolve()
    })
    expect(picture()).not.toBeNull()
  })

  for (const [status, text] of [
    ['missing', 'Image not available'],
    ['too-large', 'Image too large'],
  ] as const) {
    it(`${status}: the plate stays "${text}" when the Machine comes back`, async () => {
      imageMain.status = status
      renderNode(200, 100)
      tell({ online: false })
      await failLoad()
      tell()
      expect(screen.getByRole('img', { name: text })).toBeTruthy()
      expect(picture()).toBeNull()
    })
  }
})

describe("on a Linked machine's Canvas the image is only shown", () => {
  it('has no resize handles there, and has them on this Machine', () => {
    imageMain.linked = true
    renderNode(400, 200)
    expect(resizer.props).toEqual([])
    expect(screen.getByRole('img', { name: 'Image' })).toBeTruthy()
    imageMain.linked = false
    renderNode(400, 200)
    expect(resizer.props.at(-1)).toMatchObject({ isVisible: true })
  })

  it("the selection's Delete leaves an image alone in a window on a Linked machine, and takes it on this Machine", () => {
    const node = (id: string, kind: string): LayoutNode => ({ id, kind, x: 0, y: 0, w: 10, h: 10, hidden: false, locked: false, pinned: false, tags: [], data: {} }) as LayoutNode
    const selection = [node('pic', 'image'), node('n1', 'note')]
    expect(deletableNodes(selection).map(({ id }) => id)).toEqual(['pic', 'n1'])
    window.history.replaceState(null, '', '/?machine=6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b')
    expect(deletableNodes(selection).map(({ id }) => id)).toEqual(['n1'])
  })
})

describe('the size a new image Node starts at', () => {
  it('a big image is scaled down to 480 px on its longer side, keeping its proportions', () => {
    expect(IMAGE_MAX_SIDE).toBe(480)
    expect(initialImageSize(4000, 1000)).toEqual({ w: 480, h: 120 })
    expect(initialImageSize(1000, 4000)).toEqual({ w: 120, h: 480 })
    expect(initialImageSize(1920, 1080)).toEqual({ w: 480, h: 270 })
    expect(initialImageSize(481, 481)).toEqual({ w: 480, h: 480 })
  })

  it('a small image keeps its natural size: it is never enlarged', () => {
    expect(initialImageSize(300, 200)).toEqual({ w: 300, h: 200 })
    expect(initialImageSize(480, 100)).toEqual({ w: 480, h: 100 })
  })

  it('no side is below the smallest size', () => {
    expect(initialImageSize(5000, 3)).toEqual({ w: 480, h: 48 })
    expect(initialImageSize(10, 10)).toEqual({ w: 48, h: 48 })
  })
})

describe('addImages: pasted and dropped files become image Nodes', () => {
  const stored = (n: number, width = 400, height = 200): IpcResult<CanvasImageResult> => ({
    ok: true,
    value: { ok: true, image: { file: `${String(n).repeat(32)}.png`, width, height, mime: 'image/png' } },
  })

  function deps(answers: IpcResult<CanvasImageResult>[], layoutRefusals: (string | undefined)[] = []) {
    const sent: { op: LayoutOpInput; group: unknown }[] = []
    const refused: string[] = []
    const read = vi.fn((file: File) => Promise.resolve(`data-of-${file.name}`))
    const store = vi.fn<ImageDropDeps['store']>(() => Promise.resolve(answers.shift()!))
    const value: ImageDropDeps = {
      projectId: 'demo-0a1b2c3d',
      ops: {
        apply: (op, group) => {
          sent.push({ op, group })
          return Promise.resolve(layoutRefusals.shift())
        },
      },
      store,
      refuse: (message) => refused.push(message),
      read,
    }
    return { value, sent, refused, read, store }
  }

  const file = (name: string, bytes = 10) => new File([new Uint8Array(bytes)], name, { type: 'image/png' })

  it('each file is a Node centred on the point, the next ones cascading right and down, in one undo step', async () => {
    const d = deps([stored(1), stored(2, 1000, 4000)])
    expect(await addImages([file('a.png'), file('b.png')], { x: 500, y: 300 }, d.value)).toBe(2)
    expect(d.store.mock.calls.map(([input]) => input)).toEqual([
      { projectId: 'demo-0a1b2c3d', name: 'a.png', data: 'data-of-a.png' },
      { projectId: 'demo-0a1b2c3d', name: 'b.png', data: 'data-of-b.png' },
    ])
    expect(d.sent.map(({ op }) => op)).toEqual([
      { op: 'create', node: { kind: 'image', x: 300, y: 200, w: 400, h: 200, data: { file: `${'1'.repeat(32)}.png`, width: 400, height: 200, mime: 'image/png' } } },
      {
        op: 'create',
        node: { kind: 'image', x: 500 - 60 + IMAGE_CASCADE_STEP, y: 300 - 240 + IMAGE_CASCADE_STEP, w: 120, h: 480, data: { file: `${'2'.repeat(32)}.png`, width: 1000, height: 4000, mime: 'image/png' } },
      },
    ])
    expect(d.sent[0]!.group).toBeDefined()
    expect(d.sent[1]!.group).toBe(d.sent[0]!.group)
    expect(d.refused).toEqual([])
  })

  it('a file over 20 MB is refused before it is read; the other files still go on, without a gap in the cascade', async () => {
    const d = deps([stored(3)])
    const huge = { name: 'huge.png', size: CANVAS_IMAGE_LIMIT_BYTES + 1, type: 'image/png' } as File
    expect(await addImages([huge, file('ok.png')], { x: 0, y: 0 }, d.value)).toBe(1)
    expect(d.refused).toEqual(['huge.png is too large: images on the canvas go up to 20 MB'])
    expect(d.read).toHaveBeenCalledTimes(1)
    expect(d.sent[0]!.op).toMatchObject({ node: { x: -200, y: -100 } })
  })

  it("main's refusal is shown and makes no Node; so is a failed call", async () => {
    const d = deps([
      { ok: true, value: { ok: false, error: 'logo.svg is an SVG image, which the canvas does not take: use a PNG, JPEG, GIF or WebP' } },
      { ok: false, error: 'canvasImage.add failed: the disk is full' },
    ])
    expect(await addImages([file('logo.svg'), file('x.png')], { x: 0, y: 0 }, d.value)).toBe(0)
    expect(d.sent).toEqual([])
    expect(d.refused).toEqual(['logo.svg is an SVG image, which the canvas does not take: use a PNG, JPEG, GIF or WebP', 'x.png could not be added: the disk is full'])
  })

  it('a Node main refuses to create is said and not counted: the next image takes its place (worfy-polish ticket 542)', async () => {
    const d = deps([stored(1), stored(2)], ['Mini is unreachable'])
    expect(await addImages([file('a.png'), file('b.png')], { x: 0, y: 0 }, d.value)).toBe(1)
    expect(d.refused).toEqual(['a.png could not be added: Mini is unreachable'])
    expect(d.sent.map(({ op }) => op)).toMatchObject([{ node: { x: -200, y: -100 } }, { node: { x: -200, y: -100 } }])
  })

  it('a pasted image without a name is called "Pasted image"; a file that cannot be read is refused', async () => {
    const d = deps([stored(4)])
    d.read.mockImplementationOnce(() => Promise.reject(new Error('broken.png could not be read')))
    expect(await addImages([file('broken.png'), file('')], { x: 0, y: 0 }, d.value)).toBe(1)
    expect(d.refused).toEqual(['broken.png could not be read'])
    expect(d.store.mock.calls[0]![0].name).toBe('Pasted image')
  })
})
