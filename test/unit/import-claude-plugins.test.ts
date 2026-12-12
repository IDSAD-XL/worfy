// The import script of the catalogue rows from the Claude Code plugin marketplace (worfy-connector-catalogue ticket 01,
// spec "Test decisions", Seam 1). A fixture marketplace.json and the files of its plugins, served from a map instead of
// the network: which servers become rows, which are skipped and why, and what the data file carries.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DATA_FILE, importRows, pluginServers, renderDataFile } from '../../scripts/import-claude-plugins.mjs'
import { CLAUDE_PLUGINS } from '../../src/shared/integrations/plugin-catalogue'

const root = join(__dirname, '../..')
const COMMIT = 'abcdefabcdefabcdefabcdefabcdefabcdefabcd'
const OFFICIAL = `https://raw.githubusercontent.com/anthropics/claude-plugins-official/${COMMIT}/plugins`
const marketplace = JSON.parse(readFileSync(join(root, 'test/fixtures/integrations/claude-plugins-marketplace.json'), 'utf8'))

/** The files of the fixture's plugins, by the address the script reads them from. */
const files = new Map<string, unknown>([
  [`${OFFICIAL}/acme/.mcp.json`, { mcpServers: { acme: { type: 'http', url: 'https://mcp.acme.example/mcp' } } }],
  [
    'https://raw.githubusercontent.com/example-org/plugins/1111111111111111111111111111111111111111/plugins/two/.claude-plugin/plugin.json',
    { name: 'two-servers', mcpServers: { tickets: { type: 'http', url: 'https://tickets.two.example/mcp' }, docs: { url: 'https://docs.two.example/mcp' } } },
  ],
  ['https://raw.githubusercontent.com/example-org/via-path/2222222222222222222222222222222222222222/.claude-plugin/plugin.json', { name: 'via-path', mcpServers: './config/servers.json' }],
  ['https://raw.githubusercontent.com/example-org/via-path/2222222222222222222222222222222222222222/config/servers.json', { 'via-path': { type: 'streamable-http', url: 'https://via-path.example/mcp' } }],
  [`${OFFICIAL}/templated/.mcp.json`, { templated: { type: 'http', url: '${TEMPLATED_URL}/mcp' } }],
  [`${OFFICIAL}/braces/.mcp.json`, { braces: { type: 'http', url: 'https://braces.example/api/mcp/{your-mcp-id}' } }],
  [`${OFFICIAL}/local-only/.mcp.json`, { mcpServers: { local: { command: 'npx', args: ['-y', 'local-only-mcp'] } } }],
  [`${OFFICIAL}/foreign-client/.mcp.json`, { 'foreign-client': { type: 'http', url: 'https://mcp.foreign.example/mcp', oauth: { clientId: '1234.5678', callbackPort: 3118 } } }],
  [`${OFFICIAL}/linear-again/.mcp.json`, { linear: { type: 'http', url: 'https://mcp.linear.app/mcp' } }],
  [`${OFFICIAL}/sse-server/.mcp.json`, { sse: { type: 'sse', url: 'https://sse.example/sse' } }],
  [`${OFFICIAL}/on-localhost/.mcp.json`, { local: { type: 'http', url: 'http://localhost:9009/mcp' } }],
  [`${OFFICIAL}/mirror/.mcp.json`, { mirror: { type: 'http', url: 'https://mcp.acme.example/mcp' } }],
])

const read = (url: string): string | null => (files.has(url) ? JSON.stringify(files.get(url)) : null)

async function run() {
  return importRows({
    marketplace,
    commit: COMMIT,
    serversOf: (plugin, place) => pluginServers(plugin, (path) => Promise.resolve(read(`${place.raw}${path}`))),
    checkedHosts: ['mcp.linear.app', 'mcp.notion.com'],
  })
}

describe('the import of catalogue rows from claude-plugins-official', () => {
  it('makes a row of each remote server with a fixed https address, with the name, the description unchanged and the plugin link', async () => {
    const { rows } = await run()
    expect(rows).toEqual([
      {
        key: 'claude-plugins:acme',
        name: 'acme',
        description: 'Acme tickets — search, create and close them.',
        url: 'https://mcp.acme.example/mcp',
        transport: 'http',
        plugin: 'acme',
        pluginUrl: `https://github.com/anthropics/claude-plugins-official/tree/${COMMIT}/plugins/acme`,
      },
      {
        key: 'claude-plugins:two-servers:tickets',
        name: 'Two Servers (tickets)',
        description: 'Two remote servers in one plugin.',
        url: 'https://tickets.two.example/mcp',
        transport: 'http',
        plugin: 'two-servers',
        pluginUrl: 'https://github.com/example-org/plugins/tree/1111111111111111111111111111111111111111/plugins/two',
      },
      {
        key: 'claude-plugins:two-servers:docs',
        name: 'Two Servers (docs)',
        description: 'Two remote servers in one plugin.',
        url: 'https://docs.two.example/mcp',
        transport: 'http',
        plugin: 'two-servers',
        pluginUrl: 'https://github.com/example-org/plugins/tree/1111111111111111111111111111111111111111/plugins/two',
      },
      {
        key: 'claude-plugins:via-path',
        name: 'via-path',
        description: 'Its plugin.json points at a JSON file of servers.',
        url: 'https://via-path.example/mcp',
        transport: 'http',
        plugin: 'via-path',
        pluginUrl: 'https://github.com/example-org/via-path/tree/2222222222222222222222222222222222222222',
      },
    ])
  })

  it('skips an address with a placeholder, a stdio-only plugin and a foreign OAuth client ID', async () => {
    const { skipped } = await run()
    expect(skipped).toContainEqual({ plugin: 'templated', server: 'templated', reason: 'template' })
    expect(skipped).toContainEqual({ plugin: 'braces', server: 'braces', reason: 'template' })
    expect(skipped).toContainEqual({ plugin: 'local-only', server: null, reason: 'stdio-only' })
    expect(skipped).toContainEqual({ plugin: 'foreign-client', server: 'foreign-client', reason: 'oauth-client' })
  })

  it('does not repeat a host of the checked list: the checked row stays', async () => {
    const { rows, skipped } = await run()
    expect(skipped).toContainEqual({ plugin: 'linear-again', server: 'linear', reason: 'checked-host' })
    expect(rows.map((row) => new URL(row.url).hostname)).not.toContain('mcp.linear.app')
  })

  it('skips what worfy cannot reach by itself: SSE, an address on this computer, a second copy of an address, a source with no files', async () => {
    const { rows, skipped } = await run()
    expect(skipped).toContainEqual({ plugin: 'sse-server', server: 'sse', reason: 'transport' })
    expect(skipped).toContainEqual({ plugin: 'on-localhost', server: 'local', reason: 'not-https' })
    expect(skipped).toContainEqual({ plugin: 'mirror', server: 'mirror', reason: 'duplicate' })
    expect(skipped).toContainEqual({ plugin: 'from-command', server: null, reason: 'source' })
    expect(skipped.map((each) => each.plugin)).not.toContain('no-mcp')
    expect(rows.map((row) => row.plugin)).not.toContain('no-mcp')
  })

  it('writes a data file that carries the source repository, its licence and the commit', async () => {
    const { rows } = await run()
    const data = JSON.parse(renderDataFile({ commit: COMMIT, rows }))
    expect(data.source).toEqual({ repo: 'anthropics/claude-plugins-official', url: 'https://github.com/anthropics/claude-plugins-official', commit: COMMIT, license: 'Apache-2.0' })
    expect(data.servers).toEqual(rows)
    expect(DATA_FILE).toBe('src/shared/integrations/claude-plugins.json')
  })
})

describe('the attribution of claude-plugins-official in the build', () => {
  const place = join(root, 'build/claude-plugins-official')

  it('ships the Apache-2.0 licence and a notice that names the repository and the commit of the data file', () => {
    expect(readFileSync(join(place, 'LICENSE'), 'utf8')).toMatch(/Apache License\s+Version 2\.0, January 2004/)
    const notice = readFileSync(join(place, 'NOTICE'), 'utf8')
    expect(notice).toContain('https://github.com/anthropics/claude-plugins-official')
    expect(notice).toContain(CLAUDE_PLUGINS.source.commit)
    expect(notice).toContain('Apache License, Version 2.0')
  })

  it('puts the folder into the app with the other resources', () => {
    const builder = readFileSync(join(root, 'electron-builder.yml'), 'utf8')
    expect(builder).toMatch(/- from: build\/claude-plugins-official\r?\n\s+to: claude-plugins-official\r?\n/)
  })
})
