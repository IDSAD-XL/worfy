// The edit in place of the Epic overview (worfy-epic-overview ticket 12; ADR-0123, the spec's Decision, point 5): each `##`
// section of the spec and of a Ticket has «Edit», which turns the section into its markdown in the editor
// (MarkdownEditor.tsx, loaded on the first «Edit»); «Done» shows it again. The edit goes through the edit channel of
// ticket 10 — `epic.edit`, `epic.undo` — and nothing else: the window writes no file.
//
// - Full mode: «Done» keeps the edit in worfy's data folder; the section shows «not in main yet», and the header's
//   «Save» (SaveEdits) hands every unsaved edit to the Orchestrator (`epic.save`, ticket 11). When main changed the file
//   after the edit's version, the sections that differ are shown in both versions; nothing is overwritten.
// - Silent mode: «Done» is the write to the Workflow folder. A file changed on disk since it was read is refused; then
//   the section is shown in both versions — the text typed and the one on disk — and the typed text is kept.
// - Both modes: «Undo» puts back the version before the last edit of the file.
//
// No «Edit» on the header of a Ticket (the lines above its first `##`, bin/ticket's alone), on a file the channel will
// not edit (`readOnly`: product code, a non-UTF-8 file) and on a Linked machine without full access (ADR-0066).
// Keyboard: «Edit» is a button; the focus goes into the editor, Esc there moves it to «Done» and keeps the text (the
// overview does not close), and after «Done» it is back on «Edit».
import { lazy, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { failureReason } from '../../shared/ipc/channels'
import type { EpicRead } from '../../shared/ipc/epic'
import type { EditVersion, EpicFile, EpicSaveAnswer } from '../../shared/ipc/epic-edit'
import { findSection, sectionText } from '../../shared/workflow/section-edit'
import { invoke } from '../ipc'
import { useReadOnly } from '../projects/useProjects'
import { docSegments, EditContext, forgetEdited, headingWords, markEdited, useEditedSections } from './edits-store'
import './section-editor.css'

const MarkdownEditor = lazy(() => import('./MarkdownEditor'))

const lf = (text: string): string => text.replace(/\r\n?/gu, '\n')

/** The file's name, as «Undo» and both versions name it. */
const fileName = (path: string): string => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)

/** The heading of a section's new text when it starts with one: the person may have renamed the section. */
const headingOf = (text: string): string | null => {
  const first = text.split('\n', 1)[0] ?? ''
  return /^ {0,3}##(?:[ \t]|$)/u.test(first) ? first.trimEnd() : null
}

/** The sections main and the edit disagree on, each in both versions; keyed by heading, the text before the first one as ''. */
function differing(mine: string, main: string): { key: string; mine: string; main: string }[] {
  const byKey = (text: string) => new Map(docSegments(text).map((segment, at) => [segment.heading ?? (at === 0 ? '' : `#${at}`), segment.text]))
  const a = byKey(mine)
  const b = byKey(main)
  const keys = [...new Set([...a.keys(), ...b.keys()])]
  return keys.filter((key) => a.get(key) !== b.get(key)).map((key) => ({ key, mine: a.get(key) ?? '', main: b.get(key) ?? '' }))
}

function BothVersions({ label, left, right, pairs }: { label?: string; left: string; right: string; pairs: readonly { key: string; mine: string; main: string }[] }) {
  const Holder = label === undefined ? 'div' : 'section'
  return (
    <Holder className="w-eo-ed__both" aria-label={label}>
      {pairs.map((pair) => (
        <div key={pair.key} className="w-eo-ed__pair">
          <div className="w-eo-ed__side">
            <p className="w-eo-ed__side-name">{left}</p>
            <pre className="w-eo-ed__pre">{pair.mine === '' ? '(none)' : pair.mine}</pre>
          </div>
          <div className="w-eo-ed__side">
            <p className="w-eo-ed__side-name">{right}</p>
            <pre className="w-eo-ed__pre">{pair.main === '' ? '(none)' : pair.main}</pre>
          </div>
        </div>
      ))}
    </Holder>
  )
}

interface Editing {
  heading: string
  /** The text the editor opens with. */
  initial: string
  /** The section's text in the file: «Done» with this text changes nothing. */
  base: string
  /** The version the edit is made on: the one read when «Edit» was pressed. */
  version: EditVersion
}

export interface EditableDocProps {
  file: EpicFile
  /** What the view draws of the file's text (the Spec tab leaves out the title and the header lines). */
  shown?: ((text: string) => string) | undefined
  /** Draws a part of the text as markdown. */
  render: (text: string) => ReactNode
}

/** A document of the overview drawn by sections, each `##` one with «Edit» where the file may be edited. */
export function EditableDoc({ file: given, shown, render }: EditableDocProps) {
  const target = useContext(EditContext)
  const readOnly = useReadOnly()
  const [local, setLocal] = useState<{ from: EpicFile; file: EpicFile } | null>(null)
  const file = local !== null && local.from === given ? local.file : given
  const [editing, setEditing] = useState<Editing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [clash, setClash] = useState<{ heading: string; mine: string; disk: EpicFile } | null>(null)
  const edited = useEditedSections((store) => store.byPath[file.path])
  const draft = useRef('')
  const busy = useRef(false)
  const done = useRef<HTMLButtonElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const focusEdit = useRef<string | null>(null)
  const givenNow = useRef(given)
  useEffect(() => {
    givenNow.current = given
  })

  // After «Done»: the focus back on the section's «Edit».
  useEffect(() => {
    const heading = focusEdit.current
    if (heading === null || editing !== null) return
    focusEdit.current = null
    const button = [...(root.current?.querySelectorAll<HTMLElement>('[data-edit-heading]') ?? [])].find((each) => each.dataset.editHeading === heading)
    button?.focus()
  })

  const name = fileName(file.path)
  const writable = target !== null && readOnly === null && file.readOnly === null && file.version !== null
  const full = target?.mode === 'full'
  const keep = (next: EpicFile) => setLocal({ from: givenNow.current, file: next })

  const open = (heading: string, initial?: string, over: EpicFile = file) => {
    if (over.version === null) return
    const base = lf(sectionText(over.text, heading) ?? '')
    draft.current = initial ?? base
    setError(null)
    setClash(null)
    setEditing({ heading, initial: initial ?? base, base, version: over.version })
  }

  const finish = async () => {
    if (editing === null || target === null || busy.current) return
    const text = draft.current
    if (text === editing.base) {
      focusEdit.current = editing.heading
      setEditing(null)
      return
    }
    busy.current = true
    const result = await invoke('epic.edit', { projectId: target.projectId, epic: target.epic, path: file.path, version: editing.version, heading: editing.heading, text })
    if (result.ok) {
      busy.current = false
      const heading = headingOf(text) ?? editing.heading
      keep(result.value)
      if (target.mode === 'full') markEdited(file.path, heading)
      focusEdit.current = heading
      setEditing(null)
      target.onEdited()
      return
    }
    const reason = failureReason('epic.edit', result.error)
    if (/changed on disk/u.test(reason)) {
      const now = await invoke('epic.material', { projectId: target.projectId, epic: target.epic, path: file.path })
      busy.current = false
      if (now.ok) {
        keep(now.value)
        setClash({ heading: editing.heading, mine: text, disk: now.value })
        setEditing(null)
        target.onEdited()
        return
      }
    }
    busy.current = false
    setError(reason)
  }

  const undo = async () => {
    if (target === null || file.version === null || busy.current) return
    busy.current = true
    const result = await invoke('epic.undo', { projectId: target.projectId, epic: target.epic, path: file.path, version: file.version })
    busy.current = false
    if (!result.ok) {
      setError(failureReason('epic.undo', result.error))
      return
    }
    keep(result.value)
    forgetEdited(file.path)
    setError(null)
    setClash(null)
    target.onEdited()
  }

  const segments = docSegments(shown === undefined ? file.text : shown(file.text))
  const conflict = full && file.pending?.main != null ? differing(file.text, file.pending.main.text) : []
  return (
    <div className="w-eo-ed" ref={root}>
      {(full && file.pending !== null) || (writable && file.undo) ? (
        <div className="w-eo-ed__file">
          {full && file.pending !== null ? (
            <span className="w-eo-ed__note" data-testid="epic-file-pending">
              {file.pending.main === null ? `${name} has an unsaved edit` : `main changed ${name} after your edit: nothing is overwritten`}
            </span>
          ) : null}
          {writable && file.undo ? (
            <button type="button" className="w-eo-ed__button" aria-label={`Undo the last edit of ${name}`} onClick={() => void undo()}>
              Undo
            </button>
          ) : null}
        </div>
      ) : null}
      {conflict.length > 0 ? <BothVersions label={`Both versions of ${name}`} left="Your edit, not in main yet" right="main now" pairs={conflict} /> : null}
      {editing === null && error !== null ? (
        <p className="w-eo-ed__error" role="alert">
          {error}
        </p>
      ) : null}
      {segments.map((segment, at) => {
        const { heading } = segment
        const key = `${at}:${heading ?? ''}`
        const words = heading === null ? '' : headingWords(heading)
        if (heading !== null && editing?.heading === heading) {
          return (
            <div key={key} className="w-eo-ed__section" data-testid="epic-section" data-editing="">
              <Suspense
                fallback={
                  <p className="w-eo__muted" role="status">
                    Opening the editor…
                  </p>
                }
              >
                <MarkdownEditor
                  initial={editing.initial}
                  label={`Markdown of «${words}»`}
                  onText={(text) => {
                    draft.current = text
                  }}
                  onEscape={() => done.current?.focus()}
                />
              </Suspense>
              <div className="w-eo-ed__actions">
                <button type="button" ref={done} className="w-eo-ed__button w-eo-ed__button--primary" onClick={() => void finish()} title={full ? 'Keep the edit in worfy until «Save»' : 'Write the section to the Workflow folder'}>
                  Done
                </button>
                {error !== null ? (
                  <p className="w-eo-ed__error" role="alert">
                    {error}
                  </p>
                ) : null}
              </div>
            </div>
          )
        }
        const editable = writable && editing === null && heading !== null && findSection(file.text, heading).ok
        const marked = full && file.pending !== null && heading !== null && edited?.includes(heading) === true
        return (
          <div key={key} className="w-eo-ed__section" data-testid="epic-section">
            {editable || marked ? (
              <div className="w-eo-ed__tools">
                {marked ? <span className="w-eo-ed__mark">not in main yet</span> : null}
                {editable ? (
                  <button type="button" className="w-eo-ed__button" data-edit-heading={heading} aria-label={`Edit «${words}»`} onClick={() => open(heading)}>
                    Edit
                  </button>
                ) : null}
              </div>
            ) : null}
            {render(segment.text)}
            {clash !== null && clash.heading === heading ? (
              <section className="w-eo-ed__clash" aria-label={`Both versions of «${words}»`}>
                <p className="w-eo-ed__error" role="alert">
                  {name} changed on disk since it was read: nothing was written.
                </p>
                <BothVersions left="Your text" right="On disk now" pairs={[{ key: heading, mine: clash.mine, main: lf(sectionText(clash.disk.text, heading) ?? '') }]} />
                <div className="w-eo-ed__actions">
                  {writable ? (
                    <button type="button" className="w-eo-ed__button" onClick={() => open(heading, clash.mine, clash.disk)}>
                      Edit again over the version on disk
                    </button>
                  ) : null}
                  <button type="button" className="w-eo-ed__button" onClick={() => setClash(null)}>
                    Discard your text
                  </button>
                </div>
              </section>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

/** The words of what «Save» did. */
function saveWords(answer: EpicSaveAnswer): string {
  const files = (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`
  const head =
    answer.kind === 'sent'
      ? `Sent ${files(answer.files.length)} to the Orchestrator for a docs PR`
      : answer.kind === 'already'
        ? 'These edits were sent to the Orchestrator already'
        : answer.kind === 'autopilot'
          ? 'Autopilot runs the Orchestrator: nothing was sent'
          : answer.kind === 'silent'
            ? 'Silent mode: «Done» saved each edit'
            : 'Nothing to save'
  const conflicts = answer.conflicts.length === 0 ? '' : `; main changed ${answer.conflicts.join(', ')} after your edit: not sent`
  const dropped = answer.dropped.length === 0 ? '' : `; main already has ${answer.dropped.join(', ')}`
  return head + conflicts + dropped
}

/** «Save» of the header in Full mode: the count of unsaved edits of the Project, and what the last Save did. */
export function SaveEdits({ edits }: { edits: EpicRead['edits'] }) {
  const target = useContext(EditContext)
  const readOnly = useReadOnly()
  const [status, setStatus] = useState<{ text: string; failed: boolean } | null>(null)
  const busy = useRef(false)
  if (target === null || target.mode !== 'full' || readOnly !== null) return null
  const save = async () => {
    if (busy.current) return
    busy.current = true
    const result = await invoke('epic.save', { projectId: target.projectId })
    busy.current = false
    setStatus(result.ok ? { text: saveWords(result.value), failed: false } : { text: `Save failed: ${failureReason('epic.save', result.error)}`, failed: true })
    target.onEdited()
  }
  const count = edits.length
  return (
    <>
      {count > 0 ? (
        <button
          type="button"
          className="w-eo-ed__button w-eo-ed__button--primary w-eo-ed__save"
          aria-label={`Save ${count} unsaved ${count === 1 ? 'edit' : 'edits'}`}
          title="Hand the unsaved edits to the Orchestrator: it commits them to a branch from main and opens a docs PR"
          onClick={() => void save()}
        >
          Save
          <span className="w-eo-ed__count" aria-hidden="true">
            {count}
          </span>
        </button>
      ) : null}
      {status !== null ? (
        <span className={status.failed ? 'w-eo-ed__error' : 'w-eo-ed__note'} role={status.failed ? 'alert' : 'status'} data-testid="epic-overview-save-status">
          {status.text}
        </span>
      ) : null}
    </>
  )
}
