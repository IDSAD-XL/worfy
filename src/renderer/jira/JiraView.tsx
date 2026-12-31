// The Jira view (worfy-jira ticket 01; `.scratch/worfy-jira/spec.md`): on the left the field «Key, link or words» and the
// groups In work and Open epics (OpenEpics.tsx), on the right the Jira epic: its status, its stories, Start work or Unlink. Main
// reads Jira and keeps the files (src/main/jira/); nothing here writes into Jira. The words for a status are the team's
// own. The part about Triage is TriagePart.tsx, «What the agents will get» ContextList.tsx, a long read with its Cancel
// Reading.tsx.
//
// In a window on a Linked machine the view is closed until worfy-jira ticket 14, and calls no channel: `jira.*` would go
// to this window's own Machine, not to the Project's (src/renderer/ipc.ts).
import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import type { IpcResult } from '../../shared/ipc/channels'
import type { JiraScreen } from '../../shared/ipc/jira'
import type { ProjectView } from '../../shared/ipc/projects'
import { searchWords, siteOf } from '../../shared/jira/open-epics'
import { samePlace } from '../../shared/jira/state'
import { isJiraClosed, parseJiraRef, type JiraEpic, type JiraRow } from '../../shared/jira/types'
import { invoke, readableReason, subscribe, windowMachine } from '../ipc'
import { useNow } from '../limits/useLimits'
import { ageText } from '../pr-inbox/usePrInbox'
import { openIntegrations } from '../projects/open-integrations'
import { activeProject, useProjects } from '../projects/useProjects'
import { Button } from '../theme/Button'
import { Chip } from '../theme/Chip'
import { Dialog } from '../theme/kit/Dialog'
import { SkeletonRows } from '../theme/kit/Skeleton'
import { SpinnerWords } from '../theme/kit/Spinner'
import { dismissToast, showToast } from '../toast/toasts'
import { ContextList } from './ContextList'
import { JiraStateLine } from './JiraState'
import { OpenEpics, type Search, type Whose } from './OpenEpics'
import { forgetOwnWords } from './own-words'
import { ReadingLines } from './Reading'
import { SiteChoice } from './SiteChoice'
import { TriagePart } from './TriagePart'
import { useReadings } from './useReadings'
import './jira.css'

export function JiraView({ shown }: { shown: boolean }) {
  const project = activeProject(useProjects())
  // One choice of the window, for every Project: the view stays mounted behind the others, and a new window has Mine again.
  const [whose, setWhose] = useState<Whose>('mine')
  if (windowMachine() !== null) return <Closed text="Jira opens only on the machine of the Project for now. Open this Project in worfy there to see its Jira epics." />
  if (project === undefined) return <Closed text="Open a Project to see its Jira epics." />
  return <ProjectJira key={project.id} project={project} shown={shown} whose={whose} onWhose={setWhose} />
}

function Closed({ text }: { text: string }) {
  return (
    <div className="w-jira">
      <div className="w-jira__closed">
        <h1 className="w-jira__title">Jira</h1>
        <p className="w-jira-muted">{text}</p>
      </div>
    </div>
  )
}

/** What the view waits for main to do. */
type Doing = 'open' | 'show' | 'start' | 'unlink' | 'field'

/** The screen of main, and what a failure of a call left: `again` makes the call once more, `missed` is the issue it did not open. */
interface Shown extends JiraScreen {
  again?: () => void
  missed?: string
}

const EMPTY: Shown = { state: { kind: 'ready' }, inWork: [], newer: 0, epic: null }

/** Why `what` did not happen; null when it did. A screen without the Integration still shows and unlinks what is on the disk. */
function failureOf(what: Doing, answer: IpcResult<JiraScreen>): string | null {
  if (!answer.ok) return readableReason(answer.error)
  const { state, epic } = answer.value
  if (state.kind === 'failed') return state.message
  if (state.kind === 'choose-site') return epic === null && (what === 'open' || what === 'start') ? 'choose the Jira site of this Project first.' : null
  return state.kind === 'no-integration' && (what === 'open' || what === 'start') ? 'the Integration Jira and Confluence is off in this Project.' : null
}

/** Failures that hold until Jira answers or the person signs in again; the others have a time of their own, or no pause. */
const UNTIL_ANSWERED: ReadonlySet<string | undefined> = new Set(['sign-in', 'closed', 'unknown-form'])

/**
 * What the field holds: an address without `https://`, as some browsers show it, gets it. Such a one has no space, a dot
 * or a port before its first `/`, and names an issue: `search/browse/filter` and `Node.js/React` are words.
 */
const typedOf = (text: string): string => {
  const typed = text.trim()
  const address = `https://${typed}`
  return /^(?=[^/]*[.:])[\w.-]+(?::\d+)?\/\S*$/u.test(typed) && parseJiraRef(address) !== null ? address : typed
}

/** Whether `ref`, as typedOf gives it, is meant as an address: it is never searched for as words. */
const isAddress = (ref: string): boolean => /^https?:\/\//iu.test(ref)

/** Why worfy cannot search for `text`, which names no issue; null when it can. */
function searchProblem(text: string, state: JiraScreen['state']['kind'] | undefined): string | null {
  if (isAddress(text)) return 'worfy finds no issue in this address. Paste the whole address of its page, or type a key, such as PROJ-123.'
  if (state === 'choose-site') return 'To search Jira, choose the Jira site of this Project first.'
  if (state === 'no-integration') return 'To search Jira, this Project needs the Integration Jira and Confluence.'
  const search = searchWords(text)
  return 'problem' in search ? search.problem : null
}

/**
 * `epic`, unless it is of another site than the Project's, which is another one now than on the screen `before`: main has
 * forgotten what it read there. One the person opened by its address after that stays.
 */
const ofSite = (epic: JiraEpic | null, before: JiraScreen, { site, inWork }: JiraScreen): JiraEpic | null =>
  epic === null || site === undefined || site.id === before.site?.id || inWork.some(({ id }) => id === epic.id) || new URL(siteOf(epic)).host === site.name ? epic : null

/** Which Jira a screen is of: the place, or that there is none to ask, or that nothing says which. */
type At = NonNullable<JiraScreen['place']> | 'none' | 'unknown'
const atOf = ({ state, site, place }: JiraScreen): At =>
  state.kind === 'choose-site' || state.kind === 'no-integration' ? 'none' : (place ?? (site === undefined ? 'unknown' : { source: site.integrationId, siteId: site.id }))
const sameAt = (before: At, now: At): boolean => (typeof before === 'string' || typeof now === 'string' ? before === now : samePlace(before, now))

function ProjectJira({ project, shown, whose, onWhose }: { project: ProjectView; shown: boolean; whose: Whose; onWhose: (whose: Whose) => void }) {
  const projectId = project.id
  const [screen, setScreen] = useState<Shown>()
  const [doing, setDoing] = useState<Doing | null>(null)
  const [text, setText] = useState('')
  /** What is wrong with the text of the field. */
  const [typo, setTypo] = useState<string | null>(null)
  const [search, setSearch] = useState<Search | null>(null)
  const [unlinking, setUnlinking] = useState<JiraEpic | null>(null)
  /** How many times the person closed the settings the view opened: the Integration or its sign-in may be another. */
  const [round, setRound] = useState(0)
  /**
   * The Jira of the Project, null before the first answer, and how many times it became another one: the lists of the one
   * before and the words typed for it go. In doubt they go too: words typed again cost less than words told to another company.
   */
  const [place, setPlace] = useState<{ at: At | null; moves: number }>({ at: null, moves: 0 })
  const at = screen === undefined ? null : atOf(screen)
  if (at !== null && JSON.stringify(at) !== JSON.stringify(place.at)) {
    const moved = place.at !== null && !sameAt(place.at, at)
    setPlace({ at, moves: moved ? place.moves + 1 : place.moves })
    if (moved) {
      setSearch(null)
      setText('')
      setTypo(null)
    }
  }
  // The number of the last call: an answer to an earlier one comes too late for the screen.
  const last = useRef(0)
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])
  // Whether the person sees the view when an answer comes: it stays mounted behind the others.
  const seen = useRef(shown)
  useEffect(() => {
    seen.current = shown
  }, [shown])
  // Whether the right side shows a pause from before now, which may have come after the list on the left was asked for.
  const paused = useRef(false)
  useEffect(() => {
    paused.current = screen?.state.kind === 'failed' && screen.state.kept === true
  }, [screen])
  const root = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const hadFocus = useRef(false)
  const fieldId = useId()
  const now = useNow()
  const readings = useReadings(projectId)

  /** Makes a call about the issue `key` and shows its answer. */
  const run = async (what: Doing, key: string, call: () => Promise<IpcResult<JiraScreen>>): Promise<void> => {
    last.current += 1
    const mine = last.current
    const toast = `jira-${what}-${key}`
    // The failure of before, if its toast is still there: this call is the answer to it.
    dismissToast(toast)
    setDoing(what)
    const answer = await call()
    const failure = failureOf(what, answer)
    const late = gone.current || last.current !== mine
    // The person looks at something else by now. What they asked to change and did not get is still told; what was done
    // shows in the group In work, which reads the list again on jira.changed.
    if (failure !== null && (late || !seen.current) && (what === 'start' || what === 'unlink')) showToast({ kind: 'error', key: toast, text: `${what === 'start' ? 'Start work on' : 'Unlink of'} ${key} failed: ${failure}` })
    if (late) return
    hadFocus.current = root.current?.contains(document.activeElement) === true
    setDoing(null)
    setScreen((before = EMPTY) => {
      const next: Shown = answer.ok ? answer.value : { ...before, state: { kind: 'failed', message: readableReason(answer.error) } }
      // A read the person cancelled answers without an epic, and no failure: the one on the screen stays.
      if (failure === null) return what === 'unlink' ? next : { ...next, epic: next.epic ?? before.epic }
      // What was read stays on the screen, and Start work is about it.
      return { ...next, epic: next.epic ?? before.epic, again: () => void run(what, key, call), missed: what === 'open' || what === 'show' ? key : undefined }
    })
  }
  // The button that was pressed may be gone with the answer (Unlink, «Try again»): the focus goes on in the view, not to the page.
  useEffect(() => {
    if (!hadFocus.current || document.activeElement !== document.body) return
    hadFocus.current = false
    ;(heading.current ?? field.current)?.focus()
  }, [screen])

  /**
   * The list from the disk: what the person opened stays, and so does the line of a failed call, unless `anew`, or main
   * holds that failure no more: another window read Jira, or the person signed in. What the agents may do is always new.
   * `andEpic`: the epic on the screen too, as main has it now: stories may have been chosen, or a field turned off.
   */
  const refresh = async (anew = false, andEpic = false): Promise<void> => {
    const number = last.current
    const id = screen?.epic?.id
    const [answer, again] = await Promise.all([invoke('jira.list', { projectId }), andEpic && id !== undefined ? invoke('jira.show', { projectId, id }) : null])
    if (gone.current || last.current !== number) return
    // Null of one that main does not have any more: it stays as it is.
    const fresh = again?.ok === true ? again.value.epic : null
    hadFocus.current = root.current?.contains(document.activeElement) === true
    setScreen((before = EMPTY) => {
      const { state, again, missed } = before
      // Main tells a change before it answers the Open that made it: by now another epic may be on the screen.
      const shownEpic = fresh !== null && fresh.id === before.epic?.id ? fresh : before.epic
      const epic = answer.ok ? ofSite(shownEpic, before, answer.value) : shownEpic
      const over = state.kind === 'failed' && UNTIL_ANSWERED.has(state.cause) && answer.ok && answer.value.state.kind === 'ready'
      const stays = state.kind === 'failed' && again !== undefined && !anew && !over && !(answer.ok && answer.value.state.kind === 'choose-site')
      if (!answer.ok) return stays ? { ...before, epic } : { ...before, epic, state: { kind: 'failed', message: readableReason(answer.error) }, again: undefined, missed: undefined }
      return stays ? { ...answer.value, epic, state: { ...state, access: answer.value.state.access }, again, missed } : { ...answer.value, epic }
    })
  }
  // A list of main alone: after a call that failed it is the one of before, or that of EMPTY, which says nothing.
  const inWorkNow = screen?.inWork === EMPTY.inWork ? undefined : screen?.inWork
  useEffect(() => {
    if (inWorkNow !== undefined) forgetOwnWords(projectId, inWorkNow)
  }, [projectId, inWorkNow])
  const refreshNow = useEffectEvent((andEpic: boolean) => void refresh(false, andEpic))
  useEffect(() => {
    if (!shown) return
    refreshNow(true)
    // The Integration may have been turned on elsewhere: nothing tells the window, so it asks when the person comes back.
    const onFocus = (): void => refreshNow(false)
    window.addEventListener('focus', onFocus)
    const stop = subscribe('jira.changed', (change) => {
      if (change.projectId === projectId) refreshNow(true)
    })
    return () => {
      window.removeEventListener('focus', onFocus)
      stop()
    }
  }, [shown, projectId])

  /** Opens the issue the field names, or searches for its words. */
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const ref = typedOf(text)
    const named = parseJiraRef(ref)
    if (named !== null) return void run('open', named.key, () => invoke('jira.open', { projectId, ref }))
    const problem = searchProblem(ref, screen?.state.kind)
    setTypo(problem)
    if (problem === null) setSearch({ words: ref, place: screen?.place })
  }
  /** Back to the list of before the search. What the person typed since stays. */
  const clear = (): void => {
    if (search === null) return
    setSearch(null)
    if (text.trim() === search.words) setText('')
    field.current?.focus()
  }
  const onKey = (event: KeyboardEvent): void => {
    // The Esc that ends a word of an input method is not for the search.
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || search === null) return
    event.preventDefault()
    clear()
  }

  if (screen === undefined)
    return (
      <div className="w-jira">
        <section className="w-jira__list" aria-label="Jira epics">
          <h1 className="w-jira__title">Jira</h1>
          <SkeletonRows what="the epics" testId="jira-reading" count={4} lines={[82, 54]} list="w-jira__rows" row="w-jira-row" />
        </section>
      </div>
    )
  const { epic, inWork, newer, missed, again = () => void refresh(true) } = screen
  const linked = epic !== null && inWork.some((row) => row.id === epic.id)
  const reads = epic !== null && readings.some(({ id }) => id === epic.id)
  /** The field names an issue: the button opens it, and searches for anything else. */
  const names = isAddress(typedOf(text)) || parseJiraRef(typedOf(text)) !== null
  const onChosen = (next: JiraScreen): void => {
    last.current += 1
    setDoing(null)
    // The button that was pressed goes with the question.
    hadFocus.current = true
    setScreen((before = EMPTY) => ({ ...next, epic: ofSite(before.epic, before, next) }))
  }
  const toSettings = (): void =>
    openIntegrations(project, () => {
      void refresh(true)
      setRound((before) => before + 1)
    })
  return (
    <div className="w-jira" ref={root}>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Esc comes up from the field, or from a row or a button inside, and clears the search. */}
      <section className="w-jira__list" aria-label="Jira epics" onKeyDown={onKey}>
        <h1 className="w-jira__title">Jira</h1>
        <form className="w-jira-field" onSubmit={submit}>
          <label className="w-jira__label" htmlFor={fieldId}>
            Key, link or words
          </label>
          <div className="w-jira-field__row">
            <input
              ref={field}
              id={fieldId}
              className="w-jira-field__input"
              value={text}
              maxLength={2048}
              placeholder="PROJ-123"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={typo !== null}
              aria-describedby={typo !== null ? `${fieldId}-typo` : undefined}
              onChange={(event) => {
                setText(event.target.value)
                setTypo(null)
              }}
            />
            <Button aria-disabled={text.trim() === '' || (names && doing === 'open')} onClick={submit}>
              {names ? 'Open' : 'Search'}
            </Button>
          </div>
          {typo !== null ? (
            <p id={`${fieldId}-typo`} className="w-jira-error" role="alert">
              {typo}
            </p>
          ) : null}
        </form>
        <h2 className="w-jira__label">In work</h2>
        {inWorkNow === undefined ? <p className="w-jira-muted">Not read</p> : inWork.length === 0 ? <p className="w-jira-empty">No epic yet. Open one and press Start work: it stays here.</p> : null}
        <ul className="w-jira__rows">
          {inWork.map((row) => (
            <Row key={row.id} issue={row} current={row.id === epic?.id} now={now} onOpen={() => void run('show', row.key, () => invoke('jira.show', { projectId, id: row.id }))} />
          ))}
        </ul>
        {newer > 0 ? <p className="w-jira-muted">{newer === 1 ? '1 more epic was' : `${newer} more epics were`} written by a newer worfy. Update worfy on this machine to see {newer === 1 ? 'it' : 'them'}.</p> : null}
        {screen.state.kind === 'no-integration' || screen.state.kind === 'choose-site' ? null : (
          <OpenEpics
            key={place.moves}
            projectId={projectId}
            shown={shown}
            round={round}
            whose={whose}
            onWhose={onWhose}
            search={search}
            onClear={clear}
            inWork={inWork}
            opened={epic}
            row={(issue, onOpen) => <Row key={issue.id} issue={issue} yours={issue.yours} current={issue.id === epic?.id} now={now} onOpen={onOpen} />}
            onOpen={({ key, url }) => void run('open', key, () => invoke('jira.open', { projectId, ref: url }))}
            onSettings={toSettings}
            onEnded={(state) => {
              // That read may have ended the pause, and a failure with a cause may have started one. Of a search, it may be of a
              // Project that works with another Jira now. The others are about the list alone.
              if (paused.current || state.kind === 'no-integration' || state.kind === 'choose-site' || (state.kind === 'failed' && (state.cause !== undefined || search !== null))) void refresh()
            }}
          />
        )}
      </section>

      <section className="w-jira__epic" aria-label="Jira epic" aria-busy={doing !== null}>
        <JiraStateLine state={screen.state} onRetry={again} onSettings={toSettings} />
        {screen.state.kind === 'choose-site' ? <SiteChoice projectId={projectId} onChosen={onChosen} /> : null}
        {missed === undefined || epic === null || missed === epic.key ? null : (
          <p className="w-jira-muted">
            {missed} was not opened. Below is still {epic.key}.
          </p>
        )}
        <ReadingLines projectId={projectId} readings={readings} onCancel={() => (heading.current ?? field.current)?.focus()} />
        {(doing === 'open' || doing === 'start') && readings.length === 0 ? (
          <p className="w-jira-muted w-jira__reading" role="status">
            <SpinnerWords>{doing === 'open' ? 'Reading Jira…' : 'Reading the epic, its stories and comments…'}</SpinnerWords>
          </p>
        ) : null}
        {epic === null ? null : (
          <Epic
            heading={heading}
            epic={epic}
            linked={linked}
            busy={doing !== null || reads}
            now={now}
            triage={<TriagePart key={`triage ${epic.id}`} projectId={projectId} epic={epic} linked={linked} shown={shown} busy={doing !== null} now={now} />}
            context={
              epic.context === undefined ? null : (
                <ContextList
                  key={epic.id}
                  context={epic.context}
                  stories={epic.stories.length}
                  linked={linked}
                  busy={reads || (doing !== null && doing !== 'field')}
                  onField={(id, on) => void run('field', epic.key, () => invoke('jira.field', { projectId, id: epic.id, field: id, on }))}
                />
              )
            }
            onStart={() => void run('start', epic.key, () => invoke('jira.startWork', { projectId, id: epic.id, url: epic.url }))}
            onUnlink={() => setUnlinking(epic)}
          />
        )}
      </section>
      {unlinking === null ? null : (
        <UnlinkQuestion
          epic={unlinking}
          onCancel={() => setUnlinking(null)}
          onUnlink={() => {
            setUnlinking(null)
            void run('unlink', unlinking.key, () => invoke('jira.unlink', { projectId, id: unlinking.id }))
          }}
        />
      )}
    </div>
  )
}

/** An epic of the list on the left; `yours`: how many of its issues are the person's, when it is there for them. */
function Row({ issue, yours, current, now, onOpen }: { issue: JiraRow; yours?: number | undefined; current: boolean; now: number; onOpen: () => void }) {
  return (
    <li>
      <button type="button" className="w-jira-row" aria-current={current} onClick={onOpen}>
        <span className="w-jira-row__name">{issue.title}</span>
        <IssueMeta issue={issue} now={now} />
        {yours === undefined ? null : <span className="w-jira-meta">{yours} of your issues</span>}
      </button>
    </li>
  )
}

/** The key, the status in the team's words and when Jira last changed the issue. */
function IssueMeta({ issue, now }: { issue: JiraRow & Pick<JiraEpic['stories'][number], 'numbers'>; now: number }) {
  const age = ageText(issue.updated, now)
  return (
    <span className="w-jira-meta">
      <span className="w-mono">{issue.key}</span>
      <Chip variant={isJiraClosed(issue.status.category) ? 'done' : 'neutral'} label={issue.status.name} />
      <span>changed {age === 'now' ? 'just now' : `${age} ago`}</span>
      {issue.numbers?.map(({ name, value }) => (
        <span key={name}>
          {name}: {value}
        </span>
      ))}
    </span>
  )
}

interface EpicProps {
  heading: RefObject<HTMLHeadingElement | null>
  epic: JiraEpic
  linked: boolean
  busy: boolean
  now: number
  triage: ReactNode
  context: ReactNode
  onStart: () => void
  onUnlink: () => void
}

function Epic({ heading, epic, linked, busy, now, triage, context, onStart, onUnlink }: EpicProps) {
  const { stories } = epic
  const closed = stories.filter((story) => isJiraClosed(story.status.category)).length
  const read = ageText(epic.readAt, now)
  const openInJira = async (): Promise<void> => {
    const opened = await invoke('shell.openExternal', { url: epic.url })
    if (!opened.ok) showToast({ kind: 'error', key: 'jira-open', text: readableReason(opened.error) })
  }
  return (
    <>
      <header className="w-jira-head">
        <div className="w-jira-head__words">
          <h2 ref={heading} tabIndex={-1} className="w-jira-head__name">{epic.title}</h2>
          <span className="w-jira-meta">
            <span>{epic.type}</span>
            <IssueMeta issue={epic} now={now} />
            <span>read {read === 'now' ? 'just now' : `${read} ago`}</span>
          </span>
        </div>
        <div className="w-jira-head__buttons">
          <Button onClick={() => void openInJira()}>Open in Jira</Button>
          {linked ? (
            <Button variant="danger" quiet aria-disabled={busy} onClick={onUnlink}>
              Unlink
            </Button>
          ) : (
            <Button variant="primary" aria-disabled={busy} onClick={onStart}>
              Start work
            </Button>
          )}
        </div>
      </header>
      {triage}
      {context}
      <h3 className="w-jira__label">{stories.length === 0 ? 'Stories' : `Stories: ${stories.length}, ${closed} closed`}</h3>
      {stories.length === 0 ? <p className="w-jira-empty">{epic.epic ? 'This epic has no stories in Jira.' : 'This issue is not an epic, and there is nothing under it.'}</p> : null}
      <ul className="w-jira__rows">
        {stories.map((story) => (
          <li key={story.id} className="w-jira-story">
            <span className="w-jira-row__name">{story.title}</span>
            <IssueMeta issue={story} now={now} />
          </li>
        ))}
      </ul>
    </>
  )
}

function UnlinkQuestion({ epic, onCancel, onUnlink }: { epic: JiraEpic; onCancel: () => void; onUnlink: () => void }) {
  const titleId = useId()
  const stories = epic.stories.length
  return (
    <Dialog open onClose={onCancel} labelledBy={titleId} className="w-jira-dialog" initialFocus={(dialog) => dialog.querySelector('button')}>
      <h2 id={titleId} className="w-jira__title">
        Unlink {epic.key}?
      </h2>
      <p className="w-jira-dialog__text">worfy deletes from this machine all it keeps of this epic:</p>
      <ul className="w-jira-dialog__text w-jira-dialog__list">
        <li>its row In work</li>
        <li>the texts of the epic{stories === 0 ? '' : ` and of its ${stories === 1 ? 'story' : `${stories} stories`}`}, as last read from Jira</li>
        <li>their comments{epic.context === undefined || epic.context.pages.length === 0 ? '' : ' and the pages of Confluence they link to'}</li>
        <li>what Triage and Research found, your answers to their questions, and your «Not now» with its reason</li>
      </ul>
      <p className="w-jira-dialog__text">Nothing changes in Jira.</p>
      <div className="w-jira-dialog__buttons">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="danger" onClick={onUnlink}>
          Unlink
        </Button>
      </div>
    </Dialog>
  )
}
