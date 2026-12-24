import { z } from 'zod'
import { imageMediaTypeSchema, type Attachment, type AttachmentSource, type AttachResult } from '../../shared/agent/attachments'
import type { AttachInvoke, Taken } from './attach-files'

// The files and images attached to a message not sent yet, as its draft keeps them (drafts.ts; worfy-polish ticket 368):
// how one is written into the window's storage and read back. The storage has no bytes: an image is named there by the
// hash of the copy main keeps for the draft (src/main/agent/draft-images.ts), a file by its path. What was read back
// is asked of main once the field has a live Session, and again before a send: an image gives its bytes, a file says it
// is still there. One that is not says why under the field, and the message does not go without it.

/** An attachment of a field, shown as a chip; `key` tells two attachments of one name apart. */
export interface Chip {
  key: number
  /** As it goes with the message; an image read back from the storage has no `data` until main gave it (readChips). */
  attachment: Attachment
  /** The hash of main's copy of an image; absent for a file, and for an image main keeps no copy of. */
  ref?: string
  /** Why it cannot go with the message: what it names is gone. */
  problem?: string
}

/** Why a message with such an attachment was not sent; what is gone, and why, stands beside it. */
export const GONE_NOT_SENT = 'Not sent: remove what is gone from the message, or attach it again'

const storedSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('image'), name: z.string().min(1), mediaType: imageMediaTypeSchema, size: z.number(), ref: z.string().regex(/^[0-9a-f]{64}$/).nullable() }),
  z.object({ kind: z.literal('file'), name: z.string().min(1), path: z.string().min(1), size: z.number(), copied: z.boolean() }),
])

const noLongerKept = (name: string): string => `${name} is no longer kept: attach it again`

let nextKey = 1

/** The chip of what main took. */
export const chipOf = ({ attachment, ref }: Taken): Chip => ({ key: nextKey++, attachment, ...(ref === undefined ? {} : { ref }) })

/** The attachments of a draft as the storage has them. */
export const chipsToStored = (chips: readonly Chip[]): string =>
  JSON.stringify(
    chips.map(({ attachment, ref }): z.output<typeof storedSchema> => {
      if (attachment.kind === 'file') return attachment
      const { kind, name, mediaType, size } = attachment
      return { kind, name, mediaType, size, ref: ref ?? null }
    }),
  )

/** The attachments of a stored draft; one that does not read as one is dropped alone. */
export function chipsFromStored(stored: string | null): Chip[] {
  let items: unknown
  try {
    items = JSON.parse(stored ?? '[]')
  } catch {
    return []
  }
  if (!Array.isArray(items)) return []
  return items.flatMap((item) => {
    const read = storedSchema.safeParse(item).data
    if (read === undefined) return []
    if (read.kind === 'file') return [chipOf({ attachment: read, ref: undefined })]
    const { ref, ...image } = read
    const chip = chipOf({ attachment: { ...image, data: '' }, ref: ref ?? undefined })
    return [ref === null ? { ...chip, problem: noLongerKept(image.name) } : chip]
  })
}

/** The hashes of the images among `chips` that main keeps a copy of for a draft. */
export const refsOf = (chips: readonly Chip[]): string[] => chips.flatMap(({ ref }) => (ref === undefined ? [] : [ref]))

/** What an attachment is told by in the mark of a message that may have been sent (drafts.ts): no word of a text starts so. */
export const chipToken = ({ attachment, ref }: Chip): string => `\u0000${attachment.kind === 'file' ? attachment.path : (ref ?? attachment.name)}`

/** Cannot go as it is: main has to give its bytes, or to say it is there again. */
export const mustRead = ({ attachment, problem }: Chip): boolean => problem !== undefined || (attachment.kind === 'image' && attachment.data === '')

/** The chip once its image did not load from main's copy: gone, as far as the window can tell with no live Session. */
export const goneChip = (chip: Chip): Chip => (mustRead(chip) && chip.problem === undefined ? { ...chip, problem: noLongerKept(chip.attachment.name) } : chip)

/**
 * The same chips after main looked at them for the Session `sessionId`: the images with their bytes, and a `problem` for
 * what is gone. An image that has its bytes is not asked about. Answers what changed, by the key of the chip.
 */
export async function readChips(chips: readonly Chip[], sessionId: string, invoke: AttachInvoke): Promise<ReadonlyMap<number, Chip>> {
  const read = new Map<number, Chip>()
  const ask = async (asked: readonly { chip: Chip; source: AttachmentSource }[], failed: (chip: Chip, error: string) => Chip) => {
    if (asked.length === 0) return
    const result = await invoke('agent.attach', { sessionId, sources: asked.map(({ source }) => source) })
    for (const [index, { chip }] of asked.entries()) {
      const answer: AttachResult | undefined = result.ok ? result.value.results[index] : undefined
      if (answer === undefined) read.set(chip.key, failed(chip, result.ok ? noLongerKept(chip.attachment.name) : result.error))
      else if (!answer.ok) read.set(chip.key, { ...chip, problem: answer.error })
      else read.set(chip.key, { key: chip.key, attachment: answer.attachment, ...(chip.ref === undefined ? {} : { ref: chip.ref }) })
    }
  }
  const images = chips.flatMap((chip) => {
    const { attachment, ref } = chip
    return attachment.kind === 'image' && ref !== undefined && mustRead(chip) ? [{ chip, source: { kind: 'kept' as const, name: attachment.name, ref, mediaType: attachment.mediaType } }] : []
  })
  const files = chips.flatMap((chip) => {
    const { attachment } = chip
    return attachment.kind === 'file' ? [{ chip, source: { kind: 'attached' as const, name: attachment.name, path: attachment.path, copied: attachment.copied } }] : []
  })
  await Promise.all([
    ask(images, (chip, error) => ({ ...chip, problem: error })),
    // Not answered (the link dropped, an older worfy there): nothing is known of the file, and the send looks at it again.
    ask(files, (chip) => chip),
  ])
  return read
}
