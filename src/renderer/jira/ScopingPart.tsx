// The part of the Jira view about Research (worfy-jira ticket 05; src/main/jira/research.ts), under Triage: the button with
// what it sends, the run, and then all that was found as a plain list. Nothing can be answered here yet, and nothing says
// what may begin: that is ticket 09. `scoping.md` holds the same (src/main/jira/scoping-text.ts), so what is added here is
// added there. The texts are a model's: they are shown as text, never as Markdown or a link, and no story has a number of
// lines.
import { useId, type ReactNode } from 'react'
import { CLASSES_TEXT, heldBy, rangeText, testsText, type Research, type ScopingQuestion } from '../../shared/jira/scoping'
import { Chip } from '../theme/Chip'

/** `run`: the button that begins it, or what the run does now; drawn while there is no result. */
export function ScopingPart({ research, run }: { research: Research | undefined; run: ReactNode }) {
  const titleId = useId()
  return (
    <section className="w-jira-triage" aria-labelledby={titleId}>
      <h3 id={titleId} tabIndex={-1} className="w-jira__label">
        Research
      </h3>
      {research === undefined ? run : <Found research={research} />}
    </section>
  )
}

function Found({ research }: { research: Research }) {
  const { outcome, epic, tests, questions, stories, similar, risks, contradictions, notRead, assumptions } = research
  return (
    <>
      {outcome === '' ? null : <p className="w-jira-scoping__outcome">{outcome}</p>}
      <dl className="w-jira-triage__facts">
        <dt>The whole epic</dt>
        <dd>
          {rangeText(epic)}
          {epic.basis === '' ? null : <span className="w-jira-muted w-jira-scoping__more">Based on: {epic.basis}</span>}
        </dd>
        <dt>Tests</dt>
        <dd>{testsText(tests)}</dd>
      </dl>
      <Group name="Questions to you" ordered>
        {questions.map((question, at) => (
          <Question key={at} question={question} />
        ))}
      </Group>
      <Group name="Stories" about={CLASSES_TEXT}>
        {stories.map(({ key, title, size, after, empty, where, note }) => (
          <li key={key} className="w-jira-scoping__item">
            <p className="w-jira-scoping__head">
              <Chip variant="neutral" icon={null} label={`Class ${size}`} />
              <span className="w-mono">{key}</span>
              {title === '' ? null : <span>{title}</span>}
            </p>
            {note === '' ? null : <p>{note}</p>}
            <Details
              all={[
                after.length === 0 ? null : <>After {<Keys of={after} />}</>,
                empty ? 'Empty in Jira: only a title' : null,
                where === '' ? null : <span className="w-mono">{where}</span>,
              ]}
            />
          </li>
        ))}
      </Group>
      <Records name="Risks" all={risks} />
      <Records name="Contradictions" all={contradictions} />
      <Records
        name="Similar work"
        all={similar.map(({ commit, title, source, why }) => (
          <>
            <span className="w-mono">{commit}</span> {title}, {source.toLocaleString('en-US')} changed lines of source code{why === '' ? null : `: ${why}`}
          </>
        ))}
      />
      <Records name="Not read" all={notRead} />
      <Records name="Assumptions" all={assumptions} />
    </>
  )
}

function Question({ question }: { question: ScopingQuestion }) {
  const { title, text, why, where, about, options } = question
  const held = heldBy(question)
  return (
    <li className="w-jira-scoping__item">
      {title === '' ? null : <p className="w-jira-scoping__head">{title}</p>}
      <p>
        {held.length > 0 || about.length === 0 ? null : (
          <>
            <Keys of={about} />{' '}
          </>
        )}
        {text}
      </p>
      <Details all={[why === '' ? null : why, where === '' ? null : <span className="w-mono">{where}</span>, held.length === 0 ? null : <>To answer before {<Keys of={held} />}</>]} />
      {options.length === 0 ? null : (
        <ul className="w-jira-scoping__options" aria-label="Options">
          {options.map((option, at) => (
            <li key={at}>
              <p className="w-jira-scoping__head">
                <span>{option.text}</span>
                {option.proposed === true ? <Chip variant="neutral" icon={null} label="proposed" /> : null}
              </p>
              {option.consequence === '' ? null : <p>{option.consequence}</p>}
              <Details all={[option.basis === '' ? null : `Based on: ${option.basis}`]} />
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

const Keys = ({ of: keys }: { of: readonly string[] }) => <span className="w-mono">{keys.join(', ')}</span>

/** The quiet lines under an item, one each. */
function Details({ all }: { all: readonly ReactNode[] }) {
  return all.map((each, at) =>
    each === null ? null : (
      <p key={at} className="w-jira-muted">
        {each}
      </p>
    ),
  )
}

/** A list with its name; nothing when it is empty. */
function Group({ name, about, ordered = false, children }: { name: string; about?: string; ordered?: boolean; children: ReactNode[] }) {
  const id = useId()
  if (children.length === 0) return null
  const List = ordered ? 'ol' : 'ul'
  return (
    <>
      <h4 id={id} className="w-jira__label w-jira-scoping__name">
        {name}
      </h4>
      {about === undefined ? null : <p className="w-jira-muted">{about}</p>}
      <List className="w-jira-triage__plain w-jira-scoping__items" aria-labelledby={id}>
        {children}
      </List>
    </>
  )
}

function Records({ name, all }: { name: string; all: readonly ReactNode[] }) {
  const id = useId()
  if (all.length === 0) return null
  return (
    <>
      <h4 id={id} className="w-jira__label w-jira-scoping__name">
        {name}
      </h4>
      <ul className="w-jira-triage__list" aria-labelledby={id}>
        {all.map((each, at) => (
          <li key={at}>{each}</li>
        ))}
      </ul>
    </>
  )
}
