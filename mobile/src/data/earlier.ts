// The chats of a Project that worfy does not run now, for the end of its page: the history of the computer, read by folders.ts
// when the page opens and again when a chat there ends. In memory only.
import { CODEX, type Folders } from './folders'
import type { Earlier } from './projects'

export interface EarlierRead {
  /** null: nothing was read yet. */
  sessions: readonly Earlier[] | null
  /** Why it could not be read, in words of the computer; else empty. */
  problem: string
}
const NOTHING: EarlierRead = { sessions: null, problem: '' }

export function createEarlier(folders: Pick<Folders, 'read'>) {
  const read = new Map<string, EarlierRead>()
  const listeners = new Set<() => void>()
  const set = (key: string, next: Partial<EarlierRead>): void => {
    read.set(key, { ...(read.get(key) ?? NOTHING), ...next })
    for (const listener of listeners) listener()
  }
  const keyOf = (computer: string, root: string): string => `${computer} ${root}`
  return {
    get: (computer: string, root: string): EarlierRead => read.get(keyOf(computer, root)) ?? NOTHING,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /** Reads the history of the Project in `root`; what was read before stays until then. Returns what ends it. */
    read(computer: string, root: string): () => void {
      const key = keyOf(computer, root)
      let over = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const ask = async (times: number): Promise<void> => {
        try {
          const { history, loading } = await folders.read(computer, root)
          if (over) return
          set(key, { sessions: history, problem: '' })
          if (loading && times > 1) timer = setTimeout(() => void ask(times - 1), CODEX.after)
        } catch (error) {
          if (!over) set(key, { problem: error instanceof Error ? error.message : String(error) })
        }
      }
      if ((read.get(key)?.problem ?? '') !== '') set(key, { problem: '' })
      void ask(CODEX.times)
      return () => {
        over = true
        clearTimeout(timer)
      }
    },
    /** Nothing of a computer whose list went stays here either. */
    keep(computers: ReadonlySet<string>): void {
      for (const key of read.keys()) if (!computers.has(key.slice(0, key.indexOf(' ')))) read.delete(key)
    },
  }
}
export type EarlierStore = ReturnType<typeof createEarlier>
