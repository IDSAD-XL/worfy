// "Remove project…" of a Project's menu (worfy-polish ticket 79): the dialog that says what the removal
// takes from the Harness of this Machine and what stays, then removes. Main does the removal
// (`projects.removeProject`, src/main/projects/remove.ts, through `project-connect --remove`); the
// dialog only reads the preview, asks, and shows the answer. "Remove from list" stays a choice here
// too: the Project leaves worfy's list only, as the menu row of that name does. While the Project's
// Canvas cannot be written, main refuses, and the dialog offers to remove it and lose the changes
// (worfy-polish ticket 464).
//
// A modal window of the kit (theme/kit/Dialog.tsx, worfy-ui-kit ticket 05): its focus trap, its Esc
// and its backdrop. While the removal runs, neither Esc nor the backdrop closes it.
import { useEffect, useId, useState, type CSSProperties, type ReactNode } from 'react'
import { heldWorkflowFolder, type ProjectsState, type ProjectView, type RemovalPreview } from '../../shared/ipc/projects'
import { invoke, readableReason } from '../ipc'
import { Dialog } from '../theme/kit/Dialog'
import { SpinnerWords } from '../theme/kit/Spinner'
import { mayRemove } from './leave-question'
import { CANVAS_LOSS, REMOVE_AND_LOSE } from './RemoveUnsaved'

const styles = {
  dialog: {
    width: 520,
    maxWidth: 'calc(100vw - 32px)',
    maxHeight: 'calc(100vh - 32px)',
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    borderRadius: 'var(--radius-popover)',
    border: '1px solid var(--border)',
    background: 'var(--surface)',
    color: 'var(--text)',
    boxShadow: 'var(--shadow-node)',
    fontSize: 'var(--text-13)',
    outline: 'none',
  },
  header: { padding: 'var(--space-4) var(--space-4) var(--space-3)', borderBottom: '1px solid var(--border)' },
  title: { margin: 0, fontSize: 'var(--text-20)', fontWeight: 600, overflowWrap: 'anywhere' },
  body: { padding: 'var(--space-3) var(--space-4)', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' },
  heading: { margin: 0, fontWeight: 600 },
  list: { margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 2, overflowWrap: 'anywhere' },
  muted: { margin: 0, color: 'var(--text-secondary)', fontSize: 'var(--text-12)' },
  error: { margin: 0, color: 'var(--blocked-text)', overflowWrap: 'anywhere' },
  loss: { margin: 0, overflowWrap: 'anywhere' },
  footer: { display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-2)', padding: 'var(--space-3) var(--space-4)', borderTop: '1px solid var(--border)', flexWrap: 'wrap' },
} satisfies Record<string, CSSProperties>

/** The file manager's name on this system, as the button says it. */
const showInFileManager = (): string => (navigator.userAgent.includes('Windows') ? 'Show in Explorer' : 'Show in Finder')

export interface RemoveProjectProps {
  project: ProjectView
  onCancel: () => void
  /** "Remove from list": the Project leaves worfy's list only, as the menu row of that name does. */
  onRemoveFromList: () => void
  /** The Project left the Harness and the list; `notes` — what the Harness said beside it. */
  onRemoved: (state: ProjectsState, notes: readonly string[]) => void
}

type Phase = { kind: 'reading' } | { kind: 'shown'; preview: RemovalPreview } | { kind: 'failed'; reason: string }

/** What leaves the Harness of this Machine. */
function goes(preview: Extract<RemovalPreview, { status: 'ready' }>): ReactNode[] {
  const items: ReactNode[] = [
    <>
      The Profile <code>{preview.profile}</code> ({preview.profileDir})
    </>,
    <>
      The gate registry {preview.paths.length === 1 ? 'entry' : 'entries'} for {preview.paths.join(', ')}: {preview.paths.length === 1 ? 'this folder' : 'these folders'} can be connected again
      {preview.folderMissing ? ', also from a new place' : ''}
    </>,
    <>The agents&apos; marks in {preview.runs}</>,
  ]
  if (preview.qmd.length > 0) items.push(<>The qmd collections {preview.qmd.join(', ')} (one that another Profile names stays)</>)
  const folder = preview.workflowFolder
  if (folder !== null && folder.inside && !folder.holdsFiles) items.push(<>The empty Workflow folder {folder.path}</>)
  return items
}

/** What the removal never touches. */
function stays(project: ProjectView, preview: Extract<RemovalPreview, { status: 'ready' }>): ReactNode[] {
  const items: ReactNode[] = [
    <>
      The repositories {preview.folderMissing ? 'that were in' : 'in'} {project.path} and every file in them{preview.folderMissing ? ', wherever they are now' : ''}: worfy deletes no
      repository, branch or file of yours
    </>,
  ]
  if (preview.mode === 'full') items.push(<>The tickets, spec, ADRs and state file in the repository</>)
  const folder = preview.workflowFolder
  if (folder !== null && !folder.inside) items.push(<>Your Workflow folder {folder.path} and the tickets in it</>)
  for (const other of preview.alsoListed) items.push(<>The Project {other} in the list, without a Profile until its folder is connected again</>)
  items.push(<>worfy&apos;s own settings of the Project, as with Remove from list</>)
  return items
}

export function RemoveProject({ project, onCancel, onRemoveFromList, onRemoved }: RemoveProjectProps) {
  const titleId = useId()
  const [phase, setPhase] = useState<Phase>({ kind: 'reading' })
  const [busy, setBusy] = useState(false)
  /** The refusal of the last try, the Workflow folder it names when that folder holds the tickets, and whether it is about the Canvas. */
  const [refusal, setRefusal] = useState<{ reason: string; workflowFolder: string | null; canvasNotSaved?: true } | null>(null)

  useEffect(() => {
    let live = true
    void invoke('projects.removal.preview', { id: project.id }).then((result) => {
      if (!live) return
      setPhase(result.ok ? { kind: 'shown', preview: result.value } : { kind: 'failed', reason: readableReason(result.error) })
    })
    return () => {
      live = false
    }
  }, [project.id])

  const preview = phase.kind === 'shown' ? phase.preview : null
  const ready = preview?.status === 'ready' ? preview : null

  const remove = async (loseCanvas = false): Promise<void> => {
    if (ready === null) return
    setBusy(true)
    setRefusal(null)
    // Asked about at the first try already.
    const free = loseCanvas ? null : mayRemove(project.id)
    if (free !== null && !(await free)) return setBusy(false)
    const result = await invoke('projects.removeProject', { id: project.id, confirmed: { profile: ready.profile, folderMissing: ready.folderMissing, paths: ready.paths }, ...(loseCanvas ? { loseCanvas } : {}) })
    setBusy(false)
    if (!result.ok) return setRefusal({ reason: readableReason(result.error), workflowFolder: null })
    if (result.value.status === 'refused') return setRefusal(result.value)
    onRemoved(result.value.state, result.value.notes)
  }

  const reveal = async (): Promise<void> => {
    const result = await invoke('projects.removal.reveal', { id: project.id })
    if (!result.ok) setRefusal((current) => ({ reason: readableReason(result.error), workflowFolder: current?.workflowFolder ?? null }))
  }

  const held = ready?.workflowFolder?.inside === true && ready.workflowFolder.holdsFiles
  // A refusal of the preview or of the try that names the Workflow folder holding the tickets.
  const heldFolder = refusal?.workflowFolder ?? (held ? (ready?.workflowFolder?.path ?? null) : null)

  return (
    <Dialog
      open
      // Not while the removal runs.
      onClose={() => !busy && onCancel()}
      labelledBy={titleId}
      className=""
      style={styles.dialog}
      data-testid="remove-project"
    >
      <div style={styles.header}>
        <h2 id={titleId} style={styles.title}>
          Remove {project.name}?
        </h2>
      </div>
      <div style={styles.body}>
        {phase.kind === 'reading' ? <p style={styles.muted}><SpinnerWords>Reading what the Harness of this Machine holds for it…</SpinnerWords></p> : null}
        {phase.kind === 'failed' ? (
          <p role="alert" style={styles.error} data-testid="remove-project-refused">
            {phase.reason}
          </p>
        ) : null}
        {preview?.status === 'refused' ? (
          <p role="alert" style={styles.error} data-testid="remove-project-refused">
            {preview.reason}
          </p>
        ) : null}
        {ready !== null ? (
          <>
            {ready.folderMissing ? (
              <p role="alert" style={styles.error} data-testid="remove-project-missing">
                The folder {project.path} is not there: it was moved or deleted, or it is on a disk that is not connected, which looks the same. If it is on such a disk, connect the
                disk first: the Project may need no removal. worfy found the Profile by this path in the gate registry.
              </p>
            ) : null}
            <p style={styles.heading}>Removed from the Harness of this Machine:</p>
            <ul style={styles.list} data-testid="remove-project-goes">
              {goes(ready).map((item, at) => (
                <li key={at}>{item}</li>
              ))}
            </ul>
            <p style={styles.heading}>Stays:</p>
            <ul style={styles.list} data-testid="remove-project-stays">
              {stays(project, ready).map((item, at) => (
                <li key={at}>{item}</li>
              ))}
            </ul>
            <p style={styles.muted}>worfy closes the Project&apos;s Orchestrator and Sessions first. Remove from list keeps all of the above and only takes the Project out of worfy&apos;s list.</p>
          </>
        ) : null}
        {held && ready.workflowFolder && refusal === null ? (
          <p role="alert" style={styles.error} data-testid="remove-project-refused">
            {heldWorkflowFolder(ready.workflowFolder)}. worfy never deletes them: move the folder {ready.workflowFolder.path} out of {ready.profileDir} first, then remove the project.
          </p>
        ) : null}
        {refusal !== null ? (
          <p role="alert" style={styles.error} data-testid="remove-project-refused">
            {refusal.reason}
          </p>
        ) : null}
        {refusal?.canvasNotSaved ? (
          <p style={styles.loss} data-testid="remove-project-loss">
            {CANVAS_LOSS}
          </p>
        ) : null}
      </div>
      <div style={styles.footer}>
        {heldFolder !== null ? (
          <button type="button" className="w-action" data-testid="remove-project-reveal" onClick={() => void reveal()}>
            {showInFileManager()}
          </button>
        ) : null}
        <button type="button" className="w-action" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="w-action" disabled={busy} data-testid="remove-project-list-only" onClick={onRemoveFromList}>
          Remove from list
        </button>
        {refusal?.canvasNotSaved ? (
          <button type="button" className="w-action" disabled={busy} data-testid="remove-project-lose" onClick={() => void remove(true)}>
            {REMOVE_AND_LOSE}
          </button>
        ) : null}
        <button
          type="button"
          className="w-action w-action--primary"
          disabled={busy || ready === null || held}
          data-testid="remove-project-confirm"
          onClick={() => void remove()}
        >
          {busy ? 'Removing…' : refusal?.canvasNotSaved ? 'Try again' : 'Remove project'}
        </button>
      </div>
    </Dialog>
  )
}
