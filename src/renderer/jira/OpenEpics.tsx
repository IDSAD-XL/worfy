// The group Open epics of the Jira view (worfy-jira tickets 17 and 21), under In work. It shows one of three lists: Mine,
// All, or what a search by words found, which stands in their place until the person clears it. Each list is read when it
// is first turned to, once more when the view opens again, and by «Refresh»; it goes on by «Show more», never by a timer.
// Main reads it (src/main/jira/open-epics.ts); the lists live here, in memory, and what fails here stops nothing else in
// the view.
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { openRows, siteOf, withOpened, withPart, type OpenEpic, type OpenEpics as Part, type OpenEpicsList, type OpenEpicsNext } from '../../shared/jira/open-epics'
import type { JiraPlaceNow, JiraState } from '../../shared/jira/state'
import type { JiraEpic, JiraRow } from '../../shared/jira/types'
import { invoke, readableReason } from '../ipc'
import { Button } from '../theme/Button'
import { SkeletonRows } from '../theme/kit/Skeleton'
import { SpinnerWords } from '../theme/kit/Spinner'
import { SegmentedControl, type SegmentOption } from '../theme/primitives'
import { JiraStateLine } from './JiraState'

/** The most parts one press reads while they bring no new row: every epic of a part may be In work, or on the page before. */
const MOST_PARTS = 5

type Kind = OpenEpicsList['kind']
/** Which epics the group shows while there is no search. */
export type Whose = Exclude<Kind, 'found'>
const WHOSE: readonly SegmentOption<Whose>[] = [
  { value: 'mine', label: 'Mine', title: 'Epics assigned to you, and epics with issues assigned to you' },
  { value: 'all', label: 'All', title: 'Every open epic of the site' },
]

/** A search by words; each one the person starts is another object, one for the same words too. */
export interface Search {
  words: string
  /** The Jira the words were typed for: main asks no other one. */
  place?: JiraPlaceNow | undefined
}

interface List extends Pick<Part, 'state' | 'next' | 'looked'> {
  rows: readonly OpenEpic[]
  /** Whether the last read was to go on with the list: a failure is then told under it. */
  more: boolean
  /** The list may be of another site than the Project now: it is read again. */
  anew?: boolean
}
type Lists = Readonly<Partial<Record<Kind, List>>>
const EMPTY: List = { state: { kind: 'ready' }, next: null, rows: [], more: false }

/** `lists` with each one as `change` makes it; undefined takes it away. */
function withEach(lists: Lists, change: (list: List) => List | undefined): Lists {
  const next: Partial<Record<Kind, List>> = {}
  for (const kind of ['mine', 'all', 'found'] as const) {
    const list = lists[kind]
    const changed = list && change(list)
    if (changed !== undefined) next[kind] = changed
  }
  return next
}

/** Why a list that was read to its end shows no epic; `any` — it has some, all of them In work. */
function nothingText(list: OpenEpicsList, any: boolean): string {
  switch (list.kind) {
    case 'mine':
      return any ? 'Every open epic with work assigned to you is In work already.' : 'No open epic has work assigned to you.'
    case 'all':
      return any ? 'Every open epic is In work already.' : 'Jira shows this sign-in no open epic. Any issue opens by its key.'
    case 'found':
      return any ? `Every open epic with “${list.words}” in its title is In work already.` : `Jira found no open epic by “${list.words}”. Try whole words: it does not look for small ones, such as “the” and “of”, alone.`
  }
}

export interface OpenEpicsProps {
  projectId: string
  shown: boolean
  /** Another number: the person was in the settings, and the lists are read again. */
  round: number
  whose: Whose
  onWhose: (whose: Whose) => void
  /** Null — no search: the list of `whose` is there. */
  search: Search | null
  onClear: () => void
  inWork: readonly JiraRow[]
  /** The epic on the right. */
  opened: JiraEpic | null
  /** A row as the group In work draws it. */
  row: (issue: OpenEpic, open: () => void) => ReactNode
  onOpen: (epic: OpenEpic) => void
  onSettings: () => void
  /** A read ended with `state`: what the rest of the view says of Jira may be over, or have just begun. */
  onEnded: (state: JiraState) => void
}

export function OpenEpics({ projectId, shown, round, whose, onWhose, search, onClear, inWork, opened, row, onOpen, onSettings, onEnded }: OpenEpicsProps) {
  const kind: Kind = search === null ? whose : 'found'
  const [lists, setLists] = useState<Lists>({})
  const [readings, setReadings] = useState<Readonly<Partial<Record<Kind, 'list' | 'more'>>>>({})
  // The number of the last read of each list: an answer to an earlier one, or to a view that is gone, changes nothing.
  const last = useRef<Record<Kind, number>>({ mine: 0, all: 0, found: 0 })
  const root = useRef<HTMLElement>(null)
  const refresh = useRef<HTMLButtonElement>(null)
  /** Set with an answer when the focus was in the group: the first row that is new. */
  const focusAt = useRef<number | null>(null)
  const titleId = useId()
  const list = lists[kind]
  const reading = readings[kind]

  const [seen, setSeen] = useState(opened)
  if (seen !== opened) {
    setSeen(opened)
    if (opened !== null) setLists((before) => withEach(before, (each) => ({ ...each, rows: withOpened(each.rows, opened) })))
  }

  // Nothing of one search is shown under the words of another.
  const words = search?.words
  const [searched, setSearched] = useState(words)
  if (searched !== words) {
    setSearched(words)
    setLists((before) => ({ ...before, found: undefined }))
    setReadings((before) => ({ ...before, found: undefined }))
  }

  // The first Start work chooses the site, and Jira answered it. A list is read once more when it failed before, for
  // several sites or anything else, and when it is not known to be of that site: rows of another one go at once. A row In
  // work has no address: the epic on the right may be that one, or a row of a list.
  const started = inWork.length > 0
  const [wasStarted, setWasStarted] = useState(started)
  if (wasStarted !== started) {
    setWasStarted(started)
    if (started) {
      const known = [...(opened === null ? [] : [opened]), ...Object.values(lists).flatMap((each) => each?.rows ?? [])]
      const begun = known.find(({ id, key }) => inWork.some((each) => each.id === id && each.key === key))
      setLists(
        withEach(lists, (each) => {
          const { state, next, rows } = each
          if (begun !== undefined && rows.some((row) => siteOf(row) !== siteOf(begun))) return undefined
          return begun === undefined || (state.kind === 'failed' ? next === null : rows.length === 0) ? { ...each, anew: true } : each
        }),
      )
    }
  }

  const read = async (from: OpenEpicsNext | null): Promise<void> => {
    const asked: OpenEpicsList = search === null ? { kind: whose } : { kind: 'found', words: search.words, ...(search.place === undefined ? {} : { place: search.place }) }
    last.current[kind] += 1
    const mine = last.current[kind]
    const more = from !== null
    setReadings((before) => ({ ...before, [kind]: more ? 'more' : 'list' }))
    const known = new Set([...inWork, ...(more && list !== undefined ? list.rows : [])].map(({ id }) => id))
    const at = more && list !== undefined ? openRows(list.rows, inWork).length : 0
    for (let parts = 1, after = from; ; parts++) {
      const answer = await invoke('jira.openEpics', { projectId, list: asked, after })
      if (last.current[kind] !== mine) return
      const part: Part = answer.ok ? answer.value : { state: { kind: 'failed', message: readableReason(answer.error) }, first: false, rows: [], next: after }
      focusAt.current = root.current?.contains(document.activeElement) === true ? at : null
      setLists((all) => {
        const before = all[kind] ?? EMPTY
        const looked = part.looked ?? (part.first ? undefined : before.looked)
        return { ...all, [kind]: { state: part.state, next: part.next, rows: withPart(before.rows, part), more, ...(looked === undefined ? {} : { looked }) } }
      })
      if (part.state.kind === 'ready' && part.next !== null && parts < MOST_PARTS && part.rows.every(({ id }) => known.has(id))) {
        after = part.next
        continue
      }
      setReadings((before) => ({ ...before, [kind]: undefined }))
      onEnded(part.state)
      return
    }
  }
  useEffect(
    () => () => {
      for (const each of ['mine', 'all', 'found'] as const) last.current[each] += 1
    },
    [],
  )
  // A search that was cleared, or replaced by another, is read no further.
  useEffect(
    () => () => {
      last.current.found += 1
    },
    [words],
  )
  // The button that was pressed may be gone with the answer («Show more» at the end, «Try again»): the focus goes on in the group.
  // It is about this answer alone: a row that goes later leaves the focus to what the person opened.
  useLayoutEffect(() => {
    const at = focusAt.current
    focusAt.current = null
    if (at === null || document.activeElement !== document.body) return
    const fresh = root.current?.querySelectorAll<HTMLButtonElement>('.w-jira-row')[at]
    ;(fresh ?? refresh.current)?.focus()
  }, [lists, readings])

  /** How many times the view was opened; and when each list was last read from its top. */
  const openings = useRef(0)
  useEffect(() => {
    if (shown) openings.current += 1
  }, [shown])
  const readAt = useRef<Partial<Record<Kind, { round: number; opening: number; search: Search | null }>>>({})
  const opens = useEffectEvent(() => {
    const before = readAt.current[kind]
    readAt.current[kind] = { round, opening: openings.current, search }
    if (before !== undefined && before.round === round) {
      // Hidden and shown again, or the same words searched for again, while the list is read: that read is enough.
      if (reading !== undefined) return
      if (before.opening === openings.current && before.search === search && list !== undefined && list.anew !== true) return
    }
    void read(null)
  })
  const wanting = list === undefined || list.anew === true
  useEffect(() => {
    if (shown) opens()
  }, [shown, round, whose, search, wanting])

  const { state, next, rows, more, looked } = list ?? EMPTY
  const visible = openRows(rows, inWork)
  const trouble = <JiraStateLine state={state} onRetry={() => void read(next)} onSettings={onSettings} />
  const nothing = list !== undefined && reading === undefined && state.kind === 'ready' && next === null && visible.length === 0
  return (
    <section ref={root} className="w-jira-open" aria-labelledby={titleId} aria-busy={reading !== undefined}>
      <div className="w-jira-open__head">
        <h2 id={titleId} className="w-jira__label">
          {search === null ? 'Open epics' : `Found: “${search.words}”`}
        </h2>
        {search === null ? <SegmentedControl label="Whose epics" options={WHOSE} value={whose} onChange={onWhose} /> : null}
        <div className="w-jira-open__links">
          {reading === 'list' && visible.length > 0 ? (
            <span className="w-jira-muted" role="status">
              <SpinnerWords>Reading…</SpinnerWords>
            </span>
          ) : null}
          <Button ref={refresh} variant="link" aria-disabled={reading !== undefined} onClick={() => void read(null)}>
            Refresh
          </Button>
          {search === null ? null : (
            <Button variant="link" onClick={onClear}>
              Clear
            </Button>
          )}
        </div>
      </div>
      {more ? null : trouble}
      {nothing ? (
        <div className="w-jira-empty">
          <p>{nothingText(search === null ? { kind: whose } : { kind: 'found', words: search.words }, rows.length > 0)}</p>
          {kind === 'mine' ? (
            <Button
              onClick={() => {
                // This button goes with the press: the focus is on the segment that is pressed now.
                root.current?.querySelector<HTMLElement>('.w-segmented__item:not([aria-pressed="true"])')?.focus()
                onWhose('all')
              }}
            >
              Show all
            </Button>
          ) : null}
        </div>
      ) : null}
      {reading === 'list' && visible.length === 0 ? <SkeletonRows what={search === null ? 'the open epics' : 'what was found'} testId="jira-epics-reading" count={4} lines={[82, 54]} list="w-jira__rows" row="w-jira-row" /> : null}
      <ul className="w-jira__rows">{visible.map((epic) => row(epic, () => onOpen(epic)))}</ul>
      {more ? trouble : null}
      {looked === undefined ? null : <p className="w-jira-muted">worfy looked at your {looked} newest open issues, and there are more. An epic that has only older ones is not here: look in All.</p>}
      {next !== null && state.kind === 'ready' ? (
        <Button className="w-jira-open__more" aria-disabled={reading !== undefined} onClick={() => void read(next)}>
          {reading === 'more' ? <SpinnerWords>Reading…</SpinnerWords> : 'Show more'}
        </Button>
      ) : null}
    </section>
  )
}
