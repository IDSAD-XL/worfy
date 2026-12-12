// The catalogue of services an Integration starts from (worfy-integrations ticket 03; ADR-0111). Each row is data:
// the address, the ways to sign in, the OAuth scopes, a hint, where to get a token and the default name. A new
// service is a new row, not code. The first version (spec, "decided without the owner", 5): Jira and Confluence, Linear,
// Notion, Sentry, GitHub, Figma and a custom server. Slack is not here (owner's answer Q6, 2026-11-20): its server
// lets in only a registered Slack app with a secret, so Slack stays with the claude.ai connector — a row of
// CLAUDE_AI_ONLY, which «Add to claude.ai» puts into the Project's claude.ai account (worfy-mcp-accounts ticket 03).
// The addresses and what each server takes are the spec's facts 5 and 7 (checked 2026-11-20).
import type { IntegrationAuth } from './types'

/** Where the service's server is: a fixed https address, or the custom server, whose address the user gives. */
export type CatalogueServer = { readonly kind: 'http'; readonly url: string } | { readonly kind: 'custom'; readonly transports: readonly ['http', 'stdio'] }

export interface CatalogueEntry {
  /** The key an Integration keeps in `service`. */
  readonly key: string
  /** The service's name in Add integration. */
  readonly name: string
  /** The label a new Integration of the service starts with; the user adds «— client A». */
  readonly defaultLabel: string
  readonly server: CatalogueServer
  /** The ways to sign in, the first one offered first. */
  readonly auth: readonly IntegrationAuth[]
  /** OAuth scopes to ask for; empty — the scopes the server's metadata names (ticket 05). */
  readonly scopes: readonly string[]
  /** One line under the service in Add integration. */
  readonly hint: string
  /** Where to get a token, for a service that signs in with one; null when it signs in with OAuth only. */
  readonly tokenHint: string | null
  /** The page where the user makes a token (worfy-integrations ticket 04); null where the catalogue knows none. */
  readonly tokenUrl: string | null
  /** A condition the token works under, and the page that explains it; null when there is none. */
  readonly tokenNote: { readonly text: string; readonly url: string } | null
  /** Why the service may refuse worfy as its client; null when nothing is known against it. */
  readonly mayRefuse: string | null
  /**
   * Where the row comes from: `worfy` — this checked list; `claude-plugins` — the Claude Code plugin marketplace
   * anthropics/claude-plugins-official at a pinned commit (plugin-catalogue.ts; worfy-connector-catalogue ticket 01).
   */
  readonly source: CatalogueSource
  /**
   * How worfy learns the way to sign in: `catalogue` — the row's `auth`, as listed; `server` — the server tells at
   * Add: OAuth when it answers 401 with its metadata, a token otherwise (worfy-connector-catalogue ticket 02).
   */
  readonly authFrom: 'catalogue' | 'server'
  /** The page of the plugin the row comes from, at the pinned commit; null for a row of the checked list. */
  readonly pluginUrl: string | null
}

export type CatalogueSource = 'worfy' | 'claude-plugins'

/** A row of the checked list as written below: the fields every checked row shares are added once, after it. */
type CheckedRow = Omit<CatalogueEntry, 'source' | 'authFrom' | 'pluginUrl'>

const CHECKED: readonly CheckedRow[] = [
  {
    key: 'atlassian',
    name: 'Jira and Confluence',
    defaultLabel: 'Jira',
    server: { kind: 'http', url: 'https://mcp.atlassian.com/v2/mcp' },
    auth: ['oauth', 'basic', 'bearer'],
    scopes: [],
    hint: 'Atlassian Rovo MCP server. One site per sign-in: add one Integration per site.',
    tokenHint:
      'An Atlassian API token (e-mail and token) or a service account token. Works only when the organisation admin turned token sign-in on: Admin → Rovo → Rovo MCP server → Authentication.',
    tokenUrl: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    tokenNote: {
      text: 'Works only if your organization admin turned on API token sign-in: Admin → Rovo → Rovo MCP server → Authentication.',
      url: 'https://support.atlassian.com/atlassian-rovo-mcp-server/docs/configuring-authentication-via-api-token',
    },
    mayRefuse: null,
  },
  {
    key: 'linear',
    name: 'Linear',
    defaultLabel: 'Linear',
    server: { kind: 'http', url: 'https://mcp.linear.app/mcp' },
    auth: ['oauth', 'bearer'],
    // What Linear granted in the live sign-in of ticket 01's spike.
    scopes: ['read', 'write'],
    hint: 'Linear MCP server.',
    tokenHint: 'A Linear personal API key (Settings → Security & access).',
    tokenUrl: null,
    tokenNote: null,
    mayRefuse: null,
  },
  {
    key: 'notion',
    name: 'Notion',
    defaultLabel: 'Notion',
    server: { kind: 'http', url: 'https://mcp.notion.com/mcp' },
    auth: ['oauth', 'bearer'],
    scopes: [],
    hint: 'Notion MCP server.',
    tokenHint: 'A Notion MCP token, on the Business and Enterprise plans.',
    tokenUrl: null,
    tokenNote: null,
    mayRefuse: null,
  },
  {
    key: 'sentry',
    name: 'Sentry',
    defaultLabel: 'Sentry',
    server: { kind: 'http', url: 'https://mcp.sentry.dev/mcp' },
    auth: ['oauth', 'bearer'],
    scopes: [],
    hint: 'Sentry MCP server.',
    tokenHint: 'A Sentry user auth token (User settings → Personal tokens).',
    tokenUrl: null,
    tokenNote: null,
    mayRefuse: null,
  },
  {
    key: 'github',
    name: 'GitHub',
    defaultLabel: 'GitHub',
    server: { kind: 'http', url: 'https://api.githubcopilot.com/mcp/' },
    // GitHub's OAuth for this server is not open to a client that registers itself: a token only.
    auth: ['bearer'],
    scopes: [],
    hint: 'GitHub MCP server.',
    tokenHint: 'A personal access token: GitHub → Settings → Developer settings → Personal access tokens, or the token gh already has.',
    tokenUrl: 'https://github.com/settings/tokens',
    tokenNote: null,
    mayRefuse: null,
  },
  {
    key: 'figma',
    name: 'Figma',
    defaultLabel: 'Figma',
    server: { kind: 'http', url: 'https://mcp.figma.com/mcp' },
    auth: ['oauth'],
    scopes: [],
    hint: 'Figma MCP server.',
    tokenHint: null,
    tokenUrl: null,
    tokenNote: null,
    mayRefuse: 'Figma accepts only the clients of its own catalogue and may refuse worfy.',
  },
  {
    key: 'custom',
    name: 'Custom server',
    defaultLabel: 'Custom server',
    server: { kind: 'custom', transports: ['http', 'stdio'] },
    auth: ['oauth', 'bearer', 'basic', 'header', 'none'],
    scopes: [],
    hint: 'Any MCP server: an address (streamable HTTP) or a command worfy starts on this Machine.',
    tokenHint: 'The token, the header or the secret variables the server documents.',
    tokenUrl: null,
    tokenNote: null,
    mayRefuse: null,
  },
]

/**
 * worfy's checked list. The rows from Claude plugins are in plugin-catalogue.ts, not here: scripts/
 * import-claude-plugins.mjs loads this file under plain Node for the checked hosts, so it keeps no runtime import.
 */
export const CATALOGUE: readonly CatalogueEntry[] = CHECKED.map((row) => ({ ...row, source: 'worfy', authFrom: 'catalogue', pluginUrl: null }))

/** The catalogue row of `key`; undefined for a key the catalogue does not have. */
export function catalogueEntry(key: string): CatalogueEntry | undefined {
  return CATALOGUE.find((entry) => entry.key === key)
}

/**
 * A service worfy cannot hold the sign-in of, so it is a claude.ai connector only (worfy-mcp-accounts ticket 03; spec,
 * advisor's decision 6): «Add to claude.ai» creates the connector in the claude.ai account of the Project's Claude
 * account folder. Not a catalogue row: no Integration is added from it.
 */
export interface ClaudeAiOnlyEntry {
  readonly key: string
  /** The service's name, and the connector's name on claude.ai. */
  readonly name: string
  /** The service's MCP server. */
  readonly url: string
  /** One line under the service in Add integration. */
  readonly hint: string
}

/** The rows «claude.ai only» of Add integration; the first is Slack (ADR-0111, item 6: its server lets in only a registered Slack app). */
export const CLAUDE_AI_ONLY: readonly ClaudeAiOnlyEntry[] = [
  {
    key: 'slack',
    name: 'Slack',
    url: 'https://mcp.slack.com/mcp',
    hint: 'Slack lets in only its registered apps: the connector lives in your claude.ai account and reaches Claude Sessions from there.',
  },
]

/** The row «claude.ai only» of `key`; undefined for any other key. */
export function claudeAiOnlyEntry(key: string): ClaudeAiOnlyEntry | undefined {
  return CLAUDE_AI_ONLY.find((entry) => entry.key === key)
}

/** «Browse Claude Marketplace»: only a link — the Marketplace has no API, and its terms forbid scraping (spec, advisor's decision 6). */
export const CLAUDE_MARKETPLACE_URL = 'https://claude.com/marketplace'

/** The page of claude.ai with the account's connectors, where Connect is clicked. */
export const CLAUDE_AI_CONNECTORS_URL = 'https://claude.ai/customize/connectors'

/** The install link of a custom connector: claude.ai's form, filled in with the name and the address, for the person to confirm. */
export function claudeAiInstallLink(entry: Pick<ClaudeAiOnlyEntry, 'name' | 'url'>): string {
  const query = new URLSearchParams({ modal: 'add-custom-connector', connectorName: entry.name, connectorUrl: entry.url })
  return `${CLAUDE_AI_CONNECTORS_URL}?${query.toString()}`
}
