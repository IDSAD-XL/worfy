// Editing and deleting one entry of Claude memory (worfy-memory ticket 05; spec stories 6 and 7), shown by
// ClaudeMemoryPanel.tsx under the entry. Both name the file as it was shown, its modification time and size; main refuses
// a file that differs as changed and touches nothing (src/main/claude-home/memory-write.ts). The section then offers to
// read it again, the edited text stays, and only a second button, under the text now on disk, saves over it.
import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { ClaudeMemoryEntryView } from '../../shared/ipc/claude-memory'
import { invoke, readableReason } from '../ipc'
import { Button } from '../theme/Button'
import { draftKey, sameStamp, setMemoryDraft, type MemoryDraft, type Stamp } from './drafts'

interface EntryProps {
  entry: ClaudeMemoryEntryView
  projectId: string
  /** The repository's checkout. */
  root: string
  /** Reads the memory of the Project again. */
  readAgain: () => void
}

const stampOf = ({ mtimeMs, size }: ClaudeMemoryEntryView): Stamp => ({ mtimeMs, size })

/** The text of an entry being edited, with Save and Cancel. */
export function EntryEditor({ entry, projectId, root, readAgain, draft }: EntryProps & { draft: MemoryDraft }): ReactElement {
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string>()
  const key = draftKey(projectId, root, entry.file)
  const shown = stampOf(entry)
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
    setSaving(true)
    setProblem(undefined)
    const result = await invoke('claudeMemory.save', { projectId, root, file: entry.file, expected: shown, text: draft.text })
    setSaving(false)
    if (!result.ok) return setProblem(readableReason(result.error))
    if (result.value.outcome === 'changed') return setMemoryDraft(key, { ...draft, refused: shown })
    setMemoryDraft(key, null)
    readAgain()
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
            Read again
          </Button>
        ) : moved ? (
          <Button key="over" variant="danger" disabled={saving} onClick={() => void save()}>
            Save over it
          </Button>
        ) : (
          <Button key="save" variant="primary" disabled={saving || draft.text === entry.text} onClick={() => void save()}>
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
}

/** Edit and Delete of an entry shown whole; Delete asks first. */
export function EntryActions({ entry, projectId, root, readAgain, onNotice }: EntryProps & { onNotice: (notice: DeleteNotice | null) => void }): ReactElement {
  const [asked, setAsked] = useState<Stamp | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [problem, setProblem] = useState<{ text: string; again: boolean }>()
  const shown = stampOf(entry)
  const remove = async (): Promise<void> => {
    setDeleting(true)
    setProblem(undefined)
    onNotice(null)
    const result = await invoke('claudeMemory.delete', { projectId, root, file: entry.file, expected: shown })
    setDeleting(false)
    setAsked(null)
    if (!result.ok) return setProblem({ text: `Not deleted: ${readableReason(result.error)}`, again: false })
    const { value } = result
    if (value.outcome === 'changed') return setProblem({ text: 'Not deleted: the file changed on disk, or is gone.', again: true })
    if (value.outcome === 'index-changed') return setProblem({ text: 'Not deleted: MEMORY.md changed at that moment. Nothing was touched, try again.', again: false })
    if (value.outcome === 'kept') onNotice({ text: `${entry.file} is no longer in MEMORY.md, but the file was not deleted: ${value.reason}. Delete it once more.`, alert: true })
    else if (value.mentions > 0) onNotice({ text: `${entry.file} is deleted. MEMORY.md still links it on ${value.mentions === 1 ? '1 line' : `${value.mentions} lines`} of other entries.`, alert: false })
    else onNotice({ text: `${entry.file} is deleted, and MEMORY.md does not list it.`, alert: false })
    readAgain()
  }
  return (
    <>
      <div className="w-cmem__actions">
        <Button
          disabled={entry.truncated}
          title={entry.truncated ? 'The file is over 256 KB and is shown in part: edit it in an editor' : undefined}
          onClick={() => setMemoryDraft(draftKey(projectId, root, entry.file), { root, file: entry.file, text: entry.text, base: shown, refused: null })}
        >
          Edit
        </Button>
        <Button variant="danger" quiet disabled={deleting} onClick={() => setAsked(shown)}>
          Delete
        </Button>
      </div>
      {sameStamp(asked, shown) ? (
        <div className="w-cmem__warning" role="group" aria-label={`Delete ${entry.file}`} data-testid="claude-memory-confirm">
          Delete {entry.file} and its line of MEMORY.md? The file does not go to the Trash.
          <div className="w-cmem__actions">
            <Button variant="danger" disabled={deleting} onClick={() => void remove()}>
              Delete the entry
            </Button>
            <Button disabled={deleting} onClick={() => setAsked(null)}>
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
              Read again
            </Button>
          ) : null}
        </div>
      )}
    </>
  )
}
