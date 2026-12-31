import { useEffect, useMemo, useState, type CSSProperties, type ReactElement, type RefObject } from 'react'
import { shownReason } from '../../shared/ipc/channels'
import type { HistorySession } from '../../shared/ipc/claude-home'
import type { ProjectView } from '../../shared/ipc/projects'
import type { ResumeVerdict } from '../../shared/ipc/sessions'
import { shownOnCanvas } from '../../shared/layout/derived'
import { showNode, showNodeSaid } from '../canvas/show-node'
import { applyLayoutOp, currentLayout, useLayout } from '../canvas/useLayout'
import { focusSessionNode } from '../claude-home/focus'
import { isCodexSession, showSessionNodeOp } from '../claude-home/session-nodes'
import { refreshClaudeHome, useClaudeHome } from '../claude-home/useClaudeHome'
import { useRetry } from '../claude-home/useRetry'
import { invoke } from '../ipc'
import { useSessionsWait } from '../projects/confirmed'
import { writeAction } from '../projects/read-only'
import { useReadOnly } from '../projects/useProjects'
import { Popover } from '../theme/kit/Popover'
import { LoadFailed, SkeletonRows } from '../theme/kit/Skeleton'
import { openSession, setView, useNavigation } from './navigation'
import { sessionSource, useKnownSessions, type KnownSessions } from './session-source'
import './session.css'

// The history of a Project (ticket 18): every Session the Project's transcripts record, wherever
// it was started — newest first, with its title, where it was started, when it last changed and
// its branch (claude-home/useClaudeHome.ts reads them from ~/.claude). "Show" puts a read-only Node
// for it on the Canvas, or goes to the Node it has. "Resume" continues it in worfy on its Node
// (`sessions.resume`, src/main/agent/node-sessions.ts); main's rule of Resume
// (src/main/agent/resume.ts) also decides which rows offer it, and the row says why not.
//
// Where a row says the Session was started: session-source.ts, the rule the read-only view of a Session goes by too.
//
// A Codex thread of the Project (`vendor: 'codex'`, worfy-multi-vendor ticket 27) is a row too, «worfy»
// or «terminal» by where Codex says it was started, with «Codex» after it. Its Resume does not wait for
// main's verdict, which reads only the Claude home: it puts the thread's read-only Node on the Canvas
// when there is none, so main resumes it on Codex, and for a thread worfy did not start it asks first,
// as the Node does: «This Session may be open in a terminal».
//
// The popover is the kit's (theme/kit/Popover.tsx, worfy-ui-kit ticket 10): the focus goes in when it
// opens and back to History when it closes; Esc wherever the focus is, a press elsewhere, a blur of
// the window and a switch of the view close it. It is placed against the section of the sidebar, under
// its header and its row of actions, as wide as the section less 8 px on each side (`anchor`).

/** Rows the popover shows; older Sessions stay in the transcripts. */
export const HISTORY_ROWS = 100

const styles = {
  header: { display: 'flex', alignItems: 'center', gap: 6, padding: '2px 4px 4px' },
  heading: { flex: 1, margin: 0, fontSize: 'var(--text-11)', fontWeight: 600, color: 'var(--text-muted)' },
  list: { margin: 0, padding: 0, listStyle: 'none' },
  row: { display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 2, padding: 4, borderBottom: '1px solid var(--border)' },
  top: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 },
  title: { flex: 1, minWidth: 0, fontSize: 'var(--text-12)', color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  meta: { display: 'flex', gap: 6, minWidth: 0, fontSize: 'var(--text-11)', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden' },
  why: { fontSize: 'var(--text-11)', color: 'var(--text-secondary)' },
  button: {
    flex: 'none',
    padding: '0 6px',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-button)',
    background: 'transparent',
    color: 'var(--text)',
    font: 'inherit',
    fontSize: 'var(--text-11)',
    lineHeight: '18px',
  },
  message: { margin: 4, fontSize: 'var(--text-12)', color: 'var(--text-muted)' },
} satisfies Record<string, CSSProperties>

/** Where a Session was started, as its row says it. */
const historySource = (session: HistorySession, known: KnownSessions): string => `${sessionSource(session, known)}${isCodexSession(session) ? ' · Codex' : ''}`

/** «5 Oct, 10:42», in the user's locale. */
function when(iso: string | undefined, fallback: number): string {
  const time = iso === undefined ? fallback : Date.parse(iso)
  if (!Number.isFinite(time)) return '—'
  return new Date(time).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/** The verdicts of main's rule of Resume for the rows shown, asked again when the history or the live Sessions change. */
function useVerdicts(projectId: string, rows: readonly HistorySession[], liveKey: string): Readonly<Record<string, ResumeVerdict>> {
  const [verdicts, setVerdicts] = useState<Readonly<Record<string, ResumeVerdict>>>({})
  const ids = rows.map((row) => row.sessionId).join(',')
  useEffect(() => {
    if (ids === '') return
    let current = true
    void invoke('sessions.resumable', { projectId, sessionIds: ids.split(',') }).then((result) => {
      if (!current) return
      if (result.ok) setVerdicts(result.value.verdicts)
      else console.error('sessions.resumable failed:', result.error)
    })
    return () => {
      current = false
    }
  }, [projectId, ids, liveKey])
  return verdicts
}

export interface HistoryButtonProps {
  project: ProjectView
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The button History of the section's header. */
  trigger: ReactElement<Record<string, unknown>>
  /** What the popover is placed against: an element across the section, under its actions (shell/sidebar/SessionsSection.tsx). */
  anchor: RefObject<Element | null>
}

/** The button History with its popover; the list is read only while the popover is open. */
export function HistoryButton({ project, open, onOpenChange, trigger, anchor }: HistoryButtonProps) {
  return (
    <Popover open={open} onOpenChange={onOpenChange} trigger={trigger} anchor={anchor} label="History" testId="history-popover" className="w-history-popover" align="start" sideOffset={0}>
      <HistoryPopover project={project} onClose={() => onOpenChange(false)} />
    </Popover>
  )
}

export interface HistoryPopoverProps {
  project: ProjectView
  onClose: () => void
}

/** What the popover holds: the heading with Close, and the rows. */
export function HistoryPopover({ project, onClose }: HistoryPopoverProps) {
  const home = useClaudeHome(project.path)
  const { live, history } = home
  const { error, historyError, retry } = useRetry(project.path, home)
  const layout = useLayout(project.id).state
  const known = useKnownSessions(project.id, layout?.layout.nodes, history, live)
  const rows = useMemo(() => history.slice(0, HISTORY_ROWS), [history])
  const liveKey = (live ?? []).map((session) => `${session.sessionId}:${session.status}`).join(',')
  // main's rule of Resume reads the Claude home: a Codex thread is not asked about.
  const claudeRows = useMemo(() => rows.filter((row) => !isCodexSession(row)), [rows])
  const verdicts = useVerdicts(project.id, claudeRows, `${liveKey}|${history.length}`)
  const [problem, setProblem] = useState<{ sessionId: string; text: string } | null>(null)
  /** The Codex thread whose Resume asks whether it may be open in a terminal. */
  const [asking, setAsking] = useState<string | null>(null)
  // On a read-only screen (worfy-link ticket 25) Resume is inactive, and so is Show where it would
  // put a Node on the Canvas; a Node already shown is only focused.
  const waits = useSessionsWait(project.path)
  const readOnly = useReadOnly() ?? waits
  // The history is read once per Project; Sessions that ended since then are read when it opens.
  useEffect(() => { refreshClaudeHome(project.path) }, [project.path])

  const focus = (nodeId: string) => {
    setView('canvas')
    focusSessionNode(project.id, nodeId)
    onClose()
  }

  /** Says under the row why its Session could not be put on the Canvas; the popover stays open (worfy-polish ticket 542). */
  const notShown = (session: HistorySession, refused: string) => setProblem({ sessionId: session.sessionId, text: `Could not show the Session on the Canvas: ${refused}` })

  const show = async (session: HistorySession) => {
    setProblem(null)
    const nodes = layout?.layout.nodes ?? []
    const existing = nodes.find((node) => node.data.sessionId === session.sessionId)
    if (existing) {
      // An archived or hidden Node comes back first, as one step ⌘Z undoes (canvas/show-node.ts).
      const refused = await showNode(project.id, existing)
      if (refused === undefined) focus(existing.id)
      else notShown(session, refused)
      return
    }
    const op = showSessionNodeOp(session, nodes, project.path)
    const refused = await applyLayoutOp(project.id, op)
    if (refused === undefined) focus(op.node.id ?? '')
    else notShown(session, refused)
  }

  // The resumed Session opens where the user is (worfy-polish ticket 44): live in the Session view
  // when that is shown, else its Node on the Canvas. Its Node comes back first when it is archived or hidden.
  const resume = async (session: HistorySession, confirmed = false) => {
    setProblem(null)
    setAsking(null)
    if (isCodexSession(session)) {
      if (!confirmed && session.origin !== 'worfy') {
        setAsking(session.sessionId)
        return
      }
      // main resumes a Session on the Vendor of the Node that names it: a Codex thread needs its Node first.
      const nodes = currentLayout(project.id)?.nodes ?? []
      if (!nodes.some((node) => node.data.sessionId === session.sessionId)) {
        const refused = await applyLayoutOp(project.id, showSessionNodeOp(session, nodes, project.path))
        if (refused !== undefined) {
          notShown(session, refused)
          return
        }
      }
    }
    const result = await invoke('sessions.resume', { projectId: project.id, sessionId: session.sessionId })
    if (!result.ok) {
      setProblem({ sessionId: session.sessionId, text: shownReason('sessions.resume', result.error) })
      return
    }
    const { nodeId } = result.value
    if (useNavigation.getState().view !== 'session') {
      focus(nodeId)
      return
    }
    // main restores an archived Node itself (src/main/agent/node-sessions.ts, liveNode); a hidden one stays hidden.
    const node = currentLayout(project.id)?.nodes.find((each) => each.id === nodeId)
    // The Session runs already: a Node that stays hidden is said, and the Session opens all the same.
    if (node !== undefined) await showNodeSaid(project.id, node)
    // A user who went to the Canvas meanwhile is not taken back.
    if (useNavigation.getState().view !== 'session') {
      focus(nodeId)
      return
    }
    openSession({ nodeId, projectId: project.id })
    onClose()
  }

  let body
  // Over the rows read before, a live list since then hides the refusal; without rows the reason stays.
  const failed = error ?? (rows.length === 0 ? historyError : undefined)
  if (failed !== undefined) body = <LoadFailed text="The history could not be read" reason={shownReason('claudeHome.sessions', failed)} onRetry={retry} />
  // Not read yet on this visit, or read again after a refusal: main's live list may be here already.
  else if (rows.length === 0 && home.historyAnswer?.refused !== null) body = <SkeletonRows what="the history" testId="history-reading" count={6} lines={[72, 46]} />
  else if (rows.length === 0) body = <p style={styles.message}>No Sessions in this Project yet</p>
  else
    body = (
      <ul style={styles.list}>
        {rows.map((session) => {
          const codex = isCodexSession(session)
          const verdict: ResumeVerdict | undefined = codex ? { resumable: true, cwd: session.cwd ?? project.path } : verdicts[session.sessionId]
          const title = session.title ?? `Session ${session.sessionId.slice(0, 8)}`
          const refused = verdict !== undefined && !verdict.resumable ? verdict.label : null
          const why = problem?.sessionId === session.sessionId ? problem.text : refused
          const onCanvas = layout?.layout.nodes.find((node) => node.data.sessionId === session.sessionId)
          const showWrites = onCanvas === undefined || !shownOnCanvas(onCanvas)
          return (
            <li key={session.sessionId} style={styles.row} data-testid="history-session" data-session-id={session.sessionId}>
              <div style={styles.top}>
                <span style={styles.title} title={title}>
                  {title}
                </span>
                <button type="button" style={styles.button} data-testid="history-show" {...writeAction(showWrites ? readOnly : null, () => void show(session))}>
                  Show
                </button>
                <button
                  type="button"
                  style={verdict?.resumable === true ? styles.button : { ...styles.button, opacity: 0.45 }}
                  data-testid="history-resume"
                  disabled={verdict === undefined || !verdict.resumable}
                  {...writeAction(readOnly, () => void resume(session), refused ?? 'Continue this Session in worfy')}
                >
                  Resume
                </button>
              </div>
              <div style={styles.meta}>
                <span data-testid="history-source">{historySource(session, known)}</span>
                <span>{when(session.lastAt, session.modifiedAt)}</span>
                {session.gitBranch !== undefined ? (
                  <span className="w-mono" data-testid="history-branch">
                    {session.gitBranch}
                  </span>
                ) : null}
              </div>
              {why !== null ? (
                <div style={styles.why} role="alert" data-testid="history-resume-why">
                  {why}
                </div>
              ) : null}
              {asking === session.sessionId ? (
                <div style={styles.meta} role="alertdialog" aria-label="Resume the Session" data-testid="history-resume-question">
                  <span>This Session may be open in a terminal</span>
                  <button type="button" style={styles.button} onClick={() => setAsking(null)}>
                    Cancel
                  </button>
                  <button type="button" style={styles.button} data-testid="history-resume-confirm" onClick={() => void resume(session, true)}>
                    Resume anyway
                  </button>
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
    )

  return (
    <>
      <div style={styles.header}>
        <h3 style={styles.heading}>History</h3>
        <button type="button" style={styles.button} onClick={onClose}>
          Close
        </button>
      </div>
      {body}
    </>
  )
}
