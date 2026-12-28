// The stories on the Scoping screen (worfy-jira ticket 09): what can start, what waits and for what, what is left out. Where a
// story stands is said by src/shared/jira/plan-state.ts. A story has its class and no number of lines; the texts are a
// model's, shown as text.
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { blockText, leftOutText, type Plan, type PlanStory } from '../../shared/jira/plan-state'
import { CLASSES_TEXT } from '../../shared/jira/scoping'
import { Button } from '../theme/Button'
import { Chip } from '../theme/Chip'

const COLUMNS = [
  { state: 'start', name: 'Can start', none: '' },
  { state: 'waits', name: 'Waits', none: 'Nothing waits.' },
  { state: 'out', name: 'Left out', none: 'Everything is in the plan.' },
] as const
/** Of the first column when it is empty: what the person can do about it. */
function noneCanStart({ open, stories }: Plan): string {
  if (open > 0) return 'Answer a question, and its stories come here.'
  return stories.some(({ state }) => state === 'waits') ? 'No story waits for your answer. Each story under Waits says what it waits for.' : 'Every story is left out of the plan.'
}

export interface StoryBoardProps {
  plan: Plan
  /** Of an epic with more stories than worfy takes at once: how many of them Research has. */
  part: { has: number; of: number } | null
  /** Jira's own titles, by key: for a story the model said nothing about. */
  titles: ReadonlyMap<string, string>
  /** The stories of the open question. */
  lit: ReadonlySet<string>
  /** The story whose details are open. */
  open: string | null
  onOpen: (id: string | null) => void
  /** «question 2» was pressed. */
  onQuestion: (id: string) => void
  /** The person takes a story out of the plan, or into it. */
  onLeave: (id: string, out: boolean) => void
}

export function StoryBoard({ plan, part, titles, lit, open, onOpen, onQuestion, onLeave }: StoryBoardProps) {
  const root = useRef<HTMLElement>(null)
  /** The story that was moved by its own button: it is drawn anew in another column, and the focus goes along. So it does when it goes back, for main did not keep it. */
  const moved = useRef<string | null>(null)
  const titleId = useId()
  const mayAdd = plan.questions.some(({ question }) => question.options.some(({ actions }) => actions.some((action) => action.do === 'add_story')))
  useEffect(() => {
    if (moved.current === null) return
    const [id, cards] = [moved.current, root.current?.querySelectorAll<HTMLElement>('[data-story]') ?? []]
    if (document.activeElement === document.body) [...cards].find((card) => card.dataset.story === id)?.querySelector('button')?.focus()
  }, [plan])
  return (
    <section ref={root} className="w-jira-board" aria-labelledby={titleId} onBlur={() => (moved.current = null)}>
      <h4 id={titleId} className="w-jira__label">
        Stories
      </h4>
      {part === null ? null : (
        <p>
          {part.has} of {part.of} stories of the epic. Research again lets you choose others.
        </p>
      )}
      {plan.stories.length === 0 ? (
        <p className="w-jira-empty">Jira has no story in this epic.{mayAdd ? ' One that an answer adds comes here.' : null}</p>
      ) : (
        <>
          <p className="w-jira-muted">{CLASSES_TEXT}</p>
          <div className="w-jira-board__columns">
            {COLUMNS.map(({ state, name, none }) => {
              const stories = plan.stories.filter((story) => story.state === state)
              return (
                <Column key={state} name={name} count={stories.length} none={state === 'start' ? noneCanStart(plan) : none}>
                  {stories.map((story) => (
                    <Story
                      key={story.id}
                      story={story}
                      title={story.title === '' ? (titles.get(story.id) ?? story.id) : story.title}
                      lit={lit.has(story.id)}
                      open={open === story.id}
                      onOpen={() => onOpen(open === story.id ? null : story.id)}
                      onQuestion={onQuestion}
                      onLeave={(out) => {
                        moved.current = story.id
                        onLeave(story.id, out)
                      }}
                    />
                  ))}
                </Column>
              )
            })}
          </div>
        </>
      )}
    </section>
  )
}

function Column({ name, count, none, children }: { name: string; count: number; none: string; children: ReactNode }) {
  const id = useId()
  return (
    <div className="w-jira-board__column">
      <h5 id={id} className="w-jira-board__name">
        {name} · {count}
      </h5>
      {count === 0 ? (
        <p className="w-jira-empty">{none}</p>
      ) : (
        <ul className="w-jira__rows" aria-labelledby={id}>
          {children}
        </ul>
      )}
    </div>
  )
}

interface StoryProps {
  story: PlanStory
  title: string
  lit: boolean
  open: boolean
  onOpen: () => void
  onQuestion: (id: string) => void
  onLeave: (out: boolean) => void
}

function Story({ story, title, lit, open, onOpen, onQuestion, onLeave }: StoryProps) {
  const { id, key, size, was, blocks, left } = story
  const moreId = useId()
  return (
    <li className={lit ? 'w-jira-story w-jira-story--lit' : 'w-jira-story'} data-story={id}>
      <button type="button" className="w-jira-row__name w-jira-story__name" aria-expanded={open} aria-controls={open ? moreId : undefined} onClick={onOpen}>
        {title}
      </button>
      <span className="w-jira-meta">
        {key === null ? <Chip variant="working" icon={null} label="New story" /> : <span className="w-mono">{key}</span>}
        <Chip variant="neutral" icon={null} label={was === null ? size : `${was} → ${size}`} />
        {blocks.map((block, at) =>
          block.kind === 'question' || block.kind === 'team' ? (
            <button key={at} type="button" className="w-jira-story__ask" onClick={() => onQuestion(block.id)}>
              <Chip variant={block.kind === 'team' ? 'working' : 'blocked'} icon={null} label={blockText(block)} />
            </button>
          ) : (
            <Chip key={at} variant="blocked" icon={null} label={blockText(block)} />
          ),
        )}
        {left === null ? null : <Chip variant="done" icon={null} label={leftOutText(left)} />}
      </span>
      {open ? <More id={moreId} story={story} onLeave={onLeave} /> : null}
    </li>
  )
}

function More({ id, story: { key, state, blocks, circle, empty, after, where, note, left }, onLeave }: { id: string; story: PlanStory; onLeave: (out: boolean) => void }) {
  const leftFirst = blocks.flatMap((block) => (block.kind === 'after' && block.out ? [block.story] : []))
  const lines: ReactNode[] = [
    note === '' ? null : note,
    where === '' ? null : <span className="w-mono">{where}</span>,
    key === null ? 'An answer added it. Jira does not have it, and worfy writes none there.' : null,
    empty ? 'Empty in Jira: only a title.' : null,
    after.length === 0 ? null : (
      <>
        After <span className="w-mono">{after.join(', ')}</span>
      </>
    ),
    circle ? 'These stories go after each other in a circle, so none of them can start. Leave one out, or ask the team which goes first.' : null,
    leftFirst.length === 0 ? null : `${leftFirst.join(', ')} ${leftFirst.length === 1 ? 'goes' : 'go'} first and ${leftFirst.length === 1 ? 'is' : 'are'} left out of the plan.`,
  ]
  return (
    <div id={id} className="w-jira-story__more">
      {lines.map((each, at) => (each === null ? null : <p key={at}>{each}</p>))}
      {left === null || left.by === 'person' ? (
        <Button variant="link" onClick={() => onLeave(state !== 'out')}>
          {state === 'out' ? 'Take into the plan' : 'Leave out of the plan'}
        </Button>
      ) : null}
    </div>
  )
}
