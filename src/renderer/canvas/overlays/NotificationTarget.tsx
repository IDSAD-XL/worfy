import { useEffect, useRef } from 'react'
import { sameProjectRoot } from '../../../shared/paths'
import { openAcceptance } from '../../acceptance/open'
import { useAcceptanceKnown } from '../../acceptance/useAcceptance'
import { invoke, readableReason, subscribe, windowMachine } from '../../ipc'
import { mayLeaveMachine } from '../../projects/leave-question'
import { activeProject, addressFor, navigation, openProject, projectsNow, useProjects } from '../../projects/useProjects'
import { openPipelineOf } from '../../pipeline/open'
import { openPrInboxOf } from '../../pr-inbox/open'
import { openSession } from '../../session/navigation'
import { ensureProject, useSessionNodeViews } from '../../session/node-sessions'
import { openSessionInProject } from '../../session/open-in-project'
import {
  carryNote,
  dropNote,
  holdNote,
  noteMachine,
  notificationTarget,
  pipelineProjectOf,
  projectToLoad,
  takeCarriedNote,
  usePendingNote,
  type PendingNote,
} from '../../session/notification-target'
import { showToast } from '../../toast/toasts'
import { useOrchestratorViews } from '../nodes/orchestrator-view'

// Opens the Session a click on a macOS notification is about (ticket 21, src/main/notify.ts);
// main has already raised the window and keeps the note. This overlay takes it with
// `notify.pending` when it mounts and again on each `notify.open` signal, so a signal sent before it
// mounted loses nothing. The note then waits until this window knows the Session's Node
// (session/notification-target.ts). Draws nothing. A note of a Ticket that waits for the owner
// (worfy-pipeline ticket 06) opens the Acceptance view on that Ticket when the window's Acceptance queue holds it
// (worfy-acceptance ticket 06), else the Pipeline board of its Project, instead of a Session; the window waits for the
// queue's first answer before it chooses. One of a Linked machine's Ticket (worfy-pipeline ticket 10) opens either among
// that Machine's Projects, read only: the window on that Machine reads that Machine's queue. A note of
// a PR of the PR inbox (worfy-pr-inbox ticket 07) opens the Pull requests view of its Project on that PR.
// A Session of this Machine is looked for in each of its Projects, and one in another Project than the
// active one selects that Project before it opens (worfy-polish ticket 127).
//
// A note of a Linked machine's Session (worfy-link ticket 13) opens it among the Projects of that
// Machine, the way the sidebar opens a Linked machine's Project (worfy-link ticket 09): a window on
// another Machine loads again on the Project of the note's Machine its Session is in, and takes the
// note it carried across the load; on the note's Machine the Session is looked for in every Project
// of it, and its Project becomes the one the window shows. A note of this Machine in a window on a
// Linked machine brings the window back to this Machine the same way.
//
// A note that opens nothing says so in a toast (worfy-polish ticket 485): its Session was not found within the note's
// wait (closed, deleted), its Project is no longer in the list, or the list never came.
export const order = 1000

/** The one toast of a note that opened nothing: the next such note replaces it. */
const NOTE_TOAST = 'notification-target'
const PROJECT_GONE = 'The Project of this notification is no longer in worfy.'
const SESSION_NOT_FOUND = 'The Session of this notification was not found. It may be closed or deleted.'

const sayGone = (text: string): void => void showToast({ kind: 'info', key: NOTE_TOAST, text })
const sayNotOpened = (reason: string): void => void showToast({ kind: 'error', key: NOTE_TOAST, text: `The notification could not be opened: ${reason}` })
const NO_PROJECTS = 'the list of Projects did not load.'

export default function NotificationTarget() {
  const projects = useProjects()
  const project = activeProject(projects)
  const pending = usePendingNote((store) => store.pending)
  // Whether the Acceptance queue has answered once: a Ticket's note chooses between the view and the Pipeline then.
  const acceptanceKnown = useAcceptanceKnown()
  // Read only so the lookup below runs again when views arrive.
  const sessionViews = useSessionNodeViews()
  const orchestratorViews = useOrchestratorViews()
  // The latest note this window took: a lookup on another Machine that ends after a newer click goes nowhere.
  const latest = useRef<PendingNote | null>(null)

  useEffect(() => {
    const carried = takeCarriedNote()
    if (carried !== null) holdNote(carried.note)
    const take = () =>
      void invoke('notify.pending').then((result) => {
        if (!result.ok) console.error('notify.pending failed:', result.error)
        else if (result.value.note !== null) holdNote(result.value.note)
      })
    // Subscribed before the first take, in the same task: no signal falls between the two.
    const stop = subscribe('notify.open', take)
    take()
    return stop
  }, [])

  useEffect(() => {
    if (pending === null) return
    latest.current = pending
    const machine = windowMachine()
    const note = pending.note
    const wanted = noteMachine(note)
    if (wanted !== machine) {
      dropNote(pending)
      void projectToLoad(note, wanted).then(async (projectId) => {
        // A newer click came meanwhile: it decides where the window goes.
        if (latest.current !== pending) return
        // Back on this Machine the window shows its active Project, so no page closes; the Session's own Project is opened after.
        // The Project on screen now: another may have come there while that Machine answered.
        const free = wanted === null ? null : mayLeaveMachine(projectsNow()?.activeId ?? null)
        if (free !== null && !(await free)) return
        if (latest.current !== pending) return
        // The note waits across the load of this window on its Machine.
        carryNote(pending)
        navigation.load(addressFor(wanted, projectId))
      })
      return
    }
    /** Lets the note go once its wait is over and calls `then`; the answer ends the wait. */
    const afterWait = (then: () => void): (() => void) => {
      const timer = setTimeout(() => {
        dropNote(pending)
        then()
      }, Math.max(0, pending.until - Date.now()))
      return () => clearTimeout(timer)
    }
    // A PR of the PR inbox (worfy-pr-inbox ticket 07): the Pull requests view of its Project on that PR, once this
    // window knows its Projects.
    if ('view' in note && note.view === 'pull-requests') {
      if (projects !== undefined) {
        dropNote(pending)
        if (!projects.projects.some((each) => each.id === note.projectId)) {
          sayGone(PROJECT_GONE)
          return
        }
        void openPrInboxOf(note.projectId, projects.activeId ?? undefined, { repo: note.repo, number: note.number, ...(note.search === true ? { search: true as const } : {}) }).then((problem) => {
          if (problem !== undefined) sayNotOpened(readableReason(problem))
        })
        return
      }
      return afterWait(() => sayNotOpened(NO_PROJECTS))
    }
    // A Ticket that waits for the owner (worfy-pipeline ticket 06): the Acceptance view on it when the queue holds it
    // (worfy-acceptance ticket 06), else the Pipeline board of its Project, once this window knows its Projects and
    // the queue. The view is over every Project, so it selects none. A queue that has not answered when the note's
    // wait ends (a Linked machine's, or one main is still building at the start) gives the Pipeline board, as before
    // ticket 06; without the Projects the note goes.
    if ('view' in note) {
      const open = (queueKnown: boolean): void => {
        if (projects === undefined) return
        dropNote(pending)
        const target = pipelineProjectOf(note, projects.projects)
        if (target === undefined) sayGone(PROJECT_GONE)
        else if (!queueKnown || !openAcceptance({ projectId: target.id, epic: note.epic, num: note.num }))
          void openPipelineOf(target.id, projects.activeId ?? undefined).then((problem) => {
            if (problem !== undefined) sayNotOpened(readableReason(problem))
          })
      }
      if (projects !== undefined && acceptanceKnown) {
        open(true)
        return
      }
      return afterWait(() => (projects === undefined ? sayNotOpened(NO_PROJECTS) : open(false)))
    }
    // A Session from the registry is looked for in the Project of its root, whichever is active.
    const root = note.projectRoot
    const where = root === null ? project : (projects?.projects.find((each) => sameProjectRoot(each.path, root)) ?? project)
    const target = notificationTarget(note, where, machine)
    if (target !== null) {
      dropNote(pending)
      // A Session of another Project of this Machine: that Project first (worfy-polish ticket 127).
      if (machine === null) {
        openSessionInProject(target)
        return
      }
      if (target.projectId !== projects?.activeId) {
        void openProject(machine, target.projectId).then((problem) => {
          if (typeof problem === 'string') console.error('a notification could not open its Project:', problem)
        })
      }
      openSession(target)
      return
    }
    // The Session Nodes of the Projects may not have asked for their views yet; the Session may be
    // in any Project of the window's Machine.
    for (const each of projects?.projects ?? []) ensureProject(each.id)
    return afterWait(() => {
      if (projects === undefined) sayNotOpened(NO_PROJECTS)
      else sayGone(root !== null && !projects.projects.some((each) => sameProjectRoot(each.path, root)) ? PROJECT_GONE : SESSION_NOT_FOUND)
    })
  }, [pending, projects, project, sessionViews, orchestratorViews, acceptanceKnown])
  return null
}
