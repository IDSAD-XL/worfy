// Handlers of the `claudeMemory` domain (src/shared/ipc/claude-memory.ts; worfy-memory ticket 04): the Claude memory
// of each repository of a Project for the Claude memory section, and its folder shown in Finder. The repositories
// come from the layout main already keeps (projectLayouts of src/main/workflow/folder.ts), as the Changes screen
// takes them (src/main/ipc/changes.ts): the Profile's repositories, or the Project's root for a Project of one
// repository. Reading only, through src/main/claude-home/memory.ts; nothing is written.
//
// The folder is shown by the path main finds for a repository of the Project, never by a path the window sends: the
// `shell.openInEditor` channel refuses a path outside the Project, and the memory folder lies under the Claude home.
// It is shown in Finder (shell.showItemInFolder, as `projects.removal.reveal`), never opened: the folder may come from
// autoMemoryDirectory in a repository's settings, and shell.openPath would launch a folder such as `X.app`.
import { basename, resolve } from 'node:path'
import { claudeMemoryRead, claudeMemoryReveal } from '../../shared/ipc/claude-memory'
import { readClaudeMemory, type ReadMemoryOptions } from '../claude-home/memory'
import { defineHandler, type HandlerModule } from './index'

/** A repository of the Project: its name and its checkout. */
export interface MemoryRepo {
  name: string
  path: string
}

export interface ClaudeMemoryDeps {
  /** The repositories of the Project, in the order of its Profile; rejects for a Project the store does not know. */
  repos(projectId: string): Promise<readonly MemoryRepo[]>
  /** Shows a folder in the file manager without opening it (Electron's shell.showItemInFolder). */
  showFolder(path: string): Promise<void>
  /** The environment and home Claude Code is started with; worfy's own by default. */
  claude?: ReadMemoryOptions
}

export function claudeMemoryHandlers(deps: ClaudeMemoryDeps): HandlerModule {
  return [
    defineHandler(claudeMemoryRead, async ({ projectId }) => {
      const repos = await deps.repos(projectId)
      const read = await readClaudeMemory(
        repos.map((repo) => repo.path),
        deps.claude,
      )
      return { repos: read.map((memory, index) => ({ ...memory, name: repos[index]!.name })) }
    }),

    defineHandler(claudeMemoryReveal, async ({ projectId, root }) => {
      const repo = (await deps.repos(projectId)).find((each) => resolve(each.path) === resolve(root))
      if (repo === undefined) throw new Error(`${root} is not a repository of the Project`)
      const [memory] = await readClaudeMemory([repo.path], deps.claude)
      if (!memory!.exists) throw new Error(`the memory folder does not exist yet: ${memory!.dir}`)
      await deps.showFolder(memory!.dir)
      return { path: memory!.dir }
    }),
  ] satisfies HandlerModule
}

/** The repositories of a Project of the store: those of its layout, or its root alone. */
async function appRepos(projectId: string): Promise<readonly MemoryRepo[]> {
  const [{ projectStore }, { projectLayouts }] = await Promise.all([import('../projects/store'), import('../workflow/folder')])
  const root = projectStore().get(projectId).path
  const layout = await projectLayouts().get(root)
  return layout.repos.length > 0 ? layout.repos : [{ name: basename(root), path: root }]
}

/** The handlers over the app's dependencies; loading this module starts nothing. */
export default claudeMemoryHandlers({
  repos: appRepos,
  showFolder: async (path) => (await import('electron')).shell.showItemInFolder(path),
})
