// The rows of the Integration catalogue that come from the Claude Code plugin marketplace
// anthropics/claude-plugins-official (worfy-connector-catalogue ticket 01; spec, "decided without the owner", 1–4).
// The data is claude-plugins.json, which scripts/import-claude-plugins.mjs writes from the marketplace at a pinned
// commit; worfy reads only that file and never asks the network for the catalogue. A new commit is a run of the
// script and a reviewed PR. The repository is Apache-2.0: build/claude-plugins-official carries its licence into the
// app. Names and descriptions are the plugin authors' text, unchanged, with a link to the plugin.
import { z } from 'zod'
import { catalogueEntry, type CatalogueEntry } from './catalogue'
import data from './claude-plugins.json'

const sha = z.string().regex(/^[0-9a-f]{40}$/u)

const dataSchema = z.object({
  source: z.object({ repo: z.string().min(1), url: z.string().startsWith('https://'), commit: sha, license: z.string().min(1) }),
  servers: z.array(
    z.object({
      key: z.string().startsWith('claude-plugins:'),
      name: z.string().min(1),
      description: z.string(),
      url: z.string().startsWith('https://'),
      transport: z.literal('http'),
      plugin: z.string().min(1),
      pluginUrl: z.string().startsWith('https://github.com/'),
    }),
  ),
})

/** The data file: the repository, its commit and licence, and one row per remote server. */
export const CLAUDE_PLUGINS = dataSchema.parse(data)

/**
 * A row of the data file as a catalogue row: the server tells how to sign in, OAuth first, then a token; a server that
 * answers without a token needs none (worfy-connector-catalogue ticket 06).
 */
const pluginRow = (row: z.infer<typeof dataSchema>['servers'][number]): CatalogueEntry => ({
  key: row.key,
  name: row.name,
  defaultLabel: row.name,
  server: { kind: 'http', url: row.url },
  auth: ['oauth', 'bearer', 'none'],
  scopes: [],
  hint: row.description,
  tokenHint: 'The token the server takes, if it has no OAuth sign-in: the plugin page tells where to get one.',
  tokenUrl: null,
  tokenNote: null,
  mayRefuse: null,
  source: 'claude-plugins',
  authFrom: 'server',
  pluginUrl: row.pluginUrl,
})

/** The rows from Claude plugins, as catalogue rows. */
export const CLAUDE_PLUGINS_CATALOGUE: readonly CatalogueEntry[] = CLAUDE_PLUGINS.servers.map(pluginRow)

/**
 * The rows of a data file of this form, as catalogue rows; throws for data not of the form. Main reads a stand-in file
 * through it in the e2e of Add integration (src/main/integrations/service-entry.ts; worfy-connector-catalogue ticket 03).
 */
export const pluginRowsOf = (input: unknown): readonly CatalogueEntry[] => dataSchema.parse(input).servers.map(pluginRow)

/**
 * The row of `key` in worfy's checked list or among the rows from Claude plugins; undefined for a key neither has. What
 * Add integration and an Integration's `service` are looked up by (worfy-connector-catalogue ticket 02).
 */
export function serviceEntry(key: string): CatalogueEntry | undefined {
  return catalogueEntry(key) ?? CLAUDE_PLUGINS_CATALOGUE.find((entry) => entry.key === key)
}
