// The commands of the palette main has not answered yet (worfy-polish ticket 458). A command goes on when
// the palette is closed, so what runs is kept here and not in the palette: one opened meanwhile shows the
// command as running, its row inactive, so it does not start a second time.
import { create } from 'zustand'

/** The keys (runningKey) of the commands that run now. */
export const useRunningCommands = create<{ keys: ReadonlySet<string> }>(() => ({ keys: new Set() }))

/** A command by its Project and its id: "New session" of two Projects is two commands. */
export const runningKey = (projectId: string | undefined, commandId: string): string => `${projectId ?? ''}\n${commandId}`

export function setCommandRunning(key: string, running: boolean): void {
  useRunningCommands.setState(({ keys }) => {
    const next = new Set(keys)
    if (running) next.add(key)
    else next.delete(key)
    return { keys: next }
  })
}
