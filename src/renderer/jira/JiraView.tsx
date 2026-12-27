// The Jira view (worfy-jira ticket 01; `.scratch/worfy-jira/spec.md`): on the left the field «Key or link» and the group
// In work, on the right the Jira epic: its status, its stories, Start work or Unlink. Main reads Jira and keeps the files
// (src/main/jira/); nothing here writes into Jira. The words for a status are the team's own.
//
// In a window on a Linked machine the view is closed until worfy-jira ticket 14, and calls no channel: `jira.*` would go
// to this window's own Machine, not to the Project's (src/renderer/ipc.ts).
import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent } from 'react'
import type { IpcResult } from '../../shared/ipc/channels'
import type { JiraScreen } from '../../shared/ipc/jira'
import type { ProjectView } from '../../shared/ipc/projects'
import { isJiraClosed, parseJiraRef, type JiraEpic, type JiraRow } from '../../shared/jira/types'
import { invoke, readableReason, subscribe, windowMachine } from '../ipc'
import { useNow } from '../limits/useLimits'
import { ageText } from '../pr-inbox/usePrInbox'
import { openIntegrations } from '../projects/open-integrations'
import { activeProject, useProjects } from '../projects/useProjects'
import { Button } from '../theme/Button'
import { Chip } from '../theme/Chip'
import { Dialog } from '../theme/kit/Dialog'
import { showToast } from '../toast/toasts'
import { JiraStateLine } from './JiraState'
import './jira.css'

export function JiraView({ shown }: { shown: boolean }) {
  const project = activeProject(useProjects())
  if (windowMachine() !== null) return <Closed text="Jira opens only on the machine of the Project for now. Open this Project in worfy there to see its Jira epics." />
  if (project === undefined) return <Closed text="Open a Project to see its Jira epics." />
  return <ProjectJira key={project.id} project={project} shown={shown} />
}

function Closed({ text }: { text: string }) {
  return (
    <div className="w-jira">
      <div className="w-jira__closed">
        <h1 className="w-jira__title">Jira</h1>
        <p className="w-jira-muted">{text}</p>
      </div>
    </div>
  )
}

/** What the view waits for main to do. */
type Doing = 'open' | 'show' | 'start' | 'unlink'

const EMPTY: JiraScreen = { state: { kind: 'ready' }, inWork: [], newer: 0, epic: null }

function ProjectJira({ project, shown }: { project: ProjectView; shown: boolean }) {
  const projectId = project.id
  const [screen, setScreen] = useState<JiraScreen>()
  const [doing, setDoing] = useState<Doing | null>(null)
  const [text, setText] = useState('')
  const [typo, setTypo] = useState(false)
  const [unlinking, setUnlinking] = useState<JiraEpic | null>(null)
  // The last thing asked for: an answer to an earlier one comes too late, and «Try again» does this one again.
  const last = useRef<{ number: number; again?: () => void }>({ number: 0 })
  const fieldId = useId()
  const now = useNow()

  const run = async (what: Doing, call: () => Promise<IpcResult<JiraScreen>>): Promise<void> => {
    const mine = last.current.number + 1
    last.current = { number: mine, again: () => void run(what, call) }
    setDoing(what)
    const answer = await call()
    if (last.current.number !== mine) return
    setDoing(null)
    setScreen((before = EMPTY) => {
      if (!answer.ok) return { ...before, state: { kind: 'failed', message: readableReason(answer.error) } }
      // Start work and Unlink that failed leave the epic they were pressed on.
      const stays = (what === 'start' || what === 'unlink') && answer.value.state.kind !== 'ready'
      return { ...answer.value, epic: answer.value.epic ?? (stays ? before.epic : null) }
    })
  }

  /** The list from the disk: what the person opened stays, and so does the line of a failure unless `anew`. */
  const refresh = async (anew = false): Promise<void> => {
    const { number } = last.current
    const answer = await invoke('jira.list', { projectId })
    if (last.current.number !== number) return
    setScreen((before = EMPTY) => {
      if (!answer.ok) return { ...before, state: { kind: 'failed', message: readableReason(answer.error) } }
      return { ...answer.value, epic: before.epic, state: before.state.kind === 'failed' && !anew ? before.state : answer.value.state }
    })
  }
  const refreshNow = useEffectEvent(() => void refresh())
  useEffect(() => {
    if (!shown) return
    refreshNow()
    return subscribe('jira.changed', (change) => {
      if (change.projectId === projectId) refreshNow()
    })
  }, [shown, projectId])

  const open = (event: FormEvent): void => {
    event.preventDefault()
    const ref = text.trim()
    if (parseJiraRef(ref) === null) return setTypo(true)
    void run('open', () => invoke('jira.open', { projectId, ref }))
  }
  const again = (): void => (last.current.again === undefined ? void refresh(true) : last.current.again())

  if (screen === undefined) return <div className="w-jira" />
  const { epic, inWork, newer } = screen
  const linked = epic !== null && inWork.some((row) => row.id === epic.id)
  return (
    <div className="w-jira">
      <section className="w-jira__list" aria-label="Jira epics">
        <h1 className="w-jira__title">Jira</h1>
        <form className="w-jira-field" onSubmit={open}>
          <label className="w-jira__label" htmlFor={fieldId}>
            Key or link
          </label>
          <div className="w-jira-field__row">
            <input
              id={fieldId}
              className="w-jira-field__input"
              value={text}
              maxLength={2048}
              placeholder="PROJ-123"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={typo}
              aria-describedby={typo ? `${fieldId}-typo` : undefined}
              onChange={(event) => {
                setText(event.target.value)
                setTypo(false)
              }}
            />
            <Button aria-disabled={text.trim() === '' || doing === 'open'} onClick={open}>
              Open
            </Button>
          </div>
          {typo ? (
            <p id={`${fieldId}-typo`} className="w-jira-error" role="alert">
              Type a key, such as PROJ-123, or paste the address of an issue.
            </p>
          ) : null}
        </form>
        <h2 className="w-jira__label">In work</h2>
        {inWork.length === 0 ? <p className="w-jira-empty">No epic yet. Open one by its key and press Start work: it stays here.</p> : null}
        <ul className="w-jira__rows">
          {inWork.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                className="w-jira-row"
                aria-current={row.id === epic?.id}
                onClick={() => void run('show', () => invoke('jira.show', { projectId, id: row.id }))}
              >
                <span className="w-jira-row__name">{row.title}</span>
                <IssueMeta issue={row} now={now} />
              </button>
            </li>
          ))}
        </ul>
        {newer > 0 ? <p className="w-jira-muted">{newer === 1 ? '1 more epic was' : `${newer} more epics were`} written by a newer worfy. Update worfy on this machine to see {newer === 1 ? 'it' : 'them'}.</p> : null}
      </section>

      <section className="w-jira__epic" aria-label="Jira epic" aria-busy={doing !== null}>
        <JiraStateLine state={screen.state} onRetry={again} onSettings={() => openIntegrations(project, () => void refresh(true))} />
        {doing === 'open' || doing === 'start' ? (
          <p className="w-jira-muted w-jira__reading" role="status">
            {doing === 'open' ? 'Reading Jira…' : 'Reading the epic, its stories and comments…'}
          </p>
        ) : null}
        {epic === null ? null : (
          <Epic
            epic={epic}
            linked={linked}
            busy={doing !== null}
            now={now}
            onStart={() => void run('start', () => invoke('jira.startWork', { projectId, id: epic.id, url: epic.url }))}
            onUnlink={() => setUnlinking(epic)}
          />
        )}
      </section>
      {unlinking === null ? null : (
        <UnlinkQuestion
          epic={unlinking}
          onCancel={() => setUnlinking(null)}
          onUnlink={() => {
            setUnlinking(null)
            void run('unlink', () => invoke('jira.unlink', { projectId, id: unlinking.id }))
          }}
        />
      )}
    </div>
  )
}

/** The key, the status in the team's words and when Jira last changed the issue. */
function IssueMeta({ issue, now }: { issue: JiraRow; now: number }) {
  const age = ageText(issue.updated, now)
  return (
    <span className="w-jira-meta">
      <span className="w-mono">{issue.key}</span>
      <Chip variant={isJiraClosed(issue.status.category) ? 'done' : 'neutral'} label={issue.status.name} />
      <span>changed {age === 'now' ? 'just now' : `${age} ago`}</span>
    </span>
  )
}

interface EpicProps {
  epic: JiraEpic
  linked: boolean
  busy: boolean
  now: number
  onStart: () => void
  onUnlink: () => void
}

function Epic({ epic, linked, busy, now, onStart, onUnlink }: EpicProps) {
  const { stories } = epic
  const closed = stories.filter((story) => isJiraClosed(story.status.category)).length
  const read = ageText(epic.readAt, now)
  const openInJira = async (): Promise<void> => {
    const opened = await invoke('shell.openExternal', { url: epic.url })
    if (!opened.ok) showToast({ kind: 'error', key: 'jira-open', text: readableReason(opened.error) })
  }
  return (
    <>
      <header className="w-jira-head">
        <div className="w-jira-head__words">
          <h2 className="w-jira-head__name">{epic.title}</h2>
          <span className="w-jira-meta">
            <span>{epic.type}</span>
            <IssueMeta issue={epic} now={now} />
            <span>read {read === 'now' ? 'just now' : `${read} ago`}</span>
          </span>
        </div>
        <div className="w-jira-head__buttons">
          <Button onClick={() => void openInJira()}>Open in Jira</Button>
          {linked ? (
            <Button variant="danger" quiet aria-disabled={busy} onClick={onUnlink}>
              Unlink
            </Button>
          ) : (
            <Button variant="primary" aria-disabled={busy} onClick={onStart}>
              Start work
            </Button>
          )}
        </div>
      </header>
      <h3 className="w-jira__label">{stories.length === 0 ? 'Stories' : `Stories: ${stories.length}, ${closed} closed`}</h3>
      {stories.length === 0 ? <p className="w-jira-empty">{epic.epic ? 'This epic has no stories in Jira.' : 'This issue is not an epic, and there is nothing under it.'}</p> : null}
      <ul className="w-jira__rows">
        {stories.map((story) => (
          <li key={story.id} className="w-jira-story">
            <span className="w-jira-row__name">{story.title}</span>
            <IssueMeta issue={story} now={now} />
          </li>
        ))}
      </ul>
    </>
  )
}

function UnlinkQuestion({ epic, onCancel, onUnlink }: { epic: JiraEpic; onCancel: () => void; onUnlink: () => void }) {
  const titleId = useId()
  const stories = epic.stories.length
  return (
    <Dialog open onClose={onCancel} labelledBy={titleId} className="w-jira-dialog" initialFocus={(dialog) => dialog.querySelector('button')}>
      <h2 id={titleId} className="w-jira__title">
        Unlink {epic.key}?
      </h2>
      <p className="w-jira-dialog__text">worfy deletes from this machine all it keeps of this epic:</p>
      <ul className="w-jira-dialog__text w-jira-dialog__list">
        <li>its row In work</li>
        <li>the texts of the epic{stories === 0 ? '' : ` and of its ${stories === 1 ? 'story' : `${stories} stories`}`}, as last read from Jira</li>
        <li>their comments</li>
      </ul>
      <p className="w-jira-dialog__text">Nothing changes in Jira.</p>
      <div className="w-jira-dialog__buttons">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="danger" onClick={onUnlink}>
          Unlink
        </Button>
      </div>
    </Dialog>
  )
}
