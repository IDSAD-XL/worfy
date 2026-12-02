// Why an entry of Claude memory is not edited or deleted in the section (worfy-memory ticket 05): the words of the
// disabled buttons and of the note under the folder. Main refuses the same whatever the window asks
// (src/main/ipc/claude-memory.ts, src/main/claude-home/memory-write.ts).
import type { ClaudeMemoryEntryView, ClaudeMemoryRepoView } from '../../shared/ipc/claude-memory'

export const READ_ONLY: Record<NonNullable<ClaudeMemoryRepoView['readOnly']>, string> = {
  repository: 'A setting of the repository names this folder',
  override: 'An environment variable names this folder',
}

const LOCKED: Record<NonNullable<ClaudeMemoryEntryView['locked']>, string> = {
  link: 'The file is a symbolic link: change the file it leads to',
  name: 'worfy does not write a file of this name: change it in an editor',
}

/** Why the entry can be neither edited nor deleted; undefined when it can. */
export function lockOf(repo: ClaudeMemoryRepoView, entry: ClaudeMemoryEntryView): string | undefined {
  if (repo.readOnly !== null) return READ_ONLY[repo.readOnly]
  return entry.locked === null ? undefined : LOCKED[entry.locked]
}
