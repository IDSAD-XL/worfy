// The Layout a Linked machine gets (worfy-polish ticket 424). The Node of a Session started outside worfy keeps the
// Session's name in `data.name` (src/renderer/claude-home/session-nodes.ts), and Claude Code often makes the name of the
// first prompt. So the name goes to a Linked machine masked, as the title of the Session does in `claudeHome.sessions`
// and its name in the Trash: by the Session's table and the Project's detectors. Everything else of a Layout goes as it
// is: a Note's text and a Card's title the person put on the Canvas. The windows of this Machine and layout.json keep
// the name.
//
// `layout.changed` goes out for every move of a Node, so a name is masked once and kept until what it is masked with
// changes: the Project's settings or the Session's table.
//
// A Linked machine sends a Node back whole when it undoes its Remove (src/renderer/canvas/history.ts): with the name as
// it was shown there. The Layout has no such Node by then, so the real name is taken from what was sent.
import { createHash } from 'node:crypto'
import type { LayoutChangeEvent } from '../../shared/ipc/layout'
import { SESSION_NODE_KIND } from '../../shared/ipc/sessions'
import type { LayoutNode, LayoutOp, LayoutState } from '../../shared/layout/types'
import { PLACEHOLDER } from '../../shared/masking/placeholders'
import { VENDOR_IDS } from '../../shared/vendors/vendor'
import { linkedAnswer, masks, NOT_SHOWN, type MaskedSessions } from '../agent/client-events'

/** The lengths of a title the lists cut (oneLineTitle, src/main/claude-home/registry.ts): one less where the cut would split an emoji (cutMasked). */
const CUT_LENGTHS: readonly number[] = [199, 200]

/** A cut title may end inside a value, which no Masking finds in part: its last word goes. */
export const withoutCutWord = (name: string): string => (CUT_LENGTHS.includes(name.length) && name.endsWith('…') ? name.replace(/\S*$/u, '…') : name)

type NamedNode = Pick<LayoutNode, 'kind' | 'data'>

/** The name a Session Node keeps of its Session, and whose it is; null for any other Node. */
function nameIn({ kind, data }: NamedNode): { id: string | null; name: string } | null {
  if (kind !== SESSION_NODE_KIND || typeof data.name !== 'string') return null
  return { id: typeof data.sessionId === 'string' ? data.sessionId : null, name: data.name }
}

const keyOf = (...parts: readonly (string | null)[]): string => JSON.stringify(parts)

/** A name as a Linked machine gets it, and a hash of what it was masked with; null: mask it again. */
interface Shown {
  text: string
  basis: string | null
}

/** Gives the Layouts and their changes as a Linked machine gets them; `rootOf` answers a Project's folder. */
export class LinkedLayouts {
  /** The names of each Project's Layout as last sent, by the Session and the name. */
  private readonly shown = new Map<string, ReadonlyMap<string, Shown>>()
  /** The real name behind each one sent, by the Project, the Session and the name as it was sent. */
  private readonly sent = new Map<string, string>()

  constructor(
    private readonly sessions: () => MaskedSessions,
    private readonly rootOf: (projectId: string) => string,
  ) {}

  state<S extends LayoutState>(state: S): S {
    const masked = this.masking(state.projectId, state.layout.nodes)
    return masked === null ? state : { ...state, layout: { ...state.layout, nodes: state.layout.nodes.map(masked) } }
  }

  change(change: LayoutChangeEvent): LayoutChangeEvent {
    const { op, projectId, layout } = change
    const created = op.op === 'create' ? [op.node] : []
    const masked = this.masking(projectId, [...layout.nodes, ...created])
    if (masked === null) return change
    const nodes = layout.nodes.map(masked)
    return { ...change, layout: { ...layout, nodes }, op: this.maskedOp(op, nodes, masked) }
  }

  /** `op` with the name it writes masked: of the Node it creates, or in its patch of a Session Node, which `nodes` hold masked. */
  private maskedOp(op: LayoutOp, nodes: readonly LayoutNode[], masked: <N extends NamedNode>(node: N) => N): LayoutOp {
    if (op.op === 'create') return { ...op, node: masked(op.node) }
    if (op.op !== 'patchData' || !('name' in op.data)) return op
    const node = nodes.find(({ id }) => id === op.id)
    const named = node === undefined ? null : nameIn(node)
    return named === null ? op : { ...op, data: { ...op.data, name: named.name } }
  }

  /**
   * `op` of a Linked machine as main applies it: the Node it creates gets the real name in place of the one it was sent.
   * A placeholder main did not send stands for a value nobody here knows, so such a name is left out: the Node then
   * shows the name the Session's history has.
   */
  fromLinked(projectId: string, op: LayoutOp): LayoutOp {
    const named = op.op === 'create' ? nameIn(op.node) : null
    if (op.op !== 'create' || named === null) return op
    const name = this.sent.get(keyOf(projectId, named.id, named.name))
    if (name !== undefined) return { ...op, node: { ...op.node, data: { ...op.node.data, name } } }
    if (named.name !== NOT_SHOWN && named.name.match(PLACEHOLDER) === null) return op
    const data = { ...op.node.data }
    delete data.name
    return { ...op, node: { ...op.node, data } }
  }

  /** What masks the names of `nodes`; null when there is nothing to mask. */
  private masking(projectId: string, nodes: readonly NamedNode[]): (<N extends NamedNode>(node: N) => N) | null {
    const named = nodes.flatMap((node) => nameIn(node) ?? [])
    if (named.length === 0) return null
    const sessions = this.sessions()
    if (!masks(sessions)) return null
    const cwd = this.rootOf(projectId)
    const basisOf = this.basis(sessions, cwd)
    const before = this.shown.get(projectId)
    const now = new Map<string, Shown>()
    linkedAnswer(sessions, (textsOf) => {
      for (const { id, name } of named) {
        const key = keyOf(id, name)
        if (now.has(key)) continue
        const basis = basisOf(id)
        const kept = before?.get(key)
        if (kept !== undefined && basis !== null && kept.basis === basis) {
          now.set(key, kept)
          continue
        }
        const text = textsOf({ id, cwd })((mask) => mask(withoutCutWord(name)))
        now.set(key, { text, basis: text === NOT_SHOWN ? null : basis })
        if (text !== name) this.sent.set(keyOf(projectId, id, text), name)
      }
    })
    this.shown.set(projectId, now)
    return (node) => {
      const own = nameIn(node)
      const text = own === null ? undefined : now.get(keyOf(own.id, own.name))?.text
      return own === null || text === undefined || text === own.name ? node : { ...node, data: { ...node.data, name: text } }
    }
  }

  /** Answers a hash of what the names of a Session are masked with now, the settings read once; null when it cannot be read. */
  private basis({ masking }: MaskedSessions & { masking: NonNullable<MaskedSessions['masking']> }, cwd: string): (id: string | null) => string | null {
    const read = (what: () => unknown): string | null => {
      try {
        return JSON.stringify(what())
      } catch {
        return null
      }
    }
    const settings = read(() => masking.settings(cwd))
    return (id) => {
      // The whole table: how a value is looked for (`rests`, `sought`) changes without a new value.
      const tables = read(() => (id === null ? [] : VENDOR_IDS.map((vendor) => masking.store.table({ vendor, id }).snapshot())))
      return settings === null || tables === null ? null : createHash('sha256').update(JSON.stringify([settings, tables])).digest('hex')
    }
  }
}
