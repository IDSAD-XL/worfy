// Handlers of the `claudeMemory` domain (src/shared/ipc/claude-memory.ts; worfy-memory tickets 04 and 05): the Claude memory
// of each repository of a Project for the Claude memory section, and its folder shown in Finder. The repositories
// come from the layout main already keeps (projectLayouts of src/main/workflow/folder.ts), as the Changes screen
// takes them (src/main/ipc/changes.ts): the Profile's repositories, or the Project's root for a Project of one
// repository. Read through src/main/claude-home/memory.ts; saved and deleted through memory-write.ts next to it, which
// nothing else calls: worfy writes a memory file only when the user saves or deletes an entry in the section, and only
// in a folder it may write (memoryDirOfRepo): one a setting of the repository names is refused here, whatever the window
// asks.
//
// The folder is shown by the path main finds for a repository of the Project, never by a path the window sends: the
// `shell.openInEditor` channel refuses a path outside the Project, and the memory folder lies under the Claude home.
// It is shown in Finder (shell.showItemInFolder, as `projects.removal.reveal`), never opened: the folder may come from
// autoMemoryDirectory in a repository's settings, and shell.openPath would launch a folder such as `X.app`.
import { basename, resolve } from 'node:path'
import { claudeMemoryDelete, claudeMemoryDeletePreview, claudeMemoryRead, claudeMemoryReveal, claudeMemorySave } from '../../shared/ipc/claude-memory'
import { memoryDirOfRepo, readClaudeMemory, type ReadMemoryOptions } from '../claude-home/memory'
import { deleteMemoryFile, previewDelete, saveMemoryFile } from '../claude-home/memory-write'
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
  /** What moves a file to the Trash (Electron's shell.trashItem), ready to be asked without another turn. */
  trash(): Promise<(path: string) => Promise<void>>
  /** The environment and home Claude Code is started with; worfy's own by default. */
  claude?: ReadMemoryOptions
}

export function claudeMemoryHandlers(deps: ClaudeMemoryDeps): HandlerModule {
  /** The repository of the Project at `root`; a folder that is none of them is refused. */
  const repoOf = async (projectId: string, root: string): Promise<MemoryRepo> => {
    const repo = (await deps.repos(projectId)).find((each) => resolve(each.path) === resolve(root))
    if (repo === undefined) throw new Error(`${root} is not a repository of the Project`)
    return repo
  }
  /** The memory folder to write, found again; null when it is not the one the window has shown. */
  const writableDir = async ({ projectId, root, dir }: { projectId: string; root: string; dir: string }): Promise<string | null> => {
    const found = await memoryDirOfRepo((await repoOf(projectId, root)).path, deps.claude)
    if (found.path !== dir) return null
    if (found.readOnly !== null) throw new Error(`the memory folder is read only here: ${found.readOnly === 'repository' ? 'a setting of the repository names it' : 'an environment variable names it'}`)
    return found.path
  }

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
      const repo = await repoOf(projectId, root)
      const [memory] = await readClaudeMemory([repo.path], deps.claude)
      if (!memory!.exists) throw new Error(`the memory folder does not exist yet: ${memory!.dir}`)
      await deps.showFolder(memory!.dir)
      return { path: memory!.dir }
    }),

    defineHandler(claudeMemorySave, async (request) => {
      const dir = await writableDir(request)
      return dir === null ? { outcome: 'changed' as const } : saveMemoryFile(dir, request.file, request.expected, request.text)
    }),

    defineHandler(claudeMemoryDeletePreview, async (request) => {
      const dir = await writableDir(request)
      return dir === null ? { outcome: 'changed' as const } : previewDelete(dir, request.file, request.expected)
    }),

    defineHandler(claudeMemoryDelete, async (request) => {
      const dir = await writableDir(request)
      if (dir === null) return { outcome: 'changed' as const }
      return deleteMemoryFile(dir, request.file, request.expected, request, await deps.trash())
    }),
  ] satisfies HandlerModule
}

/** The repositories of a Project of the store: those of its layout, or its root alone. The Instructions take them too (project-instructions.ts). */
export async function appRepos(projectId: string): Promise<readonly MemoryRepo[]> {
  const [{ projectStore }, { projectLayouts }] = await Promise.all([import('../projects/store'), import('../workflow/folder')])
  const root = projectStore().get(projectId).path
  const layout = await projectLayouts().get(root)
  return layout.repos.length > 0 ? layout.repos : [{ name: basename(root), path: root }]
}

/** The handlers over the app's dependencies; loading this module starts nothing. */
export default claudeMemoryHandlers({
  repos: appRepos,
  showFolder: async (path) => (await import('electron')).shell.showItemInFolder(path),
  trash: async () => {
    const { shell } = await import('electron')
    return (path) => shell.trashItem(path)
  },
})
