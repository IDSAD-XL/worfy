// When each Codex thread of this Machine last changed, for the automatic archive (src/main/layout/archive.ts,
// ADR-0076): the idle time of a Codex Session counts from there, as a Claude Code Session's from the last record of its
// transcript. Asked only when the archive has a Codex Node to decide on.
//
// - Every Codex folder of the Machine is asked (src/main/storage/vendor-homes.ts), each by its own short-lived
//   `codex app-server`: a Session of another Vendor account keeps its thread in that account's folder. The list of the
//   Canvas (sessions-on-canvas.ts) asks the first account's folder alone.
// - The answer is all or nothing: one folder that failed, or a list of folders that may lack one, gives null. A thread
//   missing from the rest could be there, so the archive then leaves every Codex Node (not known, not closed: ADR-0031).
// - It comes within CODEX_TIMES_WAIT_MS, null when Codex is slower: a Codex that hangs holds up no run of the archive for
//   longer. The ask goes on to its own time limits meanwhile, and no second one starts beside it.
//
// worfy writes nothing into a Codex folder (ADR-0005); a folder that does not exist has no threads and starts no Codex.
import { existsSync } from 'node:fs'
import { within } from '../../agent/session/process'
import { codexHomes, homesKnown } from '../../storage/vendor-homes'
import { withCodex, type StartCodex } from './account'
import { appCodexStarterIn } from './harness-hooks'
import { listCodexThreads } from './history'

/** How long the archive waits for Codex. */
export const CODEX_TIMES_WAIT_MS = 10_000

/** A thread and the ISO time it last changed, as the archive takes a transcript (HistoryLike). */
export interface CodexThreadTime {
  sessionId: string
  lastAt?: string
}

export interface CodexThreadTimesOptions {
  /** The Codex folders of the Machine; codexHomes by default. */
  homes?: () => Promise<readonly string[]>
  /** Whether that list names every folder; homesKnown by default. */
  known?: () => Promise<boolean>
  /** Starts an app-server on a folder; appCodexStarterIn by default. */
  startIn?: (home: string) => StartCodex
  /** CODEX_TIMES_WAIT_MS by default. */
  waitMs?: number
  log?: (message: string, cause: unknown) => void
}

/** The reader of the times: null when they cannot be told now; it never rejects. */
export function codexThreadTimes(options: CodexThreadTimesOptions = {}): () => Promise<CodexThreadTime[] | null> {
  const { homes = codexHomes, known = homesKnown, startIn = appCodexStarterIn, waitMs = CODEX_TIMES_WAIT_MS, log = (message, cause) => console.warn(message, cause) } = options
  /** The reason last written to the log, so a Codex that keeps failing says it once. */
  let failure: string | undefined
  const ask = async (): Promise<CodexThreadTime[] | null> => {
    try {
      if (!(await known())) return null
      const folders = (await homes()).filter((folder) => existsSync(folder))
      const lists = await Promise.all(folders.map((folder) => withCodex(startIn(folder), undefined, listCodexThreads)))
      failure = undefined
      // A thread two folders have counts from its later change.
      const latest = new Map<string, number | null>()
      for (const { id, updatedAt } of lists.flat()) {
        const at = typeof updatedAt === 'number' ? updatedAt * 1000 : null
        const before = latest.get(id) ?? null
        latest.set(id, at === null || (before !== null && before > at) ? before : at)
      }
      return [...latest].map(([sessionId, at]) => ({ sessionId, ...(at === null ? {} : { lastAt: new Date(at).toISOString() }) }))
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      if (failure !== reason) log('[codex] could not tell the archive when the Codex threads changed', error)
      failure = reason
      return null
    }
  }
  let asking: Promise<CodexThreadTime[] | null> | undefined
  return async () => {
    const mine = (asking ??= ask().finally(() => (asking = undefined)))
    return (await within(mine, waitMs)) ? mine : null
  }
}
