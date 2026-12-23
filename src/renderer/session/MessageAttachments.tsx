// What went with a sent message, under its text in the transcript (worfy-ui ticket 28): an image
// as a thumbnail, at most 160 px on its longer side, that opens at full size over the window (Escape,
// a click or Close shut it); a document as a chip with an icon of its type, its format and its
// name. No path is shown anywhere. The image comes from main's copy of it by worfy-image://
// (src/shared/images.ts); an image with no copy — none was made, or it is gone — shows as a chip
// with its name instead of a broken picture. In a message with several images ← and → go from one to
// the next at full size (ImageGallery, worfy-polish ticket 223); the input field shows the images
// attached to it the same way (MessageInput.tsx, AttachmentChips).
import { useContext, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { IMAGE_EXTENSIONS, type MessageAttachment } from '../../shared/agent/attachments'
import { machineLabel } from '../../shared/cards/bridge'
import { attachmentImageUrl } from '../../shared/images'
import { windowMachine } from '../ipc'
import { Dialog } from '../theme/kit/Dialog'
import { documentKind, formatLabel, formatSize, type DocumentKind } from './attachment-format'
import { MaskingContext, unmask } from './transcript-view'

const DOCUMENT_PATHS: Readonly<Record<DocumentKind, string>> = {
  pdf: 'M4 1.75h5L12.5 5.25v9H4zM9 1.75v3.5h3.5M6 9.5h4.5M6 11.75h3',
  text: 'M4 1.75h5L12.5 5.25v9H4zM9 1.75v3.5h3.5M6 7.75h4.5M6 10h4.5M6 12.25h3',
  code: 'M4 1.75h5L12.5 5.25v9H4zM9 1.75v3.5h3.5M7 8.5L5.75 10 7 11.5M9.5 8.5l1.25 1.5-1.25 1.5',
  sheet: 'M3 2.5h10v11H3zM3 6h10M3 9.5h10M7 2.5v11',
  archive: 'M2.75 4.5h10.5v9H2.75zM2 2.5h12v2H2zM8 6.5v1M8 9v1M8 11.5v1',
  other: 'M4 1.75h5L12.5 5.25v9H4zM9 1.75v3.5h3.5',
}

function DocumentIcon({ kind }: { kind: DocumentKind }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-icon={kind}>
      <path d={DOCUMENT_PATHS[kind]} />
    </svg>
  )
}

function ImageIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-icon="image">
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M2.5 11.5l3.5-3.5 3 3 2-2 2.5 2.5" />
    </svg>
  )
}

type ImageAttachment = Extract<MessageAttachment, { kind: 'image' }>
type FileAttachment = Extract<MessageAttachment, { kind: 'file' }>

function DocumentChip({ file }: { file: FileAttachment }) {
  const kind = documentKind(file.ext)
  return (
    <span className="w-msg-file" data-testid="message-file" data-doc-kind={kind} title={file.name}>
      <span className="w-msg-file__icon">
        <DocumentIcon kind={kind} />
      </span>
      <span className="w-msg-file__format w-mono">{formatLabel(file.ext)}</span>
      <span className="w-msg-file__name">{file.name}</span>
      {file.size !== undefined ? <span className="w-msg-file__size w-mono">{formatSize(file.size)}</span> : null}
    </span>
  )
}

/** An image with no copy to show: a chip with its name. */
function ImageChip({ image }: { image: ImageAttachment }) {
  return (
    <span className="w-msg-file" data-testid="message-image-chip" data-doc-kind="image" title={image.name}>
      <span className="w-msg-file__icon">
        <ImageIcon />
      </span>
      <span className="w-msg-file__format w-mono">{IMAGE_EXTENSIONS[image.mediaType].toUpperCase()}</span>
      <span className="w-msg-file__name">{image.name}</span>
    </span>
  )
}

/**
 * The image at full size over the window; Escape, a click on it or Close shut it, and the focus goes back.
 * `actions`, buttons under the image, are the Evidence matrix's (src/renderer/canvas/nodes/EvidencePreview.tsx);
 * a message's image has none; so has `onError`, when the image does not load. `onStep`, given when the
 * picture has neighbours (ImageGallery), goes to the previous (-1) or the next (1) one: ← and →, or the
 * Previous and Next buttons at the sides (worfy-polish ticket 223).
 *
 * A modal window of the kit (theme/kit/Dialog.tsx, worfy-ui-kit ticket 07), on its dialog layer: the
 * focus trap, Esc (which closes the picture, not the turn of MessageInput nor focus mode) and the focus
 * given back are the kit's. The window fills the backdrop, so a click anywhere on it is a click on the
 * picture.
 */
export function ImageOverlay({
  src,
  name,
  onClose,
  actions,
  onError,
  onStep,
}: {
  src: string
  name: string
  onClose: () => void
  actions?: ReactNode
  onError?: () => void
  onStep?: (by: -1 | 1) => void
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (onStep === undefined || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    onStep(event.key === 'ArrowLeft' ? -1 : 1)
  }
  // A press on a side button steps; the click does not reach the window, which would close.
  const step = (by: -1 | 1) => (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    onStep?.(by)
  }
  return (
    <Dialog open onClose={onClose} label={name} className="w-image-overlay" backdropClassName="w-image-overlay__backdrop" data-testid="image-overlay" onClick={onClose} onKeyDown={onKeyDown}>
      <img className="w-image-overlay__image" src={src} alt={name} data-testid="image-overlay-image" onError={onError} />
      {actions}
      {onStep === undefined ? null : (
        <>
          <button type="button" className="w-image-overlay__step w-image-overlay__step--previous" aria-label="Previous image" data-testid="image-overlay-previous" onClick={step(-1)}>
            ‹
          </button>
          <button type="button" className="w-image-overlay__step w-image-overlay__step--next" aria-label="Next image" data-testid="image-overlay-next" onClick={step(1)}>
            ›
          </button>
        </>
      )}
      <button type="button" className="w-image-overlay__close" aria-label="Close" data-testid="image-overlay-close" onClick={onClose}>
        ×
      </button>
    </Dialog>
  )
}

/** An image the full-size view can show: its address and its name. */
export interface ShownImage {
  src: string
  name: string
}

/**
 * The images of one message at full size, one at a time, starting at `at` (worfy-polish ticket 223):
 * ← and → go to the previous and the next one, round from the last to the first and back, so the
 * Previous and Next buttons never disappear under the focus. One image steps nowhere: it has no buttons.
 */
export function ImageGallery({ images, at, onAt, onClose }: { images: readonly ShownImage[]; at: number; onAt: (at: number) => void; onClose: () => void }) {
  const image = images[at]
  if (image === undefined) return null
  const onStep = images.length > 1 ? (by: -1 | 1) => onAt((at + by + images.length) % images.length) : undefined
  return <ImageOverlay src={image.src} name={image.name} onClose={onClose} onStep={onStep} />
}

/**
 * The address of an image's copy, on the Machine whose Sessions the window shows (windowMachine):
 * a window on a Linked machine names it by its machine label. null when there is no copy, or that
 * Machine's id gives no label.
 */
function imageSrc(image: ImageAttachment): string | null {
  if (image.ref === null) return null
  const machine = windowMachine()
  const label = machine === null ? null : machineLabel(machine)
  return machine !== null && label === null ? null : attachmentImageUrl(image.ref, image.mediaType, label)
}

/** The thumbnail of an image with a copy; a click opens it at full size. */
function ImagePreview({ image, src, onOpen, onBroken }: { image: ImageAttachment; src: string; onOpen: () => void; onBroken: () => void }) {
  return (
    <button type="button" className="w-msg-image" aria-label={`Open ${image.name}`} title={image.name} data-testid="message-image" onClick={onOpen}>
      <img src={src} alt={image.name} onError={onBroken} />
    </button>
  )
}

/**
 * The attachments of a sent message; nothing when it has none. Its images that show open at full size
 * one after another (ImageGallery): documents and images shown as chips are not among them.
 */
export function MessageAttachments({ attachments: sent }: { attachments: readonly MessageAttachment[] }) {
  // A name read back from the history is the one of the masked copy the agent got (worfy-polish ticket 311).
  const { shown: values } = useContext(MaskingContext)
  // The images whose copy did not load, by the key of their place: another image in this place is tried afresh.
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set())
  // Which of the shown images is open at full size.
  const [open, setOpen] = useState<number | null>(null)
  if (sent.length === 0) return null
  const attachments = sent.map((each) => ({ ...each, name: unmask(each.name, values) }))
  const shown: ShownImage[] = []
  const items = attachments.map((each, at) => {
    // Keyed by the image's copy too: another image in this place is tried afresh.
    const key = `${at}:${each.kind === 'image' ? (each.ref ?? '') : ''}:${each.name}`
    const src = each.kind === 'image' && !broken.has(key) ? imageSrc(each) : null
    // Its place among the images the full-size view goes through.
    const place = src === null ? -1 : shown.push({ src, name: each.name }) - 1
    return { each, key, src, place }
  })
  return (
    <>
      <ul className="w-msg-attachments" aria-label="Attachments" data-testid="message-attachments">
        {items.map(({ each, key, src, place }) => (
          <li key={key} className="w-msg-attachments__item">
            {each.kind === 'file' ? (
              <DocumentChip file={each} />
            ) : src === null ? (
              <ImageChip image={each} />
            ) : (
              <ImagePreview image={each} src={src} onOpen={() => setOpen(place)} onBroken={() => setBroken((current) => new Set(current).add(key))} />
            )}
          </li>
        ))}
      </ul>
      {open === null ? null : <ImageGallery images={shown} at={open} onAt={setOpen} onClose={() => setOpen(null)} />}
    </>
  )
}
