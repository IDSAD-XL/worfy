// The files of a Project's Results for a Linked machine's window (worfy-results ticket 13; ADR-0120, Amendment of
// 2026-12-06): `results.file` (src/shared/ipc/results.ts), on the Machine of the Project. The window of the other
// Machine names a Result by the Project's id, the Result's id and a part, never by a path; this Machine finds the
// Result in its own list of that Project (ResultsHub.find) and reads only the file the Result itself names:
// - `light` / `dark` of a Card or a prototype: its picture of that theme, from the Card pictures store of the Project
//   (cardPictureImageStore, src/main/images/stores.ts), checked as for this Machine's own window;
// - `light` / `dark` of a screenshot or a clip: its Evidence file, or the dark shot of its screen, from the commit its
//   line was read from (ADR-0120, point 5) where the store reads commits, from the Tickets root on the disk otherwise;
// - `prototype` of a prototype: its `.html` in the folder of its topic (resolvePrototypeFile, as the viewer serves it);
// - `light-small` / `dark-small` (worfy-mobile ticket 27): a copy of the file `light` / `dark` names, at most
//   SMALL_PICTURE_WIDTH wide, for a phone's grid. The file is found, checked and limited as the whole one; the copy is
//   made outside main (offMainOnlyResizer, src/main/images/protocol.ts), COPIES_AT_ONCE at a time, and kept nowhere.
// The file goes in pieces of at most FILE_CHUNK_BYTES (readFileChunk), as a Card file and a Canvas image go.
import { extname } from 'node:path'
import type { CardFileAnswer } from '../../shared/ipc/cards'
import { RESULT_FILE_LIMIT_BYTES, type ResultFileAnswer } from '../../shared/ipc/results'
import { SMALL_PICTURE_WIDTH, type PictureTheme, type ResultFilePart } from '../../shared/images'
import type { Result } from '../../shared/results/result'
import { prototypeOf } from '../../shared/results/rules'
import { HistoryReads } from '../asks/history-reads'
import { EVIDENCE_CONTENT_TYPES, type ImageStore, type PictureResizer, readImageFile, readImageFileChunk } from '../images/protocol'
import { FILE_CHUNK_BYTES, readFileChunk } from '../link/file-chunks'
import { PROTOTYPE_FILE_LIMIT_BYTES, resolvePrototypeFile, type PrototypeFileOptions } from './prototype-pages'

/** What `results.file` asks for. */
export interface ResultFileRequest {
  projectId: string
  resultId: string
  part: ResultFilePart
  offset: number
  length: number
}

/** What the files of the Results need of the app; tests give their own. */
export interface ResultFilesDeps {
  /** Whether `projectId` is a Project in this Machine's list. */
  hasProject(projectId: string): boolean
  /** Result `resultId` in this Machine's list of the Project (ResultsHub.find); null when there is none. */
  result(projectId: string, resultId: string): Promise<Result | null>
  /** The Card pictures store of the Project (cardPictureImageStore); null when it has none. */
  cardPictures(projectId: string): Promise<ImageStore | null>
  /** The Evidence store of the Project (evidenceImageStore); null when its Tickets root is not one to read. */
  evidence(projectId: string): Promise<ImageStore | null>
  /** The folder of a Product Session topic of the Project (prototypeTopicFolder); null when there is none to read. */
  prototypeTopic(projectId: string, topic: string): Promise<string | null>
  /** Makes the smaller copy of a picture, outside main (offMainOnlyResizer). */
  resize: PictureResizer
  prototypeFiles?: PrototypeFileOptions
}

const MISSING: CardFileAnswer = { status: 'missing' }

/** The theme a part that is a smaller copy is of. */
const SMALL_PARTS: Partial<Record<ResultFilePart, PictureTheme>> = { 'light-small': 'light', 'dark-small': 'dark' }

/**
 * How many smaller copies are made at once, reading the picture included: a phone may ask for a grid of sixty in one go,
 * and each is a git process, up to 8 MB in memory and a job whose time limit runs from its start (PICTURE_COPY_TIME_LIMIT_MS).
 */
export const COPIES_AT_ONCE = 4

/** A file to send, whole, or why there is none. */
type WholeFile = { bytes: Uint8Array; extension: string; mtimeMs: number } | Exclude<ResultFileAnswer, { status: 'file' }>

/** The smaller copies being made; the same one asked for twice before it is begun is made once. */
const copies = new HistoryReads<WholeFile>(COPIES_AT_ONCE)

/** One piece of a file in memory. */
function pieceOf({ bytes, extension, mtimeMs }: Extract<WholeFile, { bytes: Uint8Array }>, offset: number, length: number): CardFileAnswer {
  const size = bytes.byteLength
  const start = Math.min(offset, size)
  const piece = bytes.subarray(start, start + Math.min(length, FILE_CHUNK_BYTES, size - start))
  return { status: 'file', extension, size, mtimeMs, base64: Buffer.from(piece).toString('base64') }
}

/** The picture of `theme` of a Result: the store that has it, its name there and the commit its bytes come from. */
interface PictureFile {
  store: ImageStore
  name: string
  commit: string | null
}

/** Where the picture of `theme` of Result `image` is; null when the Result has none, or its store is not one to read. */
async function pictureOf(deps: ResultFilesDeps, projectId: string, image: Result['image'], theme: PictureTheme): Promise<PictureFile | null> {
  if (image.status !== 'picture' && image.status !== 'evidence') return null
  const name = image.status === 'picture' ? image[theme] : theme === 'light' ? image.path : image.darkPath
  if (name === null) return null
  const store = await (image.status === 'picture' ? deps.cardPictures(projectId) : deps.evidence(projectId))
  return store === null || !store.names.test(name) ? null : { store, name, commit: image.status === 'picture' ? null : image.commit }
}

/**
 * The bytes of `file` in its commit (ImageStore.committed), or why there are none to send; null when the picture is read
 * from the disk. A file of a commit never changes, so its time is that of no write at all.
 */
async function committedFile({ store, name, commit }: PictureFile): Promise<WholeFile | null> {
  if (commit === null || store.committed === undefined) return null
  const file = await store.committed(commit, name)
  if (file === null) return null
  if (file === 'missing') return { status: 'missing' }
  const limit = Math.min(store.limit, RESULT_FILE_LIMIT_BYTES)
  // git told the size alone, and the bytes were not read: the answer needs a size over the limit.
  if (file === 'too-large') return { status: 'too-large', size: limit + 1 }
  if (file.bytes.byteLength > limit) return { status: 'too-large', size: file.bytes.byteLength }
  return { bytes: file.bytes, extension: extname(name).toLowerCase(), mtimeMs: 0 }
}

/** The copy of `file` at most SMALL_PICTURE_WIDTH wide, or the file itself when it is no wider or its copy no smaller. */
async function smallCopy(file: PictureFile, resize: PictureResizer): Promise<WholeFile> {
  const { store, name } = file
  const extension = extname(name).toLowerCase()
  // A clip has no copy, and is not read to say so.
  if (EVIDENCE_CONTENT_TYPES[extension]?.startsWith('image/') !== true) return { status: 'no-copy' }
  let whole = await committedFile(file)
  if (whole === null) {
    const read = await readImageFile(store, name)
    if (read === 'missing') return { status: 'missing' }
    if (read === 'too-large') return { status: 'too-large', size: store.limit + 1 }
    whole = { ...read, extension }
  }
  if ('status' in whole) return whole
  let copy: Awaited<ReturnType<PictureResizer>>
  try {
    copy = await resize(whole.bytes, SMALL_PICTURE_WIDTH)
  } catch {
    return { status: 'no-copy' }
  }
  if (copy === null || copy.bytes.byteLength >= whole.bytes.byteLength) return whole
  if (copy.bytes.byteLength === 0) return { status: 'no-copy' }
  return { bytes: copy.bytes, extension: copy.type === 'image/png' ? '.png' : '.jpg', mtimeMs: whole.mtimeMs }
}

/** The piece `request` asks for, of the one file of the Result it names (see the top of the file). */
export async function readResultFileChunk(deps: ResultFilesDeps, request: ResultFileRequest): Promise<ResultFileAnswer> {
  const { projectId, resultId, part, offset, length } = request
  if (!deps.hasProject(projectId)) throw new Error(`results.file: ${projectId} is not a Project of this Machine`)
  const small = SMALL_PARTS[part]
  if (small !== undefined) {
    const made = await copies.read(JSON.stringify([projectId, resultId, part]), async () => {
      const result = await deps.result(projectId, resultId)
      const file = result === null ? null : await pictureOf(deps, projectId, result.image, small)
      return file === null ? { status: 'missing' } : smallCopy(file, deps.resize)
    })
    return 'status' in made ? made : pieceOf(made, offset, length)
  }
  const result = await deps.result(projectId, resultId)
  if (result === null) return MISSING
  if (part === 'prototype') {
    const prototype = prototypeOf(result)
    if (prototype === null) return MISSING
    const topicDir = await deps.prototypeTopic(projectId, prototype.topic)
    // resolvePrototypeFile refuses a file over PROTOTYPE_FILE_LIMIT_BYTES itself: it is `missing` here.
    const file = topicDir === null ? null : await resolvePrototypeFile(topicDir, prototype.file, deps.prototypeFiles)
    return readFileChunk(file, offset, length, PROTOTYPE_FILE_LIMIT_BYTES)
  }
  const file = await pictureOf(deps, projectId, result.image, part === 'dark' ? 'dark' : 'light')
  if (file === null) return MISSING
  const committed = await committedFile(file)
  if (committed === null) return readImageFileChunk(file.store, file.name, offset, length)
  return 'status' in committed ? committed : pieceOf(committed, offset, length)
}
