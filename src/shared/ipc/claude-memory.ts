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
  /** Why the entry is never edited or deleted here: it is a symbolic link, or its name is none worfy writes. */
  locked: z.enum(['link', 'name']).nullable(),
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
  /** Why worfy never writes the folder: a setting of the repository names it, or the env override does. */
  readOnly: z.enum(['repository', 'override']).nullable(),
  /** Whether the folder exists: Claude Code creates it when a Session of the repository starts. */
  exists: z.boolean(),
  /** Why the folder that exists could not be read, as the system's error code; `index` and `entries` are then empty. */
  unreadable: z.string().optional(),
  /** The index MEMORY.md against the limits; null without one, and for one that could not be read. */
  index: claudeMemoryIndexSchema.nullable(),
  /** Why MEMORY.md could not be read, as the system's error code; `inIndex` of the entries then says nothing. */
  indexUnreadable: z.string().optional(),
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

const stampSchema = z.object({ mtimeMs: z.number(), size: z.number().int() })

/** The entry a save or a delete is about, as the section has shown it. */
const entryRequest = {
  projectId: z.string().min(1),
  root: absolutePathSchema,
  /** The memory folder of the list: main finds it again, and another one answers `changed`. Never used as a path. */
  dir: z.string().min(1),
  /** The bare file name of an entry: a path, a link, a folder and MEMORY.md are refused. */
  file: z.string().min(1),
  expected: stampSchema,
}

/** `changed` — the folder, the entry or MEMORY.md is not what was shown, or is gone; nothing was touched: read it again. */
const changed = z.object({ outcome: z.literal('changed') })

/** Saves an entry's whole text. Only on the user's Save in the section. */
export const claudeMemorySave = invokeChannel(
  'claudeMemory.save',
  z.object({ ...entryRequest, text: z.string() }),
  z.discriminatedUnion('outcome', [z.object({ outcome: z.literal('saved') }), changed]),
  'local',
)

/** What a delete of the entry would do, for the user to confirm; writes nothing. */
export const claudeMemoryDeletePreview = invokeChannel(
  'claudeMemory.deletePreview',
  z.object(entryRequest),
  z.discriminatedUnion('outcome', [
    z.object({
      outcome: z.literal('ready'),
      /** The full path of the file. */
      path: z.string(),
      /** The lines of MEMORY.md that would go, and how many would stay that mention the entry. */
      lines: z.array(z.string()),
      mentions: z.number().int(),
      /** MEMORY.md as it was read; null without one. */
      index: stampSchema.nullable(),
    }),
    changed,
  ]),
  'local',
)

/** Moves an entry to the Trash and takes its lines out of MEMORY.md, as the preview said. Only on the user's confirmed Delete. */
export const claudeMemoryDelete = invokeChannel(
  'claudeMemory.delete',
  z.object({ ...entryRequest, lines: z.array(z.string()), index: stampSchema.nullable() }),
  z.discriminatedUnion('outcome', [
    /** `removed` — the lines of MEMORY.md that went; `mentions` — those left that mention the entry. */
    z.object({ outcome: z.literal('deleted'), removed: z.number().int(), mentions: z.number().int() }),
    changed,
    /** The lines left MEMORY.md, but the file could not be moved to the Trash. */
    z.object({ outcome: z.literal('kept'), removed: z.number().int(), reason: z.string() }),
  ]),
  'local',
)

declare module './channels' {
  interface IpcContract {
    'claudeMemory.read': typeof claudeMemoryRead
    'claudeMemory.reveal': typeof claudeMemoryReveal
    'claudeMemory.save': typeof claudeMemorySave
    'claudeMemory.deletePreview': typeof claudeMemoryDeletePreview
    'claudeMemory.delete': typeof claudeMemoryDelete
  }
}
