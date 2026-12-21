// The Instructions of a Project (worfy-project-panel ticket 06, spec «Context», story 37): the files the agents of the
// Project read, for the tab Context of the Project panel. In the order the spec names them:
//   1. the CLAUDE.md of each repository of the Project (its root);
//   2. the personal CLAUDE.md, in the folder Claude Code keeps its configuration in (claudeConfigDir);
//   3. the AGENTS.md of each repository;
//   4. the rules.md of the Project's Profile;
//   5. the rules the Harness plugin hands every Session (harness/hooks/inject-rules.mjs): its part for every agent
//      (hooks/rules/common.md), its rules on the shell commands that follow it on Claude Code, not on Codex
//      (hooks/rules/shell-claude.md), its writing rules that follow them for every agent but an implementer and a
//      scout (hooks/rules/writing.md), its part for the Orchestrator (hooks/rules/orchestrator.md) and the user's own rules
//      file of the Harness home (user/rules.md), which rides on the first. The plugin is the one Sessions load
//      (sessionHarnessPlugin of src/main/vendors/claude/options.ts): the copy this build carries, with the plugin
//      installed or no Harness at all; with the old Harness Sessions load none, and no rules are listed.
// Each with where it comes from and its size. A file that is not there — or is a folder — is not listed: nothing is
// made up. A link is followed: the size is that of the file it names.
//
// Nothing here writes: the files are only looked at (stat), and opened by the system on the window's Open after
// openableInstruction has found the file again.
import { realpath, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { InstructionFileView } from '../../shared/ipc/project-instructions'

export type InstructionFile = InstructionFileView

/** A repository of the Project: its name and its checkout. */
export interface InstructionRepo {
  name: string
  path: string
}

/** Where the Instructions of a Project lie on this machine. */
export interface InstructionPlaces {
  /** The repositories of the Project, in the order of its Profile; its root alone for a Project of one. */
  repos: readonly InstructionRepo[]
  /** The folder Claude Code keeps its configuration in: the personal CLAUDE.md lies there. */
  claudeConfig: string
  /** The Profile folder of the Project; null without one. */
  profileDir: string | null
  /**
   * The Harness plugin folder Sessions load (sessionHarnessPlugin), null when they load none (the old Harness), and
   * the Harness home whose user/rules.md the plugin adds.
   */
  harness: { pluginDir: string | null; harnessHome: string }
}

type Place = Omit<InstructionFile, 'size'>

/** Every file the Instructions may hold, whether it is there or not. */
function places({ repos, claudeConfig, profileDir, harness }: InstructionPlaces): Place[] {
  const inRepos = (kind: 'repository' | 'agents', name: string): Place[] => repos.map((repo) => ({ id: `${kind}:${repo.path}`, kind, name, from: `Repository ${repo.name}`, path: join(repo.path, name) }))
  const rules = harness.pluginDir === null ? '' : join(harness.pluginDir, 'hooks', 'rules')
  return [
    ...inRepos('repository', 'CLAUDE.md'),
    { id: 'personal', kind: 'personal', name: 'CLAUDE.md', from: 'Your Claude home', path: join(claudeConfig, 'CLAUDE.md') },
    ...inRepos('agents', 'AGENTS.md'),
    ...(profileDir === null ? [] : [{ id: 'profile', kind: 'profile' as const, name: 'rules.md', from: 'The Profile of the Project', path: join(profileDir, 'rules.md') }]),
    ...(harness.pluginDir === null
      ? []
      : [
          { id: 'harness:common', kind: 'harness' as const, name: 'common.md', from: 'Harness rules for every agent', path: join(rules, 'common.md') },
          { id: 'harness:shell-claude', kind: 'harness' as const, name: 'shell-claude.md', from: 'Harness shell rules, Claude Code only', path: join(rules, 'shell-claude.md') },
          { id: 'harness:writing', kind: 'harness' as const, name: 'writing.md', from: 'Harness writing rules, not for an implementer or a scout', path: join(rules, 'writing.md') },
          { id: 'harness:orchestrator', kind: 'harness' as const, name: 'orchestrator.md', from: 'Harness rules for the Orchestrator', path: join(rules, 'orchestrator.md') },
          { id: 'harness:user', kind: 'harness' as const, name: 'rules.md', from: 'Your own Harness rules', path: join(harness.harnessHome, 'user', 'rules.md') },
        ]),
  ]
}

/** The size of the regular file at `path`, links followed; null when there is none. */
async function sizeOf(path: string): Promise<number | null> {
  try {
    const info = await stat(path)
    return info.isFile() ? info.size : null
  } catch {
    return null
  }
}

/** The Instructions of the Project at `where`: the files that are there, in the order above. */
export async function listInstructions(where: InstructionPlaces): Promise<InstructionFile[]> {
  const all = places(where)
  const sizes = await Promise.all(all.map((place) => sizeOf(place.path)))
  return all.flatMap((place, index) => {
    const size = sizes[index]
    return size === null || size === undefined ? [] : [{ ...place, size }]
  })
}

/**
 * The real path of the file `id` of the Instructions at `where`, for the system to open; throws for an id that is none
 * of the files there now, and for a file that is, after its links, not a Markdown file: the name is fixed, but a link
 * may name anything, and the system must never start a program on a click on Open.
 */
export async function openableInstruction(where: InstructionPlaces, id: string): Promise<string> {
  const file = (await listInstructions(where)).find((each) => each.id === id)
  if (file === undefined) throw new Error(`${id} is not one of the Instructions of the Project`)
  const real = await realpath(file.path)
  if (extname(real).toLowerCase() !== '.md') throw new Error(`${file.path} is not a Markdown file: it links to ${real}`)
  return real
}
