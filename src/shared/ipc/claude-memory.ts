// The `claudeMemory` domain (worfy-memory ticket 04): the Claude memory of the repositories of a Project — the auto
// memory files Claude Code keeps per git repository and machine — for the Claude memory section. Handled in
// src/main/ipc/claude-memory.ts over the reader of src/main/claude-home/memory.ts. Not the `memory` domain
// (src/shared/ipc/memory.ts), which is the RAM of worfy's own processes.
//
// Both channels are `local`, as `projects.removal.reveal` is: the section shows the memory of the machine worfy runs
// on, and a Linked machine never reaches them. The renderer sends only a Project id and a repository root; main finds the folder
// itself, so no path from the window is ever opened.
import { z } from 'zod'
import { MEMORY_TYPES } from '../claude-memory'
import { absolutePathSchema } from '../paths'
import { invokeChannel } from './channels'

export const claudeMemoryEntrySchema = z.object({
  /** The file name inside the memory folder. */
  file: z.string(),
  name: z.string().nullable(),
  description: z.string().nullable(),
  type: z.enum(MEMORY_TYPES).nullable(),
  /** The Session that wrote the file, as Claude Code stamped it; null when it stamped none. */
  originSessionId: z.string().nullable(),
  /** The time Claude Code stamped on its last write, as written. */
  modified: z.string().nullable(),
  /** The file's modification time, milliseconds since the epoch. */
  mtimeMs: z.number(),
  /** Whether a link of MEMORY.md points at the file. */
  inIndex: z.boolean(),
  /** The text, up to 256 KB. */
  text: z.string(),
  /** The file is longer than 256 KB and `text` is its beginning. */
  truncated: z.boolean(),
})
export type ClaudeMemoryEntryView = z.infer<typeof claudeMemoryEntrySchema>

export const claudeMemoryIndexSchema = z.object({
  lines: z.number().int(),
  chars: z.number().int(),
  overLines: z.boolean(),
  overChars: z.boolean(),
  truncated: z.boolean(),
})

export const claudeMemoryRepoSchema = z.object({
  /** The repository's name: its name in the Profile, or its folder's for a Project of one repository. */
  name: z.string(),
  /** The repository's checkout. */
  root: z.string(),
  /** The memory folder, as Claude Code started by worfy finds it. */
  dir: z.string(),
  /** Where the folder came from: the env override, the setting autoMemoryDirectory, or the default. */
  source: z.enum(['override', 'setting', 'default']),
  /** Whether the folder exists: Claude Code creates it when a Session of the repository starts. */
  exists: z.boolean(),
  /** The index MEMORY.md against the limits; null without one. */
  index: claudeMemoryIndexSchema.nullable(),
  entries: z.array(claudeMemoryEntrySchema),
})
export type ClaudeMemoryRepoView = z.infer<typeof claudeMemoryRepoSchema>

/** The Claude memory of each repository of the Project, in the order of its Profile. */
export const claudeMemoryRead = invokeChannel('claudeMemory.read', z.object({ projectId: z.string().min(1) }), z.object({ repos: z.array(claudeMemoryRepoSchema) }), 'local')

/**
 * Shows the memory folder of the repository `root` of the Project in Finder (Explorer on Windows), never opens it. `root` must be one
 * of the Project's repositories; main finds the folder again and refuses one that does not exist yet.
 */
export const claudeMemoryReveal = invokeChannel('claudeMemory.reveal', z.object({ projectId: z.string().min(1), root: absolutePathSchema }), z.object({ path: z.string() }), 'local')

declare module './channels' {
  interface IpcContract {
    'claudeMemory.read': typeof claudeMemoryRead
    'claudeMemory.reveal': typeof claudeMemoryReveal
  }
}
