import {
  FILE_COPY_LIMIT_BYTES,
  MAX_ATTACHMENTS,
  fileTooLarge,
  imageTooLarge,
  tooManyAttachments,
  type AttachmentSource,
  type AttachResult,
} from '../../shared/agent/attachments'
import type { InvokeInput, InvokeOutput, IpcResult } from '../../shared/ipc/channels'

// Pasted and dropped files of a message, shared by the input field of the Session view
// (MessageInput.tsx) and the input field of a live Session Node (canvas/nodes/SessionNode.tsx).
// The renderer reads the bytes; main checks each file and copies what needs copying
// (`agent.attach`, src/main/agent/attachments.ts). No React here: the callers keep their chips.

/** Where a file came from: a pasted file is always an image. */
export type FileKind = 'pasted' | 'dropped'

/** Why a message, or a comment, does not go while an image of it is still being read. */
export const WAIT_FOR_IMAGES = 'Wait for the images to be read.'
/** Why a message does not go while main still masks a text pasted into it. */
export const WAIT_FOR_PASTE = 'Wait for the pasted text to be masked.'
/** Why a message does not go while main still gives a selection of it a placeholder (Mask). */
export const WAIT_FOR_MASK = 'Wait for the selected text to be masked.'
/** Every reason a send waits for. */
export const WAITS: ReadonlySet<string | null> = new Set([WAIT_FOR_IMAGES, WAIT_FOR_PASTE, WAIT_FOR_MASK])

/** A name of a file to compare: in one Unicode form, and with `:` as `/`, since Finder shows the `:` of a name on the disk as `/`. */
const sameName = (name: string): string => name.normalize('NFC').replaceAll(':', '/')

/** The last part of a path, or of the address of a file, whose escapes are read. */
function lastPart(line: string): string {
  const part = line.split(/[\\/]/).at(-1) ?? ''
  if (!/^file:/i.test(line)) return part
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

/** Whether every line of `text` names one of `files`: Finder puts the names of copied files beside them, and may hide an extension; other programs put their paths or addresses. */
function namesOf(text: string, files: readonly File[]): boolean {
  const names = new Set(files.flatMap(({ name }) => [name, name.replace(/\.[^.]+$/, '')]).map(sameName))
  return text.split(/[\r\n]+/).every((line) => line.trim() === '' || [line.trim(), lastPart(line.trim())].some((each) => names.has(sameName(each))))
}

/** Whether `text` is one address and nothing else. */
const isAddress = (text: string): boolean => /^(?:https?:|file:|blob:|data:image\/)\S+$/i.test(text.trim())

/** Whether `html` is a picture with no words: an image copied from a page of a browser. */
function onlyPicture(html: string): boolean {
  const { body } = new DOMParser().parseFromString(html, 'text/html')
  return body.querySelector('img') !== null && (body.textContent ?? '').trim() === ''
}

/**
 * The images a paste into a text field attaches; none when it pastes as text (worfy-polish ticket 432). A spreadsheet puts
 * a picture of the copied cells beside their text, and the text is what was copied. A text that only names the picture is
 * none: the name or the path of a copied file, the address or the title of an image of a page.
 *
 * Two texts cannot be told from such a name, and the picture is taken: a link copied as text with a picture beside it and
 * no HTML, and words that are the picture's own name (a picture with no file is `image.png`). A link in a cell of a
 * spreadsheet has HTML with words, so it pastes as text.
 */
export function pastedImages(clipboard: DataTransfer): File[] {
  const files = [...clipboard.files]
  const images = files.filter((file) => file.type.startsWith('image/'))
  if (images.length === 0) return []
  const [plain, html] = [clipboard.getData('text/plain'), clipboard.getData('text/html')]
  return namesOf(plain, files) || (html.trim() === '' ? isAddress(plain) : onlyPicture(html)) ? images : []
}

/** The `agent.attach` call; the renderer's `invoke`, or a fake in a test. */
export type AttachInvoke = (channel: 'agent.attach', input: InvokeInput<'agent.attach'>) => Promise<IpcResult<InvokeOutput<'agent.attach'>>>

/** What became of some files: main's answer for the ones it saw, and why the others were refused. */
export interface AttachOutcome {
  results: readonly AttachResult[]
  refused: readonly string[]
}

/** The files read, ready for main, and why the others were refused. */
export interface ReadFiles {
  sources: AttachmentSource[]
  refused: string[]
}

/** A file with no name of its own is a pasted image. */
const nameOf = (file: File): string => (file.name === '' ? 'image.png' : file.name)

/** The bytes of a File in base64; the Canvas reads pasted and dropped images with it too (canvas/image-drop.ts). */
export function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result)
      resolve(url.slice(url.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error ?? new Error(`${file.name} could not be read`))
    reader.readAsDataURL(file)
  })
}

/**
 * Reads the files the message still has `room` for. A file too big to carry is refused before it
 * is read; what does not fit in the message is neither read nor sent to main.
 */
export async function readFiles(all: readonly File[], kind: FileKind, room: number): Promise<ReadFiles> {
  const sources: AttachmentSource[] = []
  const refused: string[] = []
  const files = all.slice(0, Math.max(0, room))
  const left = all.slice(files.length).map(nameOf)
  for (const file of files) {
    const name = nameOf(file)
    if (file.size > FILE_COPY_LIMIT_BYTES) {
      refused.push(kind === 'pasted' || file.type.startsWith('image/') ? imageTooLarge(name) : fileTooLarge(name))
      continue
    }
    try {
      sources.push({ kind, name, data: await base64Of(file) })
    } catch (reason) {
      refused.push(reason instanceof Error ? reason.message : String(reason))
    }
  }
  if (left.length > 0) refused.push(tooManyAttachments(left))
  return { sources, refused }
}

/**
 * Has main check the read files for the Session `sessionId`; main is not asked about none. `holder`: the images are for a
 * draft of that holder, and main keeps a copy of them for it (drafts.ts, draftHolder).
 */
export async function checkFiles({ sources, refused }: ReadFiles, sessionId: string, invoke: AttachInvoke, holder?: string): Promise<AttachOutcome> {
  if (sources.length === 0) return { results: [], refused }
  const result = await invoke('agent.attach', { sessionId, sources, ...(holder === undefined ? {} : { holder }) })
  return result.ok ? { results: result.value.results, refused } : { results: [], refused: [...refused, result.error] }
}

/** Reads the files, then has main check them. */
export async function attachFiles(files: readonly File[], kind: FileKind, room: number, sessionId: string, invoke: AttachInvoke, holder?: string): Promise<AttachOutcome> {
  return checkFiles(await readFiles(files, kind, room), sessionId, invoke, holder)
}

/** An attachment main took, with the hash of the copy it keeps of an image for the draft. */
export type Taken = Pick<Extract<AttachResult, { ok: true }>, 'attachment' | 'ref'>

/**
 * What a field makes of main's answer when it comes: the attachments it still has `room` for, and
 * the problem to show — every refusal, and the names left out — or null when there is none.
 */
export function takeAttached({ results, refused }: AttachOutcome, room: number): { taken: Taken[]; problem: string | null } {
  const ok = results.flatMap((result) => (result.ok ? [{ attachment: result.attachment, ref: result.ref }] : []))
  const fits = Math.max(0, room)
  const taken = ok.slice(0, fits)
  const left = ok.slice(fits).map(({ attachment }) => attachment.name)
  const reasons = [...refused, ...results.flatMap((result) => (result.ok ? [] : [result.error])), ...(left.length > 0 ? [tooManyAttachments(left)] : [])]
  return { taken, problem: reasons.length > 0 ? reasons.join('\n') : null }
}

/** How many more attachments a message with `attached` of them takes. */
export const roomFor = (attached: number): number => Math.max(0, MAX_ATTACHMENTS - attached)
