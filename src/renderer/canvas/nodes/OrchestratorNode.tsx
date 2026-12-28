import { Fragment, useEffect, useState, type CSSProperties } from 'react'
import { readOrchestratorData, type ORCHESTRATOR_HEIGHT, type ORCHESTRATOR_KIND, type ORCHESTRATOR_WIDTH, type OrchestratorView } from '../../../shared/ipc/orchestrator'
import { UNNAMED_VENDOR } from '../../../shared/vendors/vendor'
import { invoke } from '../../ipc'
import { writeAction } from '../../projects/read-only'
import { useReadOnly } from '../../projects/useProjects'
import { EndTasksQuestion } from '../../session/EndTasksQuestion'
import { openSession } from '../../session/navigation'
import { apiDollars, shareHeading, STATE_CHIPS } from '../../session/format'
import { StatusChip } from '../../theme/primitives'
import { chipText, detailLines, limitsWords, refreshLimits, sessionScope, useLimitsDetails, useSessionLimits } from '../badges/limits-share'
import '../badges/limits-share.css'
import { KIND, type NodeKindColour } from '../kind-colours'
import { KindBand, KindIcon } from '../kind-icons'
import { NodeResizeClamp } from '../NodeResizeClamp'
import { NODE_HEADER } from '../node-header'
import { useLayoutOps } from '../useLayout'
import { AnswerBadge, PermissionBadge } from '../WaitingBadge'
import type { CanvasNodeProps } from './index'
import { useOrchestratorView } from './orchestrator-view'

// The Orchestrator: the Project's main Session (CONTEXT.md, "Orchestrator"), collapsed to a Node.
// main creates it locked (it can be moved and resized, not removed). What it shows — state, model,
// the share of the week and the last status block of the Session's answers, verbatim — is main's view of the
// Orchestrator (src/main/agent/orchestrator.ts), asked for once and then followed on
// `orchestrator.changed` (orchestrator-view.ts). A double click opens the Session view on its
// Session (src/renderer/session/SessionView.tsx). "New Orchestrator Session" (ticket 18) sends the current
// Session to the history and makes a new one the Orchestrator; it waits for the turn to end, and asks first while
// background tasks live, such as the agents of a Wave (worfy-polish ticket 539). What waits in the queue goes to the new
// Session, held (ticket 568).
//
// main creates the Node with the kind and size of src/shared/ipc/orchestrator.ts. The registry
// (index.ts) needs them here as literals (fast refresh accepts no other constant exports);
// `satisfies` fails the typecheck the moment they differ from the shared ones.
export const kind = 'orchestrator' satisfies typeof ORCHESTRATOR_KIND
export const defaultWidth = 360 satisfies typeof ORCHESTRATOR_WIDTH
export const defaultHeight = 200 satisfies typeof ORCHESTRATOR_HEIGHT
/** Its kind colour on the band, the icon and the minimap (kind-colours.ts). */
export const kindColour: NodeKindColour = 'orchestrator'

const styles = {
  root: { width: '100%', height: '100%', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  // The kind band and icon of the Orchestrator, on the pale ground of its kind (kind-icons.tsx,
  // ADR-0077); its surface has a double border (node-chrome.css), so the kind shows not only by colour.
  header: {
    position: 'relative',
    flex: 'none',
    height: 'var(--row-height)',
    display: 'flex',
    alignItems: 'center',
    gap: 'var(--space-2)',
    padding: '0 var(--space-3)',
    borderBottom: '1px solid var(--border)',
    background: KIND.orchestrator.tint,
    cursor: 'grab',
  },
  // On a narrow Node the button gives its room first, then the state, whose words the row under the header repeats when
  // they matter; the title stays whole. Each is on one line, and nothing covers another.
  title: { fontSize: 'var(--text-15)', fontWeight: 600, color: 'var(--text)', marginRight: 'auto', flex: 'none' },
  state: { flex: '0 1 auto', minWidth: 0, display: 'inline-flex', overflow: 'hidden' },
  meta: {
    flex: 'none',
    display: 'flex',
    gap: 'var(--space-3)',
    padding: 'var(--space-1) var(--space-3) 0',
    fontSize: 'var(--text-12)',
    color: 'var(--text-secondary)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
  },
  // The four lines of the status block, one row each (ticket 27): a wrapped block of four long
  // lines did not fit the Node of the default size, and the fourth label (Waiting) needed a scroll. A row too long
  // for the Node is cut with an ellipsis; the whole line is its title and stays in the Session view.
  // The block still scrolls when the Node is resized below four rows.
  block: {
    flex: 1,
    minHeight: 0,
    padding: 'var(--space-2) var(--space-3)',
    overflow: 'auto',
    fontSize: 'var(--text-12)',
    lineHeight: '17px',
    color: 'var(--text)',
    userSelect: 'text',
    cursor: 'text',
  },
  line: { whiteSpace: 'pre', overflow: 'hidden', textOverflow: 'ellipsis' },
  empty: { padding: 'var(--space-2) var(--space-3)', fontSize: 'var(--text-12)', color: 'var(--text-muted)' },
  tool: {
    flex: '0 10000 auto',
    minWidth: 24,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    padding: '0 4px',
    border: 0,
    borderRadius: 'var(--radius-button)',
    background: 'transparent',
    color: 'var(--text-muted)',
    font: 'inherit',
    fontSize: 'var(--text-11)',
  },
  problem: { padding: '0 var(--space-3)', fontSize: 'var(--text-11)', color: 'var(--text-secondary)', overflowWrap: 'anywhere' },
} satisfies Record<string, CSSProperties>

/** The id of the Session's transcript: the live one once Claude Code reported it, else the one the Node saved. */
const transcriptIdOf = (view: Pick<OrchestratorView, 'sessionId'> | undefined, saved: string | null | undefined): string | null => {
  const live = view?.sessionId ?? null
  return live !== null && !live.startsWith('pending-') ? live : (saved ?? null)
}

/**
 * The share of the week this Session took, in place of its price (worfy-limits-ledger ticket 10, the critic's objection
 * 3): the chip of a Session Node, `≈15% · 95% cached`, from the Limits ledger (badges/limits-share.ts), its tokens
 * without an estimate, `—` before the ledger counted a response of it. The dollars of the Session's CostCounter are in
 * the tooltip, «API-equivalent» (owner's decision 2026-11-28, Q2 (a)), and on hover the Session's rounds, roles, models
 * and cache losses, as LimitsShare.tsx reads them; a Codex Orchestrator has tokens only, and no dollars. The snapshot
 * is read again when a turn ends — its cost moves — so the share follows the Session.
 */
function OrchestratorShare({ view, saved }: { view: OrchestratorView | undefined; saved: string | null | undefined }) {
  const projectId = view?.projectId
  const claude = (view?.vendor ?? UNNAMED_VENDOR) === UNNAMED_VENDOR
  const session = transcriptIdOf(view, saved)
  const { row, calibration } = useSessionLimits(projectId, session)
  const cost = view?.costUsd
  useEffect(() => {
    if (projectId !== undefined && cost !== undefined) void refreshLimits(projectId)
  }, [projectId, cost])
  const [want, setWant] = useState(false)
  const details = useLimitsDetails(projectId ?? '', sessionScope(session ?? ''), want && projectId !== undefined && row !== undefined)
  const words = limitsWords(row, calibration, { claude, ...(claude && cost !== undefined ? { dollars: cost } : {}) })
  const lines = words?.lines ?? ['No response of this Session counted yet', ...(claude && cost !== undefined ? [apiDollars(cost)] : [])]
  // What LimitsShare.tsx adds for a Session on hover: its rounds, roles, models and cache losses.
  const more = words === null ? [] : details === undefined ? (want ? ['Counting the rounds, roles, models and cache losses…'] : []) : detailLines(details)
  const shown = view !== undefined && words !== null
  return (
    <span
      className={shown ? 'w-mono w-limits-share' : 'w-mono'}
      data-testid="orchestrator-cost"
      data-share={words?.share ? 'true' : undefined}
      title={[shareHeading(claude), ...lines, ...more].join('\n')}
      onPointerEnter={() => setWant(true)}
      onFocus={() => setWant(true)}
    >
      {shown ? chipText(words) : '—'}
    </span>
  )
}

export default function OrchestratorNode({ id, selected, data }: CanvasNodeProps) {
  const ops = useLayoutOps()
  const view = useOrchestratorView(id)
  const saved = data?.node?.data ? readOrchestratorData(data.node.data).sessionId : undefined
  const chip = STATE_CHIPS[view?.state ?? 'starting']
  const busy = view?.state === 'busy'
  const readOnly = useReadOnly()
  const [problem, setProblem] = useState<string | null>(null)

  const tasks = view?.backgroundTasks ?? 0
  const [asksToEnd, setAsksToEnd] = useState(false)
  // With none left there is nothing to ask.
  if (asksToEnd && tasks === 0) setAsksToEnd(false)

  // The request is on its way: it goes once, or a second one would replace the new Session.
  const [starting, setStarting] = useState(false)

  const newConversation = (endTasks?: number) => {
    if (!view) return
    setProblem(null)
    setStarting(true)
    void invoke('orchestrator.newConversation', { projectId: view.projectId, ...(endTasks === undefined ? {} : { endTasks }) }).then((result) => {
      setStarting(false)
      setAsksToEnd(false)
      if (!result.ok) setProblem(result.error)
    })
  }

  return (
    <div
      className="w-node-surface w-node-surface--double"
      style={styles.root}
      role="group"
      aria-label="Orchestrator"
      data-testid="orchestrator-node"
      data-node-id={id}
      onDoubleClick={() => {
        if (view) openSession({ nodeId: id, projectId: view.projectId })
      }}
    >
      <NodeResizeClamp
        isVisible={selected}
        minWidth={240}
        minHeight={120}
        onResizeEnd={(_event, { x, y, width, height }) => ops.apply({ op: 'resize', id, x, y, w: width, h: height })}
      />
      <div className="w-orchestrator__header" style={styles.header} title="Double-click to open the Session" {...NODE_HEADER}>
        <KindBand kind="orchestrator" />
        <KindIcon kind="orchestrator" />
        <span style={styles.title}>
          Orchestrator
        </span>
        <span style={styles.state} data-testid="orchestrator-state" title={view?.error ?? undefined}>
          <StatusChip status={chip.status} label={chip.label} />
        </span>
        <button
          type="button"
          className="nodrag"
          style={styles.tool}
          data-testid="orchestrator-new-conversation"
          disabled={!view || busy || starting}
          {...writeAction(
            readOnly,
            () => (tasks > 0 ? setAsksToEnd(true) : newConversation()),
            busy ? 'Interrupt the turn first' : 'The current Session goes to the history; the Orchestrator starts again with a clean context.',
          )}
        >
          New Orchestrator Session
        </button>
      </div>
      {asksToEnd ? (
        // Alone in the Node, which may be as low as 120 px.
        <EndTasksQuestion
          sessionId={view?.sessionId ?? null}
          count={tasks}
          what="a new Orchestrator Session"
          queued={(count) => `${count === 1 ? 'goes' : 'go'} to the new Session, held`}
          confirm="Start anyway"
          busy={starting}
          onCancel={() => setAsksToEnd(false)}
          onConfirm={() => newConversation(tasks)}
          style={{ padding: 'var(--space-2) var(--space-3)' }}
        />
      ) : (
      <>
      {/* A request of a Subagent in the background waits while the state says «idle» (worfy-polish ticket 408). */}
      <div className="w-waiting-row">
        <PermissionBadge view={view} />
        <AnswerBadge view={view} />
      </div>
      {problem !== null ? (
        <div style={styles.problem} role="alert">
          {problem}
        </div>
      ) : null}
      <div style={styles.meta}>
        <span className="w-mono" data-testid="orchestrator-model">
          {view?.model ?? '—'}
        </span>
        <OrchestratorShare view={view} saved={saved} />
      </div>
      {view?.statusBlock ? (
        <div className="w-mono nodrag nowheel" style={styles.block} data-testid="orchestrator-status-block">
          {view.statusBlock.split('\n').map((line, index) => (
            // The \n between rows keeps the block's text verbatim for copying; the block's normal
            // white-space collapses it, so it draws nothing between the rows.
            <Fragment key={index}>
              {index > 0 ? '\n' : null}
              <div style={styles.line} title={line} data-testid="orchestrator-status-line">
                {line}
              </div>
            </Fragment>
          ))}
        </div>
      ) : (
        <div style={styles.empty} data-testid="orchestrator-status-block-empty">
          No status block yet
        </div>
      )}
      </>
      )}
    </div>
  )
}
