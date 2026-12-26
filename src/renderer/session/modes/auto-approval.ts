import { useEffect, useState } from 'react'
import type { AutoApprovalState } from '../../../shared/ipc/auto-approve'
import { failureReason } from '../../../shared/ipc/channels'
import type { AutoApprovalMode } from '../../../shared/settings/app-settings'
import { invoke, readableReason } from '../../ipc'
import { readOnlyNow } from '../../projects/read-only-now'
import { showToast } from '../../toast/toasts'
import { reasonFrom, useModesPlace } from './project-machine'

// Auto-approval of the Orchestrator's Project (worfy-auto-approve ticket 06), the group of four
// positions — Off, Shadow, On, All — in the Modes menu (composer/Modes.tsx, worfy-retry ticket 12). All
// (worfy-polish ticket 497) says yes to every permission request in every Session of the Project; the menu
// asks once before it is chosen (ApproveAllDialog.tsx). It shows
// the mode as main reads it from app-settings.json of worfy's data folder (`autoApproval.read`,
// src/main/ipc/auto-approve.ts), and choosing another position writes it (`autoApproval.set`). The mode
// is this Machine's setting, not the Profile's (spec of worfy-auto-approve, "decided without the
// owner", item 3): it never goes through the Harness. A change made in another window or on another
// Machine shows at once (`autoApproval.changed`). A window that shows a Linked machine reads and sets the
// mode of that Machine through the link (worfy-retry ticket 13): with full access the group changes it,
// with read-only access it shows it, unavailable with the read-only hint. While worfy runs with a
// debugging port open, main keeps the mode Off and refuses the others (any local process could script
// this window then): the group shows Off, unavailable, with why and the saved mode. The same port open on
// this Machine while its window shows a Linked machine: `linked.invoke` lets only Off out
// (src/main/ipc/linked.ts), and the group is unavailable with why (`autoApproval.blockedHere`). Why the group
// is unavailable stands in the menu as text too, shorter than the tooltip and with what to do (worfy-polish
// ticket 270): greyed rows alone do not say it. Both name the Machine of the Project when it is not
// this one (worfy-polish ticket 283, project-machine.ts).
//
// No `order` here: every .tsx of composer/ is an item of the bar (src/renderer/shell/registry.ts).

/** The caption of each position. */
export const AUTO_APPROVAL_LABELS: Readonly<Record<AutoApprovalMode, string>> = { off: 'Off', shadow: 'Shadow', on: 'On', all: 'All' }

/** The tooltip of Off: what an unattended Run does with a permission request in it. */
export const AUTO_APPROVAL_OFF = 'Auto-approval off: in an unattended Run every permission request is refused, as before.'
/** The tooltip of Shadow. */
export const AUTO_APPROVAL_SHADOW = 'Auto-approval shadow: requests are still refused; worfy only writes to the Journal what the Approval policy would have done.'
/** The tooltip of On. */
export const AUTO_APPROVAL_ON =
  'Auto-approval on: in an unattended Run worfy answers permission requests by the Approval policy — allows what stays inside the Project, denies with a hint or parks the rest. Hard deny always applies.'
/** The tooltip of All: the one position that acts in the Sessions with a person too. */
export const AUTO_APPROVAL_ALL =
  'Auto-approval all: worfy says yes to every permission request in every Session of this Project — yours, Autopilot and Schedules — and asks nothing. Questions and plans in your Sessions still wait for you.'

/** The tooltip of each position. */
export const AUTO_APPROVAL_TITLES: Readonly<Record<AutoApprovalMode, string>> = { off: AUTO_APPROVAL_OFF, shadow: AUTO_APPROVAL_SHADOW, on: AUTO_APPROVAL_ON, all: AUTO_APPROVAL_ALL }

/** The line beside each position in the menu: where it acts, then what it does with a permission request. */
export const AUTO_APPROVAL_DETAILS: Readonly<Record<AutoApprovalMode, string>> = {
  off: 'In runs: refuse every request',
  shadow: 'In runs: refuse, log what would pass',
  on: 'In runs: answer by the Approval policy',
  all: 'Every Session: allow every request',
}

/**
 * The tooltip while main keeps the mode Off: why, and what applies once the reason is gone. `machine` — the
 * name of the Linked machine the Project lives on; null — this Machine.
 */
export function blockedTitle(blocked: string, saved: AutoApprovalMode, machine: string | null): string {
  const why = `Auto-approval is off: ${blocked}, so any program on ${machine ?? 'this Machine'} could turn it on.`
  return saved === 'off' ? why : `${why} The saved mode, ${AUTO_APPROVAL_LABELS[saved]}, applies once worfy starts without it.`
}

/** The tooltip in a window on a Linked machine while this Machine's worfy runs with a debugging port open. */
export function blockedHereTitle(blocked: string): string {
  return `Auto-approval cannot be set from this Machine: ${blocked}, so any program on this Machine could set it through this window.`
}

/**
 * The line in the menu while main keeps the mode Off: what is in the way, what to do, and the saved mode.
 * `machine` — the name of the Linked machine the Project lives on, where worfy has to be restarted; null — this Machine.
 */
export function blockedReason(blocked: string, saved: AutoApprovalMode, machine: string | null): string {
  const what = machine === null ? `${blocked}. Restart worfy` : `On ${machine} ${blocked}. Restart worfy there`
  const why = `${what} without it to choose Shadow, On or All.`
  return saved === 'off' ? why : `${why} The saved mode, ${AUTO_APPROVAL_LABELS[saved]}, applies again then.`
}

/** The line in the menu of a window on a Linked machine while this Machine's worfy runs with a debugging port open. */
export function blockedHereReason(blocked: string): string {
  return `On this Machine ${blocked}. Restart worfy here without it to set Auto-approval.`
}

const TOAST_KEY = 'auto-approval'

/**
 * Why `mode` was not set, for the toast. The worfy of Linked machine `machine` from before All refuses the word itself, and
 * its answer is the check of the call's input, nothing to show a person: the toast says what to do (worfy-polish ticket 497).
 */
function notSet(mode: AutoApprovalMode, error: string, machine: string | null): string {
  if (mode === 'all' && machine !== null && error.startsWith('autoApproval.set: invalid input')) return `worfy on ${machine} does not know this mode yet. Update worfy there.`
  return readableReason(failureReason('autoApproval.set', error))
}

/** What the Modes menu shows of Auto-approval, and the one thing it does. */
export interface AutoApproval {
  /** The mode shown — the one being written while a write runs, Off under a debugging port; null while it is not known. */
  mode: AutoApprovalMode | null
  /** The mode saved for the Project; null while it is not known. */
  saved: AutoApprovalMode | null
  /** Why the positions cannot be chosen, as their tooltip; null when they can. */
  unavailable: string | null
  /** The same as text in the menu, with what to do about it; null exactly when `unavailable` is. */
  reason: string | null
  /** The mode is being read. */
  reading: boolean
  /** A write runs. */
  busy: boolean
  /** The window has read-only access to the Machine of the Project: the group shows the mode and changes nothing. */
  readOnly: boolean
  /** The name of the Linked machine the Project lives on; null — this Machine. */
  machine: string | null
  /** Writes `mode`; does nothing while unavailable or busy, or when it is the mode in force. */
  choose: (mode: AutoApprovalMode) => void
}

/** What the group knows of the mode of `projectId`: undefined while it is read. */
type Shown = { projectId: string; state: AutoApprovalState } | { projectId: string; error: string } | undefined

/** Auto-approval of Project `projectId`. `onThisMachine`: ModesPlace. */
export function useAutoApproval(projectId: string, onThisMachine = false): AutoApproval {
  // A window that shows a Linked machine asks that Machine: the channels are `project` (src/renderer/ipc.ts); for a
  // Project `onThisMachine` it asks this one.
  const { ipc, readOnly, machine } = useModesPlace(onThisMachine)
  const elsewhere = machine !== null
  const [shown, setShown] = useState<Shown>(undefined)
  /** Why this Machine lets no mode but Off out to a Linked machine; null — nothing, or a window on this Machine. */
  const [blockedHere, setBlockedHere] = useState<string | null>(null)
  /** The mode being written; null while no write runs. */
  const [writing, setWriting] = useState<AutoApprovalMode | null>(null)
  /** Counts the reads: a write that did not go through asks for one more. */
  const [generation, setGeneration] = useState(0)

  useEffect(() => {
    let active = true
    void ipc.invoke('autoApproval.read', { projectId }).then((result) => {
      if (!active) return
      setShown(result.ok ? { projectId, state: result.value } : { projectId, error: readableReason(failureReason('autoApproval.read', result.error)) })
    })
    return () => {
      active = false
    }
  }, [ipc, projectId, generation])

  // A window on this Machine learns its debugging port from the read; one on a Linked machine asks here.
  // Not known — nothing shown: `linked.invoke` refuses on its own.
  useEffect(() => {
    if (!elsewhere) return
    let active = true
    void invoke('autoApproval.blockedHere').then((result) => {
      if (active) setBlockedHere(result.ok ? result.value.blocked : null)
    })
    return () => {
      active = false
    }
  }, [elsewhere])

  // A change made in another window or on another Machine (or by this one: the same mode again).
  useEffect(
    () => {
      return ipc.subscribe('autoApproval.changed', (change) => {
        if (change.projectId === projectId) setShown({ projectId, state: change.state })
      })
    },
    [ipc, projectId],
  )

  const current = shown !== undefined && shown.projectId === projectId ? shown : undefined
  const state = current !== undefined && 'state' in current ? current.state : null
  const unavailable =
    readOnly ??
    (current === undefined
      ? 'Reading the Auto-approval mode…'
      : 'error' in current
        ? `Auto-approval is not available: ${reasonFrom(current.error, machine)}`
        : current.state.blocked !== null
          ? blockedTitle(current.state.blocked, current.state.saved, machine)
          : blockedHere !== null
            ? blockedHereTitle(blockedHere)
            : null)
  // The tooltip's text, but shorter and with what to do where a debugging port is in the way.
  const reason =
    readOnly !== null || state === null
      ? unavailable
      : state.blocked !== null
        ? blockedReason(state.blocked, state.saved, machine)
        : blockedHere !== null
          ? blockedHereReason(blockedHere)
          : null

  const write = async (mode: AutoApprovalMode): Promise<void> => {
    setWriting(mode)
    const result = await ipc.invoke('autoApproval.set', { projectId, mode })
    setWriting(null)
    if (result.ok) {
      setShown({ projectId, state: result.value })
      return
    }
    showToast({
      kind: 'error',
      key: TOAST_KEY,
      projectId,
      text: `Auto-approval was not set to ${AUTO_APPROVAL_LABELS[mode]}: ${notSet(mode, result.error, machine)}`,
      testId: 'auto-approval-toast',
    })
    // The write may have gone through on the Machine of the Project with its answer lost: no guess
    // until the mode is read again.
    setShown(undefined)
    setGeneration((count) => count + 1)
  }

  return {
    mode: writing ?? state?.mode ?? null,
    saved: state?.saved ?? null,
    unavailable,
    reason,
    reading: current === undefined,
    busy: writing !== null,
    readOnly: readOnly !== null,
    machine,
    choose: (mode) => {
      // readOnlyNow: the level may have gone read-only since the group was drawn.
      if (unavailable !== null || writing !== null || state === null || state.mode === mode || readOnlyNow() !== null) return
      void write(mode)
    },
  }
}
