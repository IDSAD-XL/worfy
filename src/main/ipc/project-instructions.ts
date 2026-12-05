// Handlers of the `projectInstructions` domain (src/shared/ipc/project-instructions.ts; worfy-project-panel ticket 06): the
// Instructions of a Project for the tab Context of the Project panel, and Open on one of them. The list comes from
// src/main/projects/instructions.ts over the places main finds itself: the repositories of the Project as the Claude
// memory takes them (appRepos of claude-memory.ts), the configuration folder of Claude Code, the Project's Profile
// folder from `bin/profile` (readProfileFolder) and the Harness plugin Sessions load (sessionHarnessPlugin of
// src/main/vendors/claude/options.ts over currentHarness: the copy of this build, none with the old Harness).
//
// Open builds the list again and opens the file of that id with the system (shell.openPath) only after
// openableInstruction has found it a Markdown file: no path from the window is ever opened, and the `shell.openInEditor`
// channel would refuse these files anyway — the personal CLAUDE.md, the Profile and the Harness lie outside the Project.
import { projectInstructionsList, projectInstructionsOpen } from '../../shared/ipc/project-instructions'
import { listInstructions, openableInstruction, type InstructionPlaces } from '../projects/instructions'
import { defineHandler, type HandlerModule } from './index'

export interface ProjectInstructionsDeps {
  /** Where the Instructions of the Project lie; rejects for a Project the store does not know. */
  places(projectId: string): Promise<InstructionPlaces>
  /** Opens a file in the app the system assigns to it (Electron's shell.openPath): '' when it did, else the reason. */
  openFile(path: string): Promise<string>
}

export function projectInstructionsHandlers(deps: ProjectInstructionsDeps): HandlerModule {
  return [
    defineHandler(projectInstructionsList, async ({ projectId }) => ({ files: await listInstructions(await deps.places(projectId)) })),

    defineHandler(projectInstructionsOpen, async ({ projectId, id }) => {
      const path = await openableInstruction(await deps.places(projectId), id)
      const refused = await deps.openFile(path)
      if (refused !== '') throw new Error(refused)
      return { path }
    }),
  ] satisfies HandlerModule
}

/** The places of a Project of the store on this machine. */
async function appPlaces(projectId: string): Promise<InstructionPlaces> {
  const [{ appRepos }, { projectStore }, { claudeConfigDir, claudeHome }, { currentHarness }, { sessionHarnessPlugin }, { readProfileFolder }, { harnessScriptEnv }] = await Promise.all([
    import('./claude-memory'),
    import('../projects/store'),
    import('../storage/paths'),
    import('../harness/locate'),
    import('../vendors/claude/options'),
    import('../workflow/profile'),
    import('../harness/script-env'),
  ])
  const root = projectStore().get(projectId).path
  const [repos, profile] = await Promise.all([appRepos(projectId), readProfileFolder({ root, claudeHome: claudeHome(), env: await harnessScriptEnv(), log: () => undefined })])
  const harness = currentHarness()
  // The rules of the plugin Sessions load, not of an installed copy: the copy of this build (ADR-0049).
  return { repos, claudeConfig: claudeConfigDir(), profileDir: profile.dir, harness: { pluginDir: sessionHarnessPlugin(harness.kind), harnessHome: harness.harnessHome } }
}

/** The handlers over the app's dependencies; loading this module starts nothing. */
export default projectInstructionsHandlers({
  places: appPlaces,
  openFile: async (path) => (await import('electron')).shell.openPath(path),
})
