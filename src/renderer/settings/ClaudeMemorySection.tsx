// Settings → Claude memory (worfy-memory ticket 04): the Claude memory of the window's active Project, next to
// Settings → Assistant → Memory. The section only places ClaudeMemoryPanel, which can stand anywhere else as it is
// (the owner's decision Q10). It shows the memory of the machine worfy runs on: a window on a Project of a Linked
// machine says so instead.
import type { ReactElement } from 'react'
import { CLAUDE_MEMORY_ELSEWHERE, ClaudeMemoryPanel } from '../claude-memory/ClaudeMemoryPanel'
import { windowMachine } from '../ipc'
import { activeProject, useProjects } from '../projects/useProjects'
import type { SettingsGroup, SettingsIconName } from './sections'
import { closeSettings } from './settings-window'

export const order = 46
export const title = 'Claude memory'
export const group: SettingsGroup = 'Agents'
export const icon: SettingsIconName = 'list'
export const searchWords = 'CLAUDE.md remember notes files'

export default function ClaudeMemorySection(): ReactElement {
  const project = activeProject(useProjects())
  if (windowMachine() !== null) return <p className="w-setting-row__description">{CLAUDE_MEMORY_ELSEWHERE}</p>
  if (project === undefined) return <p className="w-setting-row__description">Open a Project to see its Claude memory.</p>
  return <ClaudeMemoryPanel key={project.id} projectId={project.id} onSessionOpened={closeSettings} />
}
