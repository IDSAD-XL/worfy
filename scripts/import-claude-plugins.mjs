// Imports the remote MCP servers of the Claude Code plugin marketplace anthropics/claude-plugins-official, at a pinned
// commit, into the catalogue data file src/shared/integrations/claude-plugins.json (worfy-connector-catalogue
// ticket 01). worfy reads that file only; it never asks the network for the catalogue. A new commit is a run of this
// script and a reviewed PR:
//
//   node scripts/import-claude-plugins.mjs <commit sha of anthropics/claude-plugins-official>
//
// The marketplace.json of the commit names each plugin and where its files are (a folder of the repository, or another
// GitHub repository at a pinned sha). The MCP servers are in the plugin's own files: `.mcp.json` at its root, or
// `mcpServers` of `.claude-plugin/plugin.json` (an inline map, a path to a JSON file, or an array of those). A server
// becomes a row when it has a fixed https address worfy can sign in to by itself. Skipped: an address with a
// placeholder to fill in, an address that is not https on the internet, a server worfy cannot speak to (stdio, SSE), a
// server with the OAuth client ID of another application, and a server on a host of worfy's own checked list (the
// checked row stays). Names and descriptions are copied from marketplace.json unchanged, with a link to the plugin.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { URL, fileURLToPath } from 'node:url'

export const MARKETPLACE_REPO = 'anthropics/claude-plugins-official'
export const MARKETPLACE_LICENSE = 'Apache-2.0'
/** Where the data file goes, from the repository root. */
export const DATA_FILE = 'src/shared/integrations/claude-plugins.json'

const RAW = 'https://raw.githubusercontent.com'
const PAGE = 'https://github.com'

/** The owner/repo of a GitHub repository address; null for any other address. */
function githubRepo(url) {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/u.exec(url)
  return match === null ? null : `${match[1]}/${match[2]}`
}

const trimSlashes = (path) => path.replace(/^\.?\/+/u, '').replace(/\/+$/u, '')

/**
 * Where the files of `plugin` are at `commit`: `raw` — the base address of its files, ending with a slash; `page` — the
 * plugin's page on GitHub. Null for a plugin whose files are not in a GitHub repository at a fixed commit.
 */
export function pluginPlace(plugin, commit) {
  const source = plugin.source
  if (typeof source === 'string') {
    const path = trimSlashes(source)
    return { raw: `${RAW}/${MARKETPLACE_REPO}/${commit}/${path}/`, page: `${PAGE}/${MARKETPLACE_REPO}/tree/${commit}/${path}` }
  }
  if (source === null || typeof source !== 'object') return null
  if (source.source !== 'url' && source.source !== 'git-subdir' && source.source !== 'github') return null
  const repo = source.source === 'github' ? source.repo : githubRepo(String(source.url ?? ''))
  if (typeof repo !== 'string' || typeof source.sha !== 'string' || !/^[0-9a-f]{40}$/u.test(source.sha)) return null
  const path = source.source === 'git-subdir' ? trimSlashes(String(source.path ?? '')) : ''
  const inside = path === '' ? '' : `${path}/`
  return { raw: `${RAW}/${repo}/${source.sha}/${inside}`, page: `${PAGE}/${repo}/tree/${source.sha}${path === '' ? '' : `/${path}`}` }
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** The servers of an MCP config: `{ mcpServers: { name: server } }`, or the name → server map itself. */
export function serversOfConfig(config) {
  if (!isObject(config)) return {}
  const map = isObject(config.mcpServers) ? config.mcpServers : config
  return Object.fromEntries(Object.entries(map).filter(([, server]) => isObject(server)))
}

/**
 * The MCP servers of a plugin, by name: from `mcpServers` of its marketplace entry, of its plugin.json, or from its
 * .mcp.json. `read(relativePath)` gives the text of one of the plugin's files, or null when there is none.
 */
export async function pluginServers(plugin, read) {
  const servers = {}
  const take = async (declared) => {
    if (declared === undefined || declared === null) return
    if (Array.isArray(declared)) {
      for (const each of declared) await take(each)
      return
    }
    if (typeof declared === 'string') {
      const text = await read(trimSlashes(declared))
      if (text !== null) Object.assign(servers, serversOfConfig(JSON.parse(text)))
      return
    }
    Object.assign(servers, serversOfConfig({ mcpServers: declared }))
  }
  await take(plugin.mcpServers)
  const manifest = await read('.claude-plugin/plugin.json')
  if (manifest !== null) await take(JSON.parse(manifest).mcpServers)
  if (Object.keys(servers).length === 0) {
    const config = await read('.mcp.json')
    if (config !== null) Object.assign(servers, serversOfConfig(JSON.parse(config)))
  }
  return servers
}

const REMOTE = new Set(['http', 'streamable-http', 'sse'])

/** Whether `server` is reached by an address, not started as a command. */
const isRemote = (server) => (server.type === undefined ? typeof server.url === 'string' && server.command === undefined : REMOTE.has(server.type) || server.type === 'url')

/**
 * Why worfy cannot make an Integration of a remote server by itself; null when it can. `template` — the address has a
 * placeholder to fill in, or none; `not-https` — not an https address on the internet; `transport` — worfy speaks
 * streamable HTTP only; `oauth-client` — it signs in with the OAuth client ID of another application.
 */
export function remoteProblem(server) {
  const url = typeof server.url === 'string' ? server.url.trim() : ''
  if (url === '' || /\$\{|\{[^}]*\}/u.test(url)) return 'template'
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return 'template'
  }
  if (parsed.protocol !== 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) return 'not-https'
  if (server.type !== undefined && server.type !== 'http' && server.type !== 'streamable-http') return 'transport'
  if (isObject(server.oauth) && typeof server.oauth.clientId === 'string' && server.oauth.clientId !== '') return 'oauth-client'
  return null
}

/**
 * The rows of the catalogue data file from a marketplace and the servers of its plugins, and what was skipped and why.
 * `serversOf(plugin)` gives the servers of a plugin by name (null when its files could not be read); `checkedHosts` —
 * the hosts of worfy's checked list, whose rows stay and are not repeated.
 */
export async function importRows({ marketplace, commit, serversOf, checkedHosts }) {
  const checked = new Set([...checkedHosts].map((host) => host.toLowerCase()))
  const rows = []
  const skipped = []
  const addresses = new Set()
  for (const plugin of marketplace.plugins ?? []) {
    const place = pluginPlace(plugin, commit)
    if (place === null) {
      skipped.push({ plugin: plugin.name, server: null, reason: 'source' })
      continue
    }
    const servers = await serversOf(plugin, place)
    if (servers === null) {
      skipped.push({ plugin: plugin.name, server: null, reason: 'unreadable' })
      continue
    }
    const entries = Object.entries(servers)
    if (entries.length === 0) continue
    const remote = entries.filter(([, server]) => isRemote(server))
    if (remote.length === 0) {
      skipped.push({ plugin: plugin.name, server: null, reason: 'stdio-only' })
      continue
    }
    const usable = []
    for (const [name, server] of remote) {
      const problem = remoteProblem(server)
      const host = problem === null ? new URL(server.url.trim()).hostname.toLowerCase() : null
      const reason = problem ?? (checked.has(host) ? 'checked-host' : addresses.has(server.url.trim()) ? 'duplicate' : null)
      if (reason !== null) skipped.push({ plugin: plugin.name, server: name, reason })
      else {
        usable.push([name, server.url.trim()])
        addresses.add(server.url.trim())
      }
    }
    const title = typeof plugin.displayName === 'string' && plugin.displayName.trim() !== '' ? plugin.displayName : plugin.name
    for (const [name, url] of usable) {
      const several = usable.length > 1
      rows.push({
        key: several ? `claude-plugins:${plugin.name}:${name}` : `claude-plugins:${plugin.name}`,
        name: several ? `${title} (${name})` : title,
        description: typeof plugin.description === 'string' ? plugin.description : '',
        url,
        transport: 'http',
        plugin: plugin.name,
        pluginUrl: place.page,
      })
    }
  }
  return { rows, skipped }
}

/** The text of the data file: the source repository, its licence and commit, and the rows. */
export function renderDataFile({ commit, rows }) {
  const data = { source: { repo: MARKETPLACE_REPO, url: `${PAGE}/${MARKETPLACE_REPO}`, commit, license: MARKETPLACE_LICENSE }, servers: rows }
  return `${JSON.stringify(data, null, 2)}\n`
}

/** Fetches a text over https; null for a 404. */
async function fetchText(url) {
  const response = await globalThis.fetch(url)
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`)
  return response.text()
}

async function main(argv) {
  const commit = argv[0]
  if (commit === undefined || !/^[0-9a-f]{40}$/u.test(commit)) {
    process.stderr.write('usage: node scripts/import-claude-plugins.mjs <40-character commit sha>\n')
    return 2
  }
  // The hosts of the checked list. Node strips the types of catalogue.ts itself; it has no runtime import.
  const { CATALOGUE } = await import('../src/shared/integrations/catalogue.ts')
  const checkedHosts = CATALOGUE.filter((entry) => entry.server.kind === 'http').map((entry) => new URL(entry.server.url).hostname)
  const marketplaceText = await fetchText(`${RAW}/${MARKETPLACE_REPO}/${commit}/.claude-plugin/marketplace.json`)
  if (marketplaceText === null) throw new Error(`no marketplace.json at ${MARKETPLACE_REPO}@${commit}`)
  const serversOf = async (plugin, place) => {
    // A file that is not JSON skips the plugin; a failed request stops the run, so no row goes missing unseen.
    try {
      return await pluginServers(plugin, (path) => fetchText(`${place.raw}${path}`))
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      process.stderr.write(`${plugin.name}: ${error.message}\n`)
      return null
    }
  }
  const { rows, skipped } = await importRows({ marketplace: JSON.parse(marketplaceText), commit, serversOf, checkedHosts })
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  writeFileSync(join(root, DATA_FILE), renderDataFile({ commit, rows }))
  process.stdout.write(`${rows.length} rows into ${DATA_FILE}\n`)
  for (const each of skipped) process.stdout.write(`skipped ${each.plugin}${each.server === null ? '' : ` (${each.server})`}: ${each.reason}\n`)
  return 0
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
      process.exitCode = 1
    },
  )
}
