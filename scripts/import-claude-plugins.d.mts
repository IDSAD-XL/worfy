// Types of scripts/import-claude-plugins.mjs for its unit test.
export declare const MARKETPLACE_REPO: string
export declare const MARKETPLACE_LICENSE: string
export declare const DATA_FILE: string

/** A plugin entry of marketplace.json, as far as the script reads it. */
export interface MarketplacePlugin {
  name: string
  displayName?: string
  description?: string
  source: unknown
  mcpServers?: unknown
}

/** Where a plugin's files are: the base address of its files (ending with a slash) and its page on GitHub. */
export interface PluginPlace {
  raw: string
  page: string
}

/** A row of the catalogue data file. */
export interface ImportedRow {
  key: string
  name: string
  description: string
  url: string
  transport: 'http'
  plugin: string
  pluginUrl: string
}

export type SkipReason = 'source' | 'unreadable' | 'stdio-only' | 'template' | 'not-https' | 'transport' | 'oauth-client' | 'checked-host' | 'duplicate'

export interface Skipped {
  plugin: string
  server: string | null
  reason: SkipReason
}

export declare function pluginPlace(plugin: MarketplacePlugin, commit: string): PluginPlace | null
export declare function serversOfConfig(config: unknown): Record<string, Record<string, unknown>>
export declare function pluginServers(plugin: MarketplacePlugin, read: (path: string) => Promise<string | null>): Promise<Record<string, Record<string, unknown>>>
export declare function remoteProblem(server: Record<string, unknown>): Exclude<SkipReason, 'source' | 'unreadable' | 'stdio-only' | 'checked-host' | 'duplicate'> | null
export declare function importRows(options: {
  marketplace: { plugins?: MarketplacePlugin[] }
  commit: string
  serversOf: (plugin: MarketplacePlugin, place: PluginPlace) => Promise<Record<string, Record<string, unknown>> | null>
  checkedHosts: Iterable<string>
}): Promise<{ rows: ImportedRow[]; skipped: Skipped[] }>
export declare function renderDataFile(data: { commit: string; rows: readonly ImportedRow[] }): string
