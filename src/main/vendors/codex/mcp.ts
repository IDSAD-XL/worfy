// The mcp part of the Codex driver (ADR-0094 item 2; worfy-multi-vendor ticket 33): worfy's MCP servers
// reach Codex through the streamable-HTTP endpoint of worfy main on 127.0.0.1 (src/main/mcp/http-server.ts),
// not inside the app's process. A Codex Session in a Project gets `worfy-canvas` and `worfy-browser` as
// a Claude Session does (src/main/vendors/claude/query.ts): bound to the Project of its cwd, each only
// when the Profile's list of MCP servers names it (`worfy-browser` also when the list names
// `worfy-canvas`: the rule of withBrowserServer, src/main/vendors/claude/options.ts), and in Autopilot
// mode for an unattended Session. A Session outside every Project, or whose canvas failed, gets none.
//
// Each process of the Session gets a token of its own (codexMcpSessions). Codex reads it from the
// environment variable MCP_TOKEN_ENV of its app-server (`bearer_token_env_var`): the token is in no
// argument, in neither thread/start nor thread/resume, and in no file. The token ends when the handle
// closes and when the process exits (session.ts), whichever comes first. The same environment sends
// Codex's requests to 127.0.0.1 past any proxy the user set (directToLoopback).
//
// The Session's events are watched on the way out of the handle (observe): each turn's `init` names
// the thread the tools act for, and a `fileChange` into a Card's folder makes the Session the Card's
// last editor, so a Card's `session.ask` reaches it (src/main/cards/ask.ts), as it reaches Claude.
//
// worfy-mcp-live ticket 06: the status of every MCP server of a Codex Session, the user's own among
// them, as the rows of src/shared/agent/mcp-status.ts. Codex tells how each server of the thread starts
// (`mcpServer/startupStatus/updated`, which the live 0.166.0 recordings send for every server of a new
// thread); once none is starting any more, the Session asks `mcpServerStatus/list` of its thread for the
// tools and the sign-in state (session.ts). Both come to the same row (codexMcpRow, codexStartupRow).
// Codex shows the user's servers as they are (spec Q8): no row is `not-allowed`, none offers `allow`.
// Reconnect is `config/mcpServer/reload`, Sign in is `mcpServer/oauth/login` with its page opened in the
// system browser, over by `mcpServer/oauthLogin/completed`. The protocol has no way to turn a server
// off for one thread only (`config/value/write` would change the user's config.toml for every
// Session), so a Codex row offers no Turn off.
//
// worfy-integrations ticket 07 (ADR-0111 item 1; spec, Q8): the Integrations on in the Project go with the canvas
// too — those allowed for its Codex account, as src/main/integrations/session-set.ts decides (worfy-mcp-accounts
// ticket 01) — through the same endpoint, each under its server name (proxy.ts, integrationServerNames) as a key
// `mcp_servers.<name>` with the endpoint's URL and MCP_TOKEN_ENV: the service's token stays in worfy main, with the
// proxy, and Codex never gets it. The endpoint serves the proxy's server (listTools): the Project's tools filter and
// the label in each description. An unattended Session gets only those «Available to Autopilot»; one outside every
// Project, or whose canvas failed, none. Their rows (codexIntegrationRow, put on the way out of the handle, so the
// rows the Session keeps stay as Codex gave them) have the source `integration` and the label, a sign-in the proxy
// found refused is `needs-auth` with its text, and Codex's own Sign in (mcpServer/oauth/login) is never offered or
// done for them: it would sign in to worfy's endpoint, not to the service. Codex keeps its own OAuth unused.
//
// worfy-integrations ticket 09: an OAuth Integration's row in needs-auth offers worfy's own Sign in (the sign-in
// window, integrations.signIn) to a person — still never Codex's; an Integration the Project turned on while a Session
// a person is at runs is a row «not started» whose Restart, with the same conversation, gives it to the Session in
// thread/resume (integrations/rows.ts; the Session restarts the process, so `restarts`); and an Integration whose server
// name is a server of the user's config.toml says on its row that it replaces that server in this Session — the
// `mcp_servers.<name>` key of thread/start wins over the file (the review of ticket 07).
import { BROWSER_SERVER_NAME } from '../../../shared/browser/tools'
import { CANVAS_SERVER_NAME } from '../../../shared/canvas/tools'
import type { AgentEvent } from '../../../shared/agent/events'
import type { McpServerAction, McpServerRow } from '../../../shared/agent/mcp-status'
import type { SecretSource } from '../../integrations/auth/tokens'
import type { IntegrationProxy, SessionIntegration } from '../../integrations/proxy'
import { INTEGRATION_JOINED, joinedIntegrationRows, type IntegrationRowFacts } from '../../integrations/rows'
import type { MachineIntegrations } from '../../integrations/session-set'
import type { BrowserBinding } from '../../mcp/browser-server'
import type { CanvasBinding, CanvasRequest, ProfileChangeAsker } from '../../mcp/canvas-server'
import type { McpHttpEndpoint } from '../../mcp/http-server'
import { PartNotWired } from '../driver'
import { McpActionRefused, type McpPart, type McpServer } from '../mcp'
import type { SessionHandle } from '../session'
import type { JsonValue } from './protocol/ts/serde_json/JsonValue'
import type { ListMcpServerStatusParams } from './protocol/ts/v2/ListMcpServerStatusParams'
import type { McpServerOauthLoginParams } from './protocol/ts/v2/McpServerOauthLoginParams'
import type { McpServerStatus } from './protocol/ts/v2/McpServerStatus'
import type { McpServerStatusUpdatedNotification } from './protocol/ts/v2/McpServerStatusUpdatedNotification'

/** What the mcp part reads of the SessionHandle of the Codex driver (CodexSession, session.ts). */
export interface CodexMcpLive {
  /** The rows of `mcpServerStatus/list` of the thread, asked now; null: no data (Codex refused, or it is gone). Never rejects. */
  codexMcpStatus(): Promise<McpServerRow[] | null>
  /** `config/mcpServer/reload`: Codex reconnects the servers of its threads, a new one of its config included. */
  codexMcpReload(): Promise<void>
  /** `mcpServer/oauth/login` of the server `name`, its page opened; settles when Codex says the sign-in is over. */
  codexMcpSignIn(name: string): Promise<void>
}

/** The CodexMcpLive of `session`; null for a handle that is not the Codex driver's. */
function mcpLive(session: SessionHandle): CodexMcpLive | null {
  const live = session as SessionHandle & Partial<CodexMcpLive>
  return typeof live.codexMcpStatus === 'function' && typeof live.codexMcpReload === 'function' && typeof live.codexMcpSignIn === 'function' ? (live as CodexMcpLive) : null
}

const NOT_OURS = 'it takes the SessionHandle of the Codex driver'

export const codexMcp: McpPart = {
  delivery: 'http',
  // Restart of an Integration turned on since the start (ticket 09): the Session resumes the thread in a new process,
  // whose thread/resume carries the Project's Integrations of now. No row offers Turn off or Allow (see above).
  restarts: true,
  status(session) {
    const live = mcpLive(session)
    return live === null ? Promise.reject(new PartNotWired('codex', 'mcp.status', NOT_OURS)) : live.codexMcpStatus()
  },
  async act(session, name, action) {
    // Turn off, Turn on and Allow are not Codex's (see above); Restart is the Session's own (restartFor).
    if (action !== 'reconnect' && action !== 'sign-in') throw new McpActionRefused(action)
    // An Integration signs in in worfy, never through Codex (codexIntegrationRow).
    if (action === 'sign-in' && integrationNamesOf(session).has(name)) throw new McpActionRefused(action)
    const live = mcpLive(session)
    if (live === null) throw new PartNotWired('codex', 'mcp.act', NOT_OURS)
    if (action === 'reconnect') await live.codexMcpReload()
    else await live.codexMcpSignIn(name)
  },
}

/** The params of one page of `mcpServerStatus/list` for the thread `threadId`: its own connections, not new ones. */
export function codexMcpListParams(threadId: string, cursor: string | null): ListMcpServerStatusParams {
  return cursor === null ? { threadId } : { threadId, cursor }
}

/** The params of `mcpServer/oauth/login` of the server `name` of the thread `threadId`. */
export function codexMcpLoginParams(name: string, threadId: string): McpServerOauthLoginParams {
  return { name, threadId }
}

/** The names of worfy's own servers among the `config` keys of a Session (CodexMcpSession.config: `mcp_servers.<name>`). */
export function worfyServerNames(config: Readonly<Record<string, JsonValue>>): string[] {
  const prefix = 'mcp_servers.'
  return Object.keys(config).flatMap((key) => (key.startsWith(prefix) ? [key.slice(prefix.length)] : []))
}

/** What a row of Codex offers: Reconnect to a failed server, Sign in to one that waits for it — when it can sign in (an HTTP server). */
function actionsOf(status: McpServerRow['status'], signIn: boolean): McpServerAction[] {
  if (status === 'failed') return ['reconnect']
  if (status === 'needs-auth') return signIn ? ['sign-in'] : ['reconnect']
  return []
}

/** The source of a server: worfy's own when worfy gave it to the Session, else user config (a plugin's with the word kept). */
function sourceOf(name: string, pluginId: string | null, worfy: readonly string[]): Pick<McpServerRow, 'source' | 'sourceWord'> {
  if (worfy.includes(name)) return { source: 'worfy', sourceWord: null }
  return { source: 'user', sourceWord: pluginId === null ? null : 'plugin' }
}

/** The status of a row by Codex's runtimeStatus; null — «unavailable or the configuration changed» — is still starting. */
function runtimeStatusOf(server: McpServerStatus): McpServerRow['status'] {
  switch (server.runtimeStatus) {
    case 'connected':
      return 'connected'
    case 'authenticationRequired':
      return 'needs-auth'
    case 'failed':
    case 'cancelled':
      return 'failed'
    case 'disabled':
      return 'disabled'
    default:
      return 'pending'
  }
}

/**
 * The row of one server of `mcpServerStatus/list`; `worfy` names worfy's own servers of the Session. A
 * server that is not connected and has no sign-in (`authStatus: notLoggedIn`) needs one. Only the
 * fields a row shows are read: the server's origin, info and capabilities go nowhere.
 */
export function codexMcpRow(server: McpServerStatus, worfy: readonly string[]): McpServerRow {
  const runtime = runtimeStatusOf(server)
  const status = runtime !== 'connected' && runtime !== 'disabled' && server.authStatus === 'notLoggedIn' ? 'needs-auth' : runtime
  return {
    name: server.name,
    status,
    tools: status === 'connected' && server.toolsError === null ? Object.keys(server.tools).length : null,
    error: server.toolsError,
    ...sourceOf(server.name, server.pluginId, worfy),
    // mcpServer/oauth/login signs in to HTTP servers only.
    actions: actionsOf(status, server.httpOrigin !== null),
  }
}

/**
 * The row of a server after `mcpServer/startupStatus/updated`, over its row before (`previous`, if any):
 * `starting` → pending, `ready` → connected, `failed` and `cancelled` → failed, a failure for want of a
 * new sign-in → needs-auth. The tools stay as the last list said while the server is connected.
 */
export function codexStartupRow(previous: McpServerRow | undefined, update: McpServerStatusUpdatedNotification, worfy: readonly string[]): McpServerRow {
  const status: McpServerRow['status'] =
    update.status === 'ready' ? 'connected' : update.status === 'starting' ? 'pending' : update.failureReason === 'reauthenticationRequired' ? 'needs-auth' : 'failed'
  return {
    name: update.name,
    status,
    tools: status === 'connected' ? (previous?.tools ?? null) : null,
    error: status === 'connected' || status === 'pending' ? null : update.error,
    ...(previous === undefined ? sourceOf(update.name, null, worfy) : { source: previous.source, sourceWord: previous.sourceWord }),
    // A server that wants a new sign-in signed in before: an OAuth one.
    actions: actionsOf(status, true),
  }
}

/** What an Integration's row knows of it besides its label (ticket 09): its id, whether it signs in with OAuth, and whether a person is at the Session. */
export interface CodexIntegrationOwn {
  id: string
  oauth: boolean
  attended: boolean
  /** The line under the row, or null: «Replaces the server <name> of your config.toml in this Session.» */
  note: string | null
}

/**
 * The row of an Integration's server over the row Codex gave (`row`): the source `integration` and the label; with
 * `signInError` — the proxy found its sign-in refused — `needs-auth` with that text, unless Codex has not started the
 * server or turned it off. It offers Reconnect when it failed or needs a sign-in, never Codex's Sign in; with `own`
 * (ticket 09) the row carries the Integration's id and note, and a refused sign-in of an OAuth Integration offers
 * worfy's own Sign in to a person.
 */
export function codexIntegrationRow(row: McpServerRow, label: string, signInError: string | null, own?: CodexIntegrationOwn): McpServerRow {
  const refused = signInError !== null && row.status !== 'pending' && row.status !== 'disabled'
  const status = refused ? 'needs-auth' : row.status
  const actions: McpServerAction[] = status === 'failed' || status === 'needs-auth' ? ['reconnect'] : []
  return {
    ...row,
    status,
    error: refused ? signInError : row.error,
    source: 'integration',
    sourceWord: null,
    label,
    ...(own === undefined ? {} : { integrationId: own.id }),
    ...(own === undefined || own.note === null ? {} : { note: own.note }),
    actions: refused && own?.oauth === true && own.attended ? ['sign-in', ...actions] : actions,
  }
}

/** The line of an Integration's row whose server name is a server of the user's config.toml. */
export const configReplacedNote = (name: string): string => `Replaces the server ${name} of your config.toml in this Session.`

/**
 * The names of the MCP servers a config.toml declares: the tables `[mcp_servers.<name>]` (and their sub-tables); the keys
 * of the table `[mcp_servers]` (`<name> = { … }`, `<name>.command = …`); and at the top, before any table, the dotted
 * keys `mcp_servers.<name>.… = …` and `mcp_servers.<name> = { … }`. A key is bare or quoted. A dotted key under another
 * table (`[profiles.work]`, `mcp_servers.foo.enabled = false`) is that table's, not a server. Comments are skipped.
 * shortcut: a line scan, not a TOML parser — a server declared as `mcp_servers = { … }` at the top or under a multi-line
 * string is not found, and its row then lacks the note; a line starting with `[` inside a multi-line array (a nested
 * array such as `  [1, 2],`) is read as a table header, so the table the lines were in ends there and a server declared
 * after it up to the next real header is not found either. The Session itself is the same either way.
 */
export function codexConfigServerNames(text: string): string[] {
  const names: string[] = []
  const KEY = String.raw`(?:"([^"]*)"|'([^']*)'|([A-Za-z0-9_-]+))`
  const keyOf = (found: RegExpExecArray | null): string | undefined => (found === null ? undefined : (found[1] ?? found[2] ?? found[3]))
  const header = /^\[\s*([^[\]]*?)\s*\](?:\s*#.*)?$/u
  const serverTable = new RegExp(String.raw`^mcp_servers\s*\.\s*${KEY}`, 'u')
  // A key of the table it is in, followed by `.` (a dotted key) or `=` (its value).
  const keyHere = new RegExp(String.raw`^${KEY}\s*[.=]`, 'u')
  const topLevel = new RegExp(String.raw`^mcp_servers\s*\.\s*${KEY}\s*[.=]`, 'u')
  /** The table the lines are in: '' at the top; null in an array of tables, whose keys are never servers. */
  let table: string | null = ''
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) continue
    let name: string | undefined
    if (line.startsWith('[[')) table = null
    else if (line.startsWith('[')) {
      const found = header.exec(line)
      table = found === null ? null : (found[1] ?? '')
      name = table === null ? undefined : keyOf(serverTable.exec(table))
    } else if (table === '') name = keyOf(topLevel.exec(line))
    else if (table !== null && /^mcp_servers$/u.test(table)) name = keyOf(keyHere.exec(line))
    if (name !== undefined && !names.includes(name)) names.push(name)
  }
  return names
}

export { INTEGRATION_JOINED }

/** An Integration of the Project as a Codex Session gets it: its server name, label and server, and its sign-in. */
export interface CodexIntegration extends SessionIntegration {
  /** The text of a refused sign-in («Sign-in needed: <label>…») when the proxy found one, else null; asked for each row. */
  signInError(): string | null
  /** Whether it signs in with OAuth: its Sign in is worfy's own window (ticket 09). */
  oauth: boolean
}

/**
 * The Integrations a Codex Session at `cwd` gets; never asked outside a Project's canvas. `rowFacts` — what the rows
 * read each time they are asked (ticket 09, integrations/rows.ts); absent: no row «not started».
 */
export type CodexIntegrationsResolver = ((request: { cwd: string; unattended: boolean }) => Promise<readonly CodexIntegration[]>) & {
  rowFacts?: ((request: { cwd: string }) => Promise<IntegrationRowFacts | null>) | undefined
}

/** Where the Integrations of a Codex Session come from: as for a Claude Session (src/main/vendors/claude/query.ts). */
export interface CodexIntegrationsDeps {
  /** The data folder of the Project holding `cwd`; null outside every Project. */
  dataDirOf: (cwd: string) => string | null
  store: Pick<SecretSource, 'get'> & MachineIntegrations
  proxy: Pick<IntegrationProxy, 'sessionServer' | 'status'>
  /** The names no Integration takes: the servers of Claude Code, so a Project's names are the same for both Vendors. */
  taken: (cwd: string) => readonly string[]
}

/**
 * The Integrations on in the Project for its Codex account (readIntegrationsOn, src/main/integrations/session-set.ts —
 * «On in» and «Accounts», worfy-mcp-accounts ticket 01) through `deps`, as sessionIntegrations gives them a Claude
 * Session, each with its sign-in by the proxy's status. The modules are loaded on first use.
 */
export function codexIntegrations(deps: CodexIntegrationsDeps): CodexIntegrationsResolver {
  const resolve = async ({ cwd, unattended }: { cwd: string; unattended: boolean }): Promise<readonly CodexIntegration[]> => {
    const dir = deps.dataDirOf(cwd)
    if (dir === null) return []
    const [{ readIntegrationsOn }, { sessionIntegrations, signInNeeded }] = await Promise.all([import('../../integrations/session-set'), import('../../integrations/proxy')])
    const entries = readIntegrationsOn({ dataDir: dir, machine: deps.store, vendor: 'codex' })
    return sessionIntegrations({ entries, store: deps.store, proxy: deps.proxy, unattended, taken: deps.taken(cwd) }).map((each) => ({
      ...each,
      oauth: deps.store.get(each.id)?.auth === 'oauth',
      signInError: () => (deps.proxy.status(each.id)?.status.state === 'needs-sign-in' ? signInNeeded(deps.store.get(each.id)?.label ?? each.label) : null),
    }))
  }
  const rowFacts = async ({ cwd }: { cwd: string }): Promise<IntegrationRowFacts | null> => {
    const dir = deps.dataDirOf(cwd)
    if (dir === null) return null
    const { integrationRowFacts } = await import('../../integrations/proxy')
    return integrationRowFacts({ dataDir: dir, vendor: 'codex', store: deps.store, proxy: deps.proxy, taken: () => deps.taken(cwd) })
  }
  return Object.assign(resolve, { rowFacts })
}

/** Where the observed handle of a Session keeps the names of its Integrations' servers (codexMcp.act). */
const INTEGRATION_NAMES: unique symbol = Symbol('worfy.codexIntegrationNames')

/** The names of the Integrations' servers of `session`; none for a handle the mcp part did not observe. */
function integrationNamesOf(session: SessionHandle): ReadonlySet<string> {
  return (session as SessionHandle & Partial<Record<typeof INTEGRATION_NAMES, ReadonlySet<string>>>)[INTEGRATION_NAMES] ?? new Set()
}

/** The environment variable of the app-server that carries the Session's token (`bearer_token_env_var`). */
export const MCP_TOKEN_ENV = 'WORFY_MCP_TOKEN'

/** What one process of a Codex Session gets of worfy's MCP servers. */
export interface CodexMcpSession {
  /** Keys of `config` for thread/start and thread/resume: `mcp_servers.<name>` with its URL and MCP_TOKEN_ENV. */
  config: Record<string, JsonValue>
  /**
   * The instructions of the servers given (the Cards folder, the Browser), for `developerInstructions`; null when only
   * Integrations are given, which have none: Codex then keeps the developer instructions of its own config.
   */
  developerInstructions: string | null
  /** The server names of the Integrations among them. */
  integrations: ReadonlySet<string>
  /** The app-server's environment over `base`: the token under MCP_TOKEN_ENV, and the endpoint reached past any proxy (directToLoopback). */
  env(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv
  /** The handle with the Session's events watched; its close() also ends the token. */
  observe(handle: SessionHandle): SessionHandle
  /** Ends the token. Calling it again does nothing. */
  close(): void
}

/**
 * What a Session starts with, as far as its servers go. Never rejects: a failure gives no servers. `profileChange`: the
 * asker of profile_propose over the Session's gate (worfy-profile-proposal ticket 04), which the canvas gets; absent —
 * a Product Session —, the tool refuses.
 */
export type CodexMcpResolver = (request: { cwd: string; resume: string | undefined; unattended: boolean; profileChange?: ProfileChangeAsker | undefined }) => Promise<CodexMcpSession | null>

export interface CodexMcpDeps {
  canvas(request: CanvasRequest): Promise<CanvasBinding | null>
  browser(request: { cwd: string; resume: string | undefined; autopilot: boolean }): Promise<BrowserBinding | null>
  /** The MCP servers the Profile of the Project at `cwd` lists (readMcpAllowlist); never rejects. */
  allowlist(cwd: string): Promise<readonly string[]>
  endpoint(): Promise<McpHttpEndpoint>
  /** The Integrations of the Project at `cwd` (codexIntegrations); none when absent. A failure gives none, not no Session. */
  integrations?: CodexIntegrationsResolver
  /** The MCP servers of the user's config.toml (codexConfigServerNames); none when absent or unreadable (ticket 09). */
  userServers?: () => Promise<readonly string[]>
}

/**
 * What `mcp_servers.worfy-canvas` has beyond its URL and token (worfy-profile-proposal ticket 04):
 * - `tool_timeout_sec`: Codex ends a call of an MCP tool after 60 s unless the server's config says otherwise, and two
 *   canvas tools wait for a person for 10 minutes — profile_propose (PROFILE_PROPOSE_WAIT_MS) and autopilot_start
 *   (CONFIRM_WAIT_MS). Codex waits for them that long and a minute more, so the tool's own answer ("no answer") comes
 *   back rather than Codex's timeout. A literal: the constants live in modules this one does not load.
 * - `tools.profile_propose.approval_mode` `approve`: Codex never asks about the call of profile_propose — the proposal
 *   is the one card (the proposal's own permission request) —, in any approval policy. Only that tool: the other
 *   canvas tools keep Codex's approvals.
 */
const CODEX_CANVAS_KEYS: Record<string, JsonValue> = {
  tool_timeout_sec: 11 * 60,
  tools: { profile_propose: { approval_mode: 'approve' } },
}

/**
 * What `mcp_servers.<an Integration>` has beyond its URL and token (worfy-polish ticket 544): the proxy waits for a tool
 * of a service up to 10 minutes (CALL_TIMEOUT_MS, src/main/integrations/proxy.ts), and Codex waits that long and a
 * minute more, as Claude Code does without being told. Codex's approvals of the calls stay as they are.
 */
const CODEX_INTEGRATION_KEYS: Record<string, JsonValue> = { tool_timeout_sec: 11 * 60 }

/** The hosts the endpoint's URLs may name; the URLs name MCP_HTTP_HOST (src/main/mcp/http-server.ts). */
const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost']

/**
 * `env` with LOOPBACK_HOSTS added to its NO_PROXY and no_proxy, the user's own entries kept: with
 * HTTP_PROXY or ALL_PROXY set, Codex would otherwise send its requests to the endpoint — the token in
 * clear text — through the proxy, which cannot reach 127.0.0.1 of this Machine anyway. A variable the
 * user set under one spelling only gives its value to the other; every other spelling of it (Windows
 * reads the name in any case) gets the hosts too.
 */
export function directToLoopback(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const spellings = Object.keys(env).filter((key) => key.toLowerCase() === 'no_proxy' && env[key] !== undefined)
  const anySpelling = spellings.length === 0 ? undefined : env[spellings[0]!]
  const out: NodeJS.ProcessEnv = { ...env }
  for (const key of new Set(['NO_PROXY', 'no_proxy', ...spellings])) {
    const own = (env[key] ?? anySpelling ?? '').trim()
    const listed = own.split(',').map((entry) => entry.trim().toLowerCase())
    const missing = LOOPBACK_HOSTS.filter((host) => !listed.includes(host))
    out[key] = missing.length === 0 ? own : own === '' ? missing.join(',') : `${own},${missing.join(',')}`
  }
  return out
}

/** The paths a `fileChange` tool_use of the Codex driver (items.ts, toolUse) writes: each change's own and the one it moves the file to. */
function writtenPaths(event: Extract<AgentEvent, { type: 'tool_use' }>): string[] {
  if (event.name !== 'fileChange') return []
  const changes = (event.input as { changes?: unknown } | null)?.changes
  if (!Array.isArray(changes)) return []
  return changes.flatMap((change: unknown) => {
    const { path, kind } = (change ?? {}) as { path?: unknown; kind?: { move_path?: unknown } | null }
    return [path, kind?.move_path].filter((each) => typeof each === 'string')
  })
}

/**
 * `handle`, with `onEvent` called for every event it gives and `onClose` before its close(); the rows of its `mcp`
 * events and of its codexMcpStatus() pass `rows`, and the property INTEGRATION_NAMES is `integrations`.
 */
function watched(handle: SessionHandle, onEvent: (event: AgentEvent) => void, onClose: () => void, integrations: ReadonlySet<string>, rows: (rows: McpServerRow[]) => McpServerRow[]): SessionHandle {
  const source = handle.events
  const events: AsyncIterable<AgentEvent> = {
    [Symbol.asyncIterator]: () => {
      const inner = source[Symbol.asyncIterator]()
      return {
        next: async () => {
          const result = await inner.next()
          if (!result.done) {
            try {
              onEvent(result.value)
            } catch (error) {
              console.warn('[codex] an event observer of the MCP servers threw', error)
            }
            const event = result.value
            if (event.type === 'mcp' && event.servers !== null) return { ...result, value: { ...event, servers: rows(event.servers) } }
          }
          return result
        },
        ...(inner.return ? { return: (value?: unknown) => inner.return!(value) } : {}),
        ...(inner.throw ? { throw: (error?: unknown) => inner.throw!(error) } : {}),
      }
    },
  }
  // A Proxy rather than a copy: whatever the handle gains later reaches the Session unchanged.
  return new Proxy(handle, {
    get(target, property) {
      if (property === 'events') return events
      if (property === INTEGRATION_NAMES) return integrations
      if (property === 'codexMcpStatus' && typeof (target as Partial<CodexMcpLive>).codexMcpStatus === 'function') {
        return async () => {
          const got = await (target as SessionHandle & CodexMcpLive).codexMcpStatus()
          return got === null ? null : rows(got)
        }
      }
      if (property === 'close') {
        return () => {
          onClose()
          target.close()
        }
      }
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    },
  })
}

/** The Integrations of a Session; a failure leaves the Session without them, logged by its kind only. */
async function integrationsOrNone(deps: CodexMcpDeps, request: { cwd: string; unattended: boolean }): Promise<readonly CodexIntegration[]> {
  if (deps.integrations === undefined) return []
  try {
    return await deps.integrations({ cwd: request.cwd, unattended: request.unattended })
  } catch (error) {
    console.warn(`[codex] no Integrations for ${request.cwd}: ${error instanceof Error ? error.name : 'an error'}`)
    return []
  }
}

async function orNull<T>(what: string, cwd: string, make: () => Promise<T | null>): Promise<T | null> {
  try {
    return await make()
  } catch (error) {
    console.warn(`[codex] no ${what} for ${cwd}`, error)
    return null
  }
}

/** The servers of each Codex Session over `deps`; the app's are appCodexMcp. */
export function codexMcpSessions(deps: CodexMcpDeps): CodexMcpResolver {
  return async (request) => {
    const canvas = await orNull('canvas tools', request.cwd, () =>
      deps.canvas({ cwd: request.cwd, resume: request.resume, ...(request.profileChange === undefined ? {} : { profileChange: request.profileChange }) }),
    )
    if (canvas === null) return null
    const [browser, listed] = await Promise.all([
      orNull('Browser tools', request.cwd, () => deps.browser({ cwd: request.cwd, resume: request.resume, autopilot: request.unattended })),
      deps.allowlist(request.cwd).catch(() => [] as readonly string[]),
    ])
    const given: { server: McpServer; instructions: string }[] = []
    if (listed.includes(CANVAS_SERVER_NAME)) given.push(canvas)
    if (browser !== null && (listed.includes(BROWSER_SERVER_NAME) || listed.includes(CANVAS_SERVER_NAME))) given.push(browser)
    const integrations = await integrationsOrNone(deps, request)
    if (given.length === 0 && integrations.length === 0) return null
    const endpoint = await orNull('MCP endpoint', request.cwd, () => deps.endpoint())
    if (endpoint === null) return null
    const servers = [...given.map((each) => each.server), ...integrations.map((each) => each.server)]
    const grant = endpoint.grant(servers)
    const byName = new Map(integrations.map((each) => [each.name, each]))
    const config: Record<string, JsonValue> = {}
    // One key per server, not the whole `mcp_servers` table: the user's own servers stay as they are.
    for (const server of servers) {
      const more = server.name === CANVAS_SERVER_NAME ? CODEX_CANVAS_KEYS : byName.has(server.name) ? CODEX_INTEGRATION_KEYS : {}
      config[`mcp_servers.${server.name}`] = { url: grant.urls[server.name]!, bearer_token_env_var: MCP_TOKEN_ENV, ...more }
    }
    const attended = !request.unattended
    // Read at the start, as the Session's set is: the user's servers an Integration replaces, and — for a Session a
    // person is at — what tells an Integration turned on since (an unattended Session's set is fixed for the Wave).
    const [userServers, facts] = await Promise.all([
      integrations.length === 0 ? Promise.resolve([] as readonly string[]) : (deps.userServers?.() ?? Promise.resolve([] as readonly string[])).catch(() => [] as readonly string[]),
      attended ? (deps.integrations?.rowFacts?.({ cwd: request.cwd }) ?? Promise.resolve(null)).catch(() => null) : Promise.resolve(null),
    ])
    const replaced = new Set(userServers)
    const ids = new Set(integrations.map((each) => each.id))
    const labelled = (rows: McpServerRow[]): McpServerRow[] => {
      const shown = rows.map((row) => {
        const integration = byName.get(row.name)
        if (integration === undefined) return row
        const note = replaced.has(row.name) ? configReplacedNote(row.name) : null
        return codexIntegrationRow(row, integration.label, integration.signInError(), { id: integration.id, oauth: integration.oauth, attended, note })
      })
      return facts === null ? shown : [...shown, ...joinedIntegrationRows(facts, ids, attended)]
    }
    const sessionId = (id: string): void => {
      canvas.setSessionId(id)
      browser?.setSessionId(id)
    }
    const integrationNames = new Set(byName.keys())
    return {
      config,
      integrations: integrationNames,
      developerInstructions: given.length === 0 ? null : given.map((each) => each.instructions).join('\n\n'),
      env: (base) => ({ ...directToLoopback(base), [MCP_TOKEN_ENV]: grant.token }),
      observe: (handle) =>
        watched(
          handle,
          (event) => {
            if (event.type === 'init') sessionId(event.sdkSessionId)
            else if (event.type === 'tool_use') {
              const paths = writtenPaths(event)
              if (paths.length > 0) canvas.wrote(paths)
            }
          },
          grant.revoke,
          integrationNames,
          labelled,
        ),
      close: grant.revoke,
    }
  }
}

/** The app's: the Project's canvas and Browser, the Profile's list, the Project's Integrations and the app's endpoint (loaded on first use). */
export const appCodexMcp: CodexMcpResolver = (request) =>
  orNull('MCP servers', request.cwd, async () => {
    const [{ canvasBindingForSession }, { browserBindingForSession }, { appMcpHttpEndpoint }, { projectOfFolder }, { projectStore }, { integrationStore }, { integrationProxy }, { inventoryServerNames }] = await Promise.all([
      import('../../mcp/canvas-server'),
      import('../../mcp/browser-server'),
      import('../../mcp/http-server'),
      import('../../projects/project-of-folder'),
      import('../../projects/store'),
      import('../../integrations/store'),
      import('../../integrations/proxy'),
      import('../claude/mcp-inventory'),
    ])
    const projects = projectStore()
    return codexMcpSessions({
      canvas: (each) => canvasBindingForSession(each),
      browser: (each) => browserBindingForSession(each),
      allowlist: async (cwd) => {
        const [{ agentEnv }, { readMcpAllowlist }, { claudeHome }] = await Promise.all([import('../../agent/env'), import('../../workflow/profile'), import('../../storage/paths')])
        // bin/profile runs with the login shell environment, as for a Claude Session: from Finder worfy's own PATH has no node.
        return (await readMcpAllowlist({ root: cwd, claudeHome: claudeHome(), env: (await agentEnv()).env })).servers
      },
      endpoint: appMcpHttpEndpoint,
      userServers: async () => {
        const [{ readFile }, { join }, { codexEnv }, { codexHomeOf }] = await Promise.all([import('node:fs/promises'), import('node:path'), import('../../storage/vendor-homes'), import('./account')])
        return codexConfigServerNames(await readFile(join(codexHomeOf(await codexEnv()), 'config.toml'), 'utf8'))
      },
      integrations: codexIntegrations({
        dataDirOf: (cwd) => {
          const project = projectOfFolder(projects.list(), cwd)
          return project === undefined ? null : projects.dataDir(project.id)
        },
        store: integrationStore(),
        proxy: integrationProxy(),
        taken: inventoryServerNames,
      }),
    })(request)
  })
