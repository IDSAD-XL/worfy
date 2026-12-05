import { memo, useMemo } from 'react'
import { Handle, Position } from '@xyflow/react'
import { reposOfTicket } from '../../../shared/ipc/checks'
import type { Ticket } from '../../../shared/workflow/types'
import { showSideEffectsToast, sideEffectsTitle, useUnknownSideEffects } from '../../autopilot/unknown-side-effects'
import { requestFocus } from '../../focus/focus-state'
import { useInFocusTile } from '../../focus/focus-tile'
import { invoke } from '../../ipc'
import { useFileElsewhere } from '../../machines/useFileElsewhere'
import Stepper from '../../pipeline/Stepper'
import { stageOfTicket, usePipeline } from '../../pipeline/usePipeline'
import { useTicketReturns } from '../../pipeline/useTicketReturns'
import { SubagentStatusLine } from '../../session/SubagentStatusLine'
import { Chip } from '../../theme/Chip'
import { showRevealed } from '../../toast/revealed'
import { actions, badges, type SlotSubject } from '../badges'
import { useProjectRepos } from '../badges/use-checks'
import { repoChipText, ticketTitle } from '../epic-layout'
import type { TicketNodeData } from '../sources/epics'
import { useTicketAgentLine, type TicketAgentLine } from '../ticket-agent-line'
import { blockersLine, blockersString, pad, type TICKET_MIN_HEIGHT, type TICKET_WIDTH } from '../ticket-card'
import { TicketEvidence } from './EvidenceMatrix'
import type { CanvasNodeProps } from './index'
import { TicketBody } from './TicketBody'
import { useTicketText } from './ticket-text'
import '../epic-frame.css'

// One Ticket inside its Epic frame: number, title, the stepper of its Stage (worfy-pipeline ticket
// 05) — the status word only until main has computed the Stage, or when it could not — what blocks
// it, and the two slots for badges (ticket 17) and actions (ticket 23). A double click on the card
// opens focus mode on this Ticket (requestFocus of focus/focus-state.ts). In a tile of focus mode
// (focus/focus-tile.ts) the Ticket shows its whole file as markdown under the same header
// (TicketBody.tsx) — the Evidence matrix above it (EvidenceMatrix.tsx, worfy-evidence ticket 06) — and
// the title uncut, and "Open in editor" in the header opens the file — at the
// path main found — in the default editor through `shell.openInEditor`; in a window on a Linked
// machine that button shows the toast "File is on <Machine>" instead (worfy-link ticket 12,
// worfy-ui ticket 16). The card on the Canvas reads no file. The Node comes from sources/epics.ts. In a
// Project over several repositories (ADR-0045) a chip next to the number names the Ticket's
// repository (its `Repo:` line) — every one of a Ticket over several (ADR-0104) — or says it has none.
//
// A Ticket an Autopilot Run left to a person for Unknown side effects (worfy-continuity ticket 07: a call of its
// implementer that may act outside the machine has no result) has the mark «unknown side effects» on a line of its own
// under the title, while it is in work; its tooltip names the calls, and a click shows the toast with "Checked,
// include" again (autopilot/unknown-side-effects.ts). ticket-card.ts gives the line its room (SIDE_EFFECTS_LINE).
//
// While an agent works on the Ticket — in an Autopilot run, a wave run by hand or a Session bound by hand — a line under
// the title says what it does now and for how long (worfy-agent-activity ticket 06, ../ticket-agent-line.ts): the agent
// comes from its Binding, the line is the one its Session or Subagent shows elsewhere; «+1» when two work. With none
// working the card has no line. That line alone is cut to the card's width, its whole text in the tooltip, as on a
// Session Node; ticket-card.ts gives it its room (AGENT_LINE).
//
// The stepper's `↺N` is a button: a click or a key opens the Ticket's path, a popover of the kit in the Node, as «N
// sessions» (worfy-ticket-path ticket 05, ../../pipeline/TicketPath.tsx).
//
// Nothing on the card is cut (worfy-canvas ticket 18): the title, the reason and the blockers line
// wrap, the top row and the checks chips take more lines. The Node is as tall as ticket-card.ts
// computes from the same data, so whatever is added here needs room there too.
export const kind = 'ticket'
// TICKET_WIDTH and TICKET_MIN_HEIGHT of ticket-card.ts; literals, so Fast Refresh keeps working, checked against them by type.
export const defaultWidth = 240 satisfies typeof TICKET_WIDTH
export const defaultHeight = 138 satisfies typeof TICKET_MIN_HEIGHT

function StateChip({ ticket }: { ticket: Ticket }) {
  switch (ticket.state) {
    case 'done':
      return <Chip variant="done" label="done" />
    case 'work':
      return <Chip variant="working" label="claimed" />
    case 'blocked':
      return <Chip variant="blocked" label="blocked" />
    case 'open':
    case 'none':
      return <Chip variant="neutral" data-status="open" label={ticket.state === 'none' ? 'no status' : 'open'} />
  }
}

/**
 * The Ticket's repository, shown only in a Project with more than one: its whole name (`.w-ticket__repo`); every
 * repository of a Ticket over several, in the order of its `Repo:` lines (ADR-0104).
 */
function RepoChip({ root, ticket }: { root: string; ticket: Pick<Ticket, 'repo' | 'repos'> }) {
  const repos = useProjectRepos(root)
  if (!repos || repos.repos.length < 2) return null
  const name = repoChipText(ticket) || null
  const several = reposOfTicket(ticket).length > 1
  return (
    <Chip
      variant="neutral"
      icon={null}
      className="w-mono w-ticket__repo"
      data-testid="ticket-repo"
      data-repo={name ?? undefined}
      title={name ? `${several ? 'repositories' : 'repository'} ${name}` : 'no repository: the Ticket has no Repo: line'}
      label={name ?? 'no repo'}
    />
  )
}

/** The mark of the header's rows in focus mode: a toast keeps clear of them (toast/ToastRegion.tsx). */
type KeepOut = { 'data-toast-keep-out'?: '' }

/** The mark «unknown side effects» (worfy-continuity ticket 07): a button, so the toast with "Checked, include" comes again. */
function SideEffectsMark({ projectId, ticket, actions: calls, keepOut }: { projectId: string; ticket: Ticket; actions: readonly string[]; keepOut: KeepOut }) {
  const title = sideEffectsTitle(calls)
  return (
    <div className="w-ticket__side-effects nodrag" style={{ display: 'flex', minHeight: 18 }} {...keepOut}>
      <button
        type="button"
        data-testid="ticket-unknown-side-effects"
        title={`${title}. Check it, then choose Checked, include`}
        aria-label={`Unknown side effects: ${title}`}
        style={{ padding: 0, border: 0, background: 'none', cursor: 'pointer' }}
        onClick={() => showSideEffectsToast(projectId, { epic: ticket.epic, ticket: ticket.num, actions: [...calls] })}
      >
        <Chip variant="blocked" label="unknown side effects" />
      </button>
    </div>
  )
}

/** The room of the agent's line: one line of 16 px that neither grows nor shrinks (AGENT_LINE of ticket-card.ts). */
const AGENT_ROW = { display: 'flex', alignItems: 'baseline', gap: 4, flex: 'none', height: 16, lineHeight: '16px', minWidth: 0, fontSize: 'var(--text-12)', color: 'var(--text-secondary)' } as const
const AGENT_STEP = { flex: '0 1 auto' } as const
const AGENT_MORE = { flex: 'none', fontWeight: 600, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' } as const

/**
 * What the agent working on the Ticket does now and how long this step has taken (worfy-agent-activity ticket 06): the
 * status line its Session or Subagent shows elsewhere, cut to the card's width with the whole text in its tooltip, as on
 * a Session Node; «+N» when more agents work on the Ticket now.
 */
function AgentLine({ agent, keepOut }: { agent: TicketAgentLine; keepOut: KeepOut }) {
  const others = agent.more === 1 ? '1 more agent works' : `${agent.more} more agents work`
  return (
    <div className="w-ticket__agent" style={AGENT_ROW} data-testid="ticket-agent" {...keepOut}>
      <SubagentStatusLine line={agent.line} testId="ticket-agent-line" style={AGENT_STEP} />
      {agent.more > 0 ? (
        <span style={AGENT_MORE} title={`${others} on this Ticket`} data-testid="ticket-agent-more">
          +{agent.more}
        </span>
      ) : null}
    </div>
  )
}

/** The line under the title, the same text as ticket-card.ts gives room for (`blockersLine`). */
function BlockersLine({ data, keepOut }: { data: TicketNodeData; keepOut: KeepOut }) {
  const { ticket, placed, waitingOn } = data
  const line = blockersLine(ticket, placed.attention, waitingOn)
  return (
    <div className={`w-ticket__meta${line.attention ? ' w-ticket__meta--attention' : ''}`} title={blockersString(line)} {...keepOut}>
      {line.lead}
      {line.nums === null ? null : <span className="w-mono w-ticket__nums">{line.nums}</span>}
      {line.tail}
    </div>
  )
}

/**
 * The card's badges and actions, drawn again only for a new subject or focus: the Pipeline or the Project's
 * repositories coming draw the card's top row, not every slot of every card on screen (worfy-polish ticket 152).
 * Each slot follows what it shows itself.
 */
const TicketSlots = memo(function TicketSlots({ subject, inFocus }: { subject: SlotSubject; inFocus: boolean }) {
  const keepOut: KeepOut = inFocus ? { 'data-toast-keep-out': '' } : {}
  if (!badges.length && !actions.length) return null
  return (
    <div className="w-ticket__slots" {...keepOut}>
      {badges.length ? (
        <div className="w-ticket__badges">
          {badges.map(({ id, Component }) => (
            <Component key={id} subject={subject} />
          ))}
        </div>
      ) : null}
      {actions.length ? (
        <div className="w-ticket__actions nodrag">
          {actions.map(({ id, Component }) => (
            <Component key={id} subject={subject} />
          ))}
        </div>
      ) : null}
    </div>
  )
})

function TicketNode({ id, data, width }: CanvasNodeProps) {
  const node = data.node.data as TicketNodeData
  const { projectId, root, ticket, placed } = node
  const { snapshot } = usePipeline(root)
  const stage = stageOfTicket(snapshot, ticket)
  const column = stage === null ? undefined : snapshot?.pipeline[stage.index]
  // The returns of its path once main's reader has read it (worfy-ticket-path ticket 04): `↺N` on the stepper.
  const returns = useTicketReturns(projectId)[`${ticket.epic}/${ticket.num}`]
  // The top row holds the stepper with the Ready chip or the repository chip only in its narrow form.
  const repos = useProjectRepos(root)
  const narrow = placed.ready || (repos?.repos.length ?? 0) > 1 || (width ?? defaultWidth) < defaultWidth
  const subject = useMemo<SlotSubject>(() => ({ kind: 'ticket', projectId, root, ticket }), [projectId, root, ticket])
  const reason = ticket.state === 'blocked' ? (ticket.blockedReason ?? null) : null
  // The tooltip shows the Status line with the reason, as the single old line `blocked — <reason>` did.
  const status = ticket.statusRaw === null ? null : reason ? `${ticket.statusRaw} — ${reason}` : ticket.statusRaw
  const stateLabel = ticket.state === 'work' ? 'claimed' : ticket.state === 'none' ? 'no status' : ticket.state
  const title = ticketTitle(ticket)
  // What the stepper's `↺N` opens: the popover «path» of this Ticket (worfy-ticket-path ticket 05).
  const path = useMemo(() => ({ projectId, epic: ticket.epic, num: ticket.num, title }), [projectId, ticket.epic, ticket.num, title])

  const file = useFileElsewhere()
  const inFocus = useInFocusTile()
  // Only the focused Ticket reads its file; the card on the Canvas stays compact.
  const read = useTicketText(inFocus ? { projectId, ticket } : null)
  // In focus mode the header — its rows above the body, with "Open in editor" and the actions — stays
  // clear of toasts; on the Canvas a card is not marked, the Canvas moves under the toasts.
  const keepOut: KeepOut = inFocus ? { 'data-toast-keep-out': '' } : {}
  // The mark of Unknown side effects, while the Ticket is in work (ticket-card.ts counts the same).
  const unknownCalls = useUnknownSideEffects(projectId, ticket.epic, ticket.num)
  const sideEffects = ticket.state === 'work' ? unknownCalls : null
  // What the agent working on the Ticket does now, from its Binding, in any mode (ticket-card.ts counts the same).
  const agent = useTicketAgentLine(projectId, ticket.epic, ticket.num)

  const openInEditor = () => {
    // In a window on a Linked machine the Ticket file lies there: the toast instead of its editor.
    if (file.elsewhere) {
      file.show()
      return
    }
    if (read.path === undefined) return
    void invoke('shell.openInEditor', { projectId, path: read.path }).then((result) => {
      if (!result.ok) console.error(`shell.openInEditor ${ticket.epic}/${ticket.num} failed:`, result.error)
      // A symlinked Ticket that leads to anything but a document: main asked, and the user chose to see it in the file manager.
      else if (result.value.revealedIn !== undefined) showRevealed(result.value.revealedIn)
    })
  }

  return (
    <article
      className={`w-ticket w-ticket--${ticket.state}${placed.ready ? ' w-ticket--ready' : ''}`}
      aria-label={`Ticket ${pad(ticket.num)}, ${column?.title ?? stateLabel}`}
      data-testid="ticket-node"
      data-epic={ticket.epic}
      data-ticket={ticket.num}
      data-state={ticket.state}
      data-ready={placed.ready ? 'true' : undefined}
      data-focused={inFocus ? 'true' : undefined}
      title={ticket.fromBranch ? `${status ?? ''} (in ${ticket.fromBranch})` : (status ?? undefined)}
      onDoubleClick={inFocus ? undefined : () => requestFocus([id])}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} className="w-ticket__handle" />
      <div className="w-ticket__top" {...keepOut}>
        <span className="w-mono w-ticket__num">{pad(ticket.num)}</span>
        <RepoChip root={root} ticket={ticket} />
        {stage !== null && snapshot !== undefined ? <Stepper pipeline={snapshot.pipeline} stage={stage} narrow={narrow} returns={returns} path={path} /> : <StateChip ticket={ticket} />}
        {placed.ready ? (
          // In the ready Wave: marked here, not by the Ticket's place in its column (ADR-0037).
          <Chip variant="ready" className="w-ticket__ready" data-testid="ticket-ready" label="Ready" />
        ) : null}
        {inFocus ? (
          <button
            type="button"
            className="w-focus__button w-ticket__open"
            onClick={openInEditor}
            disabled={!file.elsewhere && read.path === undefined}
            title={read.path ?? 'The Ticket file has not been read'}
          >
            Open in editor
          </button>
        ) : null}
      </div>
      <div className="w-ticket__title" title={title} {...keepOut}>
        {title}
      </div>
      {agent === null ? null : <AgentLine agent={agent} keepOut={keepOut} />}
      {sideEffects === null ? null : <SideEffectsMark projectId={projectId} ticket={ticket} actions={sideEffects} keepOut={keepOut} />}
      {reason ? (
        <div className="w-ticket__reason" title={reason} {...keepOut}>
          {reason}
        </div>
      ) : (
        <BlockersLine data={node} keepOut={keepOut} />
      )}
      <TicketSlots subject={subject} inFocus={inFocus} />
      {inFocus ? <TicketEvidence projectId={projectId} root={root} ticket={ticket} read={read} /> : null}
      {inFocus ? <TicketBody projectId={projectId} read={read} /> : null}
      <Handle type="source" position={Position.Right} isConnectable={false} className="w-ticket__handle" />
    </article>
  )
}

// Drawn again only for new data: dragging the frame gives every Ticket a new place on each mouse
// move, and the Ticket draws nothing from it. React Flow's own wrapper draws the selection ring.
export default memo(TicketNode, (before, after) => before.data === after.data)
