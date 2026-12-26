// The files of a Result in a window of a Linked machine (worfy-results ticket 13; ADR-0120, Amendment of 2026-12-06):
// a Card's or a prototype's picture and an Evidence file come from the Machine of the Project over the Link, at
// worfy-image://results.<machine label>/… (resultFileUrl, src/shared/images.ts), and main asks that Machine for them
// with `results.file`. No picture is taken here: a picture is taken on the Machine of the Project, for its own window.
// A file that did not come says why, and is asked for again (useResultFile, worfy-polish ticket 495), as in the Evidence
// matrix (canvas/nodes/EvidencePreview.tsx).
import { useEffect, useState } from 'react'
import { machineLabel } from '../../shared/cards/bridge'
import { EVIDENCE_FILE_LIMIT_BYTES } from '../../shared/images'
import type { ImageStatus } from '../../shared/ipc/images'
import { useAskAgain } from '../canvas/nodes/ask-again'
import { imageFailure } from '../canvas/nodes/image-url'
import { windowMachine } from '../ipc'

/**
 * The Linked machine this window shows, by its machine label: null — the window is this Machine's; undefined — a Linked
 * machine whose id gives no label, whose files are never asked for.
 */
export function linkedMachineLabel(): string | null | undefined {
  const machine = windowMachine()
  return machine === null ? null : (machineLabel(machine) ?? undefined)
}

const FAILURE: Readonly<Record<ImageStatus, string>> = {
  // Served, but the window could not draw it: not a picture or a clip it decodes.
  ok: 'File cannot be shown',
  missing: 'File not found',
  unreachable: 'The other Machine is not reachable',
  'too-large': `File over ${EVIDENCE_FILE_LIMIT_BYTES / 1024 / 1024} MB`,
}

/** How long after an answer main is asked for the file again: as long as it waits for an answer over the link. */
export const FILE_RETRY_MS = 30_000
/** How often in a row; the window coming back to the front starts anew. */
export const FILE_RETRIES = 10

/** Whether a file of a Result shows, and why not. */
export interface ResultFileState {
  /** Its address did not load. */
  failed: boolean
  /** Why, in words; null while it shows and until main has told. */
  reason: string | null
  /** The address `src` did not load. */
  onError: (src: string) => void
}

/**
 * Follows one file of a Result. One that did not load is asked of main again every FILE_RETRY_MS, FILE_RETRIES times, and
 * loads once more when main has it. Not one over the limit; and one main serves that does not draw loads once more only:
 * the file would come whole over the link each time. The window coming back to the front starts both anew: a link lost
 * twice for a moment looks like a file that does not draw. `again` false: it stays as it failed, and main is not asked.
 */
export function useResultFile(again: boolean): ResultFileState {
  const [failure, setFailure] = useState<{ src: string; status: ImageStatus | null } | null>(null)
  const [asked, setAsked] = useState(0)
  /** Main had the file after a failure, so it was loaded again; until the window comes back to the front. */
  const [reloaded, setReloaded] = useState(false)
  const status = failure?.status ?? null
  const mayCome = again && (status === 'missing' || status === 'unreachable' || status === 'ok')
  useAskAgain(mayCome && asked < FILE_RETRIES && !(status === 'ok' && reloaded) ? failure!.src : null, FILE_RETRY_MS, (answer) => {
    setAsked((count) => count + 1)
    if (answer === 'ok') setReloaded(true)
    setFailure((current) => (answer === 'ok' || current === null ? null : { ...current, status: answer }))
  })
  useEffect(() => {
    if (!mayCome) return
    const anew = (): void => {
      setAsked(0)
      setReloaded(false)
    }
    window.addEventListener('focus', anew)
    return () => window.removeEventListener('focus', anew)
  }, [mayCome])
  return {
    failed: failure !== null,
    reason: status === null ? null : FAILURE[status],
    onError: (src) => {
      setFailure({ src, status: null })
      if (!again) return
      void imageFailure(src).then((answer) => setFailure((current) => (current?.src === src ? { src, status: answer } : current)))
    },
  }
}
