// The private skills of the Project a scheduled run gets (worfy-polish ticket 369; the Amendment of ADR-0102 of
// 2026-12-24): the folder a Session of a person gets (privateSkillsFolder, src/main/vendors/claude/query.ts), read by the
// Project's own folder at the start of the run, and the names of the skills in it, for the Assistant and the Accept.
//
// Claude Code alone loads the folder. Its writes to GitHub wait for the owner (src/main/vendors/claude/push-guard.ts), and
// without that guard sessionOptions gives an unattended Session no folder. A read that fails holds no run: its line
// says why the skills were not there (ScheduledRun.skillsMissing).
import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { SKILL_NAME, SKILLS_MAX } from '../../shared/schedules/acceptance'
import { SCHEDULE_REASON_MAX } from '../../shared/schedules/schedule'
import { privateFolder, reviewerSkill } from '../projects/review-offer'
import type { ProfileFolder } from '../workflow/profile'

/** The private skills of a Project: the folder a Session gets, null for none; the names in it; why they could not be read. */
export interface ProjectSkills {
  folder: string | null
  names: readonly string[]
  failed: string | null
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** `text` with the home folder written `~`, in either spelling of its separators, also doubled as JSON writes them: a Linked machine reads the History too. */
function withoutHome(text: string, home: string): string {
  const names = home.split(/[\\/]+/).map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return names.length < 2 || names.at(-1) === '' ? text : text.replace(new RegExp(`${names.join('[\\\\/]+')}(?![\\w.-])`, 'gi'), '~')
}

/** The private skills in the Profile folder `read` answers. Never rejects; a Project without a Profile or without the team reviewer has none. */
export async function projectSkills(read: () => Promise<ProfileFolder>, home = homedir()): Promise<ProjectSkills> {
  const none = (failed: string | null): ProjectSkills => ({ folder: null, names: [], failed: failed === null ? null : withoutHome(failed, home).slice(0, SCHEDULE_REASON_MAX) })
  try {
    const { dir, reason, failed } = await read()
    if (dir === null) return none(failed === true ? (reason ?? 'the Profile folder could not be read') : null)
    const folder = privateFolder(dir)
    if (!existsSync(reviewerSkill(folder))) return none(null)
    const skills = join(folder, '.claude', 'skills')
    const names = (await readdir(skills)).filter((name) => SKILL_NAME.test(name) && existsSync(join(skills, name, 'SKILL.md')))
    return { folder, names: names.sort().slice(0, SKILLS_MAX), failed: null }
  } catch (error) {
    return none(messageOf(error) || 'the Profile folder could not be read')
  }
}
