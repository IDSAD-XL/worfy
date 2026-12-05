// The `projectInstructions` domain (worfy-project-panel ticket 06, spec «Context», story 37): the Instructions of a
// Project — the files its agents read: the CLAUDE.md of each repository, the personal CLAUDE.md of the Claude home, the
// AGENTS.md of each repository, the rules.md of the Profile and the rules the Harness plugin gives every Session — for
// the tab Context of the Project panel. Handled in src/main/ipc/project-instructions.ts over
// src/main/projects/instructions.ts, which only reads.
//
// Both channels are `local`, as `claudeMemory.*` are: the files are those of the machine worfy runs on, and a window on
// a Project of a Linked machine shows why it has none (the spec's rule on permissions). The window sends only a Project id and a
// file's id from the list; main builds the list again and opens the file it finds, never a path from the window.
import { z } from 'zod'
import { invokeChannel } from './channels'

/** Where a file of the Instructions comes from: a repository's CLAUDE.md or AGENTS.md, the Claude home, the Profile, the Harness. */
export const INSTRUCTION_KINDS = ['repository', 'personal', 'agents', 'profile', 'harness'] as const
export type InstructionKind = (typeof INSTRUCTION_KINDS)[number]

export const instructionFileSchema = z.object({
  /** The file's id in the list: what Open sends back. */
  id: z.string(),
  kind: z.enum(INSTRUCTION_KINDS),
  /** The file's name: CLAUDE.md, AGENTS.md, rules.md, common.md… */
  name: z.string(),
  /** Where it comes from, in words: «Repository app», «Your Claude home», «The Profile of the Project»… */
  from: z.string(),
  /** Its path on this machine. */
  path: z.string(),
  /** Its size in bytes. */
  size: z.number().int().nonnegative(),
})
export type InstructionFileView = z.infer<typeof instructionFileSchema>

/** The Instructions of the Project, in the order its agents read them; a file that is not there is not listed. */
export const projectInstructionsList = invokeChannel('projectInstructions.list', z.object({ projectId: z.string().min(1) }), z.object({ files: z.array(instructionFileSchema) }), 'local')

/** Opens the file `id` of the Project's Instructions in the app the system assigns to Markdown; refused for any other id. */
export const projectInstructionsOpen = invokeChannel('projectInstructions.open', z.object({ projectId: z.string().min(1), id: z.string().min(1).max(4096) }), z.object({ path: z.string() }), 'local')

declare module './channels' {
  interface IpcContract {
    'projectInstructions.list': typeof projectInstructionsList
    'projectInstructions.open': typeof projectInstructionsOpen
  }
}
