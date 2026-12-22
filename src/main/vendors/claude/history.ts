// The history part of the Claude driver: Claude Code's transcripts, the JSONL files under
// <claude home>/projects, as src/main/claude-home/ reads them today — the list of a Project's
// Sessions (ClaudeHomeRegistry.sessions) and a transcript's lines (tail.ts), parsed by the
// transcript reader (src/shared/transcript/parse.ts).
import { rm } from 'node:fs/promises'
import { parseTranscriptLines } from '../../../shared/transcript/parse'
import { FORK_REFUSALS } from '../../../shared/ipc/sessions'
import type { HistoryPart, HistorySession } from '../history'

/** The ClaudeHomeRegistry of the Claude home, loaded at the call: it stays out of the Session registry's imports. */
async function registry() {
  const [{ ClaudeHomeRegistry }, { claudeHomes }] = await Promise.all([import('../../claude-home/registry'), import('../../storage/vendor-homes')])
  return new ClaudeHomeRegistry({ homes: claudeHomes })
}

/**
 * Where a Session was started, by the `entrypoint` Claude Code wrote for it: `sdk-ts` is written by
 * every program on the Agent SDK, worfy among them, so it tells nothing (src/renderer/claude-home/session-nodes.ts).
 */
const originOf = (entrypoint: string | undefined): HistorySession['origin'] => (entrypoint === undefined || entrypoint === 'sdk-ts' ? null : 'external')

export const claudeHistory: HistoryPart = {
  // The Sessions of `cwd` and of its git worktrees, as the Project's history lists them.
  async list(cwd) {
    const { history } = await (await registry()).sessions(cwd)
    return history.map((session) => ({
      id: session.sessionId,
      cwd: session.cwd ?? null,
      title: session.title ?? null,
      updatedAt: session.modifiedAt,
      origin: originOf(session.entrypoint),
    }))
  },
  async read(id, cwd) {
    const path = await (await registry()).transcriptPath(cwd, id)
    if (path === null) throw new Error(`no transcript of the Claude Code Session ${id} in ${cwd}`)
    const [{ readNewLines }, { imageRef }] = await Promise.all([import('../../claude-home/tail'), import('../../agent/attachments')])
    const lines: string[] = []
    let chunk = await readNewLines(path)
    lines.push(...chunk.lines)
    while (chunk.more) {
      chunk = await readNewLines(path, chunk.cursor)
      lines.push(...chunk.lines)
    }
    // Images named by the hash of their copy, as the Session view reads them (src/main/ipc/claude-home.ts).
    return parseTranscriptLines(lines, { imageRef })
  },
  async fork(id, cwd, messageUuid, keep) {
    // `local`, as Resume reads the Session (src/main/agent/node-sessions.ts): the caller may write in the Project.
    const path = await (await registry()).transcriptPath({ path: cwd, local: true }, id)
    if (path === null) throw new Error(FORK_REFUSALS.transcript)
    const [{ forkTranscript }, { forkFile }] = await Promise.all([import('./fork'), import('./fork-copy')])
    const copyId = await forkTranscript(path, id, messageUuid)
    try {
      keep(copyId)
    } catch (refusal) {
      // The very file this fork wrote, next to its source: fork-copy.ts makes it new and never takes one that was there.
      const file = forkFile(path, id, copyId)
      if (file !== null) await rm(file, { force: true }).catch((error: unknown) => console.warn(`worfy: the transcript of a refused fork stays (Session ${copyId}):`, error))
      throw refusal
    }
    return copyId
  },
}
