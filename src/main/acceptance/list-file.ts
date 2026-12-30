// The list of a click on "Accept by use" (worfy-polish ticket 602): the checks of one message to the Orchestrator, in a file
// of worfy's own, `<Project data folder>/owner-checks/<time>-<random>.json` (ADR-0005). The message names the file, and the
// script of the skill owner-check reads it (harness/skills/owner-check/record-list.cjs): the text of a check, whatever it
// holds, goes neither through the agent that calls the script nor through its shell. The verdict, the machine, the
// copy, the commit, the owner's words and the day of the click are one for the whole list, so the same message sent twice
// asks for the same lines.
import { randomBytes } from 'node:crypto'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { dayOf } from '../../shared/acceptance/by-use'
import type { SeenOwnerCheck } from '../actions/launch'
import { writeJsonFile } from '../storage/json-file'
import { removeFile } from '../storage/remove'

export const OWNER_CHECKS_DIR = 'owner-checks'
/** A list is kept this long: its message may wait in the queue, or be sent again. */
export const KEEP_LIST_MS = 30 * 24 * 60 * 60_000

const listSchema = z.object({
  version: z.literal(1),
  /** The local day of the click, `YYYY-MM-DD`: the date of every line. */
  date: z.iso.date(),
  verdict: z.literal('pass'),
  platform: z.string(),
  copy: z.string(),
  sha: z.string(),
  words: z.string(),
  /** In the order they are recorded; `text` is the item's text as the owner saw it. */
  items: z.array(z.object({ epic: z.string().min(1), num: z.number().int().nonnegative(), item: z.number().int().positive(), text: z.string().min(1) })).min(1),
})

/** What every check of a list shares. A list holds only Pass: a Fail has words of its own. */
export type OwnerCheckShared = Pick<SeenOwnerCheck, 'platform' | 'copy' | 'sha' | 'words'>
export type OwnerCheckItem = Pick<SeenOwnerCheck, 'epic' | 'num' | 'item' | 'itemText'>

const listsDir = (projectDataDir: string): string => join(projectDataDir, OWNER_CHECKS_DIR)

/** Whether the skill's command can name a file in this folder: it puts the path in single quotes, on one line. */
export const canNameLists = (projectDataDir: string): boolean => !/['\r\n]/u.test(projectDataDir)

/** Writes the list and answers its path; lists older than KEEP_LIST_MS go. */
export function writeOwnerCheckList(projectDataDir: string, shared: OwnerCheckShared, items: readonly OwnerCheckItem[], now: number): string {
  const dir = listsDir(projectDataDir)
  const file = join(dir, `${new Date(now).toISOString().replace(/[:.]/g, '-')}-${randomBytes(4).toString('hex')}.json`)
  const { platform, copy, sha, words } = shared
  writeJsonFile(file, listSchema, { version: 1, date: dayOf(now), verdict: 'pass', platform, copy, sha, words, items: items.map(({ epic, num, item, itemText }) => ({ epic, num, item, text: itemText })) })
  dropOld(dir, now)
  return file
}

/** Removes the list of a message that was not sent. */
export function removeOwnerCheckList(file: string): void {
  try {
    removeFile(file)
  } catch (error) {
    console.warn('[acceptance] the list of a message that was not sent was not removed', error)
  }
}

function dropOld(dir: string, now: number): void {
  try {
    for (const name of readdirSync(dir)) {
      const file = join(dir, name)
      if (name.endsWith('.json') && now - statSync(file).mtimeMs > KEEP_LIST_MS) removeFile(file)
    }
  } catch (error) {
    console.warn('[acceptance] an old list of checks was not removed', error)
  }
}
