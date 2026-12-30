/** One worktree of `git worktree list --porcelain`; the branch without `refs/heads/`, null when detached. */
export interface ListedWorktree {
  path: string
  head: string | null
  branch: string | null
}

/** The worktrees `git worktree list --porcelain` printed, the main one first. */
export function parseWorktreeList(stdout: string): ListedWorktree[] {
  const listed: ListedWorktree[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const value = line.slice(line.indexOf(' ') + 1)
    if (line.startsWith('worktree ')) listed.push({ path: value, head: null, branch: null })
    const last = listed.at(-1)
    if (last !== undefined && line.startsWith('HEAD ')) last.head = value
    if (last !== undefined && line.startsWith('branch ')) last.branch = value.replace(/^refs\/heads\//, '')
  }
  return listed
}
