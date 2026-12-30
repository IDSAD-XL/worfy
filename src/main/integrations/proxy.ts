// The proxy of the Integrations (worfy-integrations ticket 06; ADR-0111 item 1; spec, implementation decisions, Proxy):
// an Integration reaches a Session as an MCP server of worfy's (McpServer, src/main/vendors/mcp.ts) whose tools are the
// service's. worfy main keeps the connection to the service — the MCP SDK's Client over streamable HTTP, or over the
// stdio of a process worfy starts itself — one per Integration and Machine, shared by every Session that uses it.
//
// - The sign-in: the headers of a token sign-in (ticket 04, connectionHeaders) are read from the secret store each time
//   a connection opens, and a call checks they are still the same: a new token opens a new connection. The secret
//   variables of a stdio server go into its environment, never its arguments (stdioLaunch); its stderr is not read.
//   OAuth (ticket 05, src/main/integrations/auth/oauth.ts) plugs its provider into the transport's own place for it,
//   `authProvider`: the transport refreshes an expired token itself and throws UnauthorizedError when it cannot; the
//   one-refresh-at-a-time lock of the spike of ticket 01 (step 5) is in the transport's `fetch`, which the same option
//   carries. A refreshed access token keeps the connection: an OAuth Integration's connection is opened anew only by a
//   new sign-in or a Sign out.
// - A Session's server (sessionServer) lists the service's tools once per Session start and keeps the list: the
//   Project's tools filter (all, read-only by the service's readOnlyHint, or names) cuts it, a tool whose full name
//   `mcp__<server>__<tool>` would pass 128 characters is left out (Claude Code drops it without a word, the spike's
//   3.5) and named in the status, and each description is led by the label («[Jira — client A] …»), so an agent with
//   two accounts of one service tells them apart. A call of a tool the list lacks is refused before the service.
// - A refused sign-in (401, a token not kept, OAuth's UnauthorizedError) answers the tool call with isError
//   «Sign-in needed: <label>. Ask the user to sign in in worfy» and sets the status `needs-sign-in`; a session the
//   service forgot (404) is opened again once; a call the agent cancelled or that ran past its time limit fails alone;
//   any other failure — an HTTP error of the service included — fails that call, never sent again by worfy since the
//   service may have run it, and the next call opens a new connection. A stream of the service that ends before the
//   answer is such a failure (cut-answers.ts; worfy-polish ticket 544). A changed sign-in opens one new connection
//   however many calls find it. A connection a new one replaces, for whatever reason, closes when its last call ends:
//   the calls of the other Sessions get their answers (worfy-polish ticket 440). An Integration removed from the
//   Machine, or one whose connection failed while worfy restarted, answers an error that names it; the removal closes
//   its connection, and the app's quit every one, waiting for the stdio servers to end (end; src/main/ipc/integrations.ts).
//   However a connection to a stdio server closes, the server is ended with the processes under it (endServer,
//   end-servers.ts; worfy-polish ticket 470).
// - A secret the service quotes back is hidden: the texts of an answer (text blocks, the text of a resource,
//   `structuredContent`, every `_meta`) by scrubResult, the message of an error by scrubServiceText, both with the
//   Integration's secrets. A log line names the Integration's id and the kind of the failure, never its message.
//
// The first version passes tools only (the spec's decision 4, confirmed by the owner; the spike of ticket 01 found
// the stub, Claude and Codex need nothing else): text, images and links to resources as the service gave them.
import type { ChildProcess } from 'node:child_process'
import { statSync } from 'node:fs'
import { basename } from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { StreamableHTTPClientTransportOptions } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { splitCommand } from '../../shared/integrations/command-line'
import type { Integration, IntegrationSecretPart, IntegrationStatus, IntegrationTools, ProjectIntegration } from '../../shared/integrations/types'
import type { McpJsonSchema, McpServer, McpTool, McpToolContent, McpToolResult } from '../vendors/mcp'
import { agentEnv } from '../agent/env'
import { healthReports } from '../first-run/health-reports'
import type { VendorId } from '../../shared/vendors/vendor'
import { projectStore } from '../projects/store'
import { integrationOAuth, notRefreshed } from './auth/oauth'
import { afterRefusal, CUT_MESSAGE, cutAnswers, RECONNECTION } from './cut-answers'
import { endServers } from './end-servers'
import { givenTo, readIntegrationsOn, type MachineIntegrations } from './session-set'
import { connectionHeaders, couldNotReach, MissingSecretError, refusedByTls, scrubServiceText, stdioLaunch, type SecretSource } from './auth/tokens'
import { integrationHealth } from './health'
import { keysOf } from './private-parts'
import type { IntegrationRowFacts } from './rows'
import { nameWithId, serverNameSlug, withServerNames, WORFY_PREFIX } from './server-name'
import { integrationStore } from './store'

// ── the name of an Integration's server in a Session ─────────────────────────

/** The longest full name of a tool Claude Code keeps; a longer one it drops without a word. */
export const TOOL_NAME_MAX = 128

/** The full name Claude Code gives a tool of the server `server`. */
export const fullToolName = (server: string, tool: string): string => `mcp__${server}__${tool}`

/** Whether Claude Code keeps the tool `tool` of the server `server`: its full name is at most 128 characters. */
export const toolNameFits = (server: string, tool: string): boolean => fullToolName(server, tool).length <= TOOL_NAME_MAX

/** The server name of an Integration in the Sessions of a Project, and why it is not its slug, when it is not. */
export interface IntegrationServerName {
  id: string
  name: string
  /** For the Integration's row: what its slug clashed with, and the name it got; null when it got its slug. */
  warning: string | null
}

/**
 * The server names of `integrations`, in their order: each the name the Machine's store gave it (server-name.ts), so what
 * else the Project has on changes no name. Only a name of `taken` — the servers of Claude Code from its files and the MCP
 * inventory's last answer, compared without case — is not used: the Integration's server is then its slug with a part of its id. A
 * name that is not the slug has a warning.
 */
export function integrationServerNames(integrations: readonly { id: string; label: string; serverName?: string | undefined }[], taken: readonly string[]): IntegrationServerName[] {
  const claude = new Set(taken.map((name) => name.toLowerCase()))
  const { integrations: named } = withServerNames(integrations)
  const used = new Set([...claude, ...named.map((each) => each.serverName)])
  return named.map(({ id, label, serverName }) => {
    const slug = serverNameSlug(label)
    const shadows = claude.has(serverName)
    const name = shadows ? nameWithId(slug, id, used) : serverName
    used.add(name)
    if (name === slug) return { id, name, warning: null }
    const by = shadows ? 'a server of Claude Code' : slug.startsWith(WORFY_PREFIX) ? "worfy's own servers (worfy-…)" : 'another Integration of this Machine, now or before'
    return { id, name, warning: `The name ${slug} is taken by ${by}: this Integration's server is ${name}.` }
  })
}

// ── the tools ─────────────────────────────────────────────────────────────────

/** A tool as the service lists it: what the proxy reads of tools/list. */
export interface ServiceTool {
  name: string
  description?: string
  inputSchema: Record<string, unknown>
  annotations?: Record<string, unknown>
}

/** How many tools, and their size in tokens: the length of the JSON of their names, descriptions and schemas over 4. */
export interface ToolsCost {
  count: number
  tokens: number
}

/** The cost of `tools` in each request to the model: their count, and the length of their JSON over 4 as tokens. */
export function toolsCost(tools: readonly ServiceTool[]): ToolsCost {
  const json = JSON.stringify(tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })))
  return { count: tools.length, tokens: Math.ceil(json.length / 4) }
}

/** The tools of `tools` the Project's filter lets through: all, those the service marks readOnlyHint, or those named. */
export function filterTools<T extends ServiceTool>(tools: readonly T[], filter: IntegrationTools): T[] {
  if (filter === 'all') return [...tools]
  if (filter === 'read-only') return tools.filter((tool) => tool.annotations?.readOnlyHint === true)
  const names = new Set(filter)
  return tools.filter((tool) => names.has(tool.name))
}

// ── the status ────────────────────────────────────────────────────────────────

/**
 * What failed under an error status, for the advice of Health check (health.ts): the service gave no answer
 * (`unreachable`), its certificate was not accepted (`certificate`), the command of a local server is not there
 * (`command`) or has its arguments in it (`whole-line`), or the service refused the sign-in's access, HTTP 403 (`access`).
 */
export type Trouble = 'unreachable' | 'certificate' | 'command' | 'whole-line' | 'access'

/** What the proxy knows of an Integration: its sign-in, the price of its tools, and the tools no agent sees. */
export interface IntegrationProxyStatus {
  status: Exclude<IntegrationStatus, { state: 'checking' }>
  /** The service's tools by its last tools/list, before any filter; null before the first. */
  tools: ToolsCost | null
  /** Tools the last Session's server left out: their full name would pass TOOL_NAME_MAX. */
  hidden: string[]
  /** What failed, with the status `error`, when the proxy can tell. */
  trouble?: Trouble | undefined
}

/** The answer of a tool call that needs a sign-in. */
export const signInNeeded = (label: string): string => `Sign-in needed: ${label}. Ask the user to sign in in worfy.`

// ── the proxy ─────────────────────────────────────────────────────────────────

/** An Integration as a Session gets it: its id, its server name in the Session and the Project's tools filter. */
export interface SessionEntry {
  id: string
  name: string
  tools: IntegrationTools
}

/** What OAuth (ticket 05) gives a transport: its provider, and a fetch that keeps one refresh at a time. */
export type OAuthTransport = Pick<StreamableHTTPClientTransportOptions, 'authProvider' | 'fetch'>

export interface IntegrationProxyOptions {
  /** The Machine's Integrations and their secrets; the app's store by default. */
  store?: SecretSource
  /**
   * The environment a stdio server starts from, before its own variables. By default the MCP SDK's short safe list
   * (HOME, PATH, USER… — never worfy's whole environment) with the PATH of the agent environment (src/main/agent/env.ts:
   * the login shell on macOS), so a command such as `npx` is found as in a terminal.
   */
  baseEnv?: () => Promise<Record<string, string>>
  /**
   * OAuth's part of an http transport (ticket 05): the app's IntegrationOAuth by default, which gives one only to an
   * Integration that signs in with OAuth and throws MissingSecretError for one with no token kept.
   */
  oauth?: (integration: Integration) => OAuthTransport | undefined
  /** How long one tool call may take; CALL_TIMEOUT_MS by default. */
  callTimeoutMs?: number
  /**
   * Told each time an Integration's status changes — signed in, a sign-in needed, an error — and with null when the
   * status is forgotten (clearStatus); `trouble` tells what failed, when the proxy can: the Health check rows of the Integrations (src/main/integrations/health.ts,
   * worfy-integrations ticket 09). A listener that throws changes nothing here.
   */
  onStatus?: (id: string, status: IntegrationProxyStatus['status'] | null, trouble?: Trouble) => void
}

/** How long a tool call may take: a service's tool may run long, and the agent can cancel it. */
export const CALL_TIMEOUT_MS = 10 * 60 * 1000
/** At most this many pages of tools/list. */
const MAX_PAGES = 50

/** The MCP SDK's parts the proxy uses, loaded on first use: a Session start loads them, not the app's start. */
async function mcpSdk() {
  const [client, http, stdio, types, auth, oauthErrors, transport] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'),
    import('@modelcontextprotocol/sdk/client/streamableHttp.js'),
    import('@modelcontextprotocol/sdk/client/stdio.js'),
    import('@modelcontextprotocol/sdk/types.js'),
    import('@modelcontextprotocol/sdk/client/auth.js'),
    import('@modelcontextprotocol/sdk/server/auth/errors.js'),
    import('@modelcontextprotocol/sdk/shared/transport.js'),
  ])
  return {
    Client: client.Client,
    StreamableHTTPClientTransport: http.StreamableHTTPClientTransport,
    StreamableHTTPError: http.StreamableHTTPError,
    StdioClientTransport: stdio.StdioClientTransport,
    getDefaultEnvironment: stdio.getDefaultEnvironment,
    McpError: types.McpError,
    UnauthorizedError: auth.UnauthorizedError,
    TemporarilyUnavailableError: oauthErrors.TemporarilyUnavailableError,
    fetchWithinOrigin: transport.fetchWithinOrigin,
  }
}
type McpSdk = Awaited<ReturnType<typeof mcpSdk>>

/** The MCP SDK's safe list of variables with the PATH of the agent environment; the SDK's list alone when that fails. */
async function defaultBaseEnv(sdk: McpSdk): Promise<Record<string, string>> {
  const base = sdk.getDefaultEnvironment()
  try {
    const { env } = await agentEnv()
    const path = env.PATH ?? env.Path
    return path === undefined ? base : { ...base, PATH: path }
  } catch {
    return base
  }
}

/** One open connection to a service. */
interface Live {
  client: Client
  /** The secrets it was opened with: what scrubServiceText hides, and how a changed sign-in is told. */
  secrets: string[]
  fingerprint: string
  /** Which opening of the Integration's connection this is: a failure of an older one leaves the status alone. */
  generation: number
  /** Calls and lists running on it now. */
  inFlight: number
  /** A newer connection replaced it: it closes when its last call ends. */
  retired: boolean
}

/** Why a call or a list failed. */
export type Failure =
  | { kind: 'sign-in' }
  | { kind: 'gone' }
  /** The service forgot the session (404): open again once. */
  | { kind: 'expired' }
  /**
   * The service answered an error of the protocol: the connection stays. With `anew` the next call opens another: the
   * code -32000 is the service's own, and one that lost the session may answer it for ever.
   */
  | { kind: 'service'; message: string; anew?: true }
  /** This one request ended early — cancelled by the agent, or past its time limit: the connection stays. */
  | { kind: 'call'; message: string }
  /**
   * The connection failed, or the service answered this request with an HTTP error: forgotten, the next call opens
   * another (a service that lost the session may answer 400 for ever). With `refresh` it is the refresh of the sign-in the
   * service failed to answer (oauth.ts, refreshFailed; worfy-polish ticket 330): an error too, but the connection stays.
   * `status` — the HTTP status, when the service answered with one; `retryAfterMs` — how long it asked to wait then
   * (`Retry-After`; worfy-jira ticket 04). Neither changes the text a Session sees. `unanswered` — no answer came to a
   * request that may have reached the service, which may have run it (worfy-polish ticket 544). `trouble` — why there was
   * no answer, when known, for the advice of the Health check.
   */
  | { kind: 'connection'; message: string; refresh?: true; status?: number; retryAfterMs?: number; unanswered?: true; trouble?: Trouble }

/** What request answers: the service's answer, its secrets hidden, or why there is none. */
export type IntegrationAnswer = { ok: true; result: McpToolResult } | { ok: false; failure: Failure | { kind: 'timeout' } }

/** The wait a `Retry-After` header asks for, in seconds or as a date; undefined when there is none, or it is neither. */
export function retryAfterMs(header: string | null, now = Date.now()): number | undefined {
  const text = header?.trim() ?? ''
  if (/^\d+$/u.test(text)) return Number(text) * 1000
  // A date of HTTP starts with the day of the week: Date.parse alone takes «-5» for a year.
  const at = /^[A-Z][a-z]{2}/u.test(text) ? Date.parse(text) : Number.NaN
  return Number.isNaN(at) ? undefined : Math.max(0, at - now)
}

/** What starts or marks an argument after the program's path, not a folder with a space in its name: an option, a value, an address, a package, a path. */
const ARGUMENT = /^[-/~]|^[A-Za-z]:|[=@]|:\/\//u

/** How a key looks that has a slash in it, or a folder that is not on this computer: letters and digits, twelve or more. */
const KEY_WITH_SLASH = /^(?=.*\d)(?=.*[A-Za-z])[\w.~+/=-]{12,}$/u

/** How the file of a program ends. */
const PROGRAM_FILE = /\.(?:[cm]?[jt]s|py|rb|pl|jar|sh|ps1|exe|cmd|bat)$/iu

function onDisk(path: string): 'file' | 'folder' | null {
  try {
    return statSync(path).isDirectory() ? 'folder' : 'file'
  } catch {
    return null
  }
}

/**
 * What `word`, with a slash in it, is after the path `before`: more of the path, whose folder has a space in its name, an argument, or
 * maybe a key, which may have a slash too. The disk says it. When neither the program nor the folder is there, a word that looks like
 * a key is taken for one, but for a program's file that is the `last` of the path.
 */
function whatFollows(before: string, word: string, last: boolean): 'path' | 'argument' | 'key' {
  if (onDisk(`${before} ${word.split(/[\\/]/u)[0]!}`) === 'folder') return 'path'
  if (onDisk(before) === 'file') return 'argument'
  return KEY_WITH_SLASH.test(word) && !(last && PROGRAM_FILE.test(word)) ? 'key' : 'path'
}

/**
 * The name of a local server's program, for a person: no folder, and none of the words after it when a whole command
 * line stands there (`npx some-server <key>`), which may hold a key. A name found on the PATH is the first word; a path
 * may have spaces in its folders, but of the program's own name only the first word is told, since a key may stand next.
 * Where a word may be a key, the words before it may be keys as well: then only the first word counts.
 */
function programName(command: string): string {
  const line = splitCommand(command)
  if (line !== null) return basename(line.command.replaceAll('\\', '/'))
  const words = command.trim().split(/\s+/u)
  if (!/[\\/]/u.test(words[0]!)) return words[0]!
  const ofPath = (count: number): string => basename(words.slice(0, count).join(' ').replaceAll('\\', '/')).split(' ')[0]!
  for (const [index, word] of words.entries()) {
    if (index === 0) continue
    if (ARGUMENT.test(word)) return ofPath(index)
    if (!/[\\/]/u.test(word)) continue
    const next = words[index + 1]
    const it = whatFollows(words.slice(0, index).join(' '), word, next === undefined || ARGUMENT.test(next))
    if (it !== 'path') return ofPath(it === 'key' ? 1 : index)
  }
  return ofPath(words.length)
}

/**
 * Whether arguments surely stand in the place of the command `command` (worfy-polish ticket 612): it reads as a whole line, or
 * its first words are the path of a file. worfy starts the command by its name, all of it, so such a one is never found.
 */
function wholeLine(command: string): boolean {
  if (splitCommand(command) !== null) return true
  const words = command.trim().split(/\s+/u)
  return words.some((_, index) => index > 0 && onDisk(words.slice(0, index).join(' ')) === 'file')
}

/**
 * Whether `error` of `fetch` says the request never went out: no connection to the service was made, or TLS refused it.
 * Its cause names the step of the system that failed; for a host of several addresses it holds the error of each.
 */
function neverSent(error: unknown): boolean {
  if (refusedByTls(error) !== null) return true
  const cause = error instanceof Error ? (error.cause as { code?: unknown; syscall?: unknown; errors?: unknown } | undefined) : undefined
  if (cause === undefined || cause === null) return false
  if (cause.code === 'UND_ERR_CONNECT_TIMEOUT' || cause.syscall === 'connect' || cause.syscall === 'getaddrinfo') return true
  return Array.isArray(cause.errors) && cause.errors.length > 0 && cause.errors.every((each) => (each as { syscall?: unknown } | null)?.syscall === 'connect')
}

/** An Integration that is no longer on the Machine. */
class IntegrationGone extends Error {}

/** A tool list the service refused because of the sign-in, with nothing listed before. */
class SignInNeededError extends Error {}

export class IntegrationProxy {
  private readonly store: SecretSource
  private readonly connections = new Map<string, Promise<Live>>()
  /** Connections a newer one replaced while calls still ran on them, by Integration (retire). */
  private readonly replaced = new Map<string, Set<Live>>()
  /** The generation of each Integration's newest connection (Live.generation). */
  private readonly generations = new Map<string, number>()
  private readonly statuses = new Map<string, IntegrationProxyStatus>()
  /** How long the service of an Integration asked to wait in its last HTTP error: the MCP SDK's error has no headers. */
  private readonly waits = new Map<string, number>()
  /** The last list of each Integration's tools, for a Session that starts while the service refuses the sign-in. */
  private readonly lastTools = new Map<string, ServiceTool[]>()
  /** The list of an Integration's tools a screen asked for that goes on, and the sign-in it was asked with (serviceToolsOf). */
  private readonly checks = new Map<string, { fingerprint: string; tools: Promise<ServiceTool[]> }>()
  /** The processes of the stdio servers, from their start until they ended with their pipes closed: whose each is, and what closes its connection. */
  private readonly servers = new Map<ChildProcess, { id: string; close: () => Promise<void> }>()
  /** The ends of stdio servers that go on (endServer). */
  private readonly endings = new Map<ChildProcess, Promise<void>>()
  /** worfy quits (end): no connection opens any more. */
  private ending = false
  private sdk: Promise<McpSdk> | null = null
  private readonly oauth: (integration: Integration) => OAuthTransport | undefined

  constructor(private readonly options: IntegrationProxyOptions = {}) {
    this.store = options.store ?? integrationStore()
    this.oauth = options.oauth ?? ((integration) => integrationOAuth().transport(integration))
  }

  /** What the proxy knows of Integration `id`; null before it first spoke to its service. */
  status(id: string): IntegrationProxyStatus | null {
    const known = this.statuses.get(id)
    return known === undefined ? null : { ...known, hidden: [...known.hidden] }
  }

  /**
   * The service's whole tool list for the screen's count and Test (worfy-integrations ticket 08), before any filter,
   * on the shared connection; it fails as a Session's tools/list does, and leaves status() as that would. Asked again
   * while one goes on with the same sign-in, it answers with that one: a screen whose call the link cut short asks until
   * the answer comes (worfy-polish ticket 376), and must not start a list each time.
   */
  serviceToolsOf(id: string): Promise<ServiceTool[]> {
    const fingerprint = this.fingerprint(id)
    const known = this.checks.get(id)
    if (known?.fingerprint === fingerprint) return known.tools
    const tools = this.serviceTools(id, this.store.get(id)?.label ?? id)
    const check = { fingerprint, tools }
    this.checks.set(id, check)
    const over = (): void => {
      if (this.checks.get(id) === check) this.checks.delete(id)
    }
    tools.then(over, over)
    return tools
  }

  /**
   * Tells the listeners the status of Integration `id` it knows now, unchanged (worfy-integrations ticket 09, round 2):
   * a Project turned it on or off, and the Health check rows follow the Projects that have it on.
   */
  retell(id: string): void {
    const known = this.statuses.get(id)
    this.tell(id, known?.status ?? null, known?.trouble)
  }

  /**
   * Forgets what the proxy knew of Integration `id`'s sign-in: a person signed it in again (integrations.signIn), so a
   * refusal it remembered is not the Integration's any more; the next call or list finds out anew.
   */
  clearStatus(id: string): void {
    if (!this.statuses.delete(id)) return
    this.tell(id, null)
  }

  private setStatus(id: string, change: Partial<IntegrationProxyStatus>): void {
    const known = this.statuses.get(id)
    const was = known ?? { status: { state: 'signed-in' }, tools: null, hidden: [] }
    // What failed goes with its status: a new status without it forgets the old one's.
    const next = { ...was, ...(change.status === undefined ? {} : { trouble: undefined }), ...change }
    this.statuses.set(id, next)
    if (change.status !== undefined && (known === undefined || JSON.stringify([known.status, known.trouble]) !== JSON.stringify([next.status, next.trouble]))) this.tell(id, next.status, next.trouble)
  }

  private tell(id: string, status: IntegrationProxyStatus['status'] | null, trouble?: Trouble): void {
    try {
      this.options.onStatus?.(id, status, trouble)
    } catch (error) {
      console.warn(`[integrations] ${id}: a listener of the status failed: ${error instanceof Error ? error.name : 'an error'}`)
    }
  }

  private loadSdk(): Promise<McpSdk> {
    this.sdk ??= mcpSdk()
    return this.sdk
  }

  /**
   * The server of the Integration `entry.id` for one Session start, under the name `entry.name`: its tools listed once
   * and kept, cut by `entry.tools`. The label is read with the list, so a rename reaches the next start.
   */
  sessionServer(entry: SessionEntry): McpServer {
    let listing: Promise<readonly McpTool[]> | null = null
    let label = this.store.get(entry.id)?.label ?? entry.name
    const list = async (): Promise<readonly McpTool[]> => {
      const integration = this.store.get(entry.id)
      if (integration === undefined) throw new Error(`${label} is no longer on this Machine: restart the Session without it.`)
      label = integration.label
      const all = await this.serviceTools(entry.id, label)
      const shown = filterTools(all, entry.tools)
      const hidden = shown.filter((tool) => !toolNameFits(entry.name, tool.name)).map((tool) => tool.name)
      this.setStatus(entry.id, { hidden })
      return shown
        .filter((tool) => toolNameFits(entry.name, tool.name))
        .map((tool): McpTool => ({
          name: tool.name,
          description: `[${label}] ${tool.description ?? ''}`.trimEnd(),
          inputSchema: { ...tool.inputSchema, type: 'object' } as McpJsonSchema,
          ...(tool.annotations === undefined ? {} : { annotations: tool.annotations }),
          call: (args, extra) => this.callTool(entry.id, label, tool.name, args, extra?.signal),
        }))
    }
    return {
      name: entry.name,
      version: '1.0.0',
      tools: [],
      listTools: () => {
        // A failed list is not kept: the next tools/list asks again.
        listing ??= list().catch((error: unknown) => {
          listing = null
          throw error
        })
        return listing
      },
    }
  }

  /** The service's tools, every page; with the sign-in refused or not refreshed, the last list known, or an error. */
  private async serviceTools(id: string, label: string): Promise<ServiceTool[]> {
    const outcome = await this.withConnection(id, async (live) => {
      const tools: ServiceTool[] = []
      let cursor: string | undefined
      for (let page = 0; page < MAX_PAGES; page++) {
        const answer = await live.client.listTools(cursor === undefined ? undefined : { cursor })
        tools.push(...(answer.tools as ServiceTool[]))
        cursor = answer.nextCursor
        if (cursor === undefined) break
      }
      return tools
    })
    if (outcome.ok) {
      this.lastTools.set(id, outcome.value)
      this.setStatus(id, { status: { state: 'signed-in' }, tools: toolsCost(outcome.value) })
      return outcome.value
    }
    const failure = outcome.failure
    const known = this.lastTools.get(id)
    if (known !== undefined && (failure.kind === 'sign-in' || (failure.kind === 'connection' && failure.refresh === true))) return known
    if (failure.kind === 'sign-in') throw new SignInNeededError(signInNeeded(label))
    if (failure.kind === 'gone') throw new IntegrationGone(`${label} is no longer on this Machine: restart the Session without it.`)
    throw new Error(`${label}: ${failure.kind === 'expired' ? 'the service ended the session twice in a row' : failure.message}`)
  }

  /**
   * Calls `tool` of Integration `id` for worfy itself, not for a model (worfy-jira ticket 01): the answer or the kind of
   * the failure, never a text to read the kind from. `timeoutMs` bounds the whole wait, a connection still opening
   * included; a call that has not gone out by then never does. Never throws. The caller holds the list of tools it may
   * call: no Project's filter is applied here.
   */
  async request(id: string, tool: string, args: Record<string, unknown>, timeoutMs: number): Promise<IntegrationAnswer> {
    const over = new AbortController()
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<IntegrationAnswer>((resolve) => {
      timer = setTimeout(() => {
        resolve({ ok: false, failure: { kind: 'timeout' } })
        over.abort()
      }, timeoutMs)
    })
    try {
      return await Promise.race([this.answerOf(id, tool, args, over.signal), late])
    } finally {
      clearTimeout(timer)
    }
  }

  /** The answer of `tool` of Integration `id`, its secrets hidden, or why there is none; never throws. */
  private async answerOf(id: string, tool: string, args: unknown, signal: AbortSignal | undefined): Promise<{ ok: true; result: McpToolResult } | { ok: false; failure: Failure }> {
    const outcome = await this.withConnection(id, async (live) => {
      const answer = await live.client.callTool({ name: tool, arguments: (args ?? {}) as Record<string, unknown> }, undefined, {
        timeout: this.options.callTimeoutMs ?? CALL_TIMEOUT_MS,
        ...(signal === undefined ? {} : { signal }),
      })
      // An OAuth Integration's access token may have been refreshed on this connection: hide the kept ones too.
      return { answer: answer as McpToolResult, secrets: [...live.secrets, ...this.secretsOf(id)] }
    }, signal)
    if (!outcome.ok) return outcome
    this.setStatus(id, { status: { state: 'signed-in' } })
    const { answer, secrets } = outcome.value
    // A tool that failed says why as an error does: the keys of the address or the command are hidden there too.
    return { ok: true, result: scrubResult(answer, answer.isError === true ? [...secrets, ...this.keysOfRecord(id)] : secrets) }
  }

  /** Calls `tool` of Integration `id` with `args` for a Session; never throws. */
  private async callTool(id: string, label: string, tool: string, args: unknown, signal: AbortSignal | undefined): Promise<McpToolResult> {
    const outcome = await this.answerOf(id, tool, args, signal)
    if (outcome.ok) return outcome.result
    const failure = outcome.failure
    const refusal = (text: string): McpToolResult => ({ content: [{ type: 'text', text }], isError: true })
    switch (failure.kind) {
      case 'sign-in':
        return refusal(signInNeeded(label))
      case 'gone':
        return refusal(`${label} is no longer on this Machine: restart the Session without it.`)
      case 'expired':
        return refusal(`${label}: the service ended the session twice in a row; try again.`)
      case 'service':
      case 'call':
        return refusal(`${label}: ${failure.message}`)
      case 'connection':
        return refusal(`${label}: ${failure.message}${failure.unanswered === true ? '. The service may have run the call all the same: check before you repeat it.' : ''}`)
    }
  }

  /**
   * Runs `work` on the Integration's connection, opened if needed: a changed sign-in opens a new one, a session the
   * service forgot (404) is opened again and `work` runs once more. A failure is classified and the status set — only
   * by the newest connection, so an older one that dies under its last call does not mark the new one failed. The
   * connection is forgotten (forget), so the next call opens another, unless the service only answered an error of the
   * protocol, this one request ended early, or the sign-in could not be refreshed.
   */
  private async withConnection<T>(id: string, work: (live: Live) => Promise<T>, signal?: AbortSignal): Promise<{ ok: true; value: T } | { ok: false; failure: Failure }> {
    for (let attempt = 0; ; attempt++) {
      let live: Live | null = null
      try {
        live = await this.connection(id)
        // Another call retired it between its opening and this turn: take the one that replaced it.
        while (live.retired) live = await this.connection(id)
        const running = live
        running.inFlight++
        try {
          return { ok: true, value: await work(running) }
        } finally {
          running.inFlight--
          if (running.retired && running.inFlight === 0) this.closeRetired(id, running)
        }
      } catch (error) {
        // Cancelled before its request went out (while the connection opened, say): the MCP SDK throws the bare reason
        // (signal.throwIfAborted, shared/protocol.js), not -32001 — still this call's end alone.
        // The secrets kept now too, as in callTool: a token refreshed on this connection may be in the error.
        const failure: Failure =
          live !== null && signal?.aborted === true ? { kind: 'call', message: 'the call was cancelled' } : await this.failureOf(id, error, [...(live?.secrets ?? []), ...this.secretsOf(id)], live !== null)
        // The calls still running on the connection end with their own answers, not with its close: the service may have
        // run them already, and an agent told «Connection closed» would ask for the same again.
        const stays = failure.kind === 'service' ? failure.anew !== true : failure.kind === 'call' || (failure.kind === 'connection' && failure.refresh === true)
        if (!stays) this.forget(id, live)
        if (failure.kind === 'expired' && attempt === 0) continue
        const newest = live === null || this.generations.get(id) === live.generation
        if (newest && failure.kind === 'sign-in') this.setStatus(id, { status: { state: 'needs-sign-in' } })
        if (newest && failure.kind === 'connection') this.setStatus(id, { status: { state: 'error', message: failure.message }, trouble: failure.trouble ?? (failure.status === 403 ? 'access' : undefined) })
        if (failure.kind !== 'service' && failure.kind !== 'call') console.warn(`[integrations] ${id}: ${failure.kind === 'connection' ? 'the connection failed' : failure.kind === 'sign-in' ? 'sign-in needed' : failure.kind}`)
        return { ok: false, failure }
      }
    }
  }

  /**
   * The open connection of Integration `id`, or a new one when there is none or its sign-in changed since. One opening
   * at a time: the map is read again after every wait, and a new opening replaces the old in the same turn, so calls
   * that find the sign-in changed together share one new connection. An Integration no longer on the Machine is
   * refused here, its connection closed, whatever secrets it had.
   */
  private async connection(id: string): Promise<Live> {
    for (;;) {
      const existing = this.connections.get(id)
      if (existing === undefined) {
        if (this.store.get(id) === undefined) throw new IntegrationGone()
        return this.startOpening(id)
      }
      // An opening that fails fails every call that waited for it: none of them opens again on its own.
      const live = await existing
      // Replaced or forgotten while this call waited: look again.
      if (this.connections.get(id) !== existing) continue
      if (this.store.get(id) === undefined) {
        this.connections.delete(id)
        this.retire(id, live)
        throw new IntegrationGone()
      }
      if (live.fingerprint === this.fingerprint(id)) return live
      this.retire(id, live)
      return this.startOpening(id)
    }
  }

  /** Opens a new connection of Integration `id` and makes it the one calls use. */
  private startOpening(id: string): Promise<Live> {
    const generation = (this.generations.get(id) ?? 0) + 1
    this.generations.set(id, generation)
    const opening = this.open(id, generation)
    this.connections.set(id, opening)
    opening.catch(() => {
      if (this.connections.get(id) === opening) this.connections.delete(id)
    })
    return opening
  }

  /**
   * A connection of Integration `id` a newer one replaced: closed now, or when the calls still running on it end —
   * kept in `replaced` till then, so close(id) and close() end it too.
   */
  private retire(id: string, live: Live): void {
    live.retired = true
    if (live.inFlight === 0) {
      void live.client.close().catch(() => undefined)
      return
    }
    const kept = this.replaced.get(id) ?? new Set<Live>()
    kept.add(live)
    this.replaced.set(id, kept)
  }

  /** A replaced connection of Integration `id` whose last call ended: closed and forgotten. */
  private closeRetired(id: string, live: Live): void {
    const kept = this.replaced.get(id)
    kept?.delete(live)
    if (kept?.size === 0) this.replaced.delete(id)
    void live.client.close().catch(() => undefined)
  }

  /** Every secret of Integration `id` the store keeps, and their parts that could be quoted alone. */
  private secretsOf(id: string, options: { refresh: boolean } = { refresh: true }): string[] {
    const integration = this.store.get(id)
    if (integration === undefined) return []
    const env = integration.transport.kind === 'stdio' ? integration.transport.secretEnv.map((name): IntegrationSecretPart => `env:${name}`) : []
    const parts: IntegrationSecretPart[] = ['access', ...(options.refresh ? (['refresh'] as const) : []), 'client', ...env]
    const values: string[] = []
    for (const part of parts) {
      const value = this.store.secret(id, part)
      if (value === undefined || value === '') continue
      values.push(value)
      // A Basic secret `<e-mail>:<token>`: the token alone too.
      const colon = value.indexOf(':')
      if (colon > 0) values.push(value.slice(colon + 1))
      // The OAuth client (ticket 05) is JSON: its secret, when the service gave one.
      if (part === 'client') values.push(clientSecretOf(value))
    }
    return values.filter((value) => value.length >= 4)
  }

  /**
   * What tells the sign-in a connection was opened with: the secrets a request carries, in order. Not the refresh
   * token: storing a new one changes nothing a request sends. For OAuth (ticket 05) the authProvider hands each request
   * the access token kept now, so a refreshed one must not open a new connection — calls in flight on the old one would
   * run on a retired one: its fingerprint is its sign-in, which only a new sign-in or a Sign out changes.
   */
  private fingerprint(id: string): string {
    const integration = this.store.get(id)
    if (integration?.auth === 'oauth') return JSON.stringify(['oauth', integration.signIn?.at ?? null])
    return JSON.stringify(this.secretsOf(id, { refresh: false }))
  }

  /** Opens a connection to the service of Integration `id`: `initialize` with the sign-in read now. */
  private async open(id: string, generation: number): Promise<Live> {
    const integration = this.store.get(id)
    if (integration === undefined) throw new IntegrationGone()
    const sdk = await this.loadSdk()
    const secrets = this.secretsOf(id)
    const fingerprint = this.fingerprint(id)
    const client = new sdk.Client({ name: 'worfy', version: '1.0.0' }, { capabilities: {} })
    /** Why the command did not start, when that is known only after its start: on Windows cmd.exe starts first and ends with 1. */
    let notStarted: Error | undefined
    try {
      if (integration.transport.kind === 'http') {
        const headers = connectionHeaders(this.store, id)
        const oauth = this.oauth(integration)
        const url = new URL(integration.transport.url)
        const cut = cutAnswers(this.notingWaits(id, url, oauth?.fetch), sdk.fetchWithinOrigin)
        const transport = new sdk.StreamableHTTPClientTransport(url, { requestInit: { headers }, ...oauth, fetch: cut.fetch, reconnectionOptions: RECONNECTION })
        cut.follow(transport)
        await client.connect(transport)
      } else {
        const launch = stdioLaunch(integration, (part) => this.store.secret(id, part))
        const base = this.options.baseEnv === undefined ? await defaultBaseEnv(sdk) : await this.options.baseEnv()
        // stderr is not read: a server may print what it was started with. The MCP SDK starts the command with
        // cross-spawn, which finds a bare name on the PATH given here and runs a Windows .cmd shim (npx.cmd) through
        // cmd.exe with its arguments escaped, so no shell of worfy's own is needed.
        const transport = new sdk.StdioClientTransport({ command: launch.command, args: launch.args, env: { ...base, ...launch.env }, stderr: 'ignore' })
        const start = transport.start.bind(transport)
        transport.start = async () => {
          if (this.ending) throw new Error('worfy quits')
          if (this.store.get(id) === undefined) throw new IntegrationGone()
          // The process is there before the promise settles: a quit in between must find it.
          const started = start()
          this.follow(id, transport, (error) => (notStarted = error))
          await started
        }
        await client.connect(transport)
      }
    } catch (error) {
      // A server that started but failed `initialize` is not left running; the calls that wait hear of the failure now.
      void client.close().catch(() => undefined)
      // Removed while it opened: its server was ended for that (close).
      throw this.store.get(id) === undefined ? new IntegrationGone() : (notStarted ?? error)
    }
    const live: Live = { client, secrets, fingerprint, generation, inFlight: 0, retired: false }
    client.onclose = () => {
      if (this.generations.get(id) === generation) this.connections.delete(id)
    }
    return live
  }

  /**
   * The transport's `fetch` — OAuth's own when the sign-in has one — that notes the wait the service asks for. Of the
   * calls alone: the transport sends the requests of a sign-in through the same place, to other addresses.
   */
  private notingWaits(id: string, url: URL, inner: OAuthTransport['fetch'] = fetch): NonNullable<OAuthTransport['fetch']> {
    return async (input, init) => {
      const response = await inner(input, init)
      if (response.ok || init?.method !== 'POST' || String(input) !== url.href) return response
      const wait = retryAfterMs(response.headers.get('retry-after'))
      if (wait === undefined) this.waits.delete(id)
      else this.waits.set(id, wait)
      return response
    }
  }

  /** Forgets the connection `live` of Integration `id`, unless a newer one took its place; it closes when its last call ends. */
  private forget(id: string, live: Live | null): void {
    if (live === null || live.retired) return
    if (this.generations.get(id) === live.generation) this.connections.delete(id)
    this.retire(id, live)
  }

  /** The keys in the address or the command of Integration `id`; none once it was removed. */
  private keysOfRecord(id: string): string[] {
    const integration = this.store.get(id)
    return integration === undefined ? [] : keysOf(integration.transport)
  }

  /** Why `error` of Integration `id` happened, its text scrubbed of `secrets` and of the keys in its address or command; `opened` — the connection was open when it happened. */
  private async failureOf(id: string, error: unknown, secrets: readonly string[], opened: boolean): Promise<Failure> {
    if (error instanceof IntegrationGone) return { kind: 'gone' }
    if (error instanceof MissingSecretError) return { kind: 'sign-in' }
    const sdk = await this.loadSdk()
    if (error instanceof sdk.UnauthorizedError) return { kind: 'sign-in' }
    if (error instanceof sdk.StreamableHTTPError) {
      if (error.code === 401) return { kind: 'sign-in' }
      // 404 to a request of an open session: the service forgot it. 404 to `initialize`: nothing answers MCP there.
      if (error.code === 404) return opened ? { kind: 'expired' } : { kind: 'connection', message: 'the address was not found (HTTP 404): check the address of the Integration', status: 404 }
    }
    const hidden = [...secrets, ...this.keysOfRecord(id)]
    const transport = this.store.get(id)?.transport
    const { syscall, code } = (error instanceof Error ? error : {}) as NodeJS.ErrnoException
    if (transport?.kind === 'stdio' && syscall?.startsWith('spawn') === true) {
      const { command } = transport
      const line = code === 'ENOENT' && wholeLine(command)
      const failed = code !== 'ENOENT' ? `could not be started: ${String(code)}` : `was not found${line ? ': the command is the program alone, and what stands after it goes in Arguments' : ''}`
      return { kind: 'connection', message: scrubServiceText(`the command "${programName(command)}" ${failed}`, hidden), trouble: line ? 'whole-line' : 'command' }
    }
    // Without the «MCP error -32000: » the MCP SDK puts before it. Cut while it opened, no call went out on it.
    if (error instanceof sdk.McpError && error.message.endsWith(CUT_MESSAGE)) {
      return opened ? { kind: 'connection', message: CUT_MESSAGE, unanswered: true } : { kind: 'connection', message: 'the connection to the service was cut while it opened' }
    }
    // A 401 or 403, and the sign-in that followed it did not work: the call did not run. With no refresh token kept there
    // is nothing to try again: only a person's sign-in helps.
    if (afterRefusal(error) && !(error instanceof sdk.StreamableHTTPError) && !(error instanceof sdk.TemporarilyUnavailableError)) {
      if (this.store.secret(id, 'refresh') === undefined) return { kind: 'sign-in' }
      return { kind: 'connection', message: notRefreshed(scrubServiceText(error instanceof Error ? error.message : String(error), hidden)), refresh: true }
    }
    // No answer of the service at all: its host and the code of the system.
    const sent = opened && !neverSent(error)
    const unreachable = transport?.kind === 'http' ? couldNotReach(transport.url, error, sent) : null
    if (unreachable !== null) return { kind: 'connection', message: unreachable, trouble: refusedByTls(error) === 'certificate' ? 'certificate' : 'unreachable', ...(sent ? { unanswered: true as const } : {}) }
    const message = scrubServiceText(error instanceof Error ? error.message : String(error), hidden)
    if (error instanceof sdk.TemporarilyUnavailableError) return { kind: 'connection', message, refresh: true }
    // -32001 (RequestTimeout) is how the MCP SDK ends one request the caller cancelled or that ran past its time
    // limit (shared/protocol.js): that request fails, the connection and every other call on it go on.
    if (opened && error instanceof sdk.McpError && error.code === -32001) return { kind: 'call', message: message === '' ? 'the call ended before the service answered' : message }
    if (error instanceof sdk.McpError && error.code !== -32000 && error.code !== -32001) return { kind: 'service', message }
    // -32000 is a service's own code too, and the MCP SDK's for a connection that closed, which it says in these words.
    if (opened && error instanceof sdk.McpError && error.code === -32000 && !error.message.endsWith(': Connection closed')) return { kind: 'service', message, anew: true }
    const failure: Failure = { kind: 'connection', message: message === '' ? 'the service did not answer' : message }
    // The MCP SDK gives -1 for an answer it could not take: that is no status.
    if (!(error instanceof sdk.StreamableHTTPError) || error.code === undefined || error.code < 0) return sent ? { ...failure, unanswered: true } : failure
    const wait = this.waits.get(id)
    return { ...failure, status: error.code, ...(wait === undefined ? {} : { retryAfterMs: wait }) }
  }

  /**
   * Keeps the process of the stdio server of Integration `id` that just started in `servers` until it is over, and has
   * whatever closes its connection, the MCP SDK included, end it (endServer). `onError` is told that it did not start.
   */
  private follow(id: string, transport: { close(): Promise<void> }, onError: (error: Error) => void): void {
    // The SDK gives the pid alone, and only until close(); whether that pid is still the server's, only its ChildProcess tells.
    const server = (transport as { _process?: ChildProcess })._process
    if (server === undefined) return
    const close = transport.close.bind(transport)
    transport.close = () => this.endServer(server, close)
    this.servers.set(server, { id, close: transport.close })
    server.once('close', () => this.servers.delete(server))
    server.once('error', onError)
  }

  /**
   * Ends the stdio server `server`, whose connection `close` closes, with the processes under it (endServers), once
   * however often it is asked. While worfy quits only the connection closes: end() ends the servers.
   */
  private endServer(server: ChildProcess, close: () => Promise<void>): Promise<void> {
    const known = this.endings.get(server)
    if (known !== undefined) return known
    if (this.ending) return close()
    const ending = endServers([server], () => void close().catch(() => undefined)).finally(() => this.endings.delete(server))
    this.endings.set(server, ending)
    return ending
  }

  /**
   * worfy quits: closes every connection and opens none any more. Answers the wait for the stdio servers to end, those
   * whose connection is still opening included (endServers), and for the ends that went on already, whose servers are
   * not ended a second time; undefined when there is nothing to wait for.
   */
  end(): Promise<void> | undefined {
    this.ending = true
    const close = (): void => void this.close().catch(() => undefined)
    const waits = [...this.endings.values()]
    const running = [...this.servers.keys()].filter((server) => !this.endings.has(server))
    if (running.length > 0) waits.push(endServers(running, close))
    else close()
    return waits.length === 0 ? undefined : Promise.all(waits).then(() => undefined)
  }

  /** Closes the connection of Integration `id`, or every connection: a stdio server's process ends with it. */
  async close(id?: string): Promise<void> {
    const ids = id === undefined ? [...new Set([...this.connections.keys(), ...this.replaced.keys()])] : [id]
    await Promise.all(
      ids.map(async (each) => {
        const opening = this.connections.get(each)
        this.connections.delete(each)
        // Calls still running on it fail as an older connection's: the status is not theirs to set.
        this.generations.set(each, (this.generations.get(each) ?? 0) + 1)
        // The connections a newer one replaced, with calls still running on them, end too.
        const replaced = [...(this.replaced.get(each) ?? [])]
        this.replaced.delete(each)
        // One still opening for an Integration that is gone ends now, not after an `initialize` that may never come.
        if (this.store.get(each) === undefined) for (const server of [...this.servers.values()]) if (server.id === each) void server.close().catch(() => undefined)
        const live = await opening?.catch(() => null)
        await Promise.all([live, ...replaced].map((connection) => connection?.client.close().catch(() => undefined)))
      }),
    )
  }
}

/** The `client_secret` of a kept OAuth client, '' when it has none or is not JSON. */
function clientSecretOf(value: string): string {
  try {
    const secret = (JSON.parse(value) as { client_secret?: unknown }).client_secret
    return typeof secret === 'string' ? secret : ''
  } catch {
    return ''
  }
}

/** `result` with every secret hidden in its text blocks, the text of its resources, `structuredContent` and each `_meta`. */
function scrubResult(result: McpToolResult, secrets: readonly string[]): McpToolResult {
  if (secrets.length === 0) return result
  const content = result.content.map((block): McpToolContent => {
    const scrubbed = scrubMeta(block, secrets)
    if (scrubbed.type === 'text') return { ...scrubbed, text: hide(scrubbed.text, secrets) }
    if (scrubbed.type !== 'resource') return scrubbed
    const resource = scrubMeta(scrubbed.resource, secrets)
    return { ...scrubbed, resource: typeof resource.text === 'string' ? { ...resource, text: hide(resource.text, secrets) } : resource }
  })
  const structured = result.structuredContent
  return { ...scrubMeta(result, secrets), content, ...(structured === undefined ? {} : { structuredContent: hideInJson(structured, secrets) }) }
}

/** `value` with every secret hidden in its `_meta`, when it has one. */
function scrubMeta<T extends object>(value: T, secrets: readonly string[]): T {
  const meta = (value as { _meta?: unknown })._meta
  return meta === undefined ? value : { ...value, _meta: hideInJson(meta, secrets) }
}

/** The JSON value `value` with every secret hidden in its strings, keys and numbers; a number that held one becomes a string. */
function hideInJson(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === 'string') return hide(value, secrets)
  if (typeof value === 'number') {
    const text = hide(String(value), secrets)
    return text === String(value) ? value : text
  }
  if (Array.isArray(value)) return value.map((item) => hideInJson(item, secrets))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [hide(key, secrets), hideInJson(item, secrets)]))
}

/** `text` with each of `secrets` and its base64 form replaced by `[redacted]`; nothing else changed. */
function hide(text: string, secrets: readonly string[]): string {
  let out = text
  for (const secret of secrets) {
    if (secret.length === 0) continue
    for (const form of [secret, Buffer.from(secret, 'utf8').toString('base64')]) out = out.split(form).join('[redacted]')
  }
  return out
}

/** An Integration a Session gets: its id, server name and label, and the server itself. */
export interface SessionIntegration {
  id: string
  name: string
  label: string
  server: McpServer
}

export interface SessionIntegrationsInput {
  /**
   * The Project's entries of the Integrations on for the Session's Vendor account (integrationsOn of session-set.ts):
   * «On in: all» and «Accounts» are already weighed there.
   */
  entries: readonly ProjectIntegration[]
  /** The Machine's Integrations: an id it does not have is skipped (the review of ticket 03). */
  store: Pick<SecretSource, 'get'>
  proxy: Pick<IntegrationProxy, 'sessionServer'>
  /** No person is at the Session (Autopilot): only the Integrations «Available to Autopilot» (ADR-0111 item 7). */
  unattended: boolean
  /** The servers of Claude Code from its files (a Claude Session's start) and the MCP inventory's last answer: no Integration takes their names. */
  taken: readonly string[]
}

/** An Integration of the Project as a Session of it would get it now: its id, server name, label and the entry. */
export interface SessionIntegrationName {
  id: string
  name: string
  label: string
  entry: ProjectIntegration
}

/**
 * The Integrations a Session of the Project gets, without their servers: each enabled entry the Machine still has,
 * under its server name, the same for every Session of the Project, attended or not (integrationServerNames) —
 * and for an unattended Session only those «Available to Autopilot». What a running Session's rows compare its own set
 * with (worfy-integrations ticket 09: an Integration turned on since is a row «not started»).
 */
export function sessionIntegrationNames(input: Omit<SessionIntegrationsInput, 'proxy'>): SessionIntegrationName[] {
  const known = input.entries.flatMap((entry) => {
    if (!entry.enabled) return []
    const integration = input.store.get(entry.id)
    return integration === undefined ? [] : [{ entry, id: entry.id, label: integration.label, serverName: integration.serverName }]
  })
  const names = integrationServerNames(known, input.taken)
  return known.flatMap(({ entry, label }, index) => {
    if (!givenTo(entry, input.unattended)) return []
    return [{ id: entry.id, name: names[index]?.name ?? serverNameSlug(label), label, entry }]
  })
}

/** The Integrations a Session of the Project gets (sessionIntegrationNames), each with its server. */
export function sessionIntegrations(input: SessionIntegrationsInput): SessionIntegration[] {
  return sessionIntegrationNames(input).map(({ id, name, label, entry }) => ({ id, name, label, server: input.proxy.sessionServer({ id, name, tools: entry.tools }) }))
}

// ── the rows of a running Session's Integrations (worfy-integrations ticket 09; rows.ts) ──────────────────────────

/**
 * The facts over the Project's settings at `dataDir`, the Machine's store and the proxy's statuses, for a Session of
 * `vendor` (its «Accounts» line, session-set.ts).
 */
export function integrationRowFacts(input: {
  dataDir: string
  vendor: VendorId
  store: Pick<SecretSource, 'get'> & MachineIntegrations
  proxy: Pick<IntegrationProxy, 'status'>
  taken: () => readonly string[]
}): IntegrationRowFacts {
  return {
    signInError: (id) => (input.proxy.status(id)?.status.state === 'needs-sign-in' ? signInNeeded(input.store.get(id)?.label ?? id) : null),
    oauth: (id) => input.store.get(id)?.auth === 'oauth',
    current: () => {
      try {
        const entries = readIntegrationsOn({ dataDir: input.dataDir, machine: input.store, vendor: input.vendor })
        return sessionIntegrationNames({ entries, store: input.store, unattended: false, taken: input.taken() })
      } catch {
        return []
      }
    },
  }
}

let appProxy: IntegrationProxy | undefined

/**
 * The proxy of this Machine's Integrations, shared by every Session of the app; its statuses keep the Integrations'
 * rows of the app's Health check (health.ts, worfy-integrations ticket 09).
 */
export function integrationProxy(): IntegrationProxy {
  appProxy ??= new IntegrationProxy({ onStatus: integrationHealth({ reports: healthReports(), store: integrationStore(), projects: () => projectStore() }) })
  return appProxy
}

/** Closes the app proxy's connection of Integration `id`, when the proxy was made at all: its removal (src/main/ipc/integrations.ts). */
export async function closeIntegrationConnections(id: string): Promise<void> {
  await appProxy?.close(id)
}

/** The app quits: IntegrationProxy.end of the app's proxy; undefined when there is nothing to wait for. */
export function endIntegrationConnections(): Promise<void> | undefined {
  return appProxy?.end()
}
