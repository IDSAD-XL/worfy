// The private skills of a Project a scheduled run gets (worfy-polish ticket 369; src/main/schedules/skills.ts), read from
// a Profile folder on this machine's disk: the folder with the names in it, none without the team reviewer or without a
// Profile, and a read that fails as a reason, never as a rejection. And the line that tells of them on Codex.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { projectSkills } from '../../src/main/schedules/skills'
import { codexSkillsLine, codexToolsLine, SKILLS_MAX, type SchedulePlace } from '../../src/shared/schedules/acceptance'
import { SCHEDULE_REASON_MAX } from '../../src/shared/schedules/schedule'
import { removeTestTree } from '../remove'

let dir: string

beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), 'worfy-369-')), 'my project')
})

afterEach(() => {
  removeTestTree(join(dir, '..'))
})

const skill = (name: string, file = 'SKILL.md'): void => {
  const folder = join(dir, 'state', 'human-review', '.claude', 'skills', name)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, file), '---\nname: x\ndescription: x\n---\n')
}
const read = () => projectSkills(() => Promise.resolve({ dir, reason: null }))
const NONE = { folder: null, names: [], failed: null }

describe('projectSkills', () => {
  it('the folder a Session loads and the names of the skills in it; a folder without SKILL.md, or with a name no prompt can call, is no skill', async () => {
    skill('human-review')
    skill('audit-notes')
    skill('draft', 'notes.md')
    skill('two words')
    expect(await read()).toEqual({ folder: join(dir, 'state', 'human-review'), names: ['audit-notes', 'human-review'], failed: null })
  })

  it('none without the team reviewer in the Profile folder, and without a Profile folder: nothing failed', async () => {
    expect(await read()).toEqual(NONE)
    skill('human-review', 'notes.md')
    expect(await read()).toEqual(NONE)
    expect(await projectSkills(() => Promise.resolve({ dir: null, reason: 'no registered project' }))).toEqual(NONE)
  })

  it('a read of the Profile that failed is a reason of one line of the history, not a rejection', async () => {
    const failed = (reason: string) => projectSkills(() => Promise.resolve({ dir: null, reason, failed: true }))
    expect(await failed('profile failed with exit code 1')).toEqual({ folder: null, names: [], failed: 'profile failed with exit code 1' })
    expect((await failed('x'.repeat(SCHEDULE_REASON_MAX + 1))).failed).toHaveLength(SCHEDULE_REASON_MAX)
    expect(await projectSkills(() => Promise.reject(new Error('no login shell')))).toEqual({ folder: null, names: [], failed: 'no login shell' })
  })
})

describe('what goes out of the read', () => {
  it.each([
    ['/h/one', 'the script /h/one/.claude/bin/profile failed: /H/one', 'the script ~/.claude/bin/profile failed: ~'],
    ['/h/one', '/h/one2/x and /h/one.two', '/h/one2/x and /h/one.two'],
    ['D:\\h\\Some One', 'not a path: "D:\\\\h\\\\Some One\\\\x", D:/h/Some One/y', 'not a path: "~\\\\x", ~/y'],
    ['/', 'no /x', 'no /x'],
  ])('the home folder %s is ~ in the reason', async (home, reason, told) => {
    expect((await projectSkills(() => Promise.resolve({ dir: null, reason, failed: true }), home)).failed).toBe(told)
    expect((await projectSkills(() => Promise.reject(new Error(reason)), home)).failed).toBe(told)
  })

  it('at most SKILLS_MAX names, each of at most 64 characters', async () => {
    skill('human-review')
    skill('a'.repeat(64))
    skill('b'.repeat(65))
    expect((await read()).names).toEqual(['a'.repeat(64), 'human-review'])
    for (let n = 0; n < SKILLS_MAX; n++) skill(`s-${String(n).padStart(2, '0')}`)
    const { names, folder } = await read()
    expect(names).toHaveLength(SKILLS_MAX)
    expect(folder).not.toBeNull()
  })
})

describe('codexSkillsLine', () => {
  const place: SchedulePlace = { ok: true, repositories: [], skills: ['human-review', 'notes'] }
  const line = (prompt: string, vendor: 'claude' | 'codex' = 'codex', at: SchedulePlace | null = place): string | null => codexSkillsLine({ vendor, prompt }, at)

  it('names each skill of the Project the prompt calls', () => {
    expect(line('/human-review')).toBe("A run on Codex does not have /human-review: choose Claude Code to use the project's own skills.")
    expect(line('First (/notes), then /human-review.')).toBe("A run on Codex does not have /human-review and /notes: choose Claude Code to use the project's own skills.")
  })

  it.each(['Audit.', 'Read state/human-review/SKILL.md', '/human-review/SKILL.md', '/human-reviews', 'and/human-review'])('says nothing of a prompt that calls none: %s', (prompt) => {
    expect(line(prompt)).toBeNull()
  })

  it('says nothing on Claude Code, of a Project without skills, and of one no run can work in', () => {
    expect(line('/human-review', 'claude')).toBeNull()
    expect(line('/human-review', 'codex', { ok: true, repositories: [] })).toBeNull()
    expect(line('/human-review', 'codex', { ok: false, error: 'no git' })).toBeNull()
    expect(line('/human-review', 'codex', null)).toBeNull()
  })
})

describe('codexToolsLine', () => {
  it('says on Codex alone that a run calls MCP tools without asking (worfy-polish 430)', () => {
    expect(codexToolsLine({ vendor: 'codex' })).toBe('A run on Codex calls MCP tools without asking, also of integrations “Available to Autopilot”.')
    expect(codexToolsLine({ vendor: 'claude' })).toBeNull()
  })
})
