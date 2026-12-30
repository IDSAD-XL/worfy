// Runs the Card API bridge (../card-bridge.ts, ticket 26) for the Cards of the active Project: it
// listens to the window's `message` events, finds the Card frames on the Canvas, and answers them
// through main (`cardApi.*`; for a Project of a Linked machine its data and `session.ask` go to that
// Machine, the dialog stays on this one) or, for the workflow, from what the window already reads
// (useWorkflow, useChecks). The workflow is read only after a Card first asks for it. Draws nothing.
// On a read-only screen (worfy-link ticket 25) a Card's writes — its data, `session.ask` — fail at
// once with the read-only hint and are not sent; reading goes on.
// It also has a copy of a Card whose data another copy wrote loaded again as the person comes to it (../card-copies.ts).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { cardOriginOf, failedSnapshot, workflowSnapshot, type WorkflowSnapshot } from '../../../shared/cards/bridge'
import type { IpcResult } from '../../../shared/ipc/channels'
import { invoke, subscribe } from '../../ipc'
import { activeProject, readOnlyNow, useProjects } from '../../projects/useProjects'
import { useWorkflow } from '../../workflow/useWorkflow'
import { useChecks, useProjectRepos } from '../badges/use-checks'
import { createCardBridge, setCurrentCardBridge, type CardBridge } from '../card-bridge'
import { watchCardCopies, type CardCopy } from '../card-copies'
import { reloadCardFrame } from '../nodes/card-frame'
import { screenId } from '../screen'

export const order = 90

/** How long `workflow.get` waits for the first read of the workflow. */
export const WORKFLOW_WAIT_MS = 15_000

/**
 * The Card frames in the window now: each iframe inside a Card Node (CardNode.tsx marks the Node
 * with data-card-id) and the one of the tab Pinned Card of the Project panel, marked the same way
 * (project-panel/PinnedCardTab.tsx, worfy-results ticket 09), with the origin of the address it
 * loads. A frame whose address names another Card than its holder is left out.
 */
function cardFrames(): CardCopy[] {
  const frames: CardCopy[] = []
  for (const element of document.querySelectorAll<HTMLIFrameElement>('[data-card-id] iframe')) {
    const address = cardOriginOf(element.src)
    const holder = element.closest<HTMLElement>('[data-card-id]')
    const target = element.contentWindow
    if (address === null || target === null || holder?.dataset.cardId !== address.cardId) continue
    frames.push({ cardId: address.cardId, origin: address.origin, window: target, element, holder })
  }
  return frames
}

function unwrap<T>(result: IpcResult<T>): T {
  if (!result.ok) throw new Error(result.error)
  return result.value
}

/**
 * `session.ask` (worfy-link ticket 10; ADR-0053): the Machine of the Project prepares the question
 * and sends the message, this window's own Machine shows the dialog. In a window on a Linked machine
 * `invoke` sends askPrepare and askFinish there by their mark and keeps confirm here. A question the
 * user did not send — "Cancel", or a dialog that failed — is finished with `send: false`, so it
 * stops waiting and the Card may ask again after a pause (ASK_PAUSE_MS, src/main/cards/ask.ts).
 */
async function askThroughDialog(projectId: string, cardId: string, text: string): Promise<{ sent: boolean }> {
  const { askId, cardTitle, recipientLabel, message } = unwrap(await invoke('cardApi.askPrepare', { projectId, cardId, text }))
  let send = false
  try {
    send = unwrap(await invoke('cardApi.confirm', { cardTitle, recipientLabel, message })).send
  } finally {
    if (!send) {
      const ended = await invoke('cardApi.askFinish', { projectId, askId, send: false })
      if (!ended.ok) console.warn(`cardApi.askFinish: ${ended.error}`)
    }
  }
  if (!send) return { sent: false }
  return { sent: unwrap(await invoke('cardApi.askFinish', { projectId, askId, send: true })).sent }
}

/** Throws the read-only hint on a read-only screen, so a Card's write fails before it is sent. */
function refuseOnReadOnly(): void {
  const readOnly = readOnlyNow()
  if (readOnly !== null) throw new Error(readOnly)
}

/** Reads the workflow and checks of a Project and reports each new snapshot. */
function WorkflowFeed({ root, onSnapshot }: { root: string; onSnapshot: (snapshot: WorkflowSnapshot) => void }) {
  const { model, error, unconfirmed } = useWorkflow(root)
  const checks = useChecks(root)
  const repos = useProjectRepos(root)
  const isOnlyRepo = repos !== undefined && repos.repos.length < 2
  const snapshot = useMemo(() => {
    // A Card may act on what it is told: it hears of the Tickets as they are read on this visit.
    if (unconfirmed) return null
    if (model) return workflowSnapshot(model, checks, isOnlyRepo)
    return error === undefined ? null : failedSnapshot(error)
  }, [model, checks, isOnlyRepo, error, unconfirmed])
  const last = useRef<string | null>(null)
  useEffect(() => {
    if (snapshot === null) return
    // The checks are asked again every few seconds; a Card hears only of a real change.
    const text = JSON.stringify(snapshot)
    if (text === last.current) return
    last.current = text
    onSnapshot(snapshot)
  }, [snapshot, onSnapshot])
  return null
}

type Waiter = (snapshot: WorkflowSnapshot) => void

export default function CardBridgeOverlay() {
  const project = activeProject(useProjects())
  const projectId = project?.id
  const root = project?.path
  /** The root whose workflow a Card asked for. */
  const [wantedRoot, setWantedRoot] = useState<string | null>(null)
  const snapshot = useRef<{ root: string; value: WorkflowSnapshot } | null>(null)
  const waiters = useRef(new Set<Waiter>())
  const bridge = useRef<CardBridge | null>(null)

  useEffect(() => {
    if (projectId === undefined || root === undefined) return
    const pending = waiters.current
    const current = createCardBridge({
      frames: cardFrames,
      onMaybeStale: () => copies.look(),
      backend: {
        dataGet: async (cardId) => unwrap(await invoke('cardApi.dataGet', { projectId, cardId })).value,
        dataSet: async (cardId, value) => {
          refuseOnReadOnly()
          const { changed } = unwrap(await invoke('cardApi.dataSet', { projectId, cardId, value, screen: screenId() }))
          return { changed: changed !== false }
        },
        ask: async (cardId, text) => {
          refuseOnReadOnly()
          return askThroughDialog(projectId, cardId, text)
        },
        workflow: () => {
          if (snapshot.current?.root === root) return Promise.resolve(snapshot.current.value)
          setWantedRoot(root)
          return new Promise<WorkflowSnapshot>((resolve, reject) => {
            const timer = setTimeout(() => {
              pending.delete(waiter)
              reject(new Error('The workflow of this Project could not be read in time'))
            }, WORKFLOW_WAIT_MS)
            const waiter: Waiter = (value) => {
              clearTimeout(timer)
              resolve(value)
            }
            pending.add(waiter)
          })
        },
      },
    })
    const copies = watchCardCopies({
      copies: cardFrames,
      staleness: (copy) => current.staleness(copy),
      reload: (copy) => {
        current.retire(copy.window)
        reloadCardFrame(copy.element)
      },
    })
    const unsubscribe = subscribe('cardApi.dataChanged', ({ projectId: changedIn, cardId, screen }) => {
      if (changedIn === projectId && screen !== screenId()) current.dataWrittenElsewhere(cardId)
    })
    bridge.current = current
    setCurrentCardBridge(current)
    const onMessage = (event: MessageEvent) => void current.receive(event)
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
      unsubscribe()
      copies.stop()
      current.dispose()
      setCurrentCardBridge(null)
      bridge.current = null
    }
  }, [projectId, root])

  const onSnapshot = useCallback(
    (value: WorkflowSnapshot) => {
      if (root === undefined) return
      snapshot.current = { root, value }
      for (const waiter of [...waiters.current]) waiter(value)
      waiters.current.clear()
      bridge.current?.publishWorkflow(value)
    },
    [root],
  )

  return root !== undefined && wantedRoot === root ? <WorkflowFeed key={root} root={root} onSnapshot={onSnapshot} /> : null
}
