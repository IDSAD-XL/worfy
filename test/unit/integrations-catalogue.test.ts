// The catalogue of services an Integration starts from (worfy-integrations ticket 03; spec, "decided without the owner",
// 5; owner's answer Q6): every row is data — an https address or a custom server, at least one way to sign in and a
// default name. A new service is a row here, never code.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { renderDataFile } from '../../scripts/import-claude-plugins.mjs'
import { CATALOGUE, catalogueEntry } from '../../src/shared/integrations/catalogue'
import { CLAUDE_PLUGINS, CLAUDE_PLUGINS_CATALOGUE } from '../../src/shared/integrations/plugin-catalogue'
import { INTEGRATION_AUTH } from '../../src/shared/integrations/types'

describe('the catalogue of Integrations', () => {
  it('has the services of the first version, keyed once each, and the custom server', () => {
    expect(CATALOGUE.map((entry) => entry.key)).toEqual(['atlassian', 'linear', 'notion', 'sentry', 'github', 'figma', 'custom'])
    expect(new Set(CATALOGUE.map((entry) => entry.key)).size).toBe(CATALOGUE.length)
  })

  it('gives every row an https address or a custom server (http and stdio), a way to sign in and a default name', () => {
    for (const entry of CATALOGUE) {
      if (entry.server.kind === 'http') {
        expect(new URL(entry.server.url).protocol, entry.key).toBe('https:')
      } else {
        expect(entry.key).toBe('custom')
        expect(entry.server.transports).toEqual(['http', 'stdio'])
      }
      expect(entry.auth.length, entry.key).toBeGreaterThan(0)
      for (const auth of entry.auth) expect(INTEGRATION_AUTH).toContain(auth)
      expect(entry.defaultLabel.trim(), entry.key).not.toBe('')
      expect(entry.name.trim(), entry.key).not.toBe('')
    }
  })

  it('names a place to get a token for every service that signs in with one', () => {
    for (const entry of CATALOGUE) {
      if (entry.key === 'custom') continue
      const token = entry.auth.some((auth) => auth === 'bearer' || auth === 'basic' || auth === 'header')
      if (token) expect(entry.tokenHint, entry.key).toMatch(/\S/)
    }
  })

  it('signs in to GitHub with a token only: its OAuth is closed to a client like worfy', () => {
    expect(catalogueEntry('github')?.auth).toEqual(['bearer'])
    expect(catalogueEntry('github')?.server).toEqual({ kind: 'http', url: 'https://api.githubcopilot.com/mcp/' })
  })

  it('marks Figma as a service that may refuse worfy, and no other catalogue service', () => {
    expect(catalogueEntry('figma')?.mayRefuse).toMatch(/may refuse worfy/)
    for (const entry of CATALOGUE.filter((row) => row.key !== 'figma')) expect(entry.mayRefuse, entry.key).toBeNull()
  })

  it('keeps the Atlassian address of the Rovo MCP server', () => {
    expect(catalogueEntry('atlassian')?.server).toEqual({ kind: 'http', url: 'https://mcp.atlassian.com/v2/mcp' })
    expect(catalogueEntry('atlassian')?.auth).toContain('oauth')
  })

  it('marks the Atlassian API token as working only when the organisation admin turned it on, with the token page (ticket 04)', () => {
    const atlassian = catalogueEntry('atlassian')
    expect(atlassian?.tokenNote?.text).toMatch(/works only if your organization admin turned on API token sign-in/i)
    expect(atlassian?.tokenNote?.url).toMatch(/^https:\/\/support\.atlassian\.com\//)
    expect(atlassian?.tokenUrl).toBe('https://id.atlassian.com/manage-profile/security/api-tokens')
    for (const entry of CATALOGUE) if (entry.tokenUrl !== null) expect(new URL(entry.tokenUrl).protocol, entry.key).toBe('https:')
  })

  it('has no Slack (Q6: Slack stays with the claude.ai connector)', () => {
    expect(catalogueEntry('slack')).toBeUndefined()
    for (const entry of CATALOGUE) {
      expect(entry.key).not.toMatch(/slack/i)
      if (entry.server.kind === 'http') expect(entry.server.url).not.toMatch(/slack/i)
    }
  })

  it('marks every checked row as worfy’s own, signing in the ways the row lists (worfy-connector-catalogue ticket 01)', () => {
    for (const entry of CATALOGUE) {
      expect(entry.source, entry.key).toBe('worfy')
      expect(entry.authFrom, entry.key).toBe('catalogue')
      expect(entry.pluginUrl, entry.key).toBeNull()
    }
  })
})

// The rows from the Claude Code plugin marketplace (worfy-connector-catalogue ticket 01): the data file
// scripts/import-claude-plugins.mjs wrote at a pinned commit, read with no request to the network.
describe('the catalogue rows from Claude plugins', () => {
  const dataFile = join(__dirname, '../../src/shared/integrations/claude-plugins.json')

  it('come from anthropics/claude-plugins-official at a pinned commit, under Apache-2.0', () => {
    expect(CLAUDE_PLUGINS.source.repo).toBe('anthropics/claude-plugins-official')
    expect(CLAUDE_PLUGINS.source.commit).toMatch(/^[0-9a-f]{40}$/)
    expect(CLAUDE_PLUGINS.source.license).toBe('Apache-2.0')
    expect(CLAUDE_PLUGINS_CATALOGUE.length).toBeGreaterThan(50)
  })

  it('are marked from Claude plugins, ask the server how to sign in (OAuth first, then a token) and link to the plugin at the commit', () => {
    for (const entry of CLAUDE_PLUGINS_CATALOGUE) {
      expect(entry.source, entry.key).toBe('claude-plugins')
      expect(entry.authFrom, entry.key).toBe('server')
      expect(entry.auth, entry.key).toEqual(['oauth', 'bearer', 'none'])
      expect(entry.server.kind === 'http' && new URL(entry.server.url).protocol, entry.key).toBe('https:')
      expect(entry.pluginUrl, entry.key).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+\/tree\/[0-9a-f]{40}/)
      expect(entry.tokenHint, entry.key).toMatch(/\S/)
    }
    const fromMarketplace = CLAUDE_PLUGINS_CATALOGUE.filter((entry) => entry.pluginUrl?.includes('/anthropics/claude-plugins-official/'))
    for (const entry of fromMarketplace) expect(entry.pluginUrl).toContain(`/tree/${CLAUDE_PLUGINS.source.commit}/`)
  })

  it('show the description of marketplace.json unchanged, and keys of their own', () => {
    for (const [index, entry] of CLAUDE_PLUGINS_CATALOGUE.entries()) expect(entry.hint).toBe(CLAUDE_PLUGINS.servers[index]!.description)
    const keys = [...CATALOGUE, ...CLAUDE_PLUGINS_CATALOGUE].map((entry) => entry.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('repeat no host of the checked list: the checked row stays', () => {
    const checked = new Set(CATALOGUE.flatMap((entry) => (entry.server.kind === 'http' ? [new URL(entry.server.url).hostname] : [])))
    for (const entry of CLAUDE_PLUGINS_CATALOGUE) if (entry.server.kind === 'http') expect(checked.has(new URL(entry.server.url).hostname), entry.key).toBe(false)
  })

  it('carry no address with a placeholder and no OAuth client of another application', () => {
    for (const entry of CLAUDE_PLUGINS_CATALOGUE) if (entry.server.kind === 'http') expect(entry.server.url, entry.key).not.toMatch(/[{}$]/)
    expect(CLAUDE_PLUGINS_CATALOGUE.map((entry) => entry.key)).not.toContain('claude-plugins:slack')
  })

  it('is the file the import script writes: a hand edit shows here', () => {
    // A Windows checkout may turn LF into CRLF.
    expect(readFileSync(dataFile, 'utf8').replace(/\r\n/g, '\n')).toBe(renderDataFile({ commit: CLAUDE_PLUGINS.source.commit, rows: CLAUDE_PLUGINS.servers }))
  })
})
