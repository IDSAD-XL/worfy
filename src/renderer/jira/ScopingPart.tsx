// The part of the Jira view about Research (worfy-jira tickets 05 and 09; src/main/jira/research.ts): the button with what it
// sends, the run, and then the Scoping screen: what is missing before the work can begin. The person answers a question on
// the left (Questions.tsx), and the stories on the right (StoryBoard.tsx) and the size (SizeScale.tsx) follow at once by the
// rules of src/shared/jira/plan-state.ts; no model is asked. «Research again» asks one, and until it ends all of this stays.
// The texts are a model's: they are shown as text, never as Markdown or a link, and no story has a number of lines.
// `scoping.md` holds what Research found too (src/main/jira/scoping-text.ts): what is added here of it is added there.
import { useId, useRef, useState, type ReactNode } from 'react'
import { MAX_SCOPED_STORIES } from '../../shared/jira/context'
import { planOf, readyText, teamCount, teamText, verdictText, NO_DECISIONS, type Decisions } from '../../shared/jira/plan-state'
import { heldBy, ticketsText, type Research } from '../../shared/jira/scoping'
import type { TriageView } from '../../shared/jira/triage'
import { isJiraClosed, type JiraEpic } from '../../shared/jira/types'
import { invoke, readableReason } from '../ipc'
import { Button } from '../theme/Button'
import { Tab, TabList, TabPanel, Tabs } from '../theme/kit/Tabs'
import { showToast } from '../toast/toasts'
import { focusDecide, focusQuestion } from './focus-question'
import { beingWritten } from './own-words'
import { Questions } from './Questions'
import { SizeScale } from './SizeScale'
import { StoryBoard } from './StoryBoard'
import { TeamQuestions } from './TeamQuestions'
import { useDecisions } from './useDecisions'

export interface ScopingPartProps {
  projectId: string
  epic: JiraEpic
  result: NonNullable<TriageView['result']>
  /** The button that begins a Research, or what the run does now; once there is a result, those of «Research again». */
  run: ReactNode
  /** Main said what holds now. */
  onView: (view: TriageView) => void
}

export function ScopingPart({ projectId, epic, result: { research, decisions = NO_DECISIONS, answersLost, taken = [] }, run, onView }: ScopingPartProps) {
  const titleId = useId()
  return (
    <section className="w-jira-triage" aria-labelledby={titleId}>
      <h3 id={titleId} tabIndex={-1} className="w-jira__label">
        Research
      </h3>
      {research === undefined ? run : <Scoping projectId={projectId} epic={epic} research={research} decisions={decisions} answersLost={answersLost} taken={taken} run={run} onView={onView} />}
    </section>
  )
}

interface ScopingProps extends Omit<ScopingPartProps, 'result'> {
  research: Research
  decisions: Decisions
  answersLost: true | undefined
  taken: NonNullable<NonNullable<TriageView['result']>['taken']>
}

function Scoping({ projectId, epic, research, decisions: kept, answersLost, taken, run, onView }: ScopingProps) {
  const { decisions, decide, notKept, forget } = useDecisions({ projectId, id: epic.id }, epic.key, { research, decisions: kept }, onView)
  const plan = planOf(research, decisions, {
    closed: new Set(epic.stories.filter(({ status }) => isJiraClosed(status.category)).map(({ key }) => key)),
    taken: new Map(taken.map(({ story, epic: name }) => [story, name])),
  })
  const titles = new Map(epic.stories.map(({ key, title }) => [key, title]))
  const has = new Set(research.stories.map(({ key }) => key))
  const part = epic.stories.length > MAX_SCOPED_STORIES ? { has: epic.stories.filter(({ key }) => has.has(key)).length, of: epic.stories.length } : null
  const firstOpen = plan.questions.find(({ answer }) => answer === null)?.question.id ?? null
  // Back from another epic, the person finds the answer they were writing.
  const [open, setOpen] = useState(() => beingWritten({ projectId, id: epic.id }) ?? firstOpen)
  // Another Research may have done away with it. Set, not reckoned: the one that stands in for it stays open once it is answered.
  if (open !== null && plan.questions.every(({ question }) => question.id !== open)) setOpen(firstOpen)
  const [story, setStory] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const questionsRoot = useRef<HTMLElement>(null)
  const asked = plan.questions.find(({ question }) => question.id === open)?.question
  const forTeam = teamCount(plan)
  const showQuestion = (id: string): void => {
    setOpen(id)
    // Behind «All questions» it is drawn once it is open.
    setTimeout(() => focusQuestion(questionsRoot.current, id))
  }
  const openInJira = async (): Promise<void> => {
    const opened = await invoke('shell.openExternal', { url: epic.url })
    if (!opened.ok) showToast({ kind: 'error', key: 'jira-open', text: readableReason(opened.error) })
  }
  return (
    <div className="w-jira-plan">
      <header className="w-jira-plan__top">
        <div className="w-jira-plan__words">
          <p className="w-jira-plan__verdict" aria-live="polite">
            {verdictText(plan)}
          </p>
          {research.outcome === '' ? null : <p className="w-jira-plan__outcome">{research.outcome}</p>}
        </div>
        <div className="w-jira-plan__size">
          <SizeScale size={plan.size} research={research} />
          <p className="w-jira-muted">
            {ticketsText(research.epic.tickets)}
            {research.epic.basis === '' ? '.' : `, based on: ${research.epic.basis}`}
          </p>
        </div>
      </header>
      {notKept === null ? null : (
        <div className="w-jira-state" role="alert">
          <div className="w-jira-state__text">
            <p>{notKept.failure === null ? 'Something changed in another window or by a new Research, so this was not kept. Look at what holds now and decide again.' : `This was not kept: ${notKept.failure}`}</p>
            <Lines name="Not kept" all={notKept.lost} />
            <Lines name="Changed meanwhile" all={notKept.changes} />
          </div>
          <Button
            onClick={() => {
              forget()
              focusDecide(questionsRoot.current)
            }}
          >
            OK
          </Button>
        </div>
      )}
      {answersLost === true ? <p className="w-jira-error">worfy could not read the answers you gave here before, so every question is open again. The damaged file stays in the data folder of worfy until Unlink.</p> : null}
      <div className="w-jira-plan__main">
        <Questions root={questionsRoot} epic={{ projectId, id: epic.id }} plan={plan} decisions={decisions} open={open} onOpen={setOpen} onDecide={decide} />
        <div className="w-jira-plan__right">
          <StoryBoard plan={plan} part={part} titles={titles} lit={new Set(asked === undefined ? [] : heldBy(asked))} open={story} onOpen={setStory} onQuestion={showQuestion} onLeave={(id, out) => decide({ do: 'leave', story: id, out })} />
          <Records research={research} />
        </div>
      </div>
      <footer className="w-jira-plan__foot">
        <p>{readyText(plan)}</p>
        {forTeam === 0 ? null : <Button onClick={() => setAsking(true)}>Questions for the team ({forTeam})</Button>}
      </footer>
      <div className="w-jira-plan__again">{run}</div>
      {asking ? <TeamQuestions text={teamText(plan, epic, titles)} onOpenInJira={() => void openInJira()} onClose={() => setAsking(false)} /> : null}
    </div>
  )
}

function Lines({ name, all }: { name: string; all: readonly string[] }) {
  if (all.length === 0) return null
  return (
    <ul aria-label={name}>
      {all.map((each, at) => (
        <li key={at}>
          {name}: {each}
        </li>
      ))}
    </ul>
  )
}

const RECORDS = ['Risks', 'Contradictions', 'Similar work', 'Not read', 'Assumptions'] as const
type RecordName = (typeof RECORDS)[number]

/** What else Research found: a tab each, with how many there are. */
function Records({ research: { risks, contradictions, similar, notRead, assumptions } }: { research: Research }) {
  const [tab, setTab] = useState<RecordName>('Risks')
  const all: Readonly<Record<RecordName, readonly ReactNode[]>> = {
    Risks: risks,
    Contradictions: contradictions,
    'Similar work': similar.map(({ commit, title, source, why }) => (
      <>
        {title}{' '}
        <span className="w-jira-muted">
          <span className="w-mono">{commit}</span>, {source.toLocaleString('en-US')} changed lines of source code{why === '' ? null : `: ${why}`}
        </span>
      </>
    )),
    'Not read': notRead,
    Assumptions: assumptions,
  }
  return (
    <Tabs value={tab} onValueChange={setTab} className="w-jira-records">
      <TabList className="w-jira-records__tabs" aria-label="What else Research found">
        {RECORDS.map((name) => (
          <Tab key={name} value={name} className="w-jira-records__tab">
            {name} <span className="w-jira-records__count">{all[name].length}</span>
          </Tab>
        ))}
      </TabList>
      <TabPanel value={tab} className="w-jira-records__panel">
        {all[tab].length === 0 ? (
          <p className="w-jira-muted">Research names none.</p>
        ) : (
          <ul>
            {all[tab].map((each, at) => (
              <li key={at}>{each}</li>
            ))}
          </ul>
        )}
      </TabPanel>
    </Tabs>
  )
}
