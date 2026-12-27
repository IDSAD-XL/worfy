// The group Open epics of the Jira view (worfy-jira ticket 17), under In work: the open epics of the site, the person's
// own first. It is read when the view opens and by «Refresh», and goes on by «Show more», never by a timer. Main reads it
// (src/main/jira/open-epics.ts); the list lives here, in memory, and what fails here stops nothing else in the view.
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { openRows, siteOf, withOpened, withPart, type OpenEpic, type OpenEpics as Part, type OpenEpicsNext } from '../../shared/jira/open-epics'
import type { JiraState } from '../../shared/jira/state'
import type { JiraEpic, JiraRow } from '../../shared/jira/types'
import { invoke, readableReason } from '../ipc'
import { Button } from '../theme/Button'
import { JiraStateLine } from './JiraState'

/** The most parts one press reads while they bring no new row: the epics of the person come once more among all, and some are In work. */
const MOST_PARTS = 5

interface List extends Pick<Part, 'state' | 'next'> {
  rows: readonly OpenEpic[]
  /** Whether the last read was to go on with the list: a failure is then told under it. */
  more: boolean
}
const EMPTY: List = { state: { kind: 'ready' }, next: null, rows: [], more: false }

export interface OpenEpicsProps {
  projectId: string
  shown: boolean
  /** Another number: the person was in the settings, and the list is read again. */
  round: number
  inWork: readonly JiraRow[]
  /** The epic on the right. */
  opened: JiraEpic | null
  /** A row as the group In work draws it. */
  row: (issue: JiraRow, open: () => void) => ReactNode
  onOpen: (epic: OpenEpic) => void
  onSettings: () => void
  /** A read ended with `state`: what the rest of the view says of Jira may be over, or have just begun. */
  onEnded: (state: JiraState) => void
}

export function OpenEpics({ projectId, shown, round, inWork, opened, row, onOpen, onSettings, onEnded }: OpenEpicsProps) {
  const [list, setList] = useState<List>()
  const [reading, setReading] = useState<'list' | 'more' | null>(null)
  // The number of the last read: an answer to an earlier one, or to a view that is gone, changes nothing.
  const last = useRef(0)
  const root = useRef<HTMLElement>(null)
  const refresh = useRef<HTMLButtonElement>(null)
  /** Set with an answer when the focus was in the group: the first row that is new. */
  const focusAt = useRef<number | null>(null)
  const titleId = useId()

  const [seen, setSeen] = useState(opened)
  if (seen !== opened) {
    setSeen(opened)
    if (opened !== null) setList((before) => before && { ...before, rows: withOpened(before.rows, opened) })
  }

  // The first Start work chooses the site, and Jira answered it. The list is read once more when it failed before, for
  // several sites or anything else, and when it is not known to be of that site: rows of another one go at once. A row In
  // work has no address: the epic on the right may be that one, or a row of the list.
  const started = inWork.length > 0
  const [wasStarted, setWasStarted] = useState(started)
  const [chosen, setChosen] = useState(0)
  if (wasStarted !== started) {
    setWasStarted(started)
    if (started && list !== undefined) {
      const { state, next, rows } = list
      const begun = [...(opened === null ? [] : [opened]), ...rows].find(({ id, key }) => inWork.some((each) => each.id === id && each.key === key))
      const elsewhere = begun !== undefined && rows.some((row) => siteOf(row) !== siteOf(begun))
      if (elsewhere) setList(undefined)
      if (elsewhere || begun === undefined || (state.kind === 'failed' ? next === null : rows.length === 0)) setChosen((before) => before + 1)
    }
  }

  const read = async (from: OpenEpicsNext | null): Promise<void> => {
    last.current += 1
    const mine = last.current
    const more = from !== null
    setReading(more ? 'more' : 'list')
    const known = new Set([...inWork, ...(more && list !== undefined ? list.rows : [])].map(({ id }) => id))
    const at = more && list !== undefined ? openRows(list.rows, inWork).length : 0
    for (let parts = 1, after = from; ; parts++) {
      const answer = await invoke('jira.openEpics', { projectId, after })
      if (last.current !== mine) return
      const part: Part = answer.ok ? answer.value : { state: { kind: 'failed', message: readableReason(answer.error) }, first: false, rows: [], next: after }
      focusAt.current = root.current?.contains(document.activeElement) === true ? at : null
      setList((before = EMPTY) => ({ state: part.state, next: part.next, rows: withPart(before.rows, part), more }))
      if (part.state.kind === 'ready' && part.next !== null && parts < MOST_PARTS && part.rows.every(({ id }) => known.has(id))) {
        after = part.next
        continue
      }
      setReading(null)
      onEnded(part.state)
      return
    }
  }
  useEffect(
    () => () => {
      last.current += 1
    },
    [],
  )
  // The button that was pressed may be gone with the answer («Show more» at the end, «Try again»): the focus goes on in the group.
  // It is about this answer alone: a row that goes later leaves the focus to what the person opened.
  useLayoutEffect(() => {
    const at = focusAt.current
    focusAt.current = null
    if (at === null || document.activeElement !== document.body) return
    const fresh = root.current?.querySelectorAll<HTMLButtonElement>('.w-jira-row')[at]
    ;(fresh ?? refresh.current)?.focus()
  }, [list, reading])

  const roundRead = useRef(round)
  const opens = useEffectEvent(() => {
    // Hidden and shown again while the list is read: that read is enough.
    if (reading !== null && roundRead.current === round) return
    roundRead.current = round
    void read(null)
  })
  useEffect(() => {
    if (shown) opens()
  }, [shown, round, chosen])

  const { state, next, rows, more } = list ?? EMPTY
  const visible = openRows(rows, inWork)
  const trouble = <JiraStateLine state={state} onRetry={() => void read(next)} onSettings={onSettings} />
  return (
    <section ref={root} className="w-jira-open" aria-labelledby={titleId} aria-busy={reading !== null}>
      <div className="w-jira-open__head">
        <h2 id={titleId} className="w-jira__label">
          Open epics
        </h2>
        {reading === 'list' ? (
          <span className="w-jira-muted" role="status">
            Reading…
          </span>
        ) : null}
        <Button ref={refresh} variant="link" aria-disabled={reading !== null} onClick={() => void read(null)}>
          Refresh
        </Button>
      </div>
      {more ? null : trouble}
      {list !== undefined && reading === null && state.kind === 'ready' && next === null && visible.length === 0 ? (
        <p className="w-jira-empty">{rows.length === 0 ? 'Jira shows this sign-in no open epic. Any issue opens by its key.' : 'Every open epic is In work already.'}</p>
      ) : null}
      <ul className="w-jira__rows">{visible.map((epic) => row(epic, () => onOpen(epic)))}</ul>
      {more ? trouble : null}
      {next !== null && state.kind === 'ready' ? (
        <Button className="w-jira-open__more" aria-disabled={reading !== null} onClick={() => void read(next)}>
          {reading === 'more' ? 'Reading…' : 'Show more'}
        </Button>
      ) : null}
    </section>
  )
}
