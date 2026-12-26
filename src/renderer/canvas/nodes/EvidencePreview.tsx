import { useState, type MouseEvent, type ReactNode } from 'react'
import { EVIDENCE_FILE_LIMIT_BYTES } from '../../../shared/images'
import type { ImageStatus } from '../../../shared/ipc/images'
import { contactSheetOf, evidenceFileAt } from '../../../shared/workflow/evidence'
import { ImageOverlay } from '../../session/MessageAttachments'
import { Dialog } from '../../theme/kit/Dialog'
import { useAskAgain } from './ask-again'
import type { PreviewKind } from './evidence-files'
import { imageFailure } from './image-url'

// The screenshot and the clip of an Evidence line in the matrix of a focused Ticket (worfy-evidence ticket 12;
// EvidenceMatrix.tsx draws it under the line). A `screenshot` line's file shows as a thumbnail that opens over the
// window (ImageOverlay, the one of a message's image); a `video` line's clip plays in place, muted, with its
// controls, and «Contact sheet» opens the sheet next to it (`<clip>.sheet.png`) over the window. The overlay has
// «Open in default app», which opens the file with `shell.openInEditor` as the ref's own link does.
//
// The bytes come from main by worfy-image://evidence-<project label>/<epic>%2Fevidence%2F<file>
// (src/shared/images.ts): the path below the Project's Tickets root, which the ref, relative to the Ticket file's
// folder `<epic>/issues/`, names. When the line was read from the main branch, the address carries that commit,
// `?commit=<sha>` (evidenceFileAt; worfy-results ticket 04), and main serves the file of that commit from git objects:
// a Project folder that lags behind main shows it too. The preview keeps the commit it was drawn with: main moves often,
// and a new commit neither closes an open screenshot nor starts a clip again (worfy-polish ticket 415). A file the new
// commit changed shows at the next opening of the matrix; only one that did not load is looked for in the new commit at
// once, and a contact sheet is always of the newest commit. A file read from the folder that did not load is asked of
// main again every FOLDER_RETRY_MS, and shows once it is there (worfy-polish ticket 485). main serves only `<epic>/evidence/…` there, up to 8 MB. A
// file that does not load says why — «File not found», «File over 8 MB», or «File cannot be shown» for one main serves but the window does
// not draw, as images.status tells — next to a link to open it in the system's program; so does a picture that does
// not load over the window (a missing contact sheet): the overlay closes, and the reason shows next to the preview. A
// window on a Linked machine draws no preview: the matrix shows «File is on <Machine>» for
// the ref, as before.

const FAILURE: Readonly<Record<ImageStatus, string>> = {
  // Served, but the window could not draw it: not an image or a clip it decodes.
  ok: 'File cannot be shown',
  missing: 'File not found',
  unreachable: 'File not found',
  'too-large': `File over ${EVIDENCE_FILE_LIMIT_BYTES / 1024 / 1024} MB`,
}

/** How often main is asked for a file of the Project folder that did not load. */
const FOLDER_RETRY_MS = 5000

/** The file of an Evidence line as the matrix shows it. */
export interface EvidenceFile {
  /** The address it shows from, with the commit it was first shown at. */
  src: string
  /** Why it did not load; null while it shows. */
  failure: string | null
  /** The address did not load: asks main why. */
  failed: () => void
}

/**
 * Which file a line shows, given to `children`: of the commit it was drawn with, until that does not load. It holds the
 * line and its preview together, so the path of the line speaks of the file the preview shows.
 */
export function ShownFile({ projectId, evidencePath, commit, children }: { projectId: string; evidencePath: string; commit: string | null; children: (file: EvidenceFile | null) => ReactNode }) {
  const [shownCommit, setShownCommit] = useState(commit)
  /** The address that did not load, and why. */
  const [failure, setFailure] = useState<{ src: string; reason: string } | null>(null)
  const src = evidenceFileAt(projectId, evidencePath, shownCommit)
  const reason = failure !== null && failure.src === src ? failure.reason : null
  // Another try in the new commit for a file that did not load; and a preview drawn from the folder, before the
  // workflow model said which commit its lines are of, goes to that commit.
  if (shownCommit !== commit && (reason !== null || shownCommit === null)) setShownCommit(commit)
  /** The address of a file main serves that was drawn a second time. */
  const [redrawn, setRedrawn] = useState<string | null>(null)
  // A file read from the folder may come to it, or a smaller one take its place, with no word to the window. One that is
  // there and does not draw may be half written: it is drawn once more.
  useAskAgain(shownCommit === null && reason !== null && (reason !== FAILURE.ok || redrawn !== src) ? src : null, FOLDER_RETRY_MS, (status) => {
    if (reason === FAILURE.ok) setRedrawn(src)
    setFailure(status === 'ok' || src === null ? null : { src, reason: FAILURE[status] })
  })
  if (src === null) return children(null)
  const failed = () => {
    void imageFailure(src).then((status) => setFailure({ src, reason: FAILURE[status] }))
  }
  return children({ src, failure: reason, failed })
}

export interface EvidencePreviewProps {
  projectId: string
  kind: PreviewKind
  /** The file below the Tickets root, `<epic>/evidence/…` (evidencePathOf). */
  evidencePath: string
  /** What of it is shown (ShownFile). */
  file: EvidenceFile
  /** The main branch commit the lines are read from now; null: the files are on the disk. */
  commit: string | null
  /** The file relative to the Project root, as `shell.openInEditor` takes it (the ref's link). */
  path: string
  /** The name shown: the ref as written. */
  label: string
  /** Opens a file, relative to the Project root, in the system's default program; `shown` is the address it shows from. */
  onOpen: (path: string, shown: string) => void
}

/**
 * A clip over the window, playing as it plays in the matrix: muted, with its controls (worfy-results ticket 05, a clip
 * opened from Results). The overlay of a screenshot's (ImageOverlay): a modal window of the kit, Esc or Close shut it
 * and the focus goes back; a click on the clip itself is the player's, not a Close.
 */
export function ClipOverlay({ src, name, onClose, onError }: { src: string; name: string; onClose: () => void; onError?: () => void }) {
  return (
    <Dialog open onClose={onClose} label={name} className="w-image-overlay" backdropClassName="w-image-overlay__backdrop" data-testid="clip-overlay">
      <video className="w-image-overlay__image" src={src} controls muted autoPlay aria-label={name} data-testid="clip-overlay-video" onError={onError} />
      <button type="button" className="w-image-overlay__close" aria-label="Close" data-testid="image-overlay-close" onClick={onClose}>
        ×
      </button>
    </Dialog>
  )
}

/** What is open over the window: the screenshot, or the clip's contact sheet. */
type Overlay = { src: string; name: string; path: string } | null

export function EvidencePreview({ projectId, kind, evidencePath, file: { src, failure, failed }, commit, path, label, onOpen }: EvidencePreviewProps) {
  const [overlay, setOverlay] = useState<Overlay>(null)
  /** Why the picture over the window did not load, and the file it was: shown next to the preview once it closed. */
  const [overlayFailure, setOverlayFailure] = useState<{ src: string; reason: string; path: string } | null>(null)
  const [lastCommit, setLastCommit] = useState(commit)
  if (lastCommit !== commit) {
    setLastCommit(commit)
    setOverlayFailure(null)
  }
  // What was open over the window goes with a preview that does not show: the next commit does not open it again.
  if (failure !== null && overlay !== null) setOverlay(null)

  const openDefault = (file: string, shown: string) => (event: MouseEvent) => {
    // The window itself never navigates: the file opens through main.
    event.preventDefault()
    onOpen(file, shown)
  }

  if (failure !== null) {
    return (
      <div className="w-evidence__preview w-evidence__preview--failed" data-testid="evidence-preview-failed">
        <span data-testid="evidence-preview-reason">{failure}</span>
        {' · '}
        <a href={path} onClick={openDefault(path, src)} data-testid="evidence-open-default">
          Open in default app
        </a>
      </div>
    )
  }

  const sheetPath = contactSheetOf(path)
  return (
    <div className="w-evidence__preview" data-testid="evidence-preview" data-kind={kind}>
      {kind === 'screenshot' ? (
        <button type="button" className="w-evidence__thumb" aria-label={`Open ${label}`} title={label} data-testid="evidence-thumb" onClick={() => setOverlay({ src, name: label, path })}>
          <img src={src} alt={label} onError={failed} />
        </button>
      ) : (
        <>
          <video className="w-evidence__video" src={src} controls muted preload="metadata" aria-label={label} data-testid="evidence-video" onError={failed} />
          <a
            href={sheetPath}
            className="w-evidence__sheet"
            data-testid="evidence-sheet"
            onClick={(event) => {
              event.preventDefault()
              const sheet = evidenceFileAt(projectId, contactSheetOf(evidencePath), commit)
              if (sheet === null) return
              setOverlayFailure(null)
              setOverlay({ src: sheet, name: `Contact sheet of ${label}`, path: sheetPath })
            }}
          >
            Contact sheet
          </a>
        </>
      )}
      {overlayFailure === null ? null : (
        <span className="w-evidence__overlay-failed" data-testid="evidence-overlay-failed">
          <span data-testid="evidence-overlay-reason">{overlayFailure.reason}</span>
          {' · '}
          <a href={overlayFailure.path} onClick={openDefault(overlayFailure.path, overlayFailure.src)} data-testid="evidence-open-default">
            Open in default app
          </a>
        </span>
      )}
      {overlay === null ? null : (
        <ImageOverlay
          src={overlay.src}
          name={overlay.name}
          onClose={() => setOverlay(null)}
          onError={() => {
            const shown = overlay
            setOverlay(null)
            void imageFailure(shown.src).then((status) => setOverlayFailure({ src: shown.src, reason: FAILURE[status], path: shown.path }))
          }}
          actions={
            <button type="button" className="w-evidence-overlay__open" data-testid="evidence-open-default" onClick={openDefault(overlay.path, overlay.src)}>
              Open in default app
            </button>
          }
        />
      )}
    </div>
  )
}
