// The part of the Jira view about Triage (worfy-jira ticket 15; src/main/jira/triage.ts): before Start work what is sent
// and where, then the run with Stop, a text that reads like an instruction with «Continue without it», and at last the
// advice and the questions. Main keeps all of it and tells the change; this part draws what main answers. The
// texts are the models' and the team's: they are shown as text, never as Markdown or a link. Under it stands Research
// (ScopingPart.tsx), which begins and runs the same way: an epic has one run at a time, and main one answer about both.
// Once Research is made, its screen is the one the person works on: it goes first, and Triage under it.
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { IpcResult } from '../../shared/ipc/channels'
import { MAX_PORTIONS, MAX_SCOPED_STORIES } from '../../shared/jira/context'
import type { SuspiciousText, TextGoes, TriageRun, TriageView } from '../../shared/jira/triage'
import type { JiraEpic } from '../../shared/jira/types'
import { invoke, readableReason, subscribe } from '../ipc'
import { ageText } from '../pr-inbox/usePrInbox'
import { Button } from '../theme/Button'
import { SpinnerWords } from '../theme/kit/Spinner'
import { ScopingPart } from './ScopingPart'
import { StoryChoice } from './StoryChoice'

export interface TriagePartProps {
  projectId: string
  epic: JiraEpic
  /** The epic is In work. */
  linked: boolean
  /** The view is on the screen. */
  shown: boolean
  /** Another call about the epic runs. */
  busy: boolean
  now: number
}

/** The two sections, by their headings. */
type Part = 'Triage' | 'Research'

/** Drawn with the id of the epic as its key: what it holds is of one epic. */
export function TriagePart({ projectId, epic, linked, shown, busy, now }: TriagePartProps) {
  const { id } = epic
  const [view, setView] = useState<TriageView>()
  // What failed, in which section it was asked for, and what «Try again» does: the same call once more.
  const [problem, setProblem] = useState<{ text: string; of: Part; again: () => void } | null>(null)
  // Why Claude Code takes no request; null: it does, or worfy has not heard yet.
  const [off, setOff] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  // The number of the last call: an answer to an earlier one comes too late.
  const last = useRef(0)
  const root = useRef<HTMLDivElement>(null)
  /** The section, of Triage or of Research, whose button was pressed: named anew before each change that may take the button away, null when the focus was elsewhere. */
  const pressed = useRef<Element | null>(null)
  const titleId = useId()

  /** The part with the focus, Triage or Research, and not a section inside of it: that may go away, and has no such heading. */
  const sectionInUse = (): Element | null => [...(root.current?.children ?? [])].find((part) => part.contains(document.activeElement)) ?? null
  const run = async (call: () => Promise<IpcResult<TriageView>>, of: Part = 'Triage'): Promise<void> => {
    last.current += 1
    const mine = last.current
    const answer = await call()
    if (last.current !== mine) return
    pressed.current = sectionInUse()
    setProblem(answer.ok ? null : { text: readableReason(answer.error), of, again: () => void run(call, of) })
    if (answer.ok) setView(answer.value)
  }
  const load = (): Promise<void> => run(() => invoke('jira.triage', { projectId, id }))
  // The button that was pressed goes with the answer: the focus stays in its section, not on the page.
  useEffect(() => {
    if (pressed.current === null || document.activeElement !== document.body) return
    pressed.current.querySelector('h3')?.focus()
  }, [view, asking, problem])

  const loadNow = useEffectEvent(() => void load())
  useEffect(() => {
    if (!shown) return
    loadNow()
    window.addEventListener('focus', loadNow)
    const stops = [
      subscribe('jira.triageChanged', (change) => {
        if (change.projectId === projectId && change.id === id) loadNow()
      }),
      // Masking may have been changed: the line about what is sent says it.
      subscribe('projects.settings.changed', (change) => {
        if (change.id === projectId) loadNow()
      }),
    ]
    return () => {
      window.removeEventListener('focus', loadNow)
      for (const stop of stops) stop()
      last.current += 1
    }
    // `epic`: read again, it may say something where there was nothing, and the result of before is none then.
  }, [shown, linked, projectId, id, epic])

  // Asked while there is something to begin, and again when the person comes back from signing in. Research can be made again.
  const mayBegin = shown && linked && view !== undefined && (view.result === null || view.result.size !== undefined) && (view.run === null || view.run.kind === 'failed')
  useEffect(() => {
    if (!mayBegin) return
    let gone = false
    const ask = async (): Promise<void> => {
      const answer = await invoke('jira.triageOff', undefined)
      if (!gone) setOff(answer.ok ? answer.value.reason : null)
    }
    const again = (): void => void ask()
    again()
    window.addEventListener('focus', again)
    return () => {
      gone = true
      window.removeEventListener('focus', again)
    }
  }, [mayBegin])

  if (!linked) return view === undefined ? null : <p className="w-jira-muted">{sends(view.goes, 'Start work', requestsText(epic, []))}</p>
  if (view === undefined && problem === null) return null

  const title = (
    <h3 id={titleId} tabIndex={-1} className="w-jira__label">
      Triage
    </h3>
  )
  const failure = (of: Part): ReactNode => (problem?.of === of ? <Problem text={problem.text} button={<Button onClick={problem.again}>Try again</Button>} /> : null)
  if (view === undefined)
    return (
      <div ref={root} className="w-jira-scoping">
        <section key="triage" className="w-jira-triage" aria-labelledby={titleId}>
          {title}
          {failure('Triage')}
        </section>
      </div>
    )
  const { goes, result, notNow, chosen = [] } = view
  const begins = (of: Part, label: string, call: () => Promise<IpcResult<TriageView>>, none = false): ReactNode => (
    <Button aria-disabled={busy || off !== null || goes.kind === 'nothing' || none} onClick={() => void run(call, of)}>
      {label}
    </Button>
  )
  const begin = (label: string, stories?: readonly string[]): ReactNode =>
    begins('Triage', label, () => (stories === undefined ? invoke('jira.triageStart', { projectId, id }) : invoke('jira.chooseStories', { projectId, id, stories: [...stories] })), stories?.length === 0)
  /** Closes the form once the reason is kept; else answers why it is not, and the form stays with the text. */
  const saveNotNow = async (reason: string): Promise<string | null> => {
    const answer = await invoke('jira.notNow', { projectId, id, reason })
    if (!answer.ok) return readableReason(answer.error)
    pressed.current = sectionInUse()
    setAsking(false)
    void run(() => Promise.resolve(answer))
    return null
  }
  const running = (what: Part) => ({
    what,
    run: view.run,
    refused: problem?.of === what,
    off,
    goes,
    onStop: () => void run(() => invoke('jira.triageStop', { projectId, id }), what),
    onContinue: () => void run(() => invoke('jira.triageContinue', { projectId, id }), what),
  })
  // By its key it is the same section wherever it stands: the focus in it stays.
  const triage = (
    <section key="triage" className="w-jira-triage" aria-labelledby={titleId}>
      {title}
      {failure('Triage')}
      {notNow === null ? null : (
        <div className="w-jira-triage__line">
          <p className="w-jira-triage__text">
            Put off {ago(notNow.at, now)}
            {notNow.reason === '' ? '.' : `: ${notNow.reason}`}
          </p>
          <Button onClick={() => void run(() => invoke('jira.notNow', { projectId, id, reason: null }))}>Undo</Button>
        </div>
      )}
      {result === null ? (
        <Run
          {...running('Triage')}
          sent={(button) => sends(goes, button, requestsText(epic, chosen))}
          begin={begin}
          choice={epic.stories.length > MAX_SCOPED_STORIES ? <StoryChoice stories={epic.stories} chosen={chosen} begin={(picked) => begin('Triage', picked)} /> : null}
        />
      ) : (
        <>
          <Result result={result} />
          {asking ? (
            <NotNow
              onSave={saveNotNow}
              onCancel={() => {
                pressed.current = sectionInUse()
                setAsking(false)
              }}
            />
          ) : notNow === null ? (
            <div className="w-jira-triage__buttons">
              <Button onClick={() => setAsking(true)}>Not now</Button>
            </div>
          ) : null}
        </>
      )}
    </section>
  )
  const again = result?.research !== undefined
  const beginResearch = (label: string, stories?: readonly string[]): ReactNode =>
    begins('Research', label, () => invoke(again ? 'jira.researchAgain' : 'jira.researchStart', { projectId, id, ...(stories === undefined ? {} : { stories: [...stories] }) }), stories?.length === 0)
  const inResearch = new Set(result?.research?.stories.map(({ key }) => key))
  // An epic may have grown past the most since: then its choice begins with the stories Research has now.
  const marked = chosen.length > 0 ? chosen : epic.stories.flatMap((story) => (inResearch.has(story.key) ? [story.id] : []))
  // What worfy said itself of an epic with nothing in it: there is nothing to research.
  const research =
    result?.size === undefined ? null : (
      <ScopingPart
        key="research"
        projectId={projectId}
        epic={epic}
        result={result}
        onView={(now) => {
          // An answer that is still on its way is an older one.
          last.current += 1
          pressed.current = sectionInUse()
          setView(now)
        }}
        run={
          <>
            {failure('Research')}
            <Run
              {...running('Research')}
              label={again ? 'Research again' : 'Research'}
              sent={(button) => (again ? sendsAgain(goes, button) : sendsForResearch(goes, button))}
              begin={beginResearch}
              choice={epic.stories.length > MAX_SCOPED_STORIES ? <StoryChoice stories={epic.stories} chosen={marked} begin={(picked) => beginResearch(again ? 'Research again' : 'Research', picked)} /> : null}
            />
          </>
        }
      />
    )
  return (
    <div ref={root} className="w-jira-scoping">
      {again ? research : null}
      {triage}
      {again ? null : research}
    </div>
  )
}

const ago = (at: string, now: number): string => {
  const age = ageText(at, now)
  return age === 'now' ? 'just now' : `${age} ago`
}

/** What goes to the model, and how, once `button` is pressed. */
function sends(goes: TextGoes, button: string, more: string): string {
  if (goes.kind === 'nothing') return `Triage does not begin, and nothing is sent to a model: ${goes.reason.replace(/\.?$/u, '.')}`
  return `${button} sends the text of these issues, and the code that Triage reads, to Anthropic, the Vendor of the model. ${HOW[goes.kind]}${more}`
}

/** The same of Research: the text of the issues goes only when the Reader has to read it again. */
const sendsForResearch = (goes: TextGoes, button: string): string =>
  goes.kind === 'nothing'
    ? `Research does not begin, and nothing is sent to a model: ${goes.reason.replace(/\.?$/u, '.')}`
    : `${button} looks for open questions, what each story takes and what stands in the way. It sends the facts Triage found in the issues, the titles of the last changes in git and the code that it reads to Anthropic, the Vendor of the model; the text of the issues goes again only if it changed since. ${HOW[goes.kind]}`

/** The same of a Research made again: Jira is read first, and the person's answers go along. */
const sendsAgain = (goes: TextGoes, button: string): string =>
  goes.kind === 'nothing'
    ? `Research does not begin, and nothing is sent to a model: ${goes.reason.replace(/\.?$/u, '.')}`
    : `${button} reads the epic from Jira and counts your answers, also those in your own words. It sends the facts of the issues, the questions with your answers, the titles of the last changes in git and the code that it reads to Anthropic, the Vendor of the model; the text of the issues goes again only if it changed since. Answers to questions that stay the same are kept. ${HOW[goes.kind]}`

const HOW = {
  masked: 'Masking first replaces what it finds in the text with placeholders.',
  off: 'Masking is off in this Project: the text goes without replacement.',
  detect: 'Masking is on Detect only in this Project: the text goes without replacement.',
} as const

/** Of a text that takes more than one request: how many, since each costs, or that they are too many. Empty for one that does not. */
function requestsText({ context, stories }: JiraEpic, chosen: readonly string[]): string {
  const parts = context?.parts
  if (parts === undefined) return ''
  const upTo = stories.length > MAX_SCOPED_STORIES && chosen.length === 0
  if (!upTo && parts > MAX_PORTIONS) return ` But the text is too long for Triage: it makes about ${parts} parts, and Triage reads ${MAX_PORTIONS} at most. Turn off a field with a long text, or take the link to a long page out of Jira.`
  return ` The text is long, so Triage makes ${upTo ? 'more than one request' : `about ${parts + 1} requests`} to the model: one for each part of the text${upTo ? '' : `, about ${parts} of them`}, and one for the code.`
}

/** What is not sent again after a failure. */
const readText = ({ parts, of }: { parts: number; of: number }): string =>
  of === 1 ? ' The text was read already, and is not sent again unless it changed.' : ` ${parts} of the ${of} parts were read already, and are not sent again unless they changed.`

function Problem({ text, button }: { text: string; button: ReactNode }) {
  return (
    <div className="w-jira-state" role="alert">
      <p className="w-jira-state__text">{text}</p>
      {button}
    </div>
  )
}

interface RunProps {
  run: TriageRun | null
  off: string | null
  goes: TextGoes
  what: Part
  /** The words of the button that begins it; those of the part when absent. */
  label?: string
  /** The last call was refused, and the section says so: the failure of the run before it is an old one. */
  refused: boolean
  /** What goes to the model once the button is pressed. */
  sent: (button: string) => string
  begin: (label: string) => ReactNode
  /** Of an epic with too many stories: which of them, with the button that begins. */
  choice: ReactNode
  onStop: () => void
  onContinue: () => void
}

function Run({ run, refused, off, goes, what, label = what, sent, begin, choice, onStop, onContinue }: RunProps) {
  switch (run?.kind) {
    case 'running':
      return (
        <div className="w-jira-triage__line">
          <div className="w-jira-triage__text">
            <p role="status">
              <SpinnerWords>{runningText(run)}</SpinnerWords>
            </p>
            {run.activity === null ? null : <p className="w-jira-triage__activity w-mono">{run.activity}</p>}
          </div>
          <Button variant="danger" quiet onClick={onStop}>
            Stop
          </Button>
        </div>
      )
    case 'waiting':
      return (
        <div className="w-jira-triage__waits">
          <p className="w-jira-triage__text" role="alert">
            {run.suspicious.length === 1 ? 'A text in this epic reads' : `${run.suspicious.length} texts in this epic read`} like an instruction to an AI agent. worfy did not follow {run.suspicious.length === 1 ? 'it' : 'them'}, and waits for you.
          </p>
          <Quotes texts={run.suspicious} />
          <p className="w-jira-muted">Without {run.suspicious.length === 1 ? 'it' : 'them'} {what} goes on by the other facts of the epic. After Stop {run.again === true ? 'what was found before stays' : 'the epic stays In work'}.</p>
          <div className="w-jira-triage__buttons">
            <Button onClick={onContinue}>Continue without it</Button>
            <Button variant="danger" quiet onClick={onStop}>
              Stop
            </Button>
          </div>
        </div>
      )
    default: {
      // Why nothing can begin now says it all: the failure of before is the same one, or an old one.
      const failure = run?.kind === 'failed' && !refused && off === null && goes.kind !== 'nothing' ? run.message : null
      return (
        <>
          {off === null ? null : (
            <p className="w-jira-triage__text" role="status">
              {off}
            </p>
          )}
          {failure === null ? null : <Problem text={failure} button={choice === null ? begin('Try again') : null} />}
          {choice ?? (failure === null ? <div className="w-jira-triage__buttons">{begin(label)}</div> : null)}
          <p className="w-jira-muted">{sent(failure === null || choice !== null ? label : 'Try again') + (run?.kind === 'failed' && run.read !== undefined ? readText(run.read) : '')}</p>
        </>
      )
    }
  }
}

function runningText({ step, part, research, again }: Extract<TriageRun, { kind: 'running' }>): string {
  if (step === 'research') return 'Looking at the code of the Project and its last changes. This takes up to 15 minutes.'
  if (step === 'triage') return 'Looking at the code of the Project. This takes up to five minutes.'
  if (step === 'start' && again === true) return 'Reading the epic from Jira again. What was found before stays here until this ends.'
  return step === 'start' && research === true ? 'Looking at what Triage read of the epic.' : readingText(part)
}

const readingText = (part: { at: number; of: number } | undefined): string =>
  part === undefined ? 'Reading the text of the epic. This takes up to five minutes.' : `Reading the text of the epic, part ${part.at} of ${part.of}. Each part takes up to five minutes.`

function Result({ result }: { result: NonNullable<TriageView['result']> }) {
  const { advice, why, already, quotes, leftOut, research } = result
  // Research has the same questions of the text, and its own of the code.
  const questions = research === undefined ? result.questions : []
  return (
    <>
      <dl className="w-jira-triage__facts">
        <dt>Advice</dt>
        <dd>
          <strong>{advice}</strong>. {why}
        </dd>
        {research === undefined ? (
          <>
            <dt>Questions so far</dt>
            <dd>{questions.length === 0 ? 'none' : questions.length}</dd>
          </>
        ) : null}
        {already.length === 0 ? null : (
          <>
            <dt>Already in the code</dt>
            <dd>
              <ul className="w-jira-triage__plain">
                {already.map(({ story, how, where }, at) => (
                  <li key={at}>
                    <span className="w-mono">{story}</span>, {how}
                    {where === '' ? null : (
                      <>
                        : <span className="w-mono">{where}</span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
      </dl>
      {questions.length === 0 ? null : (
        <ol className="w-jira-triage__list" aria-label="Questions so far">
          {questions.map(({ story, text, why: reason }, at) => (
            <li key={at}>
              {story === null ? null : (
                <>
                  <span className="w-mono">{story}</span>{' '}
                </>
              )}
              {text}
              {reason === '' ? null : <span className="w-jira-muted"> {reason}</span>}
            </li>
          ))}
        </ol>
      )}
      {quotes.length === 0 ? null : (
        <>
          <h4 className="w-jira__label">In the words of the team</h4>
          <Quotes texts={quotes} />
        </>
      )}
      {leftOut.length === 0 ? null : (
        <>
          <h4 className="w-jira__label">Left out: {leftOut.length === 1 ? 'it reads' : 'they read'} like an instruction to an AI agent</h4>
          <Quotes texts={leftOut} />
        </>
      )}
    </>
  )
}

function Quotes({ texts }: { texts: readonly (Omit<SuspiciousText, 'why'> & { why?: string })[] }) {
  return (
    <ul className="w-jira-triage__quotes">
      {texts.map(({ story, quote, why }, at) => (
        <li key={at}>
          {quote === '' ? <p className="w-jira-triage__text">The model named a text and did not quote it. To read it, open the issue in Jira.</p> : <Quote text={quote} />}
          <span className="w-jira-muted">
            {story === null ? 'Somewhere in the epic' : <span className="w-mono">{story}</span>}
            {why === undefined || why === '' ? null : ` · ${why}`}
          </span>
        </li>
      ))}
    </ul>
  )
}

const FOLDED = { display: '-webkit-box', WebkitLineClamp: 10, WebkitBoxOrient: 'vertical', overflow: 'hidden' } as const

/** Words of the team, folded to ten lines with «Show all» when these hide something: the person decides by them. */
function Quote({ text }: { text: string }) {
  const ref = useRef<HTMLQuoteElement>(null)
  const [open, setOpen] = useState(false)
  const [cut, setCut] = useState(false)
  // Measured again with each size: a view that is hidden, or was narrower, has other lines.
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null || open) return
    const measure = (): void => setCut(element.scrollHeight > element.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [text, open])
  return (
    <>
      <blockquote ref={ref} style={open ? undefined : FOLDED}>
        {text}
      </blockquote>
      {cut || open ? (
        <button type="button" className="w-link" aria-expanded={open} onClick={() => setOpen((was) => !was)}>
          {open ? 'Show less' : 'Show all'}
        </button>
      ) : null}
    </>
  )
}

function NotNow({ onSave, onCancel }: { onSave: (reason: string) => Promise<string | null>; onCancel: () => void }) {
  const [reason, setReason] = useState('')
  const [failure, setFailure] = useState<string | null>(null)
  const fieldId = useId()
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    field.current?.focus()
  }, [])
  const save = (event: FormEvent): void => {
    event.preventDefault()
    void onSave(reason.trim()).then(setFailure)
  }
  return (
    <form className="w-jira-field" onSubmit={save}>
      <label className="w-jira__label" htmlFor={fieldId}>
        Why not now?
      </label>
      <div className="w-jira-field__row">
        <input
          ref={field}
          id={fieldId}
          className="w-jira-field__input"
          value={reason}
          maxLength={1000}
          placeholder="Jira is not told"
          autoComplete="off"
          onChange={(event) => setReason(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) onCancel()
          }}
        />
        <Button onClick={save}>Save</Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
      {failure === null ? null : (
        <p className="w-jira-error" role="alert">
          {failure}
        </p>
      )}
    </form>
  )
}
