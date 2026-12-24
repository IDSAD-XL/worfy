// The copies of images attached to a message not sent yet (worfy-polish ticket 368). The window keeps the draft of an
// input field, its attachments too (src/renderer/session/drafts.ts), but no bytes: main keeps those of an image where it
// keeps a sent one, `<data root>/attachments/images/<sha256>.<ext>`, and the draft names it by that hash.
//
// A sent image and one of a comment stay for good. One of a draft must not, so it has a mark beside that folder,
// `<data root>/attachments/drafts/<sha256>.<ext>.<holder>`, one per window storage that has it in a draft (`holder`, a
// uuid the window chose):
// - keepDraftImage writes the mark with the copy; an image already there with no mark stays for good, and gets none.
// - keepImages, a message or a comment with the image, takes its marks off: it stays for good.
// - dropDraftImages, told every image the drafts of a holder have, deletes the others of that holder. The window tells it
//   when an image leaves a draft and when it loads, so what a crash left goes with the next start.
// One of these runs at a time: a copy is never deleted between the look at it and the message that needs it.
import { mkdir, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { imageFileName, type Attachment } from '../../shared/agent/attachments'
import { imageRef, storeImages } from './attachments'

/** How long a mark is left alone: another window of the holder may not have written its draft yet. */
export const DRAFT_IMAGE_GRACE_MS = 60_000

/** The folder of the marks, beside the one of the copies. */
export const draftMarksDir = (imagesDir: string): string => join(dirname(imagesDir), 'drafts')

const MARK = /^(([0-9a-f]{64})\.[a-z]+)\.([0-9a-f-]{36})$/

interface Mark {
  path: string
  /** The name of the copy it marks. */
  file: string
  ref: string
  holder: string
}

async function marksIn(imagesDir: string): Promise<Mark[]> {
  const dir = draftMarksDir(imagesDir)
  const names = await readdir(dir).catch(() => [])
  return names.flatMap((name) => {
    const [, file, ref, holder] = MARK.exec(name) ?? []
    return file === undefined || ref === undefined || holder === undefined ? [] : [{ path: join(dir, name), file, ref, holder }]
  })
}

let last: Promise<unknown> = Promise.resolve()

/** Runs `work` after what was asked before it, whatever became of that. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work)
  last = mine.catch(() => undefined)
  return mine
}

/** Deletes a file; false when it is still there. */
const deleted = (path: string): Promise<boolean> =>
  unlink(path).then(
    () => true,
    (error: NodeJS.ErrnoException) => error.code === 'ENOENT',
  )

/** Keeps a copy of an image attached to a draft of `holder`; answers its hash, or null when the copy could not be written. */
export function keepDraftImage(image: Extract<Attachment, { kind: 'image' }>, imagesDir: string, holder: string, report: (error: unknown) => void = console.error): Promise<string | null> {
  return inTurn(async () => {
    const ref = imageRef(image.data)
    const file = imageFileName(ref, image.mediaType)
    try {
      const there = await stat(join(imagesDir, file)).then((info) => info.isFile(), () => false)
      if (!there || (await marksIn(imagesDir)).some((mark) => mark.file === file)) {
        // The mark first: a crash after it leaves a mark with no copy, never a copy nothing deletes.
        await mkdir(draftMarksDir(imagesDir), { recursive: true })
        await writeFile(join(draftMarksDir(imagesDir), `${file}.${holder}`), String(Date.now()))
      }
    } catch (error) {
      report(error)
      return null
    }
    let failed = false
    await storeImages([image], imagesDir, (error) => {
      failed = true
      report(error)
    })
    return failed ? null : ref
  })
}

/** Keeps a copy of each image for good (storeImages): of a message on its way, or of a comment. */
export function keepImages(attachments: readonly Attachment[], imagesDir: string, report?: (error: unknown) => void): Promise<void> {
  const images = attachments.flatMap((each) => (each.kind === 'image' ? [each] : []))
  if (images.length === 0) return Promise.resolve()
  return inTurn(async () => {
    await storeImages(images, imagesDir, report)
    const files = new Set(images.map((each) => imageFileName(imageRef(each.data), each.mediaType)))
    for (const mark of await marksIn(imagesDir)) if (files.has(mark.file) && !(await deleted(mark.path))) console.error(`[attachments] ${mark.path} could not be deleted`)
  })
}

/** Deletes the copies `holder` marked for a draft and has in none now: `refs` are the images its drafts have. */
export function dropDraftImages(imagesDir: string, holder: string, refs: readonly string[], now = Date.now()): Promise<void> {
  const held = new Set(refs)
  return inTurn(async () => {
    const marks = await marksIn(imagesDir)
    for (const mark of marks) {
      if (mark.holder !== holder || held.has(mark.ref)) continue
      const written = await stat(mark.path).then((info) => info.mtimeMs, () => now)
      if (now - written < DRAFT_IMAGE_GRACE_MS) continue
      const shared = marks.some((each) => each.file === mark.file && each.holder !== holder)
      // The copy first: one that cannot be deleted now (Windows, while the window reads it) keeps its mark for the next time.
      if (shared || (await deleted(join(imagesDir, mark.file)))) await deleted(mark.path)
    }
  })
}
