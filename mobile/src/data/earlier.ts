// The chats of a Project that worfy does not run now, for the end of its page: the history of the computer
// (`claudeHome.sessions`), read when the page opens and again when a chat there ends. In memory only. The call also subscribes
// the phone to changes of that history, so the subscription is given back at once: a page that wants them asks for itself.
//
// The channel's own schema refuses the whole answer for one field of a newer worfy, so the phone reads it item by item, as
// src/shared/home/read.ts does.
import { z } from 'zod'
import { CODEX_LOADING_RETRY_MS, claudeHomeClose, claudeHomeSessions } from '../../../src/shared/ipc/claude-home'
import type { Transport } from '../link/transport'
import type { Earlier } from './projects'

const session = z
  .object({ sessionId: z.string().min(1), title: z.string().nullable().catch(null), lastAt: z.string().optional().catch(undefined), modifiedAt: z.number(), vendor: z.string().optional().catch(undefined) })
  .transform(({ sessionId, title, lastAt, modifiedAt, vendor }): Earlier => {
    const said = Date.parse(lastAt ?? '')
    return { id: sessionId, title, at: Number.isNaN(said) ? modifiedAt : said, codex: vendor === 'codex' }
  })
const sessions = {
  ...claudeHomeSessions,
  output: z.object({
    history: z.array(z.unknown()).transform((all) => all.flatMap((one) => session.safeParse(one).data ?? [])),
    codexLoading: z.boolean().optional().catch(undefined),
  }),
}

export interface EarlierRead {
  /** null: nothing was read yet. */
  sessions: readonly Earlier[] | null
  /** Why it could not be read, in words of the computer; else empty. */
  problem: string
}
const NOTHING: EarlierRead = { sessions: null, problem: '' }
/** How often the phone asks again while the computer waits for Codex. */
const TIMES = 5

export function createEarlier(transport: Transport) {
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
          const { history, codexLoading } = await transport.call(computer, sessions, { projectRoot: root })
          // Nobody waits for the answer: without it the computer only goes on telling of its changes.
          void transport.call(computer, claudeHomeClose, { projectRoot: root }).catch(() => undefined)
          if (over) return
          set(key, { sessions: history, problem: '' })
          if (codexLoading === true && times > 1) timer = setTimeout(() => void ask(times - 1), CODEX_LOADING_RETRY_MS)
        } catch (error) {
          if (!over) set(key, { problem: error instanceof Error ? error.message : String(error) })
        }
      }
      if ((read.get(key)?.problem ?? '') !== '') set(key, { problem: '' })
      void ask(TIMES)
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
