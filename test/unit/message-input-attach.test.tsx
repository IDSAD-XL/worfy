// "+" of the input field in a window on a Linked machine and in a window on this Machine (worfy-link
// ticket 12; ADR-0053, Q14). In a window on Linked machine M the file dialog is this Machine's: "+"
// opens a hidden <input type="file">, and the chosen files go to M as bytes (`agent.attach`,
// source `dropped`), the way a dropped file does. M's own dialog (`agent.attachPick`) is never
// called. In a window on this Machine "+" calls `agent.attachPick`, as before.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FILE_COPY_LIMIT_BYTES, fileTooLarge, imageTooLarge, tooManyAttachments, type Attachment, type AttachmentSource } from '../../src/shared/agent/attachments'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { pastedImages, WAIT_FOR_IMAGES } from '../../src/renderer/session/attach-files'
// Each test imports the field anew (mount), after its window's address is set. This first import compiles the field and all
// it imports, 8 s of work on a loaded Mac, while the file loads; the imports in the tests then find it compiled.
import '../../src/renderer/session/MessageInput'
import type { MessageInputHandle, OutgoingMessage } from '../../src/renderer/session/MessageInput'

const M = 'machine-m'

/** What reached this Machine's preload: the channel, and for `linked.invoke` the channel on M. */
const asked: { channel: string; input: unknown }[] = []
/** The channels called on M through `linked.invoke`, with their input. */
const onM: { channel: string; input: unknown }[] = []

/** M's answer to `agent.attach`: a `.png` taken as an image with the bytes it came with, any other source as a copy in M's data folder. */
function attachOnM(input: { sources: AttachmentSource[] }) {
  return {
    results: input.sources.map((source) => {
      const name = source.kind === 'path' ? source.path : source.name
      const attachment: Attachment =
        name.endsWith('.png') && source.kind === 'dropped'
          ? { kind: 'image', name, mediaType: 'image/png', size: 4, data: source.data }
          : { kind: 'file', name, path: `/data/m/attachments/${name}`, size: 5, copied: true }
      return { ok: true, attachment }
    }),
  }
}

beforeEach(() => {
  vi.resetModules()
  asked.length = 0
  onM.length = 0
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      if (channel === 'linked.invoke') {
        const call = input as { machine: string; channel: string; input: unknown }
        onM.push({ channel: call.channel, input: call.input })
        if (call.channel === 'agent.attach') return Promise.resolve({ ok: true, value: { ok: true, value: attachOnM(call.input as { sources: AttachmentSource[] }) } })
        return Promise.resolve({ ok: true, value: { ok: false, error: `${call.channel}: closed to a Linked machine` } })
      }
      if (channel === 'agent.attachPick') return Promise.resolve({ ok: true, value: { results: [] } })
      // A window on this Machine: its own main checks a dropped file, the way M does.
      if (channel === 'agent.attach') return Promise.resolve({ ok: true, value: attachOnM(input as { sources: AttachmentSource[] }) })
      return Promise.resolve({ ok: false, error: `no ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

/** The field's handle: what the chat around it calls with dropped files (session/chat-drop.tsx). */
const input = createRef<MessageInputHandle>()

async function mount(machine: string | null) {
  window.history.replaceState(null, '', machine === null ? '/' : `/?machine=${machine}&project=p-00000001`)
  const { MessageInput } = await import('../../src/renderer/session/MessageInput')
  render(<MessageInput ref={input} sessionId="s" busy={false} history={[]} recipient="Orchestrator" onSend={() => Promise.resolve(null)} onInterrupt={() => undefined} />)
}

const fileInput = () => screen.queryByTestId('input-attach-file') as HTMLInputElement | null

/** Chooses `files` in the hidden input, as the OS dialog of this Machine would. */
async function choose(files: File[]) {
  const input = fileInput()
  if (input === null) throw new Error('no hidden file input')
  await act(async () => {
    fireEvent.change(input, { target: { files } })
  })
}

const named = (name: string, text = 'hello') => new File([text], name, { type: 'text/plain' })

/** The calls of `agent.attachPick`, on this Machine or on M. */
const picks = () => [...asked.filter((each) => each.channel === 'agent.attachPick'), ...onM.filter((each) => each.channel === 'agent.attachPick')]

describe('"+" in a window on a Linked machine', () => {
  it('opens a hidden file input instead of calling agent.attachPick', async () => {
    await mount(M)
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined)
    await act(async () => {
      fireEvent.click(screen.getByTestId('input-attach'))
    })
    expect(picks()).toEqual([])
    const input = fileInput()
    expect(input).not.toBeNull()
    expect(input?.type).toBe('file')
    expect(input?.multiple).toBe(true)
    expect(click).toHaveBeenCalledTimes(1)
    expect(click.mock.contexts[0]).toBe(input)
  })

  it('sends the chosen files to M as `dropped` sources in base64, and shows their chips', async () => {
    await mount(M)
    await choose([named('a.txt', 'hello'), named('b.txt', 'world')])
    await vi.waitFor(() => expect(screen.getAllByTestId('attachment-chip')).toHaveLength(2))
    const attach = onM.filter((each) => each.channel === 'agent.attach')
    expect(attach).toEqual([
      {
        channel: 'agent.attach',
        input: {
          sessionId: 's',
          sources: [
            { kind: 'dropped', name: 'a.txt', data: btoa('hello') },
            { kind: 'dropped', name: 'b.txt', data: btoa('world') },
          ],
        },
      },
    ])
    expect(picks()).toEqual([])
  })

  it('refuses a file over 20 MB before reading it, with fileTooLarge', async () => {
    await mount(M)
    const big = named('big.bin')
    Object.defineProperty(big, 'size', { value: FILE_COPY_LIMIT_BYTES + 1 })
    const read = vi.spyOn(FileReader.prototype, 'readAsDataURL')
    await choose([big, named('small.txt')])
    await vi.waitFor(() => expect(screen.getByTestId('input-error').textContent).toBe(fileTooLarge('big.bin')))
    // Only the small file was read and sent.
    expect(read).toHaveBeenCalledTimes(1)
    const sources = onM.flatMap((each) => (each.channel === 'agent.attach' ? (each.input as { sources: AttachmentSource[] }).sources : []))
    expect(sources.map((source) => (source.kind === 'path' ? source.path : source.name))).toEqual(['small.txt'])
  })

  it('of 21 files takes 20 and refuses the last with tooManyAttachments', async () => {
    await mount(M)
    const files = Array.from({ length: 21 }, (_, index) => named(`f${index}.txt`))
    await choose(files)
    await vi.waitFor(() => expect(screen.getAllByTestId('attachment-chip')).toHaveLength(20))
    expect(screen.getByTestId('input-error').textContent).toBe(tooManyAttachments(['f20.txt']))
    const sources = onM.flatMap((each) => (each.channel === 'agent.attach' ? (each.input as { sources: AttachmentSource[] }).sources : []))
    expect(sources).toHaveLength(20)
  })

  it('choosing the same file again attaches it again: the input is emptied after each choice', async () => {
    await mount(M)
    await choose([named('a.txt')])
    await vi.waitFor(() => expect(screen.getAllByTestId('attachment-chip')).toHaveLength(1))
    expect(fileInput()?.value).toBe('')
  })
})

describe('"+" in a window on this Machine', () => {
  it('calls agent.attachPick, as before, and has no hidden file input', async () => {
    await mount(null)
    await act(async () => {
      fireEvent.click(screen.getByTestId('input-attach'))
    })
    await vi.waitFor(() => expect(asked.filter((each) => each.channel === 'agent.attachPick')).toEqual([{ channel: 'agent.attachPick', input: { sessionId: 's' } }]))
    expect(fileInput()).toBeNull()
    expect(onM).toEqual([])
  })
})

// Files dropped on the chat go the same way as chosen ones (session/attach-files.ts, shared with the
// Session Node): the chat hands them to the field (worfy-ui ticket 28), read here, checked by
// `agent.attach`, shown as chips.
describe('files dropped on the chat', () => {
  async function drop(files: File[]) {
    await act(async () => {
      input.current?.drop(files)
    })
  }

  it('become chips after agent.attach checks them as `dropped` sources', async () => {
    await mount(null)
    await drop([named('a.txt', 'hello'), named('b.txt', 'world')])
    await vi.waitFor(() => expect(screen.getAllByTestId('attachment-chip')).toHaveLength(2))
    expect(asked.filter((each) => each.channel === 'agent.attach')).toEqual([
      {
        channel: 'agent.attach',
        input: {
          sessionId: 's',
          sources: [
            { kind: 'dropped', name: 'a.txt', data: btoa('hello') },
            { kind: 'dropped', name: 'b.txt', data: btoa('world') },
          ],
        },
      },
    ])
  })

  it('refuses an image over 20 MB with imageTooLarge and never asks main about it', async () => {
    await mount(null)
    const big = new File(['x'], 'shot.png', { type: 'image/png' })
    Object.defineProperty(big, 'size', { value: FILE_COPY_LIMIT_BYTES + 1 })
    await drop([big])
    await vi.waitFor(() => expect(screen.getByTestId('input-error').textContent).toBe(imageTooLarge('shot.png')))
    expect(screen.queryAllByTestId('attachment-chip')).toHaveLength(0)
    expect(asked.filter((each) => each.channel === 'agent.attach')).toEqual([])
  })
})

// A message never goes without a file still being read or checked, which would then wait in the field for the next one
// (worfy-polish ticket 432): Send says why, and the next press takes the file along.
describe('Send while a file is still being attached', () => {
  const DRAFT = 'chat:p-00000001/n-arriving'
  const shot = () => new File([new Uint8Array([137, 80, 78, 71])], 'shot.png', { type: 'image/png' })
  let sent: OutgoingMessage[]
  /** main's answer to `agent.attach` waits for it. */
  let answer: () => Promise<void>

  beforeEach(() => {
    localStorage.clear()
    sent = []
    let release: () => void = () => undefined
    const held = new Promise<void>((done) => (release = done))
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy as unknown as { invoke: (channel: string, input: unknown) => Promise<unknown> }
    const { invoke } = bridge
    bridge.invoke = async (channel, input) => {
      if (channel === 'agent.attach' || channel === 'agent.attachPick') await held
      return invoke(channel, input)
    }
    answer = () =>
      act(async () => {
        release()
        await new Promise((done) => setTimeout(done, 0))
      })
  })

  async function open(times = 1) {
    window.history.replaceState(null, '', '/')
    const { MessageInput } = await import('../../src/renderer/session/MessageInput')
    const send = (message: OutgoingMessage) => {
      sent.push(message)
      return Promise.resolve(null)
    }
    for (let each = 0; each < times; each += 1) render(<MessageInput sessionId="s" draft={DRAFT} busy={false} history={[]} recipient="Orchestrator" onSend={send} onInterrupt={() => undefined} />)
    return screen.getAllByRole('textbox', { name: 'Message Orchestrator' }) as HTMLTextAreaElement[]
  }
  const type = (field: HTMLElement, value: string) => act(async () => void fireEvent.change(field, { target: { value } }))
  const enter = (field: HTMLElement) => act(async () => void fireEvent.keyDown(field, { key: 'Enter' }))
  const paste = (field: HTMLElement, file: File) => act(async () => void fireEvent.paste(field, { clipboardData: { files: [file], types: ['Files'], getData: () => '' } }))
  const said = () => screen.queryAllByTestId('input-error').map((each) => each.textContent)

  it('sends nothing, keeps the text and says why; once the picture is there the line goes and Send takes both', async () => {
    const [field] = await open()
    await type(field!, 'What is wrong here?')
    await paste(field!, shot())
    expect(said()).toEqual([])
    await enter(field!)
    expect(sent).toEqual([])
    expect(field!.value).toBe('What is wrong here?')
    expect(said()).toEqual([WAIT_FOR_IMAGES])
    await answer()
    await vi.waitFor(() => expect(screen.getAllByTestId('attachment-chip')).toHaveLength(1))
    expect(said()).toEqual([])
    await enter(field!)
    expect(sent.map(({ text, attachments }) => [text, attachments.map(({ name }) => name)])).toEqual([['What is wrong here?', ['shot.png']]])
  })

  it('an empty field says so too, and a file main’s dialog is still picking counts', async () => {
    const [field] = await open()
    await act(async () => void fireEvent.click(screen.getByTestId('input-attach')))
    await enter(field!)
    expect(said()).toEqual([WAIT_FOR_IMAGES])
    // The dialog was cancelled: nothing holds Send any more.
    await answer()
    expect(said()).toEqual([])
    await type(field!, 'go on')
    await enter(field!)
    expect(sent.map(({ text }) => text)).toEqual(['go on'])
  })

  it('a file that could not be read holds Send no longer: its reason shows, and the text goes', async () => {
    let fail: () => void = () => undefined
    vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader) {
      fail = () => this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>)
    })
    const [field] = await open()
    await type(field!, 'without it then')
    await paste(field!, shot())
    await enter(field!)
    expect(said()).toEqual([WAIT_FOR_IMAGES])
    await act(async () => fail())
    await vi.waitFor(() => expect(said()).toEqual(['shot.png could not be read']))
    await enter(field!)
    expect(sent.map(({ text, attachments }) => [text, attachments])).toEqual([['without it then', []]])
  })

  it('another field of the same draft waits as well, and its line goes by itself', async () => {
    const [field, other] = await open(2)
    await type(field!, 'look')
    await paste(field!, shot())
    await enter(other!)
    expect(sent).toEqual([])
    expect(said()).toEqual([WAIT_FOR_IMAGES])
    await answer()
    await vi.waitFor(() => expect(said()).toEqual([]))
    // Nor does it come back with the next file by itself.
    await paste(field!, shot())
    expect(said()).toEqual([])
  })
})

// What a paste attaches (worfy-polish ticket 432): one rule for the message field, a comment on a quote and one on lines.
describe('the images of a paste', () => {
  const shot = (name = 'image.png') => new File(['x'], name, { type: 'image/png' })
  /** What is taken of a clipboard with `files` and these texts beside them. */
  const taken = (files: File[], plain = '', html = '') =>
    pastedImages({ files, getData: (type: string) => (type === 'text/plain' ? plain : type === 'text/html' ? html : '') } as unknown as DataTransfer).map(({ name }) => name)

  it('a screenshot, with no text, is attached; a paste with no image attaches nothing', () => {
    expect(taken([shot()])).toEqual(['image.png'])
    expect(taken([shot()], ' \r\n')).toEqual(['image.png'])
    expect(taken([], 'words')).toEqual([])
    expect(taken([new File(['x'], 'a.txt', { type: 'text/plain' })], 'a.txt')).toEqual([])
  })

  it('cells of a spreadsheet beside a picture of them paste as text', () => {
    const cells = '<table><tr><td>Region</td><td>Total</td></tr></table>'
    expect(taken([shot()], 'Region\tTotal\r\nNorth\t120\r\n', cells)).toEqual([])
    expect(taken([shot()], 'Region\tTotal\n')).toEqual([])
    expect(taken([shot()], 'A logo and words', '<img src="logo.png"><p>A logo and words</p>')).toEqual([])
  })

  it.each([
    ['its name, from Finder', 'Zürich.png'],
    ['its name in the other Unicode form', 'Zu\u0308rich.png'],
    ['its name with the extension hidden', 'Zürich'],
    ['its path on macOS', '/Pictures/2026/Zürich.png'],
    ['its path on Windows', 'D:\\Pictures\\Zürich.png\r\n'],
  ])('a copied file stays a picture though the clipboard has %s', (_, plain) => {
    expect(taken([shot('Zürich.png')], plain)).toEqual(['Zürich.png'])
    // The file's own name may have either form as well.
    expect(taken([shot('Zu\u0308rich.png')], plain)).toHaveLength(1)
  })

  it('several copied files, their names one under another; a line that names none of them is text', () => {
    const files = [shot('a.png'), shot('b.png'), new File(['x'], 'c.pdf', { type: 'application/pdf' })]
    expect(taken(files, 'a.png\rb.png\rc.pdf')).toEqual(['a.png', 'b.png'])
    expect(taken(files, 'a.png\nand what I think of it')).toEqual([])
  })

  it('a file whose name Finder shows with a slash, for the colon it has on the disk, stays a picture', () => {
    for (const plain of ['a/b.png', 'a/b', '/Pictures/a:b.png', 'a:b.png']) expect(taken([shot('a:b.png')], plain)).toEqual(['a:b.png'])
    expect(taken([shot('b.png')], 'ratio:b.png')).toEqual([])
  })

  it('copied files stay pictures beside their addresses, the escapes read; one that does not read breaks nothing', () => {
    const files = [shot('a b.png'), shot('100%.png')]
    expect(taken(files, 'file:///Pictures/a%20b.png\r\nfile:///Pictures/100%.png')).toHaveLength(2)
    // The escapes are of an address only: a path has the name as it is.
    expect(taken([shot('a%20b.png')], '/Pictures/a%20b.png')).toHaveLength(1)
    expect(taken([shot('a b.png')], '/Pictures/a%20b.png')).toEqual([])
  })

  it('one address with no HTML is the address of the image; an address among words, or in a cell, is text', () => {
    for (const plain of ['https://example.com/cat.png?w=200', 'http://example.com/cat\n', 'file:///Pictures/other%20name.png', 'data:image/png;base64,AAAA', 'blob:https://example.com/1']) {
      expect(taken([shot()], plain)).toEqual(['image.png'])
    }
    expect(taken([shot()], 'see https://example.com/cat.png')).toEqual([])
    expect(taken([shot()], 'https://example.com/a\thttps://example.com/b')).toEqual([])
    expect(taken([shot()], 'https://example.com/a\nhttps://example.com/b')).toEqual([])
    expect(taken([shot()], 'https://example.com', '<table><tr><td>https://example.com</td></tr></table>')).toEqual([])
    expect(taken([shot()], 'Note: words')).toEqual([])
  })

  it('an image of a page stays a picture: its HTML is an <img> with no words, whatever the plain text says', () => {
    const html = '<meta charset="utf-8"><img src="https://example.com/cat.png" alt="A cat"/>'
    expect(taken([shot()], '', html)).toEqual(['image.png'])
    expect(taken([shot()], 'https://example.com/cat.png?w=200', html)).toEqual(['image.png'])
    expect(taken([shot()], 'A cat', '<p>A cat</p>')).toEqual([])
  })
})

// An image in the field is a square thumbnail, not a chip with its name (worfy-polish ticket 223): the
// picture comes from the bytes main gave back with the attachment, through an object URL the field
// revokes when the image leaves it — removed with ×, sent, or the field gone. A document stays a chip.
describe('an image attached in the field', () => {
  /** The object URLs made, in order, with the Blob each was made of; and those revoked. */
  let made: { url: string; blob: Blob }[]
  let revoked: string[]
  const URLs = URL as unknown as { createObjectURL?: (blob: Blob) => string; revokeObjectURL?: (url: string) => void }

  beforeEach(() => {
    made = []
    revoked = []
    URLs.createObjectURL = (blob: Blob) => {
      const url = `blob:worfy/${made.length + 1}`
      made.push({ url, blob })
      return url
    }
    URLs.revokeObjectURL = (url: string) => {
      revoked.push(url)
    }
  })
  afterEach(() => {
    // Unmounted while the stubs are still there: the field revokes its URLs on the way out.
    cleanup()
    delete URLs.createObjectURL
    delete URLs.revokeObjectURL
  })

  const PNG_BYTES = [137, 80, 78, 71]
  const png = (name: string) => new File([new Uint8Array(PNG_BYTES)], name, { type: 'image/png' })
  const chips = () => screen.queryAllByTestId('attachment-chip')
  const thumbnails = () => screen.queryAllByTestId('attachment-thumbnail')

  /** Attaches `files` and waits until the field shows them: a chip for each, and in an image's its picture. */
  async function attach(files: File[]) {
    await act(async () => {
      input.current?.drop(files)
    })
    // The field makes a picture's URL in an effect: until the effect has run, the chip shows an icon.
    await vi.waitFor(() => {
      expect(chips()).toHaveLength(files.length)
      expect(thumbnails().filter((each) => each.querySelector('img') === null)).toEqual([])
    })
  }

  it('is an <img> from a blob: URL of its own bytes, in a square thumbnail; a document is a chip', async () => {
    await mount(null)
    await attach([png('shot.png'), named('notes.txt')])
    const [image, file] = chips()
    expect(image?.dataset.kind).toBe('image')
    expect(image?.classList.contains('w-attachment-thumb')).toBe(true)
    // Name and size on hover; the same words for a screen reader, and × in the corner.
    expect(image?.getAttribute('title')).toBe('shot.png · 4 B')
    expect(image?.textContent).toBe('shot.png4 B×')
    const img = image?.querySelector('img')
    expect(img?.getAttribute('src')).toBe('blob:worfy/1')
    expect(made).toHaveLength(1)
    expect(made[0]?.blob.type).toBe('image/png')
    expect([...new Uint8Array(await made[0]!.blob.arrayBuffer())]).toEqual(PNG_BYTES)
    expect(within(image!).getByRole('button', { name: 'Remove shot.png' })).toBeTruthy()
    // The document is the chip it was: icon, name, size, ×; no picture.
    expect(file?.dataset.kind).toBe('file')
    expect(file?.classList.contains('w-attachment')).toBe(true)
    expect(file?.querySelector('img')).toBeNull()
    expect(file?.textContent).toBe('notes.txt5 B×')
  })

  it('× removes the image and revokes its URL; the others keep theirs', async () => {
    await mount(null)
    await attach([png('a.png'), png('b.png')])
    expect(made.map((each) => each.url)).toEqual(['blob:worfy/1', 'blob:worfy/2'])
    fireEvent.click(screen.getByRole('button', { name: 'Remove a.png' }))
    expect(chips()).toHaveLength(1)
    expect(revoked).toEqual(['blob:worfy/1'])
    expect(thumbnails()[0]?.querySelector('img')?.getAttribute('src')).toBe('blob:worfy/2')
    expect(made).toHaveLength(2)
  })

  it('a sent message revokes the URLs of its images', async () => {
    await mount(null)
    await attach([png('a.png'), png('b.png')])
    const field = screen.getByRole('textbox', { name: 'Message Orchestrator' })
    fireEvent.change(field, { target: { value: 'look' } })
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
    await vi.waitFor(() => {
      expect(chips()).toHaveLength(0)
      expect([...revoked].sort()).toEqual(['blob:worfy/1', 'blob:worfy/2'])
    })
  })

  it('the field taken off the screen revokes the URLs it made', async () => {
    await mount(null)
    await attach([png('a.png'), named('notes.txt'), png('b.png')])
    expect(revoked).toEqual([])
    cleanup()
    expect([...revoked].sort()).toEqual(['blob:worfy/1', 'blob:worfy/2'])
  })

  it('a click opens the image at full size; → and ← go to the next and the previous image, Escape closes and gives the focus back', async () => {
    await mount(null)
    await attach([png('a.png'), named('notes.txt'), png('b.png'), png('c.png')])
    const second = screen.getByRole('button', { name: 'Open b.png' })
    second.focus()
    fireEvent.click(second)
    const overlay = screen.getByTestId('image-overlay')
    const shown = () => screen.getByTestId('image-overlay-image')
    expect(shown().getAttribute('src')).toBe('blob:worfy/2')
    expect(shown().getAttribute('alt')).toBe('b.png')
    // The document is not a picture: → skips it, and ← from the first image goes round to the last.
    fireEvent.keyDown(overlay, { key: 'ArrowRight' })
    expect(shown().getAttribute('alt')).toBe('c.png')
    fireEvent.keyDown(overlay, { key: 'ArrowLeft' })
    fireEvent.keyDown(overlay, { key: 'ArrowLeft' })
    expect(shown().getAttribute('alt')).toBe('a.png')
    expect(shown().getAttribute('src')).toBe('blob:worfy/1')
    fireEvent.keyDown(overlay, { key: 'ArrowLeft' })
    expect(shown().getAttribute('alt')).toBe('c.png')
    // The buttons do the same and leave the picture open.
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }))
    expect(shown().getAttribute('alt')).toBe('a.png')
    fireEvent.click(screen.getByRole('button', { name: 'Previous image' }))
    expect(shown().getAttribute('alt')).toBe('c.png')
    fireEvent.keyDown(overlay, { key: 'Escape' })
    expect(screen.queryByTestId('image-overlay')).toBeNull()
    expect(document.activeElement).toBe(second)
    // No URL was made for the picture: it shows the thumbnail's.
    expect(made).toHaveLength(3)
  })
})
