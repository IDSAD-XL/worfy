// The unsaved edits of Full mode whose file main no longer has (worfy-polish ticket 410): the file was renamed or deleted
// before «Save», so no tab of the Epic overview shows it. Each stands over the tabs with what happened, its text on
// «Show text», «Copy text» and «Discard edit». worfy neither moves such an edit to the new name nor drops it by itself.
// A discarded edit offers «Undo» until the overview is closed: main keeps its text among the earlier versions.
import { useContext, useEffect, useId, useRef, useState } from 'react'
import { failureReason } from '../../shared/ipc/channels'
import type { EpicRead } from '../../shared/ipc/epic'
import { invoke } from '../ipc'
import { useReadOnly } from '../projects/useProjects'
import { Button } from '../theme/Button'
import { SpinnerWords } from '../theme/kit/Spinner'
import { EditContext, fileName, forgetEdited, isStale, useEpicFile } from './edits-store'
import './section-editor.css'

/** An edit discarded here: what «Undo» is asked with. */
interface Discarded {
  path: string
  shown: string
  blob: string
}

/** One edit whose file is gone; `focus`: it came back by «Undo», which had the focus. */
function GoneEdit({ path, shown, version, focus, onDiscarded }: { path: string; shown: string; version: unknown; focus: boolean; onDiscarded: (edit: Discarded) => void }) {
  const target = useContext(EditContext)
  const readOnly = useReadOnly()
  const file = useEpicFile(path, version)
  const id = useId()
  const [open, setOpen] = useState(false)
  const [said, setSaid] = useState<{ text: string; failed: boolean } | null>(null)
  const busy = useRef(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const name = fileName(path)
  const ready = file != null
  useEffect(() => {
    if (focus && ready) toggle.current?.focus()
  }, [focus, ready])

  const show = () => {
    setOpen(!open)
    setSaid(null)
  }
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setSaid({ text: 'Copied', failed: false })
    } catch {
      setOpen(true)
      setSaid({ text: 'The text could not be copied: select it below', failed: true })
    }
  }
  const discard = async () => {
    if (target === null || file?.version?.kind !== 'main' || busy.current) return
    busy.current = true
    const result = await invoke('epic.discard', { projectId: target.projectId, epic: target.epic, path, version: file.version })
    busy.current = false
    if (result.ok) {
      forgetEdited(path)
      onDiscarded({ path, shown, blob: file.version.blob })
      target.onEdited()
      return
    }
    const reason = failureReason('epic.discard', result.error)
    setSaid({ text: reason, failed: true })
    if (isStale(reason)) target.onEdited()
  }

  return (
    <li className="w-eo-ed__gone-item" data-testid="epic-gone-edit">
      <p className="w-eo-ed__gone-text">
        main has no <span className="w-mono">{shown}</span> any more: it was renamed, deleted or grew over 1 MB after your edit. The edit is kept in worfy; «Save» does not send it.
      </p>
      {file === undefined ? (
        <p className="w-eo-ed__note" role="status">
          <SpinnerWords>Reading your edit…</SpinnerWords>
        </p>
      ) : file === null ? (
        <p className="w-eo-ed__error" role="alert">
          The text of the edit could not be read.
        </p>
      ) : (
        <>
          <div className="w-eo-ed__gone-actions">
            <Button ref={toggle} aria-expanded={open} aria-controls={open ? id : undefined} aria-label={`${open ? 'Hide' : 'Show'} text of your edit of ${name}`} onClick={show}>
              {open ? 'Hide text' : 'Show text'}
            </Button>
            <Button aria-label={`Copy text of your edit of ${name}`} onClick={() => void copy(file.text)}>
              Copy text
            </Button>
            {readOnly === null && file.version !== null ? (
              <Button variant="danger" quiet aria-label={`Discard edit of ${name}`} onClick={() => void discard()}>
                Discard edit
              </Button>
            ) : null}
            {said !== null ? (
              <span className={said.failed ? 'w-eo-ed__error' : 'w-eo-ed__note'} role={said.failed ? 'alert' : 'status'}>
                {said.text}
              </span>
            ) : null}
          </div>
          {open ? (
            <pre id={id} className="w-eo-ed__pre">
              {file.text}
            </pre>
          ) : null}
        </>
      )}
    </li>
  )
}

/** An edit just discarded, with the way back. */
function DiscardedEdit({ edit, onBack }: { edit: Discarded; onBack: () => void }) {
  const target = useContext(EditContext)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const button = useRef<HTMLButtonElement>(null)
  // «Discard edit» had the focus and is gone.
  useEffect(() => {
    button.current?.focus()
  }, [])
  const undo = async () => {
    if (target === null || busy.current) return
    busy.current = true
    const result = await invoke('epic.undo', { projectId: target.projectId, epic: target.epic, path: edit.path, version: { kind: 'main', blob: edit.blob, edit: null } })
    busy.current = false
    const reason = result.ok ? null : failureReason('epic.undo', result.error)
    // Refused as stale: another window brought the edit back already, and the read shows it.
    if (reason !== null && !isStale(reason)) return setError(reason)
    onBack()
    target.onEdited()
  }
  return (
    <li className="w-eo-ed__gone-item" data-testid="epic-discarded-edit">
      <div className="w-eo-ed__gone-actions">
        <span role="status">
          Your edit of <span className="w-mono">{edit.shown}</span> is discarded.
        </span>
        <Button ref={button} aria-label={`Undo the discard of ${fileName(edit.path)}`} onClick={() => void undo()}>
          Undo
        </Button>
        {error !== null ? (
          <span className="w-eo-ed__error" role="alert">
            {error}
          </span>
        ) : null}
      </div>
    </li>
  )
}

/** The edits of `edits` whose file main no longer has, and those discarded here; nothing without either. */
export function GoneEdits({ edits }: { edits: EpicRead['edits'] }) {
  const [discarded, setDiscarded] = useState<readonly Discarded[]>([])
  const [restored, setRestored] = useState<string | null>(null)
  const gone = edits.filter((each) => each.gone === true && !discarded.some((other) => other.path === each.path))
  if (gone.length + discarded.length === 0) return null
  return (
    <section className="w-eo-ed__gone" aria-label="Edits of files main no longer has">
      <ul className="w-eo-ed__gone-list">
        {gone.map((each) => (
          <GoneEdit
            key={each.path}
            path={each.path}
            shown={each.shown}
            version={edits}
            focus={each.path === restored}
            onDiscarded={(edit) => {
              setRestored(null)
              setDiscarded((all) => [...all, edit])
            }}
          />
        ))}
        {discarded.map((each) => (
          <DiscardedEdit
            key={each.path}
            edit={each}
            onBack={() => {
              setRestored(each.path)
              setDiscarded((all) => all.filter((other) => other !== each))
            }}
          />
        ))}
      </ul>
    </section>
  )
}
