// The part of the Jira view about Triage (worfy-jira ticket 15; src/main/jira/triage.ts): before Start work what is sent
// and where, then the run with Stop, a text that reads like an instruction with «Continue without it», and at last the
// advice, the size and the questions. Main keeps all of it and tells the change; this part draws what main answers. The
// texts are the models' and the team's: they are shown as text, never as Markdown or a link.
import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { IpcResult } from '../../shared/ipc/channels'
import { CLASS_TRIAL, TICKETS_OF_CLASS, type SuspiciousText, type TextGoes, type TriageRun, type TriageView } from '../../shared/jira/triage'
import type { JiraEpic } from '../../shared/jira/types'
import { invoke, readableReason, subscribe } from '../ipc'
import { ageText } from '../pr-inbox/usePrInbox'
import { Button } from '../theme/Button'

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

/** Drawn with the id of the epic as its key: what it holds is of one epic. */
export function TriagePart({ projectId, epic, linked, shown, busy, now }: TriagePartProps) {
  const { id } = epic
  const [view, setView] = useState<TriageView>()
  const [problem, setProblem] = useState<string | null>(null)
  // Why Claude Code takes no request; null: it does, or worfy has not heard yet.
  const [off, setOff] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  // The number of the last call: an answer to an earlier one comes too late.
  const last = useRef(0)
  const root = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const hadFocus = useRef(false)
  const titleId = useId()

  const show = (mine: number, answer: IpcResult<TriageView>): void => {
    if (last.current !== mine) return
    hadFocus.current = root.current?.contains(document.activeElement) === true
    setProblem(answer.ok ? null : readableReason(answer.error))
    if (answer.ok) setView(answer.value)
  }
  const run = async (asked: Promise<IpcResult<TriageView>>): Promise<void> => {
    last.current += 1
    const mine = last.current
    show(mine, await asked)
  }
  const load = async (): Promise<void> => {
    last.current += 1
    const mine = last.current
    const answer = await invoke('jira.triage', { projectId, id })
    show(mine, answer)
  }
  // The button that was pressed goes with the answer: the focus stays in this part, not on the page.
  useEffect(() => {
    if (!hadFocus.current || document.activeElement !== document.body) return
    hadFocus.current = false
    heading.current?.focus()
  }, [view, asking])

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
  }, [shown, linked, projectId, id])

  // Asked while there is something to begin, and again when the person comes back from signing in.
  const mayBegin = shown && linked && view !== undefined && view.result === null && (view.run === null || view.run.kind === 'failed')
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

  if (view === undefined) return problem === null || !linked ? null : <Problem text={problem} button={<Button onClick={() => void load()}>Try again</Button>} />
  if (!linked) return <p className="w-jira-muted">{sends(view.goes, 'Start work')}</p>

  const { goes, result, notNow } = view
  const begin = (label: string): ReactNode => (
    <Button aria-disabled={busy || off !== null || goes.kind === 'nothing'} onClick={() => void run(invoke('jira.triageStart', { projectId, id }))}>
      {label}
    </Button>
  )
  const saveNotNow = (reason: string | null): void => {
    hadFocus.current = true
    setAsking(false)
    void run(invoke('jira.notNow', { projectId, id, reason }))
  }
  return (
    <section ref={root} className="w-jira-triage" aria-labelledby={titleId}>
      <h3 ref={heading} id={titleId} tabIndex={-1} className="w-jira__label">
        Triage
      </h3>
      {problem === null ? null : <Problem text={problem} button={<Button onClick={() => void load()}>Try again</Button>} />}
      {notNow === null ? null : (
        <div className="w-jira-triage__line">
          <p className="w-jira-triage__text">
            Put off {ago(notNow.at, now)}
            {notNow.reason === '' ? '.' : `: ${notNow.reason}`}
          </p>
          <Button onClick={() => saveNotNow(null)}>Undo</Button>
        </div>
      )}
      {result === null ? (
        <Run
          run={view.run}
          off={off}
          goes={goes}
          begin={begin}
          onStop={() => void run(invoke('jira.triageStop', { projectId, id }))}
          onContinue={() => void run(invoke('jira.triageContinue', { projectId, id }))}
        />
      ) : (
        <>
          <Result result={result} />
          {asking ? (
            <NotNow
              onSave={saveNotNow}
              onCancel={() => {
                hadFocus.current = true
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
}

const ago = (at: string, now: number): string => {
  const age = ageText(at, now)
  return age === 'now' ? 'just now' : `${age} ago`
}

/** What goes to the model, and how, once `button` is pressed. */
function sends(goes: TextGoes, button: string): string {
  if (goes.kind === 'nothing') return `Triage does not begin, and nothing is sent to a model: ${goes.reason.replace(/\.?$/u, '.')}`
  const how = {
    masked: 'Masking first replaces what it finds in the text with placeholders.',
    off: 'Masking is off in this Project: the text goes without replacement.',
    detect: 'Masking is on Detect only in this Project: the text goes without replacement.',
  }[goes.kind]
  return `${button} sends the text of these issues, and the code that Triage reads, to Anthropic, the Vendor of the model. ${how}`
}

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
  begin: (label: string) => ReactNode
  onStop: () => void
  onContinue: () => void
}

function Run({ run, off, goes, begin, onStop, onContinue }: RunProps) {
  switch (run?.kind) {
    case 'running':
      return (
        <div className="w-jira-triage__line">
          <div className="w-jira-triage__text">
            <p role="status">{run.step === 'triage' ? 'Looking at the code of the Project. This takes up to five minutes.' : 'Reading the text of the epic. This takes up to five minutes.'}</p>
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
          <p className="w-jira-muted">Without {run.suspicious.length === 1 ? 'it' : 'them'} Triage goes on by the other facts of the epic. After Stop the epic stays In work.</p>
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
      const failure = run?.kind === 'failed' && off === null && goes.kind !== 'nothing' ? run.message : null
      return (
        <>
          {off === null ? null : (
            <p className="w-jira-triage__text" role="status">
              {off}
            </p>
          )}
          {failure === null ? <div className="w-jira-triage__buttons">{begin('Triage')}</div> : <Problem text={failure} button={begin('Try again')} />}
          <p className="w-jira-muted">{sends(goes, failure === null ? 'Triage' : 'Try again')}</p>
        </>
      )
    }
  }
}

function Result({ result }: { result: NonNullable<TriageView['result']> }) {
  const { advice, why, size, questions, already, quotes, leftOut } = result
  return (
    <>
      <dl className="w-jira-triage__facts">
        <dt>Advice</dt>
        <dd>
          <strong>{advice}</strong>. {why}
        </dd>
        {CLASS_TRIAL === null ? null : (
          <>
            <dt>Size</dt>
            <dd>
              <strong>{size}</strong>, {TICKETS_OF_CLASS[size]}. Rough: in our trial the class was right for {CLASS_TRIAL.right} epics of {CLASS_TRIAL.of}, {CLASS_TRIAL.note}.
            </dd>
          </>
        )}
        <dt>Questions so far</dt>
        <dd>{questions.length === 0 ? 'none' : questions.length}</dd>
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
          <blockquote>{quote}</blockquote>
          <span className="w-jira-muted">
            {story === null ? 'Somewhere in the epic' : <span className="w-mono">{story}</span>}
            {why === undefined || why === '' ? null : ` · ${why}`}
          </span>
        </li>
      ))}
    </ul>
  )
}

function NotNow({ onSave, onCancel }: { onSave: (reason: string) => void; onCancel: () => void }) {
  const [reason, setReason] = useState('')
  const fieldId = useId()
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    field.current?.focus()
  }, [])
  const save = (event: FormEvent): void => {
    event.preventDefault()
    onSave(reason.trim())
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
            if (event.key === 'Escape') onCancel()
          }}
        />
        <Button onClick={save}>Save</Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}
