// Editing and deleting one entry of Claude memory (worfy-memory ticket 05; spec stories 6 and 7), shown by
// ClaudeMemoryPanel.tsx under the entry. Both name the folder and the file as they were shown, with the file's
// modification time and size; main refuses what differs as changed and touches nothing
// (src/main/claude-home/memory-write.ts). The section then offers Reload, the edited text stays, and only a second
// button, under the text now on disk, saves over it. A delete shows first what would go: the file's full path and the
// lines of MEMORY.md, as main answers them.
import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { ClaudeMemoryEntryView, ClaudeMemoryRepoView } from '../../shared/ipc/claude-memory'
import { invoke, readableReason } from '../ipc'
import { Button } from '../theme/Button'
import { draftKey, memoryWritten, sameStamp, setMemoryDraft, settleMemoryDraft, type MemoryDraft, type Stamp } from './drafts'
import { lockOf } from './locks'

interface EntryProps {
  entry: ClaudeMemoryEntryView
  projectId: string
  repo: ClaudeMemoryRepoView
  /** Reads the memory of the Project again. */
  readAgain: () => void
}

const stampOf = ({ mtimeMs, size }: ClaudeMemoryEntryView): Stamp => ({ mtimeMs, size })

const requestOf = ({ entry, projectId, repo }: EntryProps) => ({ projectId, root: repo.root, dir: repo.dir, file: entry.file, expected: stampOf(entry) })

const lines = (count: number): string => (count === 1 ? '1 line' : `${count} lines`)
const mentionsLeft = (count: number): string => (count === 1 ? '1 mention left' : `${count} mentions left`)

const trashName = (): string => (navigator.userAgent.includes('Windows') ? 'Recycle Bin' : 'Trash')

/** The text of an entry being edited, with Save and Cancel. */
export function EntryEditor(props: EntryProps & { draft: MemoryDraft }): ReactElement {
  const { entry, projectId, repo, readAgain, draft } = props
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string>()
  const key = draftKey(projectId, repo.root, entry.file)
  const shown = stampOf(entry)
  const lock = lockOf(repo, entry)
  // The list was read again and shows another file than the edit began from: the text on disk stands next to the draft.
  const moved = !sameStamp(draft.base, shown)
  const refused = sameStamp(draft.refused, shown)
  // The Edit button that had the focus is gone: the text takes it. An edit met again in a reopened section does not.
  const field = useRef<HTMLTextAreaElement>(null)
  const [begun] = useState(draft.text === entry.text)
  useEffect(() => {
    if (begun) field.current?.focus()
  }, [begun])
  const save = async (): Promise<void> => {
    const sent = draft.text
    setSaving(true)
    setProblem(undefined)
    const result = await invoke('claudeMemory.save', { ...requestOf(props), text: sent })
    setSaving(false)
    if (!result.ok) return setProblem(readableReason(result.error))
    // The section may have been closed and opened again meanwhile, and the draft gone on: only the text sent is settled.
    if (result.value.outcome === 'changed') return settleMemoryDraft(key, sent, (current) => ({ ...current, refused: shown }))
    settleMemoryDraft(key, sent, () => null)
    memoryWritten()
  }
  return (
    <div className="w-cmem__edit" data-testid="claude-memory-edit">
      <textarea
        className="w-cmem__field"
        aria-label={`Text of ${entry.file}`}
        ref={field}
        spellCheck={false}
        rows={12}
        readOnly={saving}
        value={draft.text}
        onChange={(event) => setMemoryDraft(key, { ...draft, text: event.target.value })}
      />
      {moved && !refused ? (
        <div data-testid="claude-memory-on-disk">
          <p className="w-cmem__warning" role="status">
            The file changed on disk after you began the edit. It now reads as below; Save over it replaces that with your text.
          </p>
          <pre className="w-cmem__disk">{entry.text}</pre>
        </div>
      ) : null}
      {refused ? (
        <p className="w-cmem__problem" role="alert">
          Not saved: the file changed on disk, or is gone. Your text is kept here.
        </p>
      ) : null}
      {problem === undefined ? null : (
        <p className="w-cmem__problem" role="alert">
          Not saved: {problem}
        </p>
      )}
      <div className="w-cmem__actions">
        {refused ? (
          <Button
            variant="primary"
            onClick={() => {
              // Dropped here: a re-read that finds the same time and size must not leave the edit without its Save.
              setMemoryDraft(key, { ...draft, refused: null })
              readAgain()
            }}
          >
            Reload
          </Button>
        ) : moved ? (
          <Button key="over" variant="danger" disabled={saving} aria-disabled={lock !== undefined} title={lock} onClick={() => void save()}>
            Save over it
          </Button>
        ) : (
          <Button key="save" variant="primary" disabled={saving || draft.text === entry.text} aria-disabled={lock !== undefined} title={lock} onClick={() => void save()}>
            Save
          </Button>
        )}
        <Button disabled={saving} onClick={() => setMemoryDraft(key, null)}>
          Cancel
        </Button>
      </div>
    </div>
  )
}

/** What the last delete of a repository's entry came to; an alert when something was left. */
export interface DeleteNotice {
  text: string
  alert: boolean
  /** The lines that left MEMORY.md while the file stayed, to be put back by hand. */
  lines?: string[]
}

/** What main said a delete would do, for the file as shown then. */
interface Asked {
  request: ReturnType<typeof requestOf>
  path: string
  lines: string[]
  mentions: number
  index: Stamp | null
}

const CHANGED = 'Not deleted: the entry or MEMORY.md changed on disk, or is gone.'

/** Edit and Delete of an entry shown whole; Delete asks first. */
export function EntryActions(props: EntryProps & { onNotice: (notice: DeleteNotice) => void }): ReactElement {
  const { entry, projectId, repo, readAgain, onNotice } = props
  const [asked, setAsked] = useState<Asked | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ text: string; again: boolean }>()
  const shown = stampOf(entry)
  const lock = lockOf(repo, entry)
  const noEdit = lock ?? (entry.truncated ? 'The file is over 256 KB and is shown in part: edit it in an editor' : undefined)
  const ask = async (): Promise<void> => {
    setBusy(true)
    setProblem(undefined)
    setAsked(null)
    const request = requestOf(props)
    const result = await invoke('claudeMemory.deletePreview', request)
    setBusy(false)
    if (!result.ok) return setProblem({ text: `Not deleted: ${readableReason(result.error)}`, again: false })
    if (result.value.outcome === 'changed') return setProblem({ text: CHANGED, again: true })
    const { path, lines: going, mentions, index } = result.value
    setAsked({ request, path, lines: going, mentions, index })
  }
  const remove = async (plan: Asked): Promise<void> => {
    // The last notice stays until a delete comes to something: it may hold lines to put back.
    setBusy(true)
    const result = await invoke('claudeMemory.delete', { ...plan.request, lines: plan.lines, index: plan.index })
    setBusy(false)
    setAsked(null)
    if (!result.ok) return setProblem({ text: `Not deleted: ${readableReason(result.error)}`, again: false })
    const { value } = result
    if (value.outcome === 'changed') return setProblem({ text: CHANGED, again: true })
    const gone = value.removed === 0 ? 'no line was removed' : `${lines(value.removed)} removed`
    // The lines main removed are the confirmed ones: it refuses a delete of any other.
    if (value.outcome === 'kept')
      onNotice({ text: `${entry.file} was not moved to the ${trashName()}: ${value.reason}. MEMORY.md: ${gone}, shown below. Delete it once more, or put ${value.removed === 1 ? 'it' : 'them'} back.`, alert: true, lines: plan.lines })
    else onNotice({ text: `${entry.file} is in the ${trashName()}. MEMORY.md: ${gone}, ${mentionsLeft(value.mentions)}.`, alert: false })
    memoryWritten()
  }
  return (
    <>
      <div className="w-cmem__actions">
        <Button
          aria-disabled={noEdit !== undefined}
          title={noEdit}
          onClick={() => setMemoryDraft(draftKey(projectId, repo.root, entry.file), { root: repo.root, file: entry.file, text: entry.text, base: shown, refused: null })}
        >
          Edit
        </Button>
        <Button variant="danger" quiet disabled={busy} aria-disabled={lock !== undefined} title={lock} onClick={() => void ask()}>
          Delete
        </Button>
      </div>
      {asked !== null && asked.request.dir === repo.dir && sameStamp(asked.request.expected, shown) ? (
        <div className="w-cmem__warning" role="group" aria-label={`Delete ${entry.file}`} data-testid="claude-memory-confirm">
          <p className="w-cmem__ask">
            Move to the {trashName()}: <span data-testid="claude-memory-confirm-path">{asked.path}</span>
          </p>
          <p className="w-cmem__ask">{asked.lines.length === 0 ? 'No line of MEMORY.md is removed.' : `${lines(asked.lines.length)} of MEMORY.md removed:`}</p>
          {asked.lines.length === 0 ? null : (
            <pre className="w-cmem__disk" data-testid="claude-memory-confirm-lines">
              {asked.lines.join('\n')}
            </pre>
          )}
          {asked.mentions === 0 ? null : <p className="w-cmem__ask">{`Other lines of MEMORY.md that mention it, left as they are: ${asked.mentions}.`}</p>}
          <div className="w-cmem__actions">
            <Button variant="danger" disabled={busy} onClick={() => void remove(asked)}>
              Delete the entry
            </Button>
            <Button disabled={busy} onClick={() => setAsked(null)}>
              Keep
            </Button>
          </div>
        </div>
      ) : null}
      {problem === undefined ? null : (
        <div className="w-cmem__actions">
          <p className="w-cmem__problem" role="alert">
            {problem.text}
          </p>
          {problem.again ? (
            <Button
              onClick={() => {
                setProblem(undefined)
                readAgain()
              }}
            >
              Reload
            </Button>
          ) : null}
        </div>
      )}
    </>
  )
}
