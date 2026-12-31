import { useEffect, useId, useState, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import { create } from 'zustand'
import '../../canvas/actions/actions.css'
import { needYouCount } from '../../../shared/asks/asks'
import { failureReason } from '../../../shared/ipc/channels'
import type { LinkState } from '../../../shared/ipc/link'
import type { ProjectPulse } from '../../../shared/ipc/project-pulse'
import { CANVAS_NOT_SAVED, type ConnectFolder, type ProjectsState, type ProjectView } from '../../../shared/ipc/projects'
import type { VendorId } from '../../../shared/vendors/vendor'
import { REMOVED_TEXT } from '../../getting-started/DoneScreen'
import { useGettingStartedStore } from '../../getting-started/store'
import { invoke, invokeOn, readableReason, windowMachine } from '../../ipc'
import { useMachines } from '../../machines/useMachines'
import { forgetAddProject, keepAddProject, keptAddProject, type ConnectProgress } from '../../projects/connect-progress'
import { ConnectProject } from '../../projects/ConnectProject'
import { FolderBrowser } from '../../projects/FolderBrowser'
import { mayRemove } from '../../projects/leave-question'
import { RemoveProject } from '../../projects/RemoveProject'
import { RemoveUnsaved } from '../../projects/RemoveUnsaved'
import { readOnlyHint, writeItem } from '../../projects/read-only'
import { accountsToChoose, onAddProjectRequest, type AccountChoice } from '../../projects/add-project'
import { onOpenIntegrations } from '../../projects/open-integrations'
import { AddProjectAccounts } from '../../projects/ProjectAccount'
import { useGateQueue } from '../../projects/useGateQueue'
import { pulseOf, pulseParts, useProjectPulse, type PulsePart } from '../../projects/useProjectPulse'
import { useComingProject } from '../../projects/switch-hold'
import { acceptMachineProjects, machinesWithProjects, openProject, readProjectsAgain, useProjectGroups, useProjects, useProjectsFailure, type ProjectGroup } from '../../projects/useProjects'
import { useAsks } from '../../project-panel/asks-store'
import { chooseTab } from '../../project-panel/tab'
import { openOrchestrator } from '../../session/navigation'
import { ChipIcon } from '../../theme/Chip'
import { ContextMenu } from '../../theme/kit/ContextMenu'
import { Dialog } from '../../theme/kit/Dialog'
import { MenuItem } from '../../theme/kit/Menu'
import { Tooltip } from '../../theme/kit/Tooltip'
import { StatusChip } from '../../theme/primitives'
import { dismissToast, showToast } from '../../toast/toasts'
import { openFirstRun } from '../first-run-store'
import { ProjectSettings } from '../ProjectSettings'
import { showSidebarSection } from '../sidebar-scope'
import { useFocusAfterWindow } from '../sidebar-visibility'
import { SidebarSection } from '../SidebarSection'
import { MachineName } from './MachinesSection'
import { SectionFailed, SectionLoading } from './SectionLoading'

/**
 * First section of the sidebar (design F): every Project, by Machine. The Project switcher does not
 * filter it (worfy-polish ticket 94): it is where Projects are opened, added and removed. Each Project of
 * the window's Machine is a card of two lines, as in the sidebar prototype (worfy-polish ticket 99): its
 * name and branch, then its live state — «N busy · N need you», or «quiet». «N busy» comes from the live state
 * of the Projects (projects/useProjectPulse.ts); «N need you» is the count of the Project's Asks, the number the tab
 * Work of its Project panel shows (project-panel/asks-store.ts; worfy-project-panel ticket 09), and a click on it
 * opens the conversation of the Project's Orchestrator with the panel on Work (Q49). A Project of another Machine
 * keeps its one line.
 */
export const order = 10
export const railTitle = 'Projects'

export function RailIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1.8 4.2a1 1 0 0 1 1-1h3.4l1.4 1.5h5.6a1 1 0 0 1 1 1v6.6a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z" />
    </svg>
  )
}

/** The height of a Project's card with its live state, in px; a row without it keeps --row-height. */
const CARD_HEIGHT = 44
/** The width of the « · » between two parts of a card's live line: the 6 px gaps around the dot of the prototype. */
const PULSE_SEPARATOR = 15

const styles = {
  iconButton: {
    width: 22,
    height: 22,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: 0,
    borderRadius: 'var(--radius-button)',
    background: 'transparent',
    color: 'var(--text-muted)',
    padding: 0,
  },
  message: { margin: '2px 8px 4px', fontSize: 'var(--text-12)', lineHeight: '16px', overflowWrap: 'anywhere' },
  empty: { margin: '2px 8px', fontSize: 'var(--text-12)', color: 'var(--text-muted)' },
  list: { margin: 0, padding: 0, listStyle: 'none' },
  group: { marginTop: 'var(--space-1)' },
  groupHeader: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minHeight: 22, padding: '0 8px', fontSize: 'var(--text-12)', color: 'var(--text-secondary)' },
  groupName: { flex: 1, minWidth: 0, display: 'flex' },
  unavailable: { background: 'var(--surface-raised)', color: 'var(--text-muted)' },
  // The card of a Project, `.pcard` of the sidebar prototype: two lines in one button, CARD_HEIGHT high
  // (5 + 18 + 2 + 14 + 5), a little denser than the prototype's; higher by 16 px for each line more that the live
  // line wraps to (worfy-polish ticket 113).
  card: { flexDirection: 'column', alignItems: 'stretch', justifyContent: 'center', gap: 2, height: 'auto', minHeight: CARD_HEIGHT, padding: '5px 8px' },
  // Fixed line heights, so the card is CARD_HEIGHT whatever the platform's font metrics (14 px for each line of the
  // live line).
  cardLine: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, height: 18, lineHeight: '18px', overflow: 'hidden' },
  // The branch gives way to the name: it shrinks, never takes more than half of the line, and a long one is cut
  // with an ellipsis on one line (worfy-polish ticket 111). The shared `.w-row__trailing` stays as it is: the chips
  // of the other rows must not be cut.
  paused: { flex: 'none', padding: '0 3px' },
  branchBox: { flex: '0 1 auto', minWidth: 0, maxWidth: '50%' },
  branch: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  // Under the name: the icon's width and the gap after it. No part is ever cut (worfy-polish ticket 113): the parts
  // that do not fit move whole to the next line. Each part but the first carries its « · » before it, and the row
  // starts one separator to the left of the clipping box, so the separator of a part that starts a line falls
  // outside it; only that separator is clipped, never a word.
  pulse: { display: 'block', paddingLeft: 21, fontSize: 'var(--text-11)', lineHeight: '14px', color: 'var(--text-muted)' },
  pulseClip: { display: 'block', overflow: 'hidden' },
  pulseRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', rowGap: 2, marginLeft: -PULSE_SEPARATOR },
  pulseItem: { display: 'flex', alignItems: 'center', minWidth: 0 },
  separator: { flex: 'none', width: PULSE_SEPARATOR, textAlign: 'center' },
  busy: { display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--working-text)' },
  // «N need you», the one part a click on which does more than open the Project.
  needs: { color: 'var(--blocked-text)', cursor: 'pointer' },
} satisfies Record<string, CSSProperties>

type Message = { kind: 'notice' | 'error'; text: string }

/** The Vendor accounts the account step of "Add project" chose; undefined when it was not shown. */
type ChosenAccounts = Partial<Record<VendorId, string>> | undefined

const choiceStyles = {
  dialog: {
    width: 440,
    maxWidth: 'calc(100vw - 32px)',
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    borderRadius: 'var(--radius-popover)',
    border: '1px solid var(--border)',
    background: 'var(--surface)',
    color: 'var(--text)',
    boxShadow: 'var(--shadow-node)',
    fontSize: 'var(--text-13)',
    outline: 'none',
  },
  header: { padding: 'var(--space-4) var(--space-4) var(--space-3)', borderBottom: '1px solid var(--border)' },
  title: { margin: '0 0 var(--space-1)', fontSize: 'var(--text-20)', fontWeight: 600 },
  hint: { margin: 0, color: 'var(--text-secondary)', fontSize: 'var(--text-12)' },
  list: { margin: 0, padding: 'var(--space-2) var(--space-3)', listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' },
  option: {
    width: '100%',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 2,
    padding: 'var(--space-2) var(--space-3)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--border)',
    borderRadius: 'var(--radius-button)',
    background: 'var(--surface)',
    color: 'var(--text)',
    font: 'inherit',
    textAlign: 'left',
  },
  optionOff: { color: 'var(--text-muted)', background: 'var(--surface-raised)' },
  optionName: { fontWeight: 600 },
  optionDetail: { fontSize: 'var(--text-12)', color: 'var(--text-secondary)' },
  optionReason: { fontSize: 'var(--text-12)', color: 'var(--text-muted)' },
  footer: { display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-2)', padding: 'var(--space-3) var(--space-4)', borderTop: '1px solid var(--border)' },
} satisfies Record<string, CSSProperties>

/** A Machine "Add project" can add a Project on, or why it cannot now. */
interface MachineOption {
  /** null — this Machine. */
  machine: string | null
  name: string
  /** Why it cannot be chosen; null when it can. */
  unavailable: string | null
}

/**
 * The Machines of the first step of "Add project" (worfy-link ticket 11): this one first, then the
 * Linked machines by name (the sidebar's groups). A Machine that is not online, or does not let
 * Linked machines work with its Projects, cannot be chosen, and says why.
 */
function machineOptions(groups: readonly ProjectGroup[], link: LinkState | undefined): MachineOption[] {
  return groups.map((group) => {
    if (group.machine === null) return { machine: null, name: group.name, unavailable: null }
    const view = link?.linked.find((machine) => machine.id === group.machine)
    let unavailable: string | null = null
    if (view?.certificateChanged === true) unavailable = `${group.name} has to be linked again: its certificate changed`
    else if (view?.state === 'sleeping') unavailable = `${group.name} is asleep`
    else if (group.state !== 'online') unavailable = `${group.name} is not online`
    else if (!group.sharing) unavailable = `${group.name} doesn't let Linked machines work with its Projects`
    else if (group.readOnly) unavailable = readOnlyHint(group.name)
    return { machine: group.machine, name: group.name, unavailable }
  })
}

interface MachineChoiceProps {
  onChoose: (option: MachineOption) => void
  onCancel: () => void
}

/** The first step of "Add project" when there are Linked machines: on which Machine. A modal window of the kit (theme/kit/Dialog.tsx). */
function MachineChoice({ onChoose, onCancel }: MachineChoiceProps) {
  const titleId = useId()
  const link = useMachines()
  const groups = useProjectGroups(link)
  if (groups === null) return null
  return (
    <Dialog open onClose={onCancel} labelledBy={titleId} className="" style={choiceStyles.dialog} data-testid="add-project-machine">
      <div style={choiceStyles.header}>
        <h2 id={titleId} style={choiceStyles.title}>
          Add project
        </h2>
        <p style={choiceStyles.hint}>Choose the Machine the project&apos;s folder is on. The Project is added there.</p>
      </div>
      <ul style={choiceStyles.list} aria-label="Machines">
        {machineOptions(groups, link).map((option) => (
          <li key={option.machine ?? ''}>
            <button
              type="button"
              className="w-row"
              style={{ ...choiceStyles.option, ...(option.unavailable === null ? {} : choiceStyles.optionOff), height: 'auto' }}
              disabled={option.unavailable !== null}
              aria-disabled={option.unavailable === null ? undefined : 'true'}
              data-testid="add-project-machine-option"
              data-machine-id={option.machine ?? undefined}
              onClick={() => option.unavailable === null && onChoose(option)}
            >
              <span style={choiceStyles.optionName}>
                <MachineName name={option.name} />
              </span>
              {option.unavailable !== null ? (
                <span style={choiceStyles.optionReason} data-testid="add-project-machine-reason">
                  {option.unavailable}
                </span>
              ) : (
                <span style={choiceStyles.optionDetail}>{option.machine === null ? 'This Machine: its own folder picker' : 'Browse its folders here'}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
      <div style={choiceStyles.footer}>
        <button type="button" className="w-action" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </Dialog>
  )
}

const folderIcon = (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />
  </svg>
)

interface MenuProps {
  x: number
  y: number
  /** The row's own button: it gets the focus back when the menu closes, and when a window an item opens closes. */
  opener: HTMLElement | null
  /** The read-only hint of the row's Machine (worfy-link ticket 25): "Remove from list" is inactive. */
  readOnly: string | null
  onSettings: () => void
  /** "Process gate queue" (worfy-windows ticket 17): only on the machine with `serve` of the cross-machine gate. */
  onGateQueue: (() => void) | null
  onRemove: () => void
  /**
   * "Remove project…" (worfy-polish ticket 79): the Project leaves this Machine's Harness too. Only on
   * a row of this Machine: a Linked machine's Harness is not removed from here.
   */
  onRemoveProject: (() => void) | null
  onClose: () => void
}

/**
 * The context menu of a Project row: the kit's ContextMenu (theme/kit/ContextMenu.tsx, worfy-ui-kit
 * ticket 12). Escape, a choice, a click elsewhere or leaving the window closes it, and the focus goes
 * back to the row — and there again when a window an item opened (Project settings…) closes.
 */
function ProjectMenu({ x, y, opener, readOnly, onSettings, onGateQueue, onRemove, onRemoveProject, onClose }: MenuProps) {
  return (
    <ContextMenu at={{ x, y }} onClose={onClose} label="Project" opener={opener}>
      <MenuItem className="w-row" onClick={onSettings}>
        Project settings…
      </MenuItem>
      {onGateQueue !== null ? (
        <MenuItem className="w-row" {...writeItem(readOnly, onGateQueue)}>
          Process gate queue
        </MenuItem>
      ) : null}
      <MenuItem className="w-row" {...writeItem(readOnly, onRemove)}>
        Remove from list
      </MenuItem>
      {onRemoveProject !== null ? (
        <MenuItem className="w-row" onClick={onRemoveProject}>
          Remove project…
        </MenuItem>
      ) : null}
    </ContextMenu>
  )
}

/**
 * The state of a Machine in words, always with its colour (F-SPEC: a status colour never stands
 * alone). A Machine that shares its Projects read-only (worfy-link ticket 25) says so beside it.
 */
function GroupState({ group }: { group: ProjectGroup }) {
  if (group.state === 'this') return null
  if (group.state === 'online') {
    return (
      <>
        <StatusChip status="ready" label="Online" />
        {group.readOnly ? (
          <span className="w-chip w-chip--bordered w-read-only-chip" data-testid="machine-read-only" title={readOnlyHint(group.name)}>
            Read only
          </span>
        ) : null}
      </>
    )
  }
  return (
    <span className="w-chip w-chip--bordered" style={styles.unavailable}>
      Unavailable
    </span>
  )
}

interface RowsProps {
  group: Pick<ProjectGroup, 'machine' | 'projects' | 'selectedId'>
  onSelect: (project: ProjectView) => void
  /** A click on «N need you» of a card of the window's Machine. */
  onNeedYou: (project: ProjectView) => void
  /** A right click on a row: its Project, the point, and the row's button. */
  onMenu: (project: ProjectView, x: number, y: number, opener: HTMLElement | null) => void
}

const busyDot = <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--working-dot)', flex: 'none' }} aria-hidden="true" />

/**
 * The second line of a card: the live state, each part in its colour, or «quiet». A part that does not fit moves
 * whole to the next line, without the separator before it (see `styles.pulse`). Each part's tooltip says what it
 * counts; its empty `title` keeps the row's native tooltip, the Project's path, from showing over it.
 */
function PulseLine({ parts }: { parts: readonly PulsePart[] }) {
  return (
    <span style={styles.pulse} data-testid="project-pulse">
      {parts.length === 0 ? (
        <span>quiet</span>
      ) : (
        <span style={styles.pulseClip}>
          <span style={styles.pulseRow}>
            {parts.map((part, index) => (
              <span key={part.key} style={styles.pulseItem}>
                {index > 0 ? (
                  <span style={styles.separator} aria-hidden="true" data-pulse-separator="">
                    ·
                  </span>
                ) : (
                  <span style={styles.separator} aria-hidden="true" />
                )}
                <Tooltip label={part.hint}>
                  <span style={part.tone === 'busy' ? styles.busy : styles.needs} data-pulse={part.key} title="">
                    {part.tone === 'busy' ? busyDot : null}
                    {part.text}
                  </span>
                </Tooltip>
              </span>
            ))}
          </span>
        </span>
      )}
    </span>
  )
}

/** The Project rows of one Machine: cards with the live state for the window's Machine. */
function ProjectRows({ group, onSelect, onNeedYou, onMenu }: RowsProps) {
  const state = useProjectPulse()
  // The live state is of the window's Machine alone: the other Machines' Projects keep their one line.
  const live = group.machine === windowMachine()
  return (
    <ul style={styles.list} aria-label={group.machine === null ? 'Projects' : 'Projects of the Machine'} data-project-picker="">
      {group.projects.map((project) => (
        <li
          key={project.id}
          data-testid="project-row"
          data-project-id={project.id}
          data-machine-id={group.machine ?? undefined}
          title={project.path}
          onContextMenu={(event) => {
            event.preventDefault()
            onMenu(project, event.clientX, event.clientY, event.currentTarget.querySelector('button'))
          }}
        >
          {live ? (
            <LiveProjectCard project={project} selected={project.id === group.selectedId} pulse={pulseOf(state, project.id)} onSelect={() => onSelect(project)} onNeedYou={() => onNeedYou(project)} />
          ) : (
            <ProjectCard project={project} selected={project.id === group.selectedId} parts={undefined} onSelect={() => onSelect(project)} />
          )}
        </li>
      ))}
    </ul>
  )
}

/**
 * The card of a Project of the window's Machine: «N busy» of its live state, and «N need you» — its Asks as the tab
 * Work of its Project panel counts them, from the same list (worfy-project-panel ticket 09).
 */
function LiveProjectCard({ pulse, ...card }: Omit<CardProps, 'parts'> & { pulse: ProjectPulse | undefined; onNeedYou: () => void }) {
  const asks = useAsks(card.project.id)
  const parts = pulse === undefined ? undefined : pulseParts(pulse, asks === null ? null : needYouCount(asks.asks))
  return <ProjectCard {...card} parts={parts} />
}

interface CardProps {
  project: ProjectView
  selected: boolean
  /** The parts of its live line; undefined while its live state is unknown, or for another Machine's Project. */
  parts: readonly PulsePart[] | undefined
  onSelect: () => void
  /** A click on «N need you»; a card without the part has none. */
  onNeedYou?: () => void
}

/** Whether a click landed on the part «N need you» of a card's live line. */
const onNeedYouPart = (target: EventTarget): boolean => target instanceof Element && target.closest('[data-pulse="need-you"]') !== null

/**
 * A Project's row: its name and branch, and its live state under them when it is known. The focus is only ever
 * on the button, never on a part of the live line, so the parts' tooltips are its description as well: a
 * keyboard user and a screen reader get them too (worfy-polish ticket 147). A click on «N need you» opens the
 * Orchestrator's conversation, a click anywhere else and Enter open the Project.
 */
function ProjectCard({ project, selected, parts, onSelect, onNeedYou }: CardProps) {
  const describedBy = useId()
  const hints = parts === undefined ? [] : parts.map((part) => `${part.hint}.`)
  return (
    <>
      <button
        type="button"
        className="w-row"
        style={parts === undefined ? undefined : styles.card}
        aria-current={selected ? 'true' : undefined}
        aria-describedby={hints.length === 0 ? undefined : describedBy}
        onClick={(event) => (onNeedYou !== undefined && onNeedYouPart(event.target) ? onNeedYou() : onSelect())}
      >
        <span style={styles.cardLine}>
          <span className="w-row__icon" aria-hidden="true">
            {folderIcon}
          </span>
          <span className="w-row__label" style={{ fontWeight: 600 }}>
            {project.name}
          </span>
          {/* Its pause (worfy-polish ticket 183), of another Machine's Project too; the button is the toolbar's
              (toolbar/ProjectPause.tsx). The mark alone, its word in the name and the tooltip: next to a long branch
              a word would leave the Project's name no room (worfy-polish ticket 111). */}
          {project.paused === true ? (
            <span role="img" aria-label="Paused" className="w-chip w-chip--stopped" data-testid="project-paused" style={styles.paused} title="Paused: worfy starts nothing new in this Project by itself">
              <ChipIcon variant="stopped" />
            </span>
          ) : null}
          <span className="w-row__trailing" style={styles.branchBox}>
            <span className="w-mono" style={styles.branch} title={project.branch ?? undefined}>
              {project.branch ?? '—'}
            </span>
          </span>
        </span>
        {parts === undefined ? null : <PulseLine parts={parts} />}
      </button>
      {hints.length === 0 ? null : (
        <span id={describedBy} hidden>
          {hints.join(' ')}
        </span>
      )}
    </>
  )
}

interface ProjectWindowsState {
  /** What the section says above its list: also about an action of a window. */
  message: Message | undefined
  /** `closed` — told once the window is closed, for the view that opened it (projects/open-integrations.ts). */
  settingsFor: { machine: string | null; project: ProjectView; tab?: 'integrations'; closed?: () => void } | undefined
  /** The Project whose "Remove project…" dialog is open; always one of this Machine. */
  removing: ProjectView | undefined
  /** The Project "Remove from list" was refused for, as its Canvas could not be written: the question whether to lose the changes. */
  losing: { machine: string | null; project: ProjectView; reason: string } | undefined
  /** `turn` — the step of "Add project" that opened the window; `saved` — where it stood when the window loaded again. */
  connecting: { turn: number; machine: string | null; machineName: string; folder: ConnectFolder; harnessHome: string; vendorAccounts?: ChosenAccounts; saved?: ConnectProgress } | undefined
  /** "Add project" before the folder: the Machine step, the account step, or the folders of a Linked machine. */
  picking:
    | { kind: 'machine' }
    | { kind: 'accounts'; machine: string | null; name: string; vendors: AccountChoice[] }
    | { kind: 'browse'; machine: string; name: string; vendorAccounts: ChosenAccounts }
    | undefined
}

const CLOSED: ProjectWindowsState = { message: undefined, settingsFor: undefined, removing: undefined, losing: undefined, connecting: undefined, picking: undefined }

/**
 * The windows of the section, kept outside it: View ▸ Toggle Sidebar (⌘B) takes its panel off the screen,
 * and in focus mode the Sidebar with its sections, and a window with what was typed in it must stay (worfy-polish ticket 400). ProjectWindows draws them.
 */
const useProjectWindows = create<ProjectWindowsState>(() => CLOSED)

const TOAST_KEY = 'projects-error'

/** Whether the section, where a message is read, is on screen: not with the Sidebar collapsed or hidden, nor with another section in its panel. */
const sectionShown = (): boolean => {
  const section = document.querySelector('[data-section-id="ProjectsSection"]')
  return section !== null && section.closest('[hidden]') === null
}

const setMessage = (message: Message | undefined): void => {
  dismissToast(TOAST_KEY)
  useProjectWindows.setState({ message })
}
const setSettingsFor = (settingsFor: ProjectWindowsState['settingsFor']): void => useProjectWindows.setState({ settingsFor })
const setRemoving = (removing: ProjectWindowsState['removing']): void => useProjectWindows.setState({ removing })
const setLosing = (losing: ProjectWindowsState['losing']): void => useProjectWindows.setState({ losing })
const setConnecting = (connecting: ProjectWindowsState['connecting']): void => {
  // Closed, or its Project added: a load of the window brings it back no more (projects/connect-progress.ts).
  if (connecting === undefined) forgetAddProject()
  useProjectWindows.setState({ connecting })
}
const setPicking = (picking: ProjectWindowsState['picking']): void => useProjectWindows.setState({ picking })

const fail = (error: string): void => {
  const text = readableReason(error)
  if (sectionShown()) setMessage({ kind: 'error', text })
  else showToast({ kind: 'error', key: TOAST_KEY, testId: 'projects-error-toast', text })
}

/**
 * The step "Add project" is at (worfy-polish ticket 402). A new "Add project", a Machine chosen in it and the close of
 * its window take the next number, so the answer an earlier step still waits for finds itself late: it opens, closes and says nothing.
 */
let turn = 0
const late = (mine: number): boolean => mine !== turn

/** Closes the window of "Add project" on screen, and makes what its steps still wait for late. */
const closeAddProject = (): void => {
  turn += 1
  setPicking(undefined)
  setConnecting(undefined)
}

/**
 * A Project added on Machine `machine` (null — this Machine): the list, the notice, and the window
 * on it. Added here, it is this Machine's active Project: a window on a Linked machine comes back to
 * show it. Added on a Linked machine, its active Project stays; this window opens the new one there.
 * Main leaves the Project before it active while a page there may hold unsaved changes: opening the new one asks first.
 * Added by a step that is late, it only joins the list: main has it.
 */
const added = async (mine: number, machine: string | null, state: ProjectsState, project: ProjectView, notice: string | null): Promise<void> => {
  acceptMachineProjects(machine, state)
  if (late(mine)) return
  if (notice) setMessage({ kind: 'notice', text: notice })
  if (machine === null && windowMachine() === null && state.activeId === project.id) return
  const failure = await openProject(machine, project.id)
  if (typeof failure === 'string' && !late(mine)) fail(failure)
}

/** The folder `path` of Machine `machine`: known to its Harness — added; new — the connect dialog. */
const inspect = async (machine: string | null, machineName: string, path: string, vendorAccounts: ChosenAccounts): Promise<void> => {
  const mine = turn
  const inspected = await invokeOn(machine, 'projects.connect.inspect', { path, ...(vendorAccounts === undefined ? {} : { vendorAccounts }) })
  if (inspected.ok && inspected.value.status === 'added') return added(mine, machine, inspected.value.state, inspected.value.project, inspected.value.notice)
  if (late(mine)) return
  if (!inspected.ok) return fail(inspected.error)
  const answer = inspected.value
  if (answer.status === 'rejected') return fail(answer.reason)
  if (answer.status === 'new') setConnecting({ turn: mine, machine, machineName, folder: answer.folder, harnessHome: answer.harnessHome, vendorAccounts })
}

/**
 * The account step (worfy-accounts ticket 05): with two accounts of a Vendor or more on Machine `machine`, "Add
 * project" asks which one the new Project uses, nothing chosen beforehand; otherwise — and when that Machine cannot
 * say, a build from before the accounts — the folder comes next as before.
 */
const chooseAccounts = async (machine: string | null, machineName: string): Promise<void> => {
  const mine = ++turn
  const choices = await invokeOn(machine, 'projects.accounts.choices')
  if (late(mine)) return
  const vendors = choices.ok ? accountsToChoose(choices.value) : []
  if (vendors.length === 0) return pickOn(machine, machineName, undefined)
  // The Machine step closes in a commit of its own, for the focus, as pickOn says.
  flushSync(() => setPicking(undefined))
  setPicking({ kind: 'accounts', machine, name: machineName, vendors })
}

/** The folder on Machine `machine`: this Machine's system picker, or a Linked machine's folders inside worfy. */
const pickOn = async (machine: string | null, machineName: string, vendorAccounts: ChosenAccounts): Promise<void> => {
  const mine = turn
  if (machine !== null) {
    // The window on screen (the Machine step, the connect dialog) closes first, in a commit of its
    // own: a window of the kit gives the focus back to what opened it as it closes, and the folder
    // browser takes the focus from there, and gives it back there (theme/kit/Dialog.tsx). Opened
    // in the same commit, it would find the focus nowhere and give it back to nothing.
    flushSync(() => {
      setMessage(undefined)
      setConnecting(undefined)
      setPicking(undefined)
    })
    return setPicking({ kind: 'browse', machine, name: machineName, vendorAccounts })
  }
  setMessage(undefined)
  // Another folder is another form, from its first step.
  setConnecting(undefined)
  setPicking(undefined)
  const picked = await invokeOn(null, 'projects.pickFolder', { purpose: 'project' })
  if (late(mine)) return
  if (!picked.ok) return fail(picked.error)
  if (picked.value.path === null) return
  await inspect(null, machineName, picked.value.path, vendorAccounts)
}

/** "Add project". With linked computers the Machine comes first (worfy-link ticket 11); without them, this Machine's picker. */
const addProject = async (link: LinkState | undefined): Promise<void> => {
  // The messages of its steps are in the section: it comes into the panel, from Getting started too.
  showSidebarSection('ProjectsSection')
  setMessage(undefined)
  closeAddProject()
  if (machinesWithProjects(link).length > 0) return setPicking({ kind: 'machine' })
  await chooseAccounts(null, link?.machine?.name ?? 'This Machine')
}

/** "Remove from list". Refused because the Canvas cannot be written, it asks whether to lose the changes (`loseCanvas`). */
const remove = async (machine: string | null, project: ProjectView, loseCanvas = false): Promise<void> => {
  setMessage(undefined)
  // A try that loses the Canvas follows one that asked already.
  const free = machine === null && !loseCanvas ? mayRemove(project.id) : null
  if (free !== null && !(await free)) return
  const result = await invokeOn(machine, 'projects.remove', { id: project.id, ...(loseCanvas ? { loseCanvas } : {}) })
  if (result.ok) return acceptMachineProjects(machine, result.value)
  const reason = failureReason('projects.remove', result.error)
  if (reason.startsWith(CANVAS_NOT_SAVED)) setLosing({ machine, project, reason })
  else fail(reason)
}

/**
 * The windows the section opens: Project settings, "Remove project…" and the steps of "Add project". The shell draws
 * them next to the Sidebar (AppShell.tsx), so collapsing or hiding the Sidebar leaves them, and the text typed in them, on screen.
 * "Connect…" of Getting started asks for "Add project" here (projects/add-project.ts): the section is off the screen with a
 * collapsed Sidebar and gone with a hidden one (worfy-polish ticket 406).
 */
export function ProjectWindows() {
  const { settingsFor, removing, losing, connecting, picking } = useProjectWindows()
  const open = settingsFor !== undefined || removing !== undefined || losing !== undefined || connecting !== undefined || picking !== undefined
  useFocusAfterWindow(open)
  const link = useMachines()
  useEffect(() => { return onAddProjectRequest(() => void addProject(link)) }, [link])
  useEffect(() => { return onOpenIntegrations((project, closed) => setSettingsFor({ machine: windowMachine(), project, tab: 'integrations', closed })) }, [])
  // The window loaded again under "Add project", or an error took the shell away: the dialog goes on where it was
  // (worfy-polish ticket 467). The others are gone with the shell, or with a window that failed to render (AppShell.tsx).
  useEffect(() => {
    const kept = keptAddProject(windowMachine())
    if (kept !== null) {
      const { machine, machineName, folder, harnessHome, vendorAccounts, progress } = kept
      setConnecting({ turn, machine, machineName, folder, harnessHome, vendorAccounts, saved: progress })
    }
    return () => {
      turn += 1
      useProjectWindows.setState(CLOSED)
    }
  }, [])
  return (
    <>
      {removing ? (
        <RemoveProject
          project={removing}
          onCancel={() => setRemoving(undefined)}
          onRemoveFromList={() => {
            setRemoving(undefined)
            void remove(null, removing)
          }}
          onRemoved={(state, notes) => {
            setRemoving(undefined)
            acceptMachineProjects(null, state)
            setMessage({ kind: 'notice', text: [`${removing.name} was removed; its folders can be connected again.`, ...notes].join(' ') })
          }}
        />
      ) : null}

      {losing ? (
        <RemoveUnsaved
          name={losing.project.name}
          reason={losing.reason}
          onCancel={() => setLosing(undefined)}
          onRemove={() => {
            setLosing(undefined)
            void remove(losing.machine, losing.project, true)
          }}
        />
      ) : null}

      {settingsFor ? <ProjectSettings project={settingsFor.project} machine={settingsFor.machine} initialTab={settingsFor.tab} onClose={() => { setSettingsFor(undefined); settingsFor.closed?.() }} /> : null}

      {picking?.kind === 'machine' ? (
        <MachineChoice
          onCancel={closeAddProject}
          onChoose={(option) => void chooseAccounts(option.machine, option.name)}
        />
      ) : null}

      {picking?.kind === 'accounts' ? (
        <AddProjectAccounts vendors={picking.vendors} onCancel={closeAddProject} onChoose={(chosen) => void pickOn(picking.machine, picking.name, chosen)} />
      ) : null}

      {picking?.kind === 'browse' ? (
        <FolderBrowser
          machine={picking.machine}
          machineName={picking.name}
          title="Add project"
          hint="Choose the folder of a git repository, or the folder above the repositories of one project."
          onCancel={closeAddProject}
          onChoose={(path) => {
            setPicking(undefined)
            void inspect(picking.machine, picking.name, path, picking.vendorAccounts)
          }}
        />
      ) : null}

      {connecting ? (
        <ConnectProject
          folder={connecting.folder}
          machine={connecting.machine}
          machineName={connecting.machineName}
          harnessHome={connecting.harnessHome}
          onClose={closeAddProject}
          vendorAccounts={connecting.vendorAccounts}
          saved={connecting.saved}
          onProgress={(progress) => {
            const { machine, machineName, folder, harnessHome, vendorAccounts } = connecting
            keepAddProject({ window: windowMachine(), machine, machineName, folder, harnessHome, vendorAccounts, progress })
          }}
          onPickAnother={() => void pickOn(connecting.machine, connecting.machineName, connecting.vendorAccounts)}
          onFirstRun={() => {
            closeAddProject()
            openFirstRun()
          }}
          onConnected={(connected) => {
            if (!late(connecting.turn)) setConnecting(undefined)
            void added(connecting.turn, connecting.machine, connected.state, connected.project, connected.notice)
          }}
        />
      ) : null}
    </>
  )
}

/**
 * The "Projects" section: every Project (one git repository each), the one the window shows
 * highlighted, its branch on the right. With Linked machines (worfy-link ticket 09) the Projects
 * are grouped by Machine — this one first, then the Linked machines by name, each with its state —
 * and a click on a Project of another Machine opens the window on that Machine. "Add project"
 * opens the system folder picker of this Machine; a folder the Harness already knows joins the
 * list at once, a new one opens the dialog that connects it (worfy-harness ticket 24,
 * ConnectProject.tsx), a folder of neither kind is refused here. With Linked machines it first asks
 * for the Machine (worfy-link ticket 11): a Linked machine's folder is chosen among its folders
 * inside worfy (FolderBrowser.tsx), every step runs on it, the Project is added there without
 * switching its active one, and this window opens it. The context menu of a row opens its
 * settings or removes it from the list (its data folder stays), on the row's Machine.
 */
export default function ProjectsSection() {
  const state = useProjects()
  const unreadWhy = useProjectsFailure()
  const link = useMachines()
  const groups = useProjectGroups(link)
  const message = useProjectWindows((store) => store.message)
  // The Project chosen is marked at once, also while the one before it is still on screen.
  const coming = useComingProject()
  const [menu, setMenu] = useState<{ machine: string | null; project: ProjectView; x: number; y: number; opener: HTMLElement | null }>()
  // The Demo project of Getting started, always one of this Machine; the panel keeps the state read.
  const demoId = useGettingStartedStore((store) => store.snapshot?.demo?.projectId ?? null)

  const select = async (machine: string | null, project: ProjectView): Promise<void> => {
    setMessage(undefined)
    const failure = await openProject(machine, project.id)
    if (typeof failure === 'string') fail(failure)
  }

  /**
   * «N need you» on a card (Q49): the Project opened, then the conversation of its Orchestrator with the Project panel
   * on Work, where Needs you lists what the number counts. A panel the person folded stays folded: its strip shows the
   * same number.
   */
  const openNeedYou = async (machine: string | null, project: ProjectView): Promise<void> => {
    setMessage(undefined)
    const failure = await openProject(machine, project.id)
    if (typeof failure === 'string') fail(failure)
    // Null: another Project was picked meanwhile.
    if (failure !== undefined) return
    chooseTab(project.id, 'work')
    const refused = await openOrchestrator(project.id)
    if (refused !== undefined) fail(refused)
  }

  /**
   * "Remove project…" on the Demo project: the demo's own removal (`gettingStarted.removeDemo`, as
   * "Remove the demo project" of Getting started), which also drops the record `demo` and the demo's
   * folder after main's native confirmation. The removal of an ordinary Project would leave that
   * record naming a Project that is gone (audit finding 129).
   */
  const removeDemo = async (): Promise<void> => {
    setMessage(undefined)
    const free = demoId === null ? null : mayRemove(demoId)
    if (free !== null && !(await free)) return
    const result = await invoke('gettingStarted.removeDemo')
    if (!result.ok) fail(result.error)
    else if (result.value.removed) setMessage({ kind: 'notice', text: REMOVED_TEXT })
    // Cancel (no reason) says nothing.
    else if (result.value.reason !== null) setMessage({ kind: 'error', text: result.value.reason })
  }

  // The Machine of the row whose menu is open: its Projects may be read-only (worfy-link ticket 25).
  const menuGroup = menu === undefined ? undefined : groups?.find((group) => group.machine === menu.machine)
  // The gate queue of the row whose menu is open, read on its Machine at each opening.
  const menuQueue = useGateQueue(menu?.machine ?? null, menu?.project.id)

  /** "Process gate queue": the Project's template to its Orchestrator, on the row's Machine; main refuses with the reason. */
  const gateQueue = async (machine: string | null, project: ProjectView): Promise<void> => {
    setMessage(undefined)
    const result = await invokeOn(machine, 'actions.gateQueue', { projectId: project.id })
    if (result.ok) setMessage({ kind: 'notice', text: `Sent to the Orchestrator of ${project.name}: ${result.value.text}` })
    else fail(result.error)
  }

  const rowsOf = (group: Pick<ProjectGroup, 'machine' | 'projects' | 'selectedId'>) => (
    <ProjectRows
      group={coming !== null && group.machine === windowMachine() ? { ...group, selectedId: coming.id } : group}
      onSelect={(project) => void select(group.machine, project)}
      onNeedYou={(project) => void openNeedYou(group.machine, project)}
      onMenu={(project, x, y, opener) => setMenu({ machine: group.machine, project, x, y, opener })}
    />
  )

  // The list of the window's Machine is not here: it is read, or it was not read.
  const unread =
    unreadWhy === undefined ? <SectionLoading what="the Projects" /> : <SectionFailed text="The Projects could not be read" reason={readableReason(unreadWhy)} onRetry={readProjectsAgain} />

  return (
    <SidebarSection
      id="ProjectsSection"
      title="Projects"
      trailing={
        <button type="button" aria-label="Add project" title="Add project" style={styles.iconButton} onClick={() => void addProject(link)}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <path d="M8 3v10M3 8h10" />
          </svg>
        </button>
      }
      notice={
        message ? (
          <p
            role={message.kind === 'error' ? 'alert' : 'status'}
            data-testid={`projects-${message.kind}`}
            style={{ ...styles.message, color: message.kind === 'error' ? 'var(--blocked-text)' : 'var(--text-secondary)' }}
          >
            {message.text}
          </p>
        ) : null
      }
      overlay={
        menu ? (
          <ProjectMenu
            x={menu.x}
            y={menu.y}
            opener={menu.opener}
            readOnly={menuGroup?.readOnly === true ? readOnlyHint(menuGroup.name) : null}
            onClose={() => setMenu(undefined)}
            onSettings={() => {
              setSettingsFor({ machine: menu.machine, project: menu.project })
              setMenu(undefined)
            }}
            onGateQueue={
              menuQueue?.role === 'serve'
                ? () => {
                    setMenu(undefined)
                    void gateQueue(menu.machine, menu.project)
                  }
                : null
            }
            onRemove={() => {
              setMenu(undefined)
              void remove(menu.machine, menu.project)
            }}
            onRemoveProject={
              menu.machine === null
                ? () => {
                    setMenu(undefined)
                    if (menu.project.id === demoId) void removeDemo()
                    else setRemoving(menu.project)
                  }
                : null
            }
          />
        ) : null
      }
    >
      {groups === null ? (
        <>
          {state === undefined ? unread : state.projects.length === 0 ? <p style={styles.empty}>No projects yet</p> : null}
          {rowsOf({ machine: null, projects: state?.projects ?? [], selectedId: state?.activeId ?? null })}
        </>
      ) : (
        groups.map((group) => (
          <div
            key={group.machine ?? ''}
            style={styles.group}
            data-testid="machine-group"
            data-machine-id={group.machine ?? undefined}
            data-state={group.state}
            data-sharing={group.sharing ? 'yes' : 'no'}
          >
            <div style={styles.groupHeader}>
              <span style={styles.groupName}>
                <MachineName name={group.name} />
              </span>
              <GroupState group={group} />
            </div>
            {!group.sharing ? (
              <p style={styles.empty} data-testid="machine-not-sharing">
                {group.name} doesn&apos;t share its Projects
              </p>
            ) : group.error !== null ? (
              <p role="alert" style={{ ...styles.message, color: 'var(--blocked-text)' }}>
                {group.error}
              </p>
            ) : group.unread === true ? (
              group.machine === windowMachine() ? (
                unread
              ) : (
                <SectionLoading what={`the Projects of ${group.name}`} count={2} />
              )
            ) : group.state !== 'unavailable' && group.projects.length === 0 ? (
              <p style={styles.empty}>No projects yet</p>
            ) : null}
            {rowsOf(group)}
          </div>
        ))
      )}
    </SidebarSection>
  )
}
