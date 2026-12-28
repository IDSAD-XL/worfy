// Whether the Chat of the Assistant works (worfy-polish ticket 556): a message of the person is being answered, or waits for its turn.
// The Chat may be in the middle of a push then, or its question waits for Allow, which is a part of its answer. No Session
// of the registry tells of it, so who must not cut it off asks here: "Restart when idle" and the restart at a Wave
// boundary (src/main/update/idle.ts), and the question before a quit (src/main/quit-grace.ts). The automatic wakes and the
// compaction of the Chat do not count: cut off, they lose nothing. In a file of its own, which loads nothing.

let messages = 0
const listeners = new Set<() => void>()

function changed(by: 1 | -1): void {
  const before = messages > 0
  messages += by
  if (before === messages > 0) return
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch (error) {
      console.warn('[assistant] a listener of the work of the chat failed', error)
    }
  }
}

/** A message of the person came: the Chat works until the function returned is called, once or more. */
export function chatWorkStarted(): () => void {
  let over = false
  changed(1)
  return () => {
    if (over) return
    over = true
    changed(-1)
  }
}

export const chatWorking = (): boolean => messages > 0

/** Calls `listener` when the Chat begins to work and when it ends; answers the unsubscribe. */
export function onChatWork(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
