// The history of a Project's folder at a computer (`claudeHome.sessions`), for everyone on the phone who reads it: the list of
// earlier chats (earlier.ts) and an open chat that worfy does not run (chats.ts). The call also subscribes the phone to the
// changes of that folder, and the computer keeps one subscription for each folder, whoever asked. So one place counts who still
// needs it, and gives it back when nobody does: a list that was read must not end what a chat listens to.
//
// The channel's own schema refuses the whole answer for one field of a newer worfy, so the phone reads it item by item, as
// src/shared/home/read.ts does.
import { z } from 'zod'
import { CODEX_LOADING_RETRY_MS, claudeHomeChanged, claudeHomeClose, claudeHomeSessions } from '../../../src/shared/ipc/claude-home'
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

export interface Folder {
  history: readonly Earlier[]
  /** The computer still waits for Codex: its chats are not in `history` yet. */
  loading: boolean
}

/** How often the phone asks again while the computer waits for Codex, and how long after an answer. */
export const CODEX = { times: 5, after: CODEX_LOADING_RETRY_MS }

export function createFolders(transport: Transport) {
  /** How many need the subscription of a folder now: those who hear it, and the reads on their way. */
  const needed = new Map<string, number>()
  function need(computer: string, root: string): () => void {
    const key = `${computer} ${root}`
    needed.set(key, (needed.get(key) ?? 0) + 1)
    let over = false
    return () => {
      if (over) return
      over = true
      const left = (needed.get(key) ?? 1) - 1
      if (left > 0) return void needed.set(key, left)
      needed.delete(key)
      // Nobody waits for the answer: without it the computer only goes on telling of its changes.
      void transport.call(computer, claudeHomeClose, { projectRoot: root }).catch(() => undefined)
    }
  }
  return {
    async read(computer: string, root: string): Promise<Folder> {
      const done = need(computer, root)
      try {
        const { history, codexLoading } = await transport.call(computer, sessions, { projectRoot: root })
        return { history, loading: codexLoading === true }
      } finally {
        done()
      }
    },
    /**
     * Tells which chats of the folder were written to. The computer tells it from the next `read` on, over each connection
     * anew. Returns what ends it.
     */
    hear(computer: string, root: string, changed: (chats: readonly string[]) => void): () => void {
      const done = need(computer, root)
      const stop = transport.on(computer, claudeHomeChanged, ({ projectRoot, transcripts }) => {
        if (projectRoot === root && transcripts.length > 0) changed(transcripts)
      })
      return () => {
        stop()
        done()
      }
    },
  }
}
export type Folders = ReturnType<typeof createFolders>
