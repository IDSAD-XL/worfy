// The steps of the answers in the chat, for the strip of icons above each (worfy-polish ticket 558; ChatSteps.tsx). Those of
// the answer under way come with the view, `work`; those of an answer that ended are asked of main once
// (`assistant.steps`), a few answers at a time and the latest first, and stay in this window until it is loaded anew.
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import type { AssistantView, ChatStrip } from '../../shared/assistant/window'
import { invoke } from '../ipc'

/** How many answers one call asks the steps of: a strip of a long answer is some 200 KB, and it may come over a link. */
const BATCH = 10

interface Strips {
  /** By the id of the answer; null: its steps are not kept any more. */
  strips: Readonly<Record<string, ChatStrip | null>>
}
export const useStrips = create<Strips>(() => ({ strips: {} }))

let asking = false

/** Asks for the strips of `ids` this window has none of, one call after another; a call that failed is not made again by itself. */
async function ask(ids: readonly string[]): Promise<void> {
  if (asking) return
  asking = true
  try {
    for (;;) {
      const known = useStrips.getState().strips
      const batch = ids.filter((id) => known[id] === undefined).slice(0, BATCH)
      if (batch.length === 0) return
      const result = await invoke('assistant.steps', { messageIds: batch })
      if (!result.ok) return console.warn('assistant.steps failed:', result.error)
      const came = Object.fromEntries(result.value.strips.map((strip) => [strip.messageId, strip]))
      useStrips.setState(({ strips }) => ({ strips: { ...strips, ...Object.fromEntries(batch.map((id) => [id, came[id] ?? null])) } }))
    }
  } finally {
    asking = false
  }
}

/** The strip of each answer that has steps; undefined while it is not here yet, null when it is no longer kept. */
export function useChatStrips({ conversation, work }: Pick<AssistantView, 'conversation' | 'work'>): (id: string) => ChatStrip | null | undefined {
  const strips = useStrips((state) => state.strips)
  // The strip of the answer that just ended stays as it was until main's whole one is here.
  const [last, setLast] = useState(work)
  if (work !== undefined && work !== last) setLast(work)
  const ended = conversation.flatMap((message) => (message.steps === true && message.state !== 'pending' ? [message.id] : [])).reverse()
  const wanted = ended.join(' ')
  useEffect(() => {
    if (wanted !== '') void ask(wanted.split(' '))
  }, [wanted])
  return (id) => (work?.messageId === id ? work : (strips[id] ?? (last?.messageId === id ? last : strips[id])))
}

/** The step of the answer `id` that began with event `index`, whole; null when it cannot be read. */
export async function wholeStep(id: string, index: number): Promise<ChatStrip | null> {
  const result = await invoke('assistant.steps', { messageIds: [id], index })
  if (result.ok) return result.value.strips[0] ?? null
  console.warn('assistant.steps failed:', result.error)
  return null
}
