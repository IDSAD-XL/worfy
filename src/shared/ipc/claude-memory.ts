// The `claudeMemory` domain (worfy-memory tickets 04 and 05): the Claude memory of the repositories of a Project — the auto
// memory files Claude Code keeps per git repository and machine — for the Claude memory section. Handled in
// src/main/ipc/claude-memory.ts over the reader of src/main/claude-home/memory.ts and the writer memory-write.ts next
// to it. Not the `memory` domain
// (src/shared/ipc/memory.ts), which is the RAM of worfy's own processes.
//
// Every channel is `local`, as `projects.removal.reveal` is: the section shows and changes the memory of the machine
// worfy runs on, and a Linked machine never reaches them. The renderer sends only a Project id, a repository root and
// a file's bare name; main finds the folder itself, so no path from the window is ever opened, written or deleted.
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
  /** The file's modification time, milliseconds since the epoch, and its size in bytes: what a save or a delete names. */
  mtimeMs: z.number(),
  size: z.number().int(),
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

/** The entry a save or a delete is about, and the file as the section has shown it. */
const entryRequest = {
  projectId: z.string().min(1),
  root: absolutePathSchema,
  /** The bare file name of an entry: a path, a link, a folder and MEMORY.md are refused. */
  file: z.string().min(1),
  expected: z.object({ mtimeMs: z.number(), size: z.number().int() }),
}

/** `changed` — the file is not what `expected` says, or gone, and was not touched: read it again. */
const changed = z.object({ outcome: z.literal('changed') })

/** Saves an entry's whole text. Only on the user's Save in the section. */
export const claudeMemorySave = invokeChannel(
  'claudeMemory.save',
  z.object({ ...entryRequest, text: z.string() }),
  z.discriminatedUnion('outcome', [z.object({ outcome: z.literal('saved') }), changed]),
  'local',
)

/** Deletes an entry and its line of MEMORY.md. Only on the user's confirmed Delete in the section. */
export const claudeMemoryDelete = invokeChannel(
  'claudeMemory.delete',
  z.object(entryRequest),
  z.discriminatedUnion('outcome', [
    /** `mentions` — the lines of MEMORY.md left that still link the file. */
    z.object({ outcome: z.literal('deleted'), mentions: z.number().int() }),
    changed,
    /** MEMORY.md changed at that moment; nothing was touched. */
    z.object({ outcome: z.literal('index-changed') }),
    /** The line left MEMORY.md, but the file could not be deleted. */
    z.object({ outcome: z.literal('kept'), reason: z.string() }),
  ]),
  'local',
)

declare module './channels' {
  interface IpcContract {
    'claudeMemory.read': typeof claudeMemoryRead
    'claudeMemory.reveal': typeof claudeMemoryReveal
    'claudeMemory.save': typeof claudeMemorySave
    'claudeMemory.delete': typeof claudeMemoryDelete
  }
}
