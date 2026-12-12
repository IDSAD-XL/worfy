// The files of a Project's Results for a Linked machine's window (worfy-results ticket 13; ADR-0120, Amendment of
// 2026-12-06): `results.file` (src/shared/ipc/results.ts), on the Machine of the Project. The window of the other
// Machine names a Result by the Project's id, the Result's id and a part, never by a path; this Machine finds the
// Result in its own list of that Project (ResultsHub.find) and reads only the file the Result itself names:
// - `light` / `dark` of a Card or a prototype: its picture of that theme, from the Card pictures store of the Project
//   (cardPictureImageStore, src/main/images/stores.ts), checked as for this Machine's own window;
// - `light` / `dark` of a screenshot or a clip: its Evidence file, or the dark shot of its screen, from the commit its
//   line was read from (ADR-0120, point 5) where the store reads commits, from the Tickets root on the disk otherwise;
// - `prototype` of a prototype: its `.html` in the folder of its topic (resolvePrototypeFile, as the viewer serves it).
// The file goes in pieces of at most FILE_CHUNK_BYTES (readFileChunk), as a Card file and a Canvas image go.
import { extname } from 'node:path'
import type { CardFileAnswer } from '../../shared/ipc/cards'
import { RESULT_FILE_LIMIT_BYTES } from '../../shared/ipc/results'
import type { ResultFilePart } from '../../shared/images'
import type { Result } from '../../shared/results/result'
import { prototypeOf } from '../../shared/results/rules'
import { type CommittedFile, type ImageStore, readImageFileChunk } from '../images/protocol'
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
  prototypeFiles?: PrototypeFileOptions
}

const MISSING: CardFileAnswer = { status: 'missing' }

/** One piece of a file of a commit (ImageStore.committed): it never changes, so its time is that of no write at all. */
function committedChunk(file: CommittedFile, name: string, offset: number, length: number, limit: number): CardFileAnswer {
  if (file === 'missing') return MISSING
  // git told the size alone, and the bytes were not read: the answer needs a size over the limit.
  if (file === 'too-large') return { status: 'too-large', size: limit + 1 }
  const size = file.bytes.byteLength
  if (size > limit) return { status: 'too-large', size }
  const start = Math.min(offset, size)
  const piece = file.bytes.subarray(start, start + Math.min(length, FILE_CHUNK_BYTES, size - start))
  return { status: 'file', extension: extname(name).toLowerCase(), size, mtimeMs: 0, base64: Buffer.from(piece).toString('base64') }
}

/** The piece `request` asks for, of the one file of the Result it names (see the top of the file). */
export async function readResultFileChunk(deps: ResultFilesDeps, request: ResultFileRequest): Promise<CardFileAnswer> {
  const { projectId, resultId, part, offset, length } = request
  if (!deps.hasProject(projectId)) throw new Error(`results.file: ${projectId} is not a Project of this Machine`)
  const result = await deps.result(projectId, resultId)
  if (result === null) return MISSING
  const { image } = result
  if (part === 'prototype') {
    const prototype = prototypeOf(result)
    if (prototype === null) return MISSING
    const topicDir = await deps.prototypeTopic(projectId, prototype.topic)
    // resolvePrototypeFile refuses a file over PROTOTYPE_FILE_LIMIT_BYTES itself: it is `missing` here.
    const file = topicDir === null ? null : await resolvePrototypeFile(topicDir, prototype.file, deps.prototypeFiles)
    return readFileChunk(file, offset, length, PROTOTYPE_FILE_LIMIT_BYTES)
  }
  if (image.status === 'picture') {
    const name = image[part]
    return name === null ? MISSING : readImageFileChunk(await deps.cardPictures(projectId), name, offset, length)
  }
  if (image.status !== 'evidence') return MISSING
  const name = part === 'light' ? image.path : image.darkPath
  if (name === null) return MISSING
  const store = await deps.evidence(projectId)
  if (store === null || !store.names.test(name)) return MISSING
  if (image.commit !== null && store.committed !== undefined) {
    const committed = await store.committed(image.commit, name)
    if (committed !== null) return committedChunk(committed, name, offset, length, Math.min(store.limit, RESULT_FILE_LIMIT_BYTES))
  }
  return readImageFileChunk(store, name, offset, length)
}
