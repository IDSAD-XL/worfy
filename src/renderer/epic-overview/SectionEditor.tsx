// The edit in place of the Epic overview (worfy-epic-overview ticket 12; ADR-0123, the spec's Decision, point 5): each `##`
// section of the spec and of a Ticket has «Edit», which turns the section into its markdown in the editor
// (MarkdownEditor.tsx, loaded on the first «Edit»); «Done» shows it again. The edit goes through the edit channel of
// ticket 10 — `epic.edit`, `epic.undo` — and nothing else: the window writes no file.
//
// - Full mode: «Done» keeps the edit in worfy's data folder; the section shows «not in main yet», and the header's
//   «Save» (SaveEdits) hands every unsaved edit to the Orchestrator (`epic.save`, ticket 11). When main changed the file
//   after the edit's version, the sections that differ are shown in both versions; nothing is overwritten. An edit whose
//   file main no longer has stands over the tabs with its text, «Copy text» and «Discard edit» (GoneEdits.tsx).
// - Silent mode: «Done» is the write to the Workflow folder. A file changed on disk since it was read is refused; then
//   the section is shown in both versions — the text typed and the one on disk — and the typed text is kept. In Full mode
//   the same comes of an unsaved edit of the section another window kept or took away since it was read.
// - Both modes: «Undo» puts back the version before the last edit of the file.
//
// No «Edit» on the header of a Ticket (the lines above its first `##`, bin/ticket's alone), on a file the channel will
// not edit (`readOnly`: product code, a non-UTF-8 file) and on a Linked machine without full access (ADR-0066).
// Keyboard: «Edit» is a button; the focus goes into the editor, Esc there moves it to «Done» and keeps the text (the
// overview does not close), and after «Done» it is back on «Edit», unless the person typed on while «Done» went: then the
// section stays open with that text, over the version just written.
import { lazy, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { failureReason } from '../../shared/ipc/channels'
import type { EpicRead } from '../../shared/ipc/epic'
import { NOT_UTF8, type EpicFile, type EpicSaveAnswer } from '../../shared/ipc/epic-edit'
import { findSection, sectionText } from '../../shared/workflow/section-edit'
import { invoke } from '../ipc'
import { useReadOnly } from '../projects/useProjects'
import { Button } from '../theme/Button'
import { addClash, closeSection, docSegments, draftOf, dropClash, EditContext, fileName, fileRead, forgetEdited, headingWords, isStale, keepDraft, lf, markEdited, openSection, useEditedSections, type Clash } from './edits-store'
import './section-editor.css'

const MarkdownEditor = lazy(() => import('./MarkdownEditor'))

/** The heading of a section's new text when it starts with one: the person may have renamed the section. */
const headingOf = (text: string): string | null => {
  const first = text.split('\n', 1)[0] ?? ''
  return /^ {0,3}##(?:[ \t]|$)/u.test(first) ? first.trimEnd() : null
}

/** Whether `file` has `text`, typed over the section `heading`, already: its «Done» wrote it, and the answer was lost with the link. */
function isWritten(file: string, heading: string, text: string): boolean {
  const now = docSegments(file)
  const typed = docSegments(text)
  if (typed.length === 0) return now.every((segment) => segment.heading !== heading)
  // The blank lines before the next section are not part of the comparison.
  const at = now.findIndex((segment) => segment.text.trimEnd() === typed[0]!.text.trimEnd())
  return at !== -1 && typed.every((segment, index) => now[at + index]?.text.trimEnd() === segment.text.trimEnd())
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

/**
 * The key of each part: its heading and how many parts with that heading came before, so a part keeps its key — and
 * an open editor its CodeMirror — when a read adds or removes a section above it.
 */
function partKeys(segments: readonly { heading: string | null }[]): string[] {
  const seen = new Map<string, number>()
  return segments.map(({ heading }) => {
    const name = heading ?? '\0'
    const count = seen.get(name) ?? 0
    seen.set(name, count + 1)
    return `${name}\0${count}`
  })
}

export interface EditableDocProps {
  file: EpicFile
  /** What the view draws of the file's text (the Spec tab leaves out the title and the header lines). */
  shown?: ((text: string) => string) | undefined
  /** Draws a part of the text as markdown. */
  render: (text: string) => ReactNode
}

const NO_CLASHES: readonly Clash[] = []

/** A document of the overview drawn by sections, each `##` one with «Edit» where the file may be edited. */
export function EditableDoc({ file: given, shown, render }: EditableDocProps) {
  const target = useContext(EditContext)
  const readOnly = useReadOnly()
  const [local, setLocal] = useState<{ from: EpicFile; file: EpicFile } | null>(null)
  const file = local !== null && local.from === given ? local.file : given
  // The open section and the refused writes live in the store with the typed text (edits-store.ts): they outlive this
  // component — a tab switched, a Ticket collapsed, the overview closed — until «Done» writes or the person discards.
  const editing = useEditedSections((store) => store.open[given.path]) ?? null
  const clashes = useEditedSections((store) => store.clashes[given.path]) ?? NO_CLASHES
  const clashOf = (heading: string) => clashes.find((each) => each.heading === heading)
  const [error, setError] = useState<string | null>(null)
  const edited = useEditedSections((store) => store.byPath[file.path])
  const busy = useRef(false)
  const done = useRef<HTMLButtonElement>(null)
  const undoButton = useRef<HTMLButtonElement>(null)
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
  // Also of a file that is not UTF-8 text: an edit an earlier worfy kept of it is taken away so.
  const undoable = target !== null && readOnly === null && file.version !== null && file.undo
  const notUtf8 = file.readOnly === NOT_UTF8
  // «Undo» goes back ten edits; an edit «Save» never sends needs a way out whatever their number.
  const discardable = undoable && full && notUtf8 && file.pending != null
  const keep = (next: EpicFile) => {
    setLocal({ from: givenNow.current, file: next })
    fileRead(file.path, next)
  }

  const open = (heading: string, initial?: string, over: EpicFile = file) => {
    if (over.version === null || target === null) return
    const base = lf(sectionText(over.text, heading) ?? '')
    setError(null)
    openSection(target.projectId, file.path, { heading, base, version: over.version }, initial ?? base)
  }
  const close = (heading: string) => {
    focusEdit.current = heading
    closeSection(file.path)
  }

  /** «Discard your text» under the editor: the section as the file has it, also after a load and with read-only access. */
  const discard = (heading: string) => {
    if (busy.current) return
    setError(null)
    close(heading)
  }

  const finish = async () => {
    if (editing === null || target === null || busy.current) return
    const text = draftOf(file.path) ?? editing.base
    if (text === editing.base) {
      close(editing.heading)
      return
    }
    const written = (now: EpicFile) => {
      const heading = headingOf(text) ?? editing.heading
      keep(now)
      if (full) markEdited(file.path, heading)
      const typed = draftOf(file.path)
      // Typed on while «Done» went (worfy-polish ticket 448): the section stays open, over what was just written.
      if (typed === undefined || typed === text) close(heading)
      else if (docSegments(text).length > 1) {
        // Written as several sections, of which the editor would replace one: another «Done» would write the rest twice.
        addClash(file.path, { heading, mine: typed, disk: now, late: true })
        closeSection(file.path)
      } else openSection(target.projectId, file.path, { heading, base: lf(sectionText(now.text, heading) ?? ''), version: now.version ?? editing.version }, typed)
      target.onEdited()
    }
    busy.current = true
    const result = await invoke('epic.edit', { projectId: target.projectId, epic: target.epic, path: file.path, version: editing.version, heading: editing.heading, text, ...(full ? { was: editing.base } : {}) })
    if (result.ok) {
      busy.current = false
      written(result.value)
      return
    }
    const reason = failureReason('epic.edit', result.error)
    if (isStale(reason)) {
      const now = await invoke('epic.material', { projectId: target.projectId, epic: target.epic, path: file.path })
      busy.current = false
      if (now.ok) {
        if (isWritten(now.value.text, editing.heading, text)) {
          written(now.value)
          return
        }
        keep(now.value)
        addClash(file.path, { heading: editing.heading, mine: draftOf(file.path) ?? text, disk: now.value })
        closeSection(file.path)
        target.onEdited()
        return
      }
    }
    busy.current = false
    setError(reason)
  }

  /** «Undo», and «Discard edit» of a file that is not UTF-8 text. */
  const takeBack = async (channel: 'epic.undo' | 'epic.discard') => {
    if (target === null || file.version === null || busy.current) return
    busy.current = true
    const result = await invoke(channel, { projectId: target.projectId, epic: target.epic, path: file.path, version: file.version })
    if (!result.ok) {
      const reason = failureReason(channel, result.error)
      // Another window's edit is newer: shown now, so the next «Undo» is of what the person sees.
      const now = isStale(reason) ? await invoke('epic.material', { projectId: target.projectId, epic: target.epic, path: file.path }) : null
      busy.current = false
      if (now?.ok === true) {
        keep(now.value)
        target.onEdited()
      }
      setError(reason)
      return
    }
    busy.current = false
    keep(result.value)
    forgetEdited(file.path)
    setError(null)
    // «Discard edit» goes with the edit; the focus stays on the way back.
    if (channel === 'epic.discard') undoButton.current?.focus()
    target.onEdited()
  }

  const segments = docSegments(shown === undefined ? file.text : shown(file.text))
  const keys = partKeys(segments)
  const conflict = full && file.pending?.main != null ? differing(file.text, file.pending.main.text) : []
  const present = (heading: string) => segments.some((segment) => segment.heading === heading)

  // What the refused text stands beside: the file on disk, or in Full mode the unsaved edit, or main once the edit is gone.
  const theirs = (disk: EpicFile) => (!full ? 'On disk now' : disk.pending != null ? 'The unsaved edit now' : 'main now')

  /** A refused write, or a text typed after its sections were written, in both versions, with what to do about it. */
  const clashView = (clash: Clash) => {
    const { heading, late } = clash
    const disk = clash.disk ?? file
    const why =
      late === true
        ? `Your text went into ${name} as several sections. What you typed after that is not in the file: copy what you need from it, then discard it.`
        : full
          ? `The unsaved edit of ${name} changed since you opened this section, in another window or by Undo: your text is not kept yet.`
          : `${name} changed on disk since it was read: nothing was written.`
    return (
      <section key={heading} className="w-eo-ed__clash" aria-label={`Both versions of «${headingWords(heading)}»`}>
        <p className="w-eo-ed__error" role="alert">
          {why}
        </p>
        <BothVersions left="Your text" right={theirs(disk)} pairs={[{ key: heading, mine: clash.mine, main: lf(sectionText(disk.text, heading) ?? '') }]} />
        <div className="w-eo-ed__actions">
          {late !== true && writable && editing === null && present(heading) ? (
            <button type="button" className="w-eo-ed__button" onClick={() => open(heading, clash.mine, disk)}>
              {full ? 'Edit again over that version' : 'Edit again over the version on disk'}
            </button>
          ) : null}
          <button type="button" className="w-eo-ed__button" onClick={() => dropClash(file.path, heading)}>
            Discard your text
          </button>
        </div>
      </section>
    )
  }
  return (
    <div className="w-eo-ed" ref={root}>
      {(full && file.pending != null) || undoable || notUtf8 ? (
        <div className="w-eo-ed__file">
          {full && file.pending != null ? (
            <span className="w-eo-ed__note" data-testid="epic-file-pending">
              {file.pending.gone === true ? `main has no ${name} any more: your edit is kept in worfy` : file.pending.main === null ? `${name} has an unsaved edit` : `main changed ${name} after your edit: nothing is overwritten`}
            </span>
          ) : null}
          {notUtf8 ? <span className="w-eo-ed__note">{`${name} is read only: ${NOT_UTF8}`}</span> : null}
          {undoable ? (
            <button type="button" ref={undoButton} className="w-eo-ed__button" aria-label={`Undo the last edit of ${name}`} onClick={() => void takeBack('epic.undo')}>
              Undo
            </button>
          ) : null}
          {discardable ? (
            <button type="button" className="w-eo-ed__button" aria-label={`Discard edit of ${name}`} onClick={() => void takeBack('epic.discard')}>
              Discard edit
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
      {editing !== null && !present(editing.heading) ? (
        // The open section is gone from the file (an agent renamed or removed it): the typed text stays readable.
        <section className="w-eo-ed__clash" aria-label={`Your text of «${headingWords(editing.heading)}»`}>
          <p className="w-eo-ed__error" role="alert">
            {name} has no section «{headingWords(editing.heading)}» any more: nothing was written.
          </p>
          <BothVersions left="Your text" right="In the file now" pairs={[{ key: editing.heading, mine: draftOf(file.path) ?? editing.base, main: '' }]} />
          <div className="w-eo-ed__actions">
            <button type="button" className="w-eo-ed__button" onClick={() => closeSection(file.path)}>
              Discard your text
            </button>
          </div>
        </section>
      ) : null}
      {clashes.filter((each) => !present(each.heading)).map(clashView)}
      {segments.map((segment, at) => {
        const { heading } = segment
        const key = keys[at]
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
                  initial={draftOf(file.path) ?? editing.base}
                  label={`Markdown of «${words}»`}
                  onText={(text) => keepDraft(file.path, text)}
                  onEscape={() => done.current?.focus()}
                />
              </Suspense>
              <div className="w-eo-ed__actions">
                <button type="button" ref={done} className="w-eo-ed__button w-eo-ed__button--primary" onClick={() => void finish()} title={full ? 'Keep the edit in worfy until «Save»' : 'Write the section to the Workflow folder'}>
                  Done
                </button>
                <Button variant="danger" quiet aria-label={`Discard your text of «${words}»`} onClick={() => discard(heading)}>
                  Discard your text
                </Button>
                {error !== null ? (
                  <p className="w-eo-ed__error" role="alert">
                    {error}
                  </p>
                ) : null}
              </div>
            </div>
          )
        }
        // A section with a refused write is edited again only from the typed text («Edit again over …»).
        const clash = heading === null ? undefined : clashOf(heading)
        const editable = writable && editing === null && heading !== null && clash === undefined && findSection(file.text, heading).ok
        const marked = full && file.pending != null && heading !== null && edited?.includes(heading) === true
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
            {clash !== undefined ? clashView(clash) : null}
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
  const lossy = answer.notUtf8 === undefined ? '' : `; ${answer.notUtf8.join(', ')} ${answer.notUtf8.length === 1 ? 'is' : 'are'} not UTF-8 text: not sent`
  return head + conflicts + dropped + lossy
}

/**
 * «Save» of the header in Full mode: the count of the edits it would send, and what the last Save did. An edit whose file
 * main changed or no longer has is not sent, so it is not counted. With only the first kind left «Save» still works: it
 * takes away an edit main carried before it changed the file again. With only the second it is inactive (GoneEdits.tsx), and
 * so it is with only edits of files that are not UTF-8 text. Edits sent already go once more on «Send again» alone: their
 * message may have been taken off the Orchestrator's queue.
 */
export function SaveEdits({ edits }: { edits: EpicRead['edits'] }) {
  const target = useContext(EditContext)
  const readOnly = useReadOnly()
  const [status, setStatus] = useState<{ text: string; failed: boolean; already?: boolean } | null>(null)
  const busy = useRef(false)
  const button = useRef<HTMLButtonElement>(null)
  if (target === null || target.mode !== 'full' || readOnly !== null) return null
  const save = async (again = false) => {
    if (busy.current) return
    busy.current = true
    const result = await invoke('epic.save', { projectId: target.projectId, ...(again ? { again } : {}) })
    busy.current = false
    setStatus(result.ok ? { text: saveWords(result.value), failed: false, already: result.value.kind === 'already' } : { text: `Save failed: ${failureReason('epic.save', result.error)}`, failed: true })
    target.onEdited()
  }
  const count = edits.filter((each) => !each.conflict && each.notUtf8 !== true).length
  const useless = edits.every((each) => each.gone === true || each.notUtf8 === true)
  return (
    <>
      {edits.length > 0 ? (
        <Button
          ref={button}
          variant="primary"
          className="w-eo-ed__save"
          aria-disabled={useless}
          aria-label={count === 0 ? undefined : `Save ${count} unsaved ${count === 1 ? 'edit' : 'edits'}`}
          title={
            count > 0
              ? 'Hand the unsaved edits to the Orchestrator: it commits them to a branch from main and opens a docs PR'
              : useless
                ? edits.some((each) => each.notUtf8 === true)
                  ? 'Nothing to send: main no longer has the files of the edits, or they are not UTF-8 text'
                  : 'Nothing to send: main no longer has the files of the edits below'
                : 'Nothing to send: main changed the files after the edits. Save takes away the edits main already has'
          }
          onClick={() => void save()}
        >
          Save
          {count > 0 ? (
            <span className="w-eo-ed__count" aria-hidden="true">
              {count}
            </span>
          ) : null}
        </Button>
      ) : null}
      {status !== null ? (
        <span className={status.failed ? 'w-eo-ed__error' : 'w-eo-ed__note'} role={status.failed ? 'alert' : 'status'} data-testid="epic-overview-save-status">
          {status.text}
        </span>
      ) : null}
      {status?.already === true && count > 0 ? (
        <Button
          title="Send the same edits once more: their message was taken off the Orchestrator's queue, or its docs PR was not made"
          onClick={() => {
            // This button goes with the answer; the focus stays in the header.
            button.current?.focus()
            void save(true)
          }}
        >
          Send again
        </Button>
      ) : null}
    </>
  )
}
