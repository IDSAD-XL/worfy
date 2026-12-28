import { sameFolder } from '../../shared/ipc/checks'

/**
 * The folder the relative links of a Session's agent are of (Markdown.tsx, `sessionDir`): the one the Session runs in, when
 * it is not the Project root — a worktree, a folder inside. Undefined for the root, and while either is not known.
 */
export const sessionDirOf = (cwd: string | null | undefined, root: string | undefined): string | undefined => (cwd == null || root === undefined || sameFolder(cwd, root) ? undefined : cwd)
