// The Claude memory of a Project (worfy-memory tickets 04 and 05; spec stories 1–11 and 22): the auto memory files
// Claude Code keeps per git repository on this machine, one group per repository of the Project. Search by a word in
// the name, the description or the text; a filter by type; each entry with its type, the Session that wrote it and
// when, opened whole on a click, edited and deleted there (EntryActions.tsx); the index MEMORY.md against 200 lines and 25 000 characters with a warning near and
// past the limit; the folder's path and Show in Finder.
//
// A component of its own, with the Project as its only input: Settings → Claude memory shows it today
// (src/renderer/settings/ClaudeMemorySection.tsx), and the Context tab of a Project panel can take it as it is (the
// owner's decision Q10). Named Claude memory, never Memory: Memory in worfy is the RAM figure of the version popover
// and the rules of Settings → Assistant → Memory.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { entryMatches, INDEX_CHAR_LIMIT, INDEX_LINE_LIMIT, indexWarning, MEMORY_TYPES, type MemoryType } from '../../shared/claude-memory'
import { sessionIdSchema } from '../../shared/ipc/claude-home'
import type { ClaudeMemoryEntryView, ClaudeMemoryRepoView } from '../../shared/ipc/claude-memory'
import { sessionNodeId } from '../claude-home/session-nodes'
import { invoke, readableReason } from '../ipc'
import { openSession } from '../session/navigation'
import { draftKey, setMemoryDraft, useMemoryDrafts, type MemoryDraft } from './drafts'
import { EntryActions, EntryEditor, type DeleteNotice } from './EntryActions'
import { READ_ONLY } from './locks'
import { Button } from '../theme/Button'
import { LoadFailed, SkeletonRows } from '../theme/kit/Skeleton'
import './claude-memory.css'

/** What a window on a Project of a Linked machine shows in place of the panel: the memory is the machine's worfy runs on. */
export const CLAUDE_MEMORY_ELSEWHERE = 'Claude memory is shown in worfy on the Machine of the Project: it is that machine’s.'

export interface ClaudeMemoryPanelProps {
  /** The Project whose repositories are shown; a Project of this Machine. */
  projectId: string
  /** Called after a click opened the Session that wrote an entry: the Settings window closes then. */
  onSessionOpened?: () => void
}

type Load = { state: 'loading' } | { state: 'failed'; reason: string } | { state: 'read'; repos: ClaudeMemoryRepoView[] }

const NUMBER = new Intl.NumberFormat('en-US')
const count = (value: number): string => NUMBER.format(value).replaceAll(',', ' ')

const fileManager = (): string => (navigator.userAgent.includes('Windows') ? 'Explorer' : 'Finder')

/** When an entry was written: the time Claude Code stamped, else the file's own. */
function writtenAt(entry: ClaudeMemoryEntryView): string {
  const stamped = entry.modified === null ? Number.NaN : Date.parse(entry.modified)
  return new Date(Number.isNaN(stamped) ? entry.mtimeMs : stamped).toLocaleString()
}

const shortId = (id: string): string => (id.length > 8 ? id.slice(0, 8) : id)

function IndexLine({ repo }: { repo: ClaudeMemoryRepoView }): ReactElement {
  if (repo.indexUnreadable !== undefined) {
    return (
      <p role="alert" className="w-cmem__problem">
        The index (MEMORY.md) could not be read ({repo.indexUnreadable}).
      </p>
    )
  }
  if (repo.index === null) return <p className="w-cmem__note">No index (MEMORY.md) yet.</p>
  const index = repo.index
  const warning = indexWarning(index)
  return (
    <>
      <p className="w-cmem__index" data-testid="claude-memory-index">
        Index: <b data-over={index.overLines ? '' : undefined}>{count(index.lines)}</b> of {count(INDEX_LINE_LIMIT)} lines ·{' '}
        <b data-over={index.overChars ? '' : undefined}>{count(index.chars)}</b> of {count(INDEX_CHAR_LIMIT)} characters
        {index.truncated ? ' (at least: the file is over 256 KB)' : ''}
      </p>
      {warning === null ? null : (
        <p className="w-cmem__warning" role="status" data-level={warning} data-testid="claude-memory-index-warning">
          {warning === 'over'
            ? `The index is over the limit: Claude Code loads only the first ${count(INDEX_LINE_LIMIT)} lines and ${count(INDEX_CHAR_LIMIT)} characters, and the rest is dropped.`
            : `The index is close to the limit of ${count(INDEX_LINE_LIMIT)} lines and ${count(INDEX_CHAR_LIMIT)} characters: past it, Claude Code drops the rest.`}
        </p>
      )}
    </>
  )
}

interface RepoProps {
  repo: ClaudeMemoryRepoView
  projectId: string
  readAgain: () => void
  onSessionOpened?: (() => void) | undefined
}

function Entry({ entry, repo, projectId, readAgain, onSessionOpened, draft, onNotice }: RepoProps & { entry: ClaudeMemoryEntryView; draft: MemoryDraft | undefined; onNotice: (notice: DeleteNotice) => void }): ReactElement {
  const [open, setOpen] = useState(false)
  const session = entry.originSessionId !== null && sessionIdSchema.safeParse(entry.originSessionId).success ? entry.originSessionId : null
  const openWriter = (id: string): void => {
    openSession({ nodeId: sessionNodeId(id), projectId, external: { sessionId: id } })
    onSessionOpened?.()
  }
  return (
    <li className="w-cmem__entry" data-testid="claude-memory-entry" data-file={entry.file}>
      <button type="button" className="w-hover-block w-hover-block--flush w-cmem__entry-head" aria-expanded={open || draft !== undefined} onClick={() => setOpen(!open)}>
        <span className="w-cmem__entry-name">{entry.name ?? entry.file}</span>
        {entry.type === null ? null : (
          <span className="w-cmem__chip" data-testid="claude-memory-type">
            {entry.type}
          </span>
        )}
        {entry.inIndex || repo.indexUnreadable !== undefined ? null : <span className="w-cmem__muted">not in the index</span>}
      </button>
      {entry.description === null ? null : <p className="w-cmem__description">{entry.description}</p>}
      <p className="w-cmem__by" data-testid="claude-memory-by">
        {session !== null ? (
          <>
            Written by{' '}
            <button type="button" className="w-link w-cmem__link" title={`Open Session ${session}`} onClick={() => openWriter(session)}>
              Session {shortId(session)}
            </button>
          </>
        ) : (
          'Written by an unknown Session'
        )}{' '}
        · {writtenAt(entry)}
      </p>
      {draft !== undefined ? (
        <EntryEditor entry={entry} projectId={projectId} repo={repo} readAgain={readAgain} draft={draft} />
      ) : open ? (
        <div className="w-cmem__text" data-testid="claude-memory-text">
          <pre>{entry.text}</pre>
          {entry.truncated ? <p className="w-cmem__muted">The file is over 256 KB: its first 256 KB are shown.</p> : null}
          <EntryActions entry={entry} projectId={projectId} repo={repo} readAgain={readAgain} onNotice={onNotice} />
        </div>
      ) : null}
    </li>
  )
}

/** An unsaved edit whose file is no longer in the folder, or not known since the folder cannot be read: the text stays to be copied. */
function GoneDraft({ draft, projectId, unreadable }: { draft: MemoryDraft; projectId: string; unreadable: boolean }): ReactElement {
  return (
    <div className="w-cmem__edit" data-testid="claude-memory-gone" data-file={draft.file}>
      <p className="w-cmem__problem" role="alert">
        {draft.file} {unreadable ? 'cannot be read now' : 'is no longer in the folder'}. Your unsaved text:
      </p>
      <textarea className="w-cmem__field" aria-label={`Unsaved text of ${draft.file}`} rows={8} readOnly value={draft.text} />
      <div className="w-cmem__actions">
        <Button onClick={() => setMemoryDraft(draftKey(projectId, draft.root, draft.file), null)}>Discard</Button>
      </div>
    </div>
  )
}

function Repo({ repo, entries, projectId, readAgain, onSessionOpened, drafts }: RepoProps & { entries: readonly ClaudeMemoryEntryView[]; drafts: Readonly<Record<string, MemoryDraft>> }): ReactElement {
  const [problem, setProblem] = useState<string>()
  const [notice, setNotice] = useState<DeleteNotice | null>(null)
  const draftOf = (file: string): MemoryDraft | undefined => drafts[draftKey(projectId, repo.root, file)]
  const lost = Object.values(drafts).filter((draft) => draftOf(draft.file) === draft && repo.entries.every((entry) => entry.file !== draft.file))
  const reveal = (): void => {
    setProblem(undefined)
    void invoke('claudeMemory.reveal', { projectId, root: repo.root }).then((result) => (result.ok ? undefined : setProblem(readableReason(result.error))))
  }
  return (
    <section className="w-cmem__repo" data-testid="claude-memory-repo" data-repo={repo.name} aria-label={repo.name}>
      <h3 className="w-cmem__repo-name">{repo.name}</h3>
      <div className="w-cmem__folder">
        <span className="w-cmem__path" data-testid="claude-memory-folder" title={repo.dir}>
          {repo.dir}
        </span>
        <button type="button" className="w-action" disabled={!repo.exists} title={repo.exists ? undefined : 'The folder does not exist yet'} onClick={reveal}>
          Show in {fileManager()}
        </button>
      </div>
      {repo.readOnly === null ? null : (
        <p className="w-cmem__note" data-testid="claude-memory-read-only">
          {READ_ONLY[repo.readOnly]}: its entries are not edited or deleted here.
        </p>
      )}
      {problem === undefined ? null : (
        <p role="alert" className="w-cmem__problem">
          Not shown: {problem}
        </p>
      )}
      {notice === null ? null : (
        <p className={notice.alert ? 'w-cmem__problem' : 'w-cmem__note'} role={notice.alert ? 'alert' : 'status'} data-testid="claude-memory-notice">
          {notice.text}
        </p>
      )}
      {notice?.lines === undefined ? null : (
        <pre className="w-cmem__disk" data-testid="claude-memory-notice-lines">
          {notice.lines.join('\n')}
        </pre>
      )}
      {lost.map((draft) => (
        <GoneDraft key={draft.file} draft={draft} projectId={projectId} unreadable={repo.unreadable !== undefined} />
      ))}
      {!repo.exists ? (
        <p className="w-cmem__note">No Claude memory here yet: Claude Code creates the folder when a Session of this repository starts.</p>
      ) : repo.unreadable !== undefined ? (
        <p role="alert" className="w-cmem__problem">
          The memory folder could not be read ({repo.unreadable}).
        </p>
      ) : (
        <>
          <IndexLine repo={repo} />
          {entries.length === 0 ? (
            <p className="w-cmem__note" data-testid="claude-memory-none">
              {repo.entries.length === 0 ? 'No entries.' : 'No entries match.'}
            </p>
          ) : (
            <ul className="w-cmem__entries">
              {entries.map((entry) => (
                <Entry key={entry.file} entry={entry} repo={repo} projectId={projectId} readAgain={readAgain} onSessionOpened={onSessionOpened} draft={draftOf(entry.file)} onNotice={setNotice} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

/**
 * The Claude memory of the Project's repositories on this machine, read when shown and on Reload. Another Project is
 * another panel: the caller keys it by the Project (ClaudeMemorySection.tsx).
 */
export function ClaudeMemoryPanel({ projectId, onSessionOpened }: ClaudeMemoryPanelProps): ReactElement {
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [query, setQuery] = useState('')
  const [type, setType] = useState<MemoryType | null>(null)
  const drafts = useMemoryDrafts((state) => state.drafts)
  const writes = useMemoryDrafts((state) => state.writes)
  // The list stays in place while it is read again; an answer that comes after a newer read was asked for is dropped.
  const newest = useRef(0)
  const read = useCallback((): void => {
    const mine = (newest.current += 1)
    void invoke('claudeMemory.read', { projectId }).then((result) => {
      if (mine === newest.current) setLoad(result.ok ? { state: 'read', repos: result.value.repos } : { state: 'failed', reason: readableReason(result.error) })
    })
  }, [projectId])
  useEffect(() => {
    read()
    return () => {
      newest.current += 1
    }
  }, [read, writes])
  // An entry being edited stays in the list whatever the search and the filter say.
  const shown = useMemo(
    () =>
      load.state === 'read'
        ? load.repos.map((repo) => ({
            repo,
            entries: repo.entries.filter((entry) => drafts[draftKey(projectId, repo.root, entry.file)] !== undefined || ((type === null || entry.type === type) && entryMatches(entry, query))),
          }))
        : [],
    [load, query, type, drafts, projectId],
  )
  return (
    <div className="w-cmem" data-testid="claude-memory">
      <p className="w-cmem__note">What Claude Code remembers for each repository of this Project on this machine. Every Session of a repository loads its index.</p>
      <div className="w-cmem__tools">
        <input className="w-cmem__search" type="search" placeholder="Search name, description or text" aria-label="Search Claude memory" value={query} onChange={(event) => setQuery(event.target.value)} />
        <span className="w-cmem__types" role="group" aria-label="Type">
          <button type="button" className="w-cmem__type" aria-pressed={type === null} onClick={() => setType(null)}>
            All
          </button>
          {MEMORY_TYPES.map((each) => (
            <button key={each} type="button" className="w-cmem__type" aria-pressed={type === each} onClick={() => setType(type === each ? null : each)}>
              {each}
            </button>
          ))}
        </span>
        <button type="button" className="w-action" onClick={read}>
          Reload
        </button>
      </div>
      {load.state === 'loading' ? <SkeletonRows what="Claude memory" testId="claude-memory-reading" count={5} lines={[64, 88]} row="w-cmem__entry" /> : null}
      {load.state === 'failed' ? (
        <LoadFailed
          text="Claude memory was not read"
          reason={load.reason}
          onRetry={() => {
            setLoad({ state: 'loading' })
            read()
          }}
        />
      ) : null}
      {shown.map(({ repo, entries }) => (
        <Repo key={repo.root} repo={repo} entries={entries} projectId={projectId} readAgain={read} onSessionOpened={onSessionOpened} drafts={drafts} />
      ))}
    </div>
  )
}
