// The folders of Claude Code and Codex on the Machine (src/main/storage/vendor-homes.ts, worfy-polish ticket 234): from
// the agent environment the Sessions get, not from worfy's own; each spelled as the environment gave it; one folder
// listed once; a test run's WORFY_CLAUDE_HOME alone.
import { describe, expect, it } from 'vitest'
import { claudeHomesOf, codexHomesOf } from '../../src/main/storage/vendor-homes'

const HOME = '/Users/owner'

describe('the Claude Code folders of the Machine', () => {
  it('is <home>/.claude alone when the agent environment names no CLAUDE_CONFIG_DIR', () => {
    expect(claudeHomesOf({ agent: {}, env: {}, home: HOME, platform: 'darwin' })).toEqual(['/Users/owner/.claude'])
    expect(claudeHomesOf({ agent: { CLAUDE_CONFIG_DIR: '' }, env: {}, home: HOME, platform: 'darwin' })).toEqual(['/Users/owner/.claude'])
  })

  it('adds CLAUDE_CONFIG_DIR of the agent environment, spelled as the environment gave it', () => {
    expect(claudeHomesOf({ agent: { CLAUDE_CONFIG_DIR: '/Users/owner/.claude-work/' }, env: {}, home: HOME, platform: 'darwin' })).toEqual([
      '/Users/owner/.claude',
      '/Users/owner/.claude-work/',
    ])
  })

  it("reads the agent environment, not worfy's own", () => {
    expect(claudeHomesOf({ agent: {}, env: { CLAUDE_CONFIG_DIR: '/Users/owner/.claude-work' }, home: HOME, platform: 'darwin' })).toEqual(['/Users/owner/.claude'])
  })

  it('lists ~/.claude once when CLAUDE_CONFIG_DIR names it in another spelling', () => {
    for (const same of ['/Users/owner/.claude', '/Users/owner/.claude/', '/Users/owner/./.claude'])
      expect(claudeHomesOf({ agent: { CLAUDE_CONFIG_DIR: same }, env: {}, home: HOME, platform: 'darwin' })).toEqual(['/Users/owner/.claude'])
  })

  it('uses the Windows path rules on win32: backslashes, a trailing separator and letter case name one folder', () => {
    const home = 'C:\\Users\\owner'
    expect(claudeHomesOf({ agent: { CLAUDE_CONFIG_DIR: 'c:\\users\\owner\\.CLAUDE\\' }, env: {}, home, platform: 'win32' })).toEqual(['C:\\Users\\owner\\.claude'])
    expect(claudeHomesOf({ agent: { CLAUDE_CONFIG_DIR: 'D:\\claude-work\\' }, env: {}, home, platform: 'win32' })).toEqual(['C:\\Users\\owner\\.claude', 'D:\\claude-work\\'])
  })

  it("is a test run's WORFY_CLAUDE_HOME alone: the agent environment's folder never reaches a test", () => {
    expect(claudeHomesOf({ agent: { CLAUDE_CONFIG_DIR: '/Users/owner/.claude-work' }, env: { WORFY_CLAUDE_HOME: '/tmp/fixture' }, home: HOME, platform: 'darwin' })).toEqual(['/tmp/fixture'])
  })
})

describe('the Codex folders of the Machine', () => {
  it('is <home>/.codex, then CODEX_HOME of the agent environment as it was given', () => {
    expect(codexHomesOf({ agent: {}, env: {}, home: HOME, platform: 'darwin' })).toEqual(['/Users/owner/.codex'])
    expect(codexHomesOf({ agent: { CODEX_HOME: '/Users/owner/codex-work' }, env: {}, home: HOME, platform: 'darwin' })).toEqual(['/Users/owner/.codex', '/Users/owner/codex-work'])
    expect(codexHomesOf({ agent: { CODEX_HOME: '/Users/owner/.codex/' }, env: {}, home: HOME, platform: 'darwin' })).toEqual(['/Users/owner/.codex'])
  })

  it("reads the agent environment, not worfy's own, outside a test run", () => {
    expect(codexHomesOf({ agent: {}, env: { CODEX_HOME: '/Users/owner/codex-work' }, home: HOME, platform: 'darwin' })).toEqual(['/Users/owner/.codex'])
  })

  it("in a test run is CODEX_HOME of worfy's own process, else <home>/.codex, as before", () => {
    const env = { WORFY_CLAUDE_HOME: '/tmp/fixture', CODEX_HOME: '/tmp/codex' }
    expect(codexHomesOf({ agent: { CODEX_HOME: '/Users/owner/codex-work' }, env, home: HOME, platform: 'darwin' })).toEqual(['/tmp/codex'])
    expect(codexHomesOf({ agent: {}, env: { WORFY_CLAUDE_HOME: '/tmp/fixture' }, home: HOME, platform: 'darwin' })).toEqual(['/Users/owner/.codex'])
  })

  it('uses the Windows path rules on win32', () => {
    expect(codexHomesOf({ agent: { CODEX_HOME: 'C:\\Users\\Owner\\.codex\\' }, env: {}, home: 'C:\\Users\\owner', platform: 'win32' })).toEqual(['C:\\Users\\owner\\.codex'])
  })
})
