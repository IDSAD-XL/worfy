// The copies of images attached to a message not sent yet (worfy-polish ticket 368, src/main/agent/draft-images.ts): a
// draft's image is kept beside the sent ones with a mark of the window storage that has it, and goes once no draft of
// that storage has it. One sent, one of a comment and one there before stay. The channels that call it:
// agent-attachments.test.ts.
import { existsSync, readdirSync } from 'node:fs'
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { imageRef } from '../../src/main/agent/attachments'
import { DRAFT_IMAGE_GRACE_MS, draftMarksDir, dropDraftImages, keepDraftImage, keepImages } from '../../src/main/agent/draft-images'

const ONE = '11111111-1111-4111-8111-111111111111'
const TWO = '22222222-2222-4222-8222-222222222222'
const image = (fill: number) => ({ kind: 'image' as const, name: `${fill}.png`, mediaType: 'image/png' as const, size: 3, data: Buffer.from([fill, fill, fill]).toString('base64') })
const [A, B] = [image(1), image(2)]
const refOf = (each: typeof A) => imageRef(each.data)

let scratch: string
let imagesDir: string
/** Past the time a mark just written is left alone. */
const later = () => Date.now() + DRAFT_IMAGE_GRACE_MS + 5_000
const copies = () => (existsSync(imagesDir) ? readdirSync(imagesDir).sort() : [])
const marks = () => (existsSync(draftMarksDir(imagesDir)) ? readdirSync(draftMarksDir(imagesDir)).sort() : [])
const names = (...images: (typeof A)[]) => images.map((each) => `${refOf(each)}.png`).sort()

beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'worfy-draft-images-'))
  imagesDir = join(scratch, 'attachments', 'images')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

describe('the image of a draft', () => {
  it('has a copy named by its hash and a mark of its holder, outside the folder the window reads images from', async () => {
    expect(await keepDraftImage(A, imagesDir, ONE)).toBe(refOf(A))
    expect(copies()).toEqual(names(A))
    expect(marks()).toEqual([`${refOf(A)}.png.${ONE}`])
    expect(dirname(draftMarksDir(imagesDir))).toBe(dirname(imagesDir))
  })

  it('goes with its mark once no draft of the holder has it; the ones they have stay', async () => {
    await keepDraftImage(A, imagesDir, ONE)
    await keepDraftImage(B, imagesDir, ONE)
    await dropDraftImages(imagesDir, ONE, [refOf(B)], later())
    expect(copies()).toEqual(names(B))
    expect(marks()).toEqual([`${refOf(B)}.png.${ONE}`])
    await dropDraftImages(imagesDir, ONE, [], later())
    expect([copies(), marks()]).toEqual([[], []])
  })

  it('attached a moment ago, it stays: the window that has it may not have written its draft yet', async () => {
    await keepDraftImage(A, imagesDir, ONE)
    await dropDraftImages(imagesDir, ONE, [])
    expect(copies()).toEqual(names(A))
    await dropDraftImages(imagesDir, ONE, [], later())
    expect(copies()).toEqual([])
  })

  it('of two holders stays until the second has it no more', async () => {
    await keepDraftImage(A, imagesDir, ONE)
    await keepDraftImage(A, imagesDir, TWO)
    await dropDraftImages(imagesDir, ONE, [], later())
    expect(copies()).toEqual(names(A))
    expect(marks()).toEqual([`${refOf(A)}.png.${TWO}`])
    await dropDraftImages(imagesDir, TWO, [], later())
    expect([copies(), marks()]).toEqual([[], []])
  })

  it.each(['sent', 'sent before it was attached'])('%s, stays for good, and has no mark', async (when) => {
    if (when !== 'sent') await keepImages([A], imagesDir)
    await keepDraftImage(A, imagesDir, ONE)
    await keepDraftImage(A, imagesDir, TWO)
    if (when === 'sent') await keepImages([A], imagesDir)
    expect(marks()).toEqual([])
    await dropDraftImages(imagesDir, ONE, [], later())
    expect(copies()).toEqual(names(A))
  })

  it('a message on its way and the end of its draft at the same moment: the copy stays', async () => {
    await keepDraftImage(A, imagesDir, ONE)
    await Promise.all([keepImages([A], imagesDir), dropDraftImages(imagesDir, ONE, [], later())])
    expect(copies()).toEqual(names(A))
    await keepDraftImage(B, imagesDir, ONE)
    // The other order: the copy is deleted, then written again for the message.
    await Promise.all([dropDraftImages(imagesDir, ONE, [], later()), keepImages([B], imagesDir)])
    expect(copies()).toEqual(names(A, B))
    expect(marks()).toEqual([])
  })

  it('a copy deleted by hand: its mark goes too', async () => {
    await keepDraftImage(A, imagesDir, ONE)
    await unlink(join(imagesDir, `${refOf(A)}.png`))
    await dropDraftImages(imagesDir, ONE, [], later())
    expect(marks()).toEqual([])
  })

  it('attached again after its copy was deleted by hand: the copy is back, and goes with the draft', async () => {
    await keepDraftImage(A, imagesDir, ONE)
    await unlink(join(imagesDir, `${refOf(A)}.png`))
    expect(await keepDraftImage(A, imagesDir, ONE)).toBe(refOf(A))
    expect(copies()).toEqual(names(A))
    await dropDraftImages(imagesDir, ONE, [], later())
    expect(copies()).toEqual([])
  })

  it('no room for its copy, or for its mark: no hash, the reason reported, and no copy that nothing would delete', async () => {
    const report = vi.fn()
    await mkdir(dirname(imagesDir), { recursive: true })
    await writeFile(imagesDir, 'a file where the folder goes')
    expect(await keepDraftImage(A, imagesDir, ONE, report)).toBeNull()
    expect(report).toHaveBeenCalledTimes(1)
    await unlink(imagesDir)
    await rm(draftMarksDir(imagesDir), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    await writeFile(draftMarksDir(imagesDir), 'a file where the folder goes')
    expect(await keepDraftImage(B, imagesDir, ONE, report)).toBeNull()
    expect(report).toHaveBeenCalledTimes(2)
    expect(copies()).toEqual([])
  })

  it('a file of another shape beside the marks is left alone, and no folder at all is nothing to do', async () => {
    await dropDraftImages(imagesDir, ONE, [], later())
    await keepDraftImage(A, imagesDir, ONE)
    await writeFile(join(draftMarksDir(imagesDir), 'notes.txt'), 'mine')
    await writeFile(join(imagesDir, 'notes.txt'), 'mine')
    await dropDraftImages(imagesDir, ONE, [], later())
    expect([copies(), marks()]).toEqual([['notes.txt'], ['notes.txt']])
  })
})
