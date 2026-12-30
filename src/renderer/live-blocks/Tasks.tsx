// A live block in an answer of the Assistant (worfy-live-blocks ticket 08): the fenced code block `worfy-ui`, which names
// tasks by their ids and holds nothing else (src/shared/live-blocks/parse.ts). worfy draws each by the very card of the tab
// Waits, from the view of the section as it is now: whatever the answer says of a task, the title, the state and the
// buttons are worfy's, and what is done here shows there, and the other way round.
//
// A task that waits no longer is a quiet line with its title. An id nothing knows has no line: the model made it up, or the
// core has dropped the item since. A block that cannot be read stays the code block it is, and says so.
import { createContext, useContext, useMemo, type ReactElement, type ReactNode } from 'react'
import type { AssistantView } from '../../shared/assistant/window'
import { parseLiveBlock } from '../../shared/live-blocks/parse'
import { GoneCard, ItemCard } from '../assistant/parts'
import { useAssistant } from '../assistant/useAssistant'
import './live-blocks.css'

type Known = Pick<AssistantView, 'items' | 'snoozed' | 'hidden' | 'past'>

/** The tasks of the view the chat is drawn from. Without it a block stays a code block. */
export const TasksContext = createContext<Known | null>(null)

/** The block of Markdown's `blocks`: `source` is its text, `code` the code block it is drawn as else. */
export const liveBlock = (source: string, code: ReactNode): ReactElement => <LiveBlock source={source} code={code} />

function LiveBlock({ source, code }: { source: string; code: ReactNode }): ReactElement {
  const known = useContext(TasksContext)
  const read = useMemo(() => parseLiveBlock(source), [source])
  if (known === null) return <>{code}</>
  if (read.kind === 'broken') {
    return (
      <>
        {code}
        <p className="w-live__quiet" data-testid="live-block-broken">
          worfy could not draw this
        </p>
      </>
    )
  }
  return (
    <>
      {read.blocks.map((block, at) => (
        <Tasks key={at} ids={block.ids} known={known} />
      ))}
    </>
  )
}

function Tasks({ ids, known }: { ids: readonly string[]; known: Known }): ReactElement {
  const gone = useAssistant((state) => state.gone)
  const listed = [...known.items, ...known.snoozed]
  const rows = ids.flatMap((ref) => {
    const item = listed.find((each) => each.ref === ref)
    if (item !== undefined) return [<ItemCard key={ref} item={item} focus={false} />]
    // As in Waits: a dislike of this window left its card, with the rule and Undo.
    const disliked = gone.find((each) => each.item.ref === ref && known.hidden.some((hidden) => hidden.item.id === each.item.id))
    if (disliked !== undefined) return [<GoneCard key={ref} gone={disliked} />]
    const past = known.past?.find((each) => each.ref === ref)
    if (past === undefined) return []
    return [
      <p key={ref} className="w-live__quiet" data-testid="live-task-gone">
        <span className="w-live__title">{past.title}</span> This no longer waits
      </p>,
    ]
  })
  return (
    <div className="w-live__tasks" data-testid="live-tasks">
      {rows.length > 0 ? (
        rows
      ) : (
        <p className="w-live__quiet" data-testid="live-tasks-unknown">
          These tasks are not here any more
        </p>
      )}
    </div>
  )
}
