// The stories of a Jira epic with more of them than Scoping takes (worfy-jira ticket 03): worfy leaves none out by itself,
// so nothing is sent before the person chose. Main keeps the choice with the epic and takes no more than the most.
import { useId, useState, type ReactNode } from 'react'
import { MAX_SCOPED_STORIES } from '../../shared/jira/context'
import type { JiraEpic } from '../../shared/jira/types'
import { Button } from '../theme/Button'
import { Checkbox } from '../theme/kit/Checkbox'

export interface StoryChoiceProps {
  stories: JiraEpic['stories']
  /** The ids chosen before. */
  chosen: readonly string[]
  /** The button that begins with the stories `picked`. */
  begin: (picked: readonly string[]) => ReactNode
}

export function StoryChoice({ stories, chosen, begin }: StoryChoiceProps) {
  const [marked, setMarked] = useState<ReadonlySet<string>>(() => new Set(chosen))
  // Of the stories there are now: one may have left the epic since it was chosen, also while this is on the screen.
  const picked = new Set(stories.flatMap(({ id }) => (marked.has(id) ? [id] : [])))
  const titleId = useId()
  const full = picked.size >= MAX_SCOPED_STORIES
  const set = (id: string, on: boolean): void => {
    const next = new Set(picked)
    if (!on) next.delete(id)
    else if (!full) next.add(id)
    setMarked(next)
  }
  return (
    <div className="w-jira-choice" role="group" aria-labelledby={titleId}>
      <p id={titleId} className="w-jira-triage__text">
        {stories.length} stories. Choose up to {MAX_SCOPED_STORIES} for Scoping
      </p>
      <div className="w-jira-triage__line">
        <p className="w-jira-muted" role="status">
          {picked.size} of {MAX_SCOPED_STORIES} chosen
        </p>
        <div className="w-jira-triage__buttons">
          <Button onClick={() => setMarked(new Set(stories.slice(0, MAX_SCOPED_STORIES).map(({ id }) => id)))}>Take the first {MAX_SCOPED_STORIES}</Button>
          <Button aria-disabled={picked.size === 0} onClick={() => setMarked(new Set())}>
            Clear
          </Button>
        </div>
      </div>
      <ul className="w-jira-choice__stories">
        {stories.map(({ id, key, title }) => (
          <li key={id}>
            <Checkbox checked={picked.has(id)} disabled={full && !picked.has(id)} onCheckedChange={(on) => set(id, on)}>
              <span className="w-mono">{key}</span> {title}
            </Checkbox>
          </li>
        ))}
      </ul>
      <div className="w-jira-triage__buttons">{begin([...picked])}</div>
    </div>
  )
}
