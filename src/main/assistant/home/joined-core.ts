// The items of both Machines of a pair as one attention core (worfy-assistant-home ticket 02; ADR-0129): the own core and
// the snapshot of the other Machine's items (partner-items.ts) under the form the section works with. Without a pair, and
// on the Machine where the Assistant does not work, it is the own core alone.
//
// Who takes it: the section, the decision to wake, a Session of the Assistant and the duties. The closed list of actions
// stays with the own core: an action on an item of the other Machine is done there.
import type { AttentionState } from '../../../shared/assistant/attention'
import { MARK_STATES } from '../../../shared/ipc/assistant-home'
import { ITEM_GONE, type WindowCore } from '../window/view'
import { isForeign } from './ids'
import type { PartnerItems } from './partner-items'

/** A Project of the list both Machines make: `machine`, the name of the other Machine, only for one of its Projects. */
export interface JoinedProject {
  id: string
  name: string
  /** Null for a Project of the other Machine: its folder is there. */
  path: string | null
  localOnly?: true
  machine?: string
  /** Of the other Machine: it gives this one Full access, so a prepared Session can start there. */
  starts?: boolean
}

type MarkState = (typeof MARK_STATES)[number]
const isMarkState = (state: AttentionState): state is MarkState => (MARK_STATES as readonly AttentionState[]).includes(state)

export function joinedCore(own: Omit<WindowCore, 'away'>, partner: PartnerItems): Required<WindowCore> {
  return {
    items: (scope) => (scope !== null && isForeign(scope) ? partner.items(scope) : own.items(scope)),
    mark: (scope, id, state) => {
      if (scope === null || !isForeign(scope)) return own.mark(scope, id, state)
      const item = partner.items(scope).find((each) => each.id === id)
      if (item === undefined || !isMarkState(state)) return Promise.reject(new Error(ITEM_GONE))
      return partner.mark(id, item.state, state)
    },
    subscribe: (listener) => {
      const stops = [own.subscribe(listener), partner.subscribe(listener)]
      return () => {
        for (const stop of stops) stop()
      }
    },
    away: (id) => partner.away(id),
  }
}

/** The own Projects, then those of the other Machine. */
export function joinedProjects(own: readonly { id: string; name: string; path: string; localOnly?: true }[], partner: PartnerItems, starts = false): JoinedProject[] {
  return [
    ...own.map(({ id, name, path, localOnly }) => ({ id, name, path, ...(localOnly === true ? { localOnly } : {}) })),
    ...partner.projects().map((project) => ({ ...project, path: null, ...(starts ? { starts } : {}) })),
  ]
}
