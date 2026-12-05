// The pause of a Project (worfy-polish ticket 183): while a Project is paused, worfy starts nothing new in it by itself —
// the continuation of a Session after a restart (src/main/agent/continuity.ts), Auto-continue
// (src/main/agent/orchestrator-continue.ts), the closed list of the Assistant (src/main/assistant/actions/closed-list.ts)
// and an Autopilot run cut off by a restart (src/main/autopilot/run.ts). What already runs goes to its end, and what a
// person starts by hand goes.
//
// The pause is the file `pause.json` being there in the Project's data folder: its content is for a reader only. So a
// file that is cut off, is no JSON or was written by a newer worfy still pauses, and none of them is set aside as a
// broken settings file is (readJsonFile) — that would lift the pause with nobody asking. Any answer but "no such file"
// means paused, and is logged; it stops nothing else of worfy. Nothing is cached: each check asks the disk, so a pause
// holds whatever the copy of worfy that set it.
import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { writeJsonFile } from '../storage/json-file'
import { removeFile } from '../storage/remove'

export const PAUSE_FILE = 'pause.json'

const pauseSchema = z.object({
  version: z.literal(1),
  /** When the pause was pressed, ISO 8601. */
  at: z.string(),
})

/** Whether the Project whose data folder is `dataDir` is paused. Never throws. */
export function readPaused(dataDir: string): boolean {
  const file = join(dataDir, PAUSE_FILE)
  try {
    // lstat, not existsSync: existsSync answers false for a file that cannot be looked at, too.
    lstatSync(file)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    console.warn(`[projects] ${file} could not be looked at; the Project counts as paused`, error)
    return true
  }
}

/** Pauses the Project; one paused already stays as it was paused. */
export function writePause(dataDir: string, at: Date = new Date()): void {
  if (readPaused(dataDir)) return
  writeJsonFile(join(dataDir, PAUSE_FILE), pauseSchema, { version: 1, at: at.toISOString() })
}

/** Lifts the pause, whatever the file holds; one not paused stays so. */
export function clearPause(dataDir: string): void {
  removeFile(join(dataDir, PAUSE_FILE))
}
