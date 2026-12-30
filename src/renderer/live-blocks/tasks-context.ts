import { createContext } from 'react'
import type { AssistantView } from '../../shared/assistant/window'

/** What a live block may draw tasks from. */
export type KnownTasks = Pick<AssistantView, 'items' | 'snoozed' | 'hidden' | 'past'>

/** The tasks of the view the chat is drawn from. Without it a block stays a code block. */
export const TasksContext = createContext<KnownTasks | null>(null)
