// The one table of Claude Code's file and shell tools (worfy-polish ticket 261, src/main/agent/tool-targets.ts), which
// "Always allow", the Product Session guard, the memory guard and the push guard read. The names are written out here:
// a tool added to the table, or a changed answer about Monitor, has to be written here as well.
import { describe, expect, it } from 'vitest'
import { fileToolField, guardedShell, shellToolFields } from '../../src/main/agent/tool-targets'

describe('the table of file and shell tools', () => {
  it.each([
    ['Edit', 'file_path'],
    ['MultiEdit', 'file_path'],
    ['Write', 'file_path'],
    ['NotebookEdit', 'notebook_path'],
    ['Read', undefined],
    ['Bash', undefined],
  ])('the field of %s that names the file it writes is %s', (tool, field) => {
    expect(fileToolField(tool)).toBe(field)
  })

  it.each([
    ['Bash', 'bash', ['timeout', 'run_in_background']],
    ['PowerShell', 'powershell', ['timeout', 'run_in_background']],
    // "Always allow" knows Monitor, the guards do not judge it.
    ['Monitor', undefined, ['timeout_ms']],
  ])('the shell tool %s is read by the guards as %s', (tool, shell, own) => {
    expect(guardedShell(tool)).toBe(shell)
    expect([...(shellToolFields(tool) ?? [])]).toEqual(['command', 'description', 'dangerouslyDisableSandbox', 'allowed_domains', ...own])
  })

  it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__', 'Write ', 'bash', ''])('knows no tool by the name "%s"', (tool) => {
    expect(fileToolField(tool)).toBeUndefined()
    expect(shellToolFields(tool)).toBeUndefined()
    expect(guardedShell(tool)).toBeUndefined()
  })
})
