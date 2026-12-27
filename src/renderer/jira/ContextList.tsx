// «What the agents will get» of a Jira epic (worfy-jira ticket 03; src/main/jira/context.ts counts it): the descriptions,
// comments, pages and text fields of the team that go to the agents, and apart from them what worfy did not read, with
// the reason. A field can be turned off here, for every epic of the same Jira project. Names and numbers alone: the texts
// themselves are not on the screen. What a page or a field is called is the team's word, shown as text.
import { useId, useState, type ReactElement } from 'react'
import { commentsLine, MAX_SCOPED_STORIES, type JiraContext } from '../../shared/jira/context'
import { Checkbox } from '../theme/kit/Checkbox'

export interface ContextListProps {
  context: JiraContext
  stories: number
  /** The epic is In work. */
  linked: boolean
  /** Nothing can be changed now: the epic is read. */
  busy: boolean
  onField: (id: string, on: boolean) => void
}

const some = (count: number, one: string): string => `${count === 0 ? 'No' : count} ${one}${count === 1 ? '' : 's'}`

export function ContextList({ context, stories, linked, busy, onField }: ContextListProps) {
  const { descriptions, comments, long, pages, fields, unread } = context
  const titleId = useId()
  const fieldsId = useId()
  const unreadId = useId()
  return (
    <section className="w-jira-context" aria-labelledby={titleId}>
      <h3 id={titleId} className="w-jira__label">
        What the agents will get
      </h3>
      <ul className="w-jira-context__list">
        <li>{some(descriptions, 'description')}</li>
        <li>
          {some(comments.given, 'comment')}
          <Folded
            items={long.map(({ key, given, total }) => (
              <span key={key} className="w-jira-muted">
                <span className="w-mono">{key}</span>: {comments.read ? commentsLine(given, total) : `the last ${given} of ${total} comments`}
              </span>
            ))}
          />
          {comments.read || linked ? null : <span className="w-jira-muted">Start work reads the comments, and the pages that only they link to.</span>}
        </li>
        <li>
          {some(pages.length, 'page')}
          <Folded
            items={pages.map(({ title }, at) => (
              <span key={at} className="w-jira-muted">
                {title === '' ? 'A page without a title' : title}
              </span>
            ))}
          />
        </li>
        {stories > MAX_SCOPED_STORIES && !linked ? (
          <li>
            Up to {MAX_SCOPED_STORIES} of the {stories} stories: you choose them after Start work
          </li>
        ) : null}
      </ul>
      {fields.length === 0 ? null : (
        <div className="w-jira-context__fields" role="group" aria-labelledby={fieldsId}>
          <span id={fieldsId} className="w-jira-muted">
            Text fields of the team. The choice holds for every epic of this Jira project.
          </span>
          {fields.map(({ id, name, issues, on }) => (
            <Checkbox key={id} checked={on} disabled={busy} onCheckedChange={(next) => onField(id, next)}>
              {name} <span className="w-jira-context__count">in {some(issues, 'issue')}</span>
            </Checkbox>
          ))}
        </div>
      )}
      {unread.length === 0 ? null : (
        <>
          <h4 id={unreadId} className="w-jira__label">
            Not readable
          </h4>
          <div role="group" aria-labelledby={unreadId} className="w-jira-context__unread">
            <Folded
              items={unread.map(({ what, why }, at) => (
                <span key={at}>
                  {what}: <span className="w-jira-context__why">{why}</span>
                </span>
              ))}
            />
          </div>
        </>
      )}
    </section>
  )
}

/** The rows drawn of a long list before «Show all». */
const ROWS = 5

function Folded({ items }: { items: readonly ReactElement[] }) {
  const [open, setOpen] = useState(false)
  if (items.length === 0) return null
  return (
    <>
      <ul className="w-jira-context__rows">
        {(open ? items : items.slice(0, ROWS)).map((item) => (
          <li key={item.key}>{item}</li>
        ))}
      </ul>
      {items.length <= ROWS ? null : (
        <button type="button" className="w-link w-jira-context__more" aria-expanded={open} onClick={() => setOpen((was) => !was)}>
          {open ? 'Show less' : `Show all ${items.length}`}
        </button>
      )}
    </>
  )
}
