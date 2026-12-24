// The Trash button at the bottom centre of the Canvas and its popover (ticket 30): what was deleted
// from this Project's Canvas in the last three days, newest first, each with Restore. The entries
// live in main (src/main/layout/trash.ts); this asks for them when it mounts and again whenever
// main reports a change of the Project's trash.
import { useCallback, useEffect, useState } from 'react'
import { Panel } from '@xyflow/react'
import type { TrashEntry } from '../../../shared/ipc/trash'
import { kindLabel } from '../../find/search-index'
import { invoke, subscribe } from '../../ipc'
import { writeAction } from '../../projects/read-only'
import { activeProject, useProjects, useReadOnly } from '../../projects/useProjects'
import { Popover } from '../../theme/kit/Popover'
import { trashReason } from '../history'
import './trash.css'

export const order = 30

/** What a row calls a deleted Node: its title, else its kind ("Session without a title"); never its id. */
const nameOf = (entry: TrashEntry): string => entry.title ?? `${kindLabel(entry.kind)} without a title`

function ago(time: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - time) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return `${Math.round(hours / 24)} d ago`
}

/** The Project's trash, kept current by `trash.changed`. */
function useTrash(projectId: string | undefined): { entries: readonly TrashEntry[]; reload: () => void } {
  const [state, setState] = useState<{ projectId: string; entries: readonly TrashEntry[] }>()
  const reload = useCallback(() => {
    if (projectId === undefined) return
    void invoke('trash.list', { projectId }).then((result) => {
      if (result.ok) setState({ projectId, entries: result.value.entries })
      else console.error('trash.list failed:', result.error)
    })
  }, [projectId])
  useEffect(() => {
    reload()
    if (projectId === undefined) return
    try {
      return subscribe('trash.changed', (change) => {
        if (change.projectId === projectId) reload()
      })
    } catch (error) {
      console.error('trash.changed: cannot subscribe', error)
      return undefined
    }
  }, [projectId, reload])
  return { entries: state !== undefined && state.projectId === projectId ? state.entries : [], reload }
}

export default function TrashPopover() {
  const projectId = activeProject(useProjects())?.id
  const { entries } = useTrash(projectId)
  const [open, setOpen] = useState(false)
  // On a read-only screen (worfy-link ticket 25) the trash can be looked through, not restored from.
  const readOnly = useReadOnly()
  /** The time the popover was opened at: the entries' ages are counted from it. */
  const [openedAt, setOpenedAt] = useState(0)
  const [error, setError] = useState<string>()
  // A press elsewhere, Esc, a blur of the window or a switch of the view closes it (theme/kit/Popover.tsx).
  const openChange = useCallback((next: boolean) => {
    if (next) {
      setError(undefined)
      setOpenedAt(Date.now())
    }
    setOpen(next)
  }, [])

  if (projectId === undefined) return null

  const restore = (entry: TrashEntry) => {
    setError(undefined)
    void invoke('trash.restore', { projectId, label: entry.label }).then((result) => {
      if (!result.ok) setError(trashReason(result.error, { entry }))
    })
  }

  return (
    <Panel position="bottom-center" className="w-trash nodrag nopan nowheel">
      <Popover
        open={open}
        onOpenChange={openChange}
        label="Trash"
        testId="trash-popover"
        className="w-trash w-trash__popover"
        side="top"
        sideOffset={8}
        trigger={
          <button type="button" className="w-trash__button" title="Deleted Nodes of the last 3 days">
            Trash{entries.length > 0 ? <span className="w-trash__count">{entries.length}</span> : null}
          </button>
        }
      >
        <div className="w-trash__heading">Trash</div>
        {entries.length === 0 ? <div className="w-trash__empty">Nothing deleted in the last 3 days</div> : null}
        <ul className="w-trash__list">
          {entries.map((entry) => (
            <li key={entry.label} className="w-trash__entry" data-testid="trash-entry" data-node-id={entry.nodeId}>
              <span className="w-trash__kind">{kindLabel(entry.kind)}</span>
              <span className="w-trash__title" title={nameOf(entry)}>
                {nameOf(entry)}
              </span>
              <span className="w-trash__time">{ago(entry.trashedAt, openedAt)}</span>
              <button type="button" className="w-trash__restore" {...writeAction(readOnly, () => restore(entry))}>
                Restore
              </button>
            </li>
          ))}
        </ul>
        {error !== undefined ? (
          <div className="w-trash__error" role="alert">
            {error}
          </div>
        ) : null}
      </Popover>
    </Panel>
  )
}
