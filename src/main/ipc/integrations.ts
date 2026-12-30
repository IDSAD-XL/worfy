// Handlers of the `integrations` domain (src/shared/ipc/integrations.ts; worfy-integrations ticket 03, ADR-0111).
// The Machine's list and secrets are the IntegrationStore's (src/main/integrations/store.ts); which Integrations a
// Project uses is its settings.json (src/main/projects/settings.ts). Nothing else is written: not the Profile, not
// the repository, not `~/.claude.json`, `.mcp.json` or `config.toml`.
//
// The status here is what worfy knows without asking the service again: an Integration without every secret its way
// to sign in needs is `needs-sign-in`; one that signs in with a token over http is `signed-in` only after the
// service's `initialize` let that token in (ticket 04, src/main/integrations/auth/tokens.ts), and `error` with the
// service's text when the last check said so; any other is `signed-in` with its secrets kept. `integrations.setSecret`
// runs that check and answers the status, never the secret. `integrations.signIn` runs the OAuth sign-in (ticket 05,
// src/main/integrations/auth/oauth.ts) and answers what it shows; the lists name the way of one that goes on
// (`signingIn`), and `signInFollow`, `signInOpenAgain` and `signInCancel` are of that one (worfy-polish ticket 364). The proxy (ticket 06) adds `checking`. Removing an
// Integration closes the proxy's connection to its service, one still opening too, and ends its stdio server with every
// process that one started (worfy-polish ticket 470). The app's quit closes every connection (ticket 06) and waits for
// the stdio servers worfy started to end (endIntegrationsOnQuit, worfy-polish ticket 440), so none outlives them.
//
// The screen's channels (worfy-integrations ticket 08): `integrations.tools` asks the service through the proxy
// (initialize and tools/list on the shared connection) and answers the whole list, before the Project's filter, with
// each tool's size — the screen counts what the filter lets through. It asks nothing of an Integration that lacks a
// secret. A token no check let in yet — the service was away when it was typed — is asked about, and the tools the
// service then lists are the check it lacked: the sign-in is recorded, so it outlives a restart (worfy-polish ticket 356).
// A call over the link gets the answer and records nothing: `read` changes no state (ADR-0066 item 3). `integrations.machine` lists the Machine's Integrations with the Projects that have an entry for each, and
// the entries of Integrations the Machine no longer has (a Remove cut short: the store is written before the
// Projects); `integrations.cleanUp` drops those. `integrations.signOut` and the gh account's token (ticket 04's
// signOut, offerGhToken and signInWithGhToken) are reached here.
//
// Ticket 09 (the reviews of 05 and 08): Sign out and Remove of an Integration that signs in with OAuth are
// IntegrationOAuth.signOut — the tokens revoked at the service where it has a revocation endpoint, every `<id>:*` key
// removed, the cookie partition of its window cleared — not a delete of the secrets alone; a token Integration's are
// ticket 04's signOut. A sign-in through `integrations.signIn` makes the proxy forget the refusal it remembered
// (clearStatus), so the rows of the chip and of the Health check follow at once. `integrations.machine` names the file
// of the Machine's list set aside as unreadable (`setAside`), so Settings says why Clean up waits.
//
// worfy-mcp-accounts ticket 01: `integrations.setOnIn` and `integrations.setAccounts` change «On in» and «Accounts» of
// an Integration in the Machine's list; an account «Accounts» names must be one of that Vendor's on the Machine. An
// Integration «On in: all» is in every Project — the list, the statuses, «Used in» and Remove's question count it there
// (projectEntryOf) — and «Off here» is the Project's entry turned off by integrations.setEnabled. The list names, per
// Integration, the Project's accounts «Accounts» does not allow (`blocked`), and the Machine's accounts by label.
//
// worfy-connector-catalogue ticket 02: a row from Claude plugins does not say how it signs in (`authFrom: 'server'`).
// `integrations.signInWay` asks its own address before Add (signInWayOf): OAuth when the server answers 401 with
// metadata that lets worfy register, a token otherwise. Add keeps the way told like any other; after it, an Integration
// of such a row is like every other one — the same sign-in, proxy and Sessions, Codex's too.
//
// worfy-mcp-accounts ticket 03: «Add to claude.ai» of a row «claude.ai only» (Slack) runs `claude mcp add --web <name>
// <url>` with CLAUDE_CONFIG_DIR of the Project's Claude account, so the connector lands in the claude.ai account of that
// folder, then opens the claude.ai page where the person clicks Connect. Claude Code
// refused `--web` when it was last tried, on 2026-12-12 («--web isn't available yet», exit 1): on any refusal the install link of a custom
// connector opens instead. `integrations.claudeAi` names the account for the hint; a Project on Codex is offered
// neither. Nothing is written: claude.ai keeps the connector, Claude Code's configuration does not change.
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { CLAUDE_AI_CONNECTORS_URL, claudeAiInstallLink, claudeAiOnlyEntry } from '../../shared/integrations/catalogue'
import type { Integration, IntegrationSecretPart, IntegrationStatus, ProjectIntegration } from '../../shared/integrations/types'
import { integrationAllowed, newProjectIntegration, projectEntryOf } from '../../shared/integrations/types'
import { projectVendorAccount, type ProjectSettings } from '../../shared/projects/action-templates'
import { DEFAULT_FIRST_ACCOUNT_LABEL, firstVendorAccount, firstVendorAccountId, type VendorAccount } from '../../shared/vendors/account'
import { VENDOR_IDS } from '../../shared/vendors/vendor'
import {
  type ClaudeAiAccount,
  integrationsAddToClaudeAi,
  integrationsClaudeAi,
  integrationsAdd,
  integrationsSetAccounts,
  integrationsSetOnIn,
  type IntegrationAccountChoice,
  integrationsCleanUp,
  integrationsGhOffer,
  integrationsGhSignIn,
  integrationsList,
  integrationsMachine,
  integrationsRemove,
  integrationsRename,
  integrationsSetAutopilot,
  integrationsSetEnabled,
  integrationsSetSecret,
  integrationsSetTools,
  integrationsSignIn,
  integrationsSignInCancel,
  integrationsSignInFollow,
  integrationsSignInOpenAgain,
  integrationsSignInWay,
  integrationsSignOut,
  integrationsStatus,
  integrationsTools,
  type IntegrationToolInfo,
  type SignInVia,
  type SignInWay,
} from '../../shared/ipc/integrations'
import { app } from 'electron'
import { agentEnv, stderrLine } from '../agent/env'
import type { GhRunner } from '../github/prs'
import { integrationOAuth, signInWayOf, type IntegrationOAuth } from '../integrations/auth/oauth'
import {
  checkSignIn,
  checksToken,
  isCurrentToken,
  offerGhToken,
  signInWithGhToken,
  signOut,
  verifyTokenSignIn,
  type CheckedStatus,
  type SignInCheck,
} from '../integrations/auth/tokens'
import { integrationForLinked } from '../integrations/private-parts'
import { mainServiceEntry } from '../integrations/service-entry'
import { closeIntegrationConnections, endIntegrationConnections, integrationProxy, type IntegrationProxy, type ServiceTool } from '../integrations/proxy'
import { integrationStore, type IntegrationStore } from '../integrations/store'
import { isRemoteCall } from '../link/caller'
import { programStart } from '../program'
import { readProjectIntegrations, readProjectSettings, writeProjectIntegrations } from '../projects/settings'
import { projectStore } from '../projects/store'
import { vendorAccountStore } from '../vendors/accounts-store'
import { endOnExit } from '../workflow/profile'
import { defineHandler, type HandlerModule } from './index'

/** The Projects of this Machine, as the handlers need them; ProjectStore is one. */
export interface IntegrationProjects {
  /** `path` — the Project's repository root, where gh runs for the gh account's token. */
  list(): readonly { readonly id: string; readonly name: string; readonly path?: string }[]
  dataDir(id: string): string
}

/** The Project's gh account and the runner gh goes through, for the gh account's token. */
export interface IntegrationGh {
  /** The Project's GitHub account by its Profile; null when it names none. */
  account(root: string): Promise<string | null>
  run: GhRunner
}

export interface IntegrationsHandlersOptions {
  /** The Machine's store; integrationStore() when absent. */
  store?: () => IntegrationStore
  /** The Projects; the app's ProjectStore when absent. */
  projects?: IntegrationProjects
  /** The check of a token with the service's `initialize`; checkSignIn when absent. */
  check?: SignInCheck
  /** Closes the proxy's connection of an Integration; closeIntegrationConnections when absent. */
  closeConnections?: (id: string) => Promise<void>
  /** The OAuth sign-in and sign-out; the app's integrationOAuth() when absent. */
  oauth?: () => Pick<IntegrationOAuth, 'signIn' | 'signOut' | 'signingIn' | 'follow' | 'openAgain' | 'cancel'>
  /** The proxy the tools are asked through; the app's integrationProxy() when absent. */
  proxy?: () => Pick<IntegrationProxy, 'serviceToolsOf' | 'status' | 'clearStatus' | 'retell'>
  /** The gh account's token; the app's gh and Profile when absent. */
  gh?: () => IntegrationGh
  /** The Vendor accounts of the Machine, for «Accounts» (worfy-mcp-accounts ticket 01); the app's vendorAccountStore() when absent. */
  accounts?: () => readonly VendorAccount[]
  /** How the server at an address signs in (worfy-connector-catalogue ticket 02); signInWayOf when absent. */
  signInWay?: (serverUrl: string) => Promise<SignInWay>
  /** Claude Code and the system browser for «Add to claude.ai» (worfy-mcp-accounts ticket 03); appClaudeAi() when absent. */
  claudeAi?: ClaudeAiDeps
}

/** What «Add to claude.ai» needs of the app (worfy-mcp-accounts ticket 03). */
export interface ClaudeAiDeps {
  /**
   * The Claude Code to run: WORFY_CLAUDE — a stand-in in tests, a `.mjs` started as src/main/program.ts starts one — or
   * the SDK's binary, as the Harness installer runs it (src/main/ipc/harness.ts); undefined when the build has none.
   */
  binary: () => string | undefined | Promise<string | undefined>
  /** The environment of the command before the account's folder goes into it: the agent's. */
  env: () => Promise<Readonly<Record<string, string | undefined>>>
  /** Opens a page in the system browser of this Machine. */
  open: (url: string) => Promise<void>
  /** How long the command may run; CLAUDE_AI_TIMEOUT_MS when absent. A test passes a short one. */
  timeoutMs?: number
  /** How long after SIGTERM at the limit the command gets SIGKILL; CLAUDE_AI_KILL_AFTER_MS when absent. */
  killAfterMs?: number
}

/** The app's: WORFY_CLAUDE or the SDK's binary, the agent environment, shell.openExternal. */
function appClaudeAi(): ClaudeAiDeps {
  return {
    binary: async () => {
      if (process.env.WORFY_CLAUDE) return process.env.WORFY_CLAUDE
      const { bundledClaudeBinary } = await import('../vendors/claude/options')
      return bundledClaudeBinary({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, platform: process.platform, arch: process.arch })
    },
    env: async () => (await agentEnv()).env,
    open: async (url) => {
      const { shell } = await import('electron')
      await shell.openExternal(url)
    },
  }
}

/**
 * How long `claude mcp add --web` may run. shortcut: Claude Code refused `--web` at once (2026-12-12), so how long an
 * accepted one runs — whether it waits for the browser — is not known; a run cut at this limit counts as a refusal and
 * the install link opens. Redo when a Claude Code that takes `--web` is measured.
 */
const CLAUDE_AI_TIMEOUT_MS = 120_000
/** How long a command that did not end on SIGTERM at the limit gets before SIGKILL. */
const CLAUDE_AI_KILL_AFTER_MS = 5_000
/** How long the output may still arrive after the command exited: a child that keeps the pipes open does not hold the answer. */
const CLAUDE_AI_DRAIN_MS = 1_000
/** How much of each output stream of the command is kept: the refusal's line and a claude.ai address are short. */
const CLAUDE_AI_OUTPUT_LIMIT = 64 * 1024

/** How a run of Claude Code ended: its exit code, or why it has none (`failure`), with the output kept. */
interface ClaudeRun {
  code: number | null
  stdout: string
  stderr: string
  failure: string | null
}

/** The limits of a run: `timeoutMs` until SIGTERM, then `killAfterMs` until SIGKILL. */
interface RunLimits {
  timeoutMs: number
  killAfterMs: number
}

/**
 * Runs `binary` with `args` and `env`, stdin closed — no terminal and nobody to answer — in the temporary folder, so no
 * Project's settings are read. Never rejects: a program that does not start, or runs over `timeoutMs`, is a `failure`.
 * At the limit it gets SIGTERM, and SIGKILL `killAfterMs` later if it has not exited. The answer comes once the process
 * exited and its output was read — or at most CLAUDE_AI_DRAIN_MS after the exit, so a child of it that keeps the pipes
 * open does not hold the answer.
 */
function runClaude(binary: string, args: readonly string[], env: Readonly<Record<string, string | undefined>>, limits: RunLimits): Promise<ClaudeRun> {
  const start = programStart(binary, binary)
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let settled = false
    const timers: NodeJS.Timeout[] = []
    const child = spawn(start.file, [...start.args, ...args], { env: { ...env, ...start.env }, cwd: tmpdir(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const settle = (run: ClaudeRun): void => {
      if (settled) return
      settled = true
      for (const timer of timers) clearTimeout(timer)
      child.stdout.destroy()
      child.stderr.destroy()
      resolve(run)
    }
    timers.push(
      setTimeout(() => {
        timedOut = true
        child.kill('SIGTERM')
        timers.push(
          setTimeout(() => {
            if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
          }, limits.killAfterMs),
        )
      }, limits.timeoutMs),
    )
    // The limits above end with worfy, and the binary lies in the copy an Update replaces (worfy-polish ticket 575).
    const release = endOnExit(child, { ofCopy: true })
    child.once('exit', release)
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (stdout.length < CLAUDE_AI_OUTPUT_LIMIT) stdout += chunk
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      if (stderr.length < CLAUDE_AI_OUTPUT_LIMIT) stderr += chunk
    })
    const ended = (code: number | null): ClaudeRun => ({ code, stdout, stderr, failure: timedOut ? `Claude Code did not answer in ${limits.timeoutMs / 1000} s` : null })
    // A program that did not start gets `error` and no `exit`.
    child.on('error', (error: NodeJS.ErrnoException) => {
      release()
      settle({ code: null, stdout, stderr, failure: `Claude Code did not start (${error.code ?? error.name})` })
    })
    child.on('exit', (code) => {
      timers.push(setTimeout(() => settle(ended(code)), CLAUDE_AI_DRAIN_MS))
    })
    // `close` comes after `exit`, once the output is read to its end.
    child.on('close', (code) => settle(ended(code)))
  })
}

/** Why a run refused: its failure, or its exit code with the first line Claude Code wrote — stderr first. */
function refusalOf(run: ClaudeRun): string | null {
  if (run.failure !== null) return run.failure
  if (run.code === 0) return null
  const line = stderrLine(run.stderr) ?? stderrLine(run.stdout)
  const exit = `Claude Code exited with ${run.code === null ? 'a signal' : String(run.code)}`
  return line === null ? exit : `${exit}: ${line.slice(0, 300)}`
}

/** The first claude.ai address the output names, without the punctuation that ends a sentence; null when there is none. */
function claudeAiPageOf(output: string): string | null {
  const found = /https:\/\/claude\.ai\/[^\s"'<>`]*/u.exec(output)?.[0]?.replace(/[.,;:!?)\]]+$/u, '')
  return found === undefined || found === 'https://claude.ai/' ? null : found
}

/** The Claude account as «Add to claude.ai» names it: its label (`Default` for a first one with none) and its confirmed sign-in. */
function claudeAiAccount(account: VendorAccount): ClaudeAiAccount {
  return { label: account.label ?? DEFAULT_FIRST_ACCOUNT_LABEL, email: account.signIn?.email ?? null, organization: account.signIn?.organization ?? null }
}

/** The app's gh: as the Codex Session reads it (src/main/vendors/codex/session.ts, appGhToken), WORFY_GH in tests. */
async function appGh(): Promise<IntegrationGh> {
  const [{ agentEnv }, { ghRunner }, { accountForGh, readGithubAccount }, { harnessScriptEnv }, { claudeHome }] = await Promise.all([
    import('../agent/env'),
    import('../github/prs'),
    import('../workflow/profile'),
    import('../harness/script-env'),
    import('../storage/paths'),
  ])
  const stub = process.env.WORFY_GH
  const run = ghRunner({ command: stub || undefined, env: stub ? () => Promise.resolve(process.env) : async () => (await agentEnv()).env })
  const account = async (root: string): Promise<string | null> => accountForGh(await readGithubAccount({ root, claudeHome: claudeHome(), env: await harnessScriptEnv(), log: () => undefined }))
  return { account, run }
}

/** What the screen counts of a tool: its name, its read-only mark and the length of the JSON toolsCost measures. */
export function toolInfo(tool: ServiceTool): IntegrationToolInfo {
  const hint = tool.annotations?.readOnlyHint
  return {
    name: tool.name,
    readOnly: typeof hint === 'boolean' ? hint : null,
    size: JSON.stringify({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema }).length,
  }
}

/** The secrets an Integration needs before it can be used: its token, and every secret variable of a stdio server. */
function neededSecrets(integration: Integration): IntegrationSecretPart[] {
  const token: IntegrationSecretPart[] = integration.auth === 'none' ? [] : ['access']
  const env = integration.transport.kind === 'stdio' ? integration.transport.secretEnv.map((name): IntegrationSecretPart => `env:${name}`) : []
  return [...token, ...env]
}

/** `errors` — the text of the last check of each Integration whose check failed with something other than 401. */
function statusOf(store: IntegrationStore, integration: Integration, errors: ReadonlyMap<string, string>): IntegrationStatus {
  if (!neededSecrets(integration).every((part) => store.hasSecret(integration.id, part))) return { state: 'needs-sign-in' }
  const error = errors.get(integration.id)
  if (error !== undefined) return { state: 'error', message: error }
  if (checksToken(integration) && integration.signIn === null) return { state: 'needs-sign-in' }
  return { state: 'signed-in' }
}

/** The mark of an Integration at «Sign-in needed» with something for Sign out to erase (keptField of the channels). */
function keptOf(store: IntegrationStore, id: string, status: IntegrationStatus): { kept?: true } {
  return status.state === 'needs-sign-in' && store.keepsSignIn(id) ? { kept: true } : {}
}

export function integrationsHandlers(options: IntegrationsHandlersOptions = {}): HandlerModule {
  const store = options.store ?? integrationStore
  const check = options.check ?? ((integration, headers) => checkSignIn(integration, headers))
  // shortcut: in memory, so an error status is gone after a restart: an Integration whose new token was not checked
  // (no answer, 429, 5xx) or was refused shows needs-sign-in, one whose same token could not be re-checked shows
  // signed-in; keep the error in integrations.json if the proxy (ticket 06) needs it across restarts. Test tells the two
  // of needs-sign-in apart: it asks the service about the kept token (integrations.tools).
  const errors = new Map<string, string>()
  const closeConnections = options.closeConnections ?? closeIntegrationConnections
  const closeQuietly = (id: string): void => {
    void closeConnections(id).catch((error: unknown) => console.warn('[integrations] closing a connection failed', error instanceof Error ? error.name : 'an error'))
  }
  // Looked up on each call: the module's default export is made when main loads it.
  const projectsOf = (): IntegrationProjects => options.projects ?? projectStore()
  const proxyOf = options.proxy ?? integrationProxy
  const ghOf = (): Promise<IntegrationGh> => (options.gh === undefined ? appGh() : Promise.resolve(options.gh()))
  const oauthOf = options.oauth ?? integrationOAuth
  /** The mark of an Integration whose sign-in goes on (signingInField of the channels). */
  const signingInOf = (id: string): { signingIn?: SignInVia } => {
    const via = oauthOf().signingIn(id)
    return via === null ? {} : { signingIn: via }
  }
  const accountsOf = options.accounts ?? ((): readonly VendorAccount[] => vendorAccountStore().list())
  const signInWay = options.signInWay ?? ((serverUrl: string) => signInWayOf(serverUrl))

  /**
   * Signs Integration `integration` out: OAuth's sign-out for one that signs in with OAuth over http (revocation, every
   * `<id>:*` key, the partition), ticket 04's for every other; the proxy forgets its status.
   */
  const signOutOf = async (machine: IntegrationStore, integration: Integration): Promise<void> => {
    if (integration.auth === 'oauth' && integration.transport.kind === 'http') await oauthOf().signOut(integration.id)
    else signOut(machine, integration.id)
    errors.delete(integration.id)
    proxyOf().clearStatus(integration.id)
  }

  /** The Project of this Machine with `projectId`; an unknown id throws. */
  const projectOf = (projectId: string): { readonly id: string; readonly name: string; readonly path?: string } => {
    const project = projectsOf()
      .list()
      .find((each) => each.id === projectId)
    if (project === undefined) throw new Error(`No Project with id ${projectId}`)
    return project
  }

  /**
   * The status a token sign-in answered, recorded while `token` — the one checked — is still the Integration's: its error
   * kept, and what the proxy knew forgotten, since that was heard before this check. A refusal leaves the proxy's as it is.
   */
  const recordChecked = (machine: IntegrationStore, id: string, token: string | undefined, status: CheckedStatus): CheckedStatus => {
    if (status.state === 'needs-sign-in' || !isCurrentToken(machine, id, token)) return status
    if (status.state === 'error') errors.set(id, status.message)
    proxyOf().clearStatus(id)
    return status
  }

  /**
   * The service answered `status` when asked for the tools of Integration `integration` with `token`. While that is still
   * its token: signed in, the error of the last check is over, and a token no check let in yet gets its sign-in, as a
   * check of it would record it; else, for such a token, this answer is its last check, so every screen shows the same.
   * A sign-in that could not be written changes nothing of the answer: the next list tries again.
   */
  const recordAnswer = async (machine: IntegrationStore, integration: Integration, token: string | undefined, status: CheckedStatus): Promise<void> => {
    if (!checksToken(integration) || !isCurrentToken(machine, integration.id, token)) return
    // Read anew: a check that ran meanwhile may have recorded the sign-in, with its account.
    const unchecked = machine.get(integration.id)?.signIn === null
    if (status.state === 'signed-in' || unchecked) errors.delete(integration.id)
    if (!unchecked) return
    if (status.state === 'error') errors.set(integration.id, status.message)
    if (status.state !== 'signed-in') return
    try {
      await verifyTokenSignIn(machine, integration.id, { check: async () => ({ status: { state: 'signed-in' }, transient: false }) })
    } catch (error) {
      console.warn(`[integrations] ${integration.id}: the sign-in could not be recorded: ${error instanceof Error ? error.name : 'an error'}`)
    }
  }

  /**
   * Where Integration `integration` stands without asking its service: a sign-in it lacks first — a secret not kept, or a
   * token no check let in and none failed on — then what the proxy last heard from the service, then the last check
   * (worfy-polish ticket 331).
   */
  const lastKnown = (machine: IntegrationStore, integration: Integration): IntegrationStatus => {
    const own = statusOf(machine, integration, errors)
    return own.state === 'needs-sign-in' ? own : (proxyOf().status(integration.id)?.status ?? own)
  }

  /** The data folder of a Project of this Machine; an unknown id throws. */
  const dataDirOf = (projectId: string): string => {
    const projects = projectsOf()
    if (!projects.list().some((project) => project.id === projectId)) throw new Error(`No Project with id ${projectId}`)
    return projects.dataDir(projectId)
  }

  /** The record of an Integration for the one who asked: every channel open to a Linked machine answers it through here. */
  const shownTo = (event: { readonly sender?: unknown }, integration: Integration): Integration => (isRemoteCall(event) ? integrationForLinked(integration) : integration)

  /** An Integration of the Machine; an unknown id throws. */
  const integrationOf = (id: string): Integration => {
    const integration = store().get(id)
    if (integration === undefined) throw new Error(`no Integration ${id} on this Machine`)
    return integration
  }

  /** Changes the Project's entry for Integration `id`, made with the defaults when the Project has none yet. */
  const changeEntry = (projectId: string, id: string, change: (entry: ProjectIntegration) => ProjectIntegration): { project: ProjectIntegration } => {
    integrationOf(id)
    const dataDir = dataDirOf(projectId)
    const entries = readProjectIntegrations(dataDir)
    const current = entries.find((entry) => entry.id === id)
    const next = change(current ?? newProjectIntegration(id))
    writeProjectIntegrations(dataDir, current === undefined ? [...entries, next] : entries.map((entry) => (entry.id === id ? next : entry)))
    return { project: next }
  }

  /** The Machine's Vendor accounts as «Accounts» offers them: id, Vendor and label. */
  const accountChoices = (): IntegrationAccountChoice[] => accountsOf().map((account) => ({ id: account.id, vendor: account.vendor, label: account.label ?? DEFAULT_FIRST_ACCOUNT_LABEL }))

  /** A Project named by «On in» or «Accounts» must be this Machine's; none named — Settings → Integrations. */
  const checkProject = (projectId: string | undefined): void => {
    if (projectId !== undefined) dataDirOf(projectId)
  }

  const claudeAiOf = options.claudeAi ?? appClaudeAi()

  /**
   * The Claude account a Project's Sessions run under, with whether it runs on Codex (its `defaultVendor`). An account
   * the Machine no longer has is refused: a connector must not land in another account than the Project's.
   */
  const projectClaude = (projectId: string): { codex: boolean; account: VendorAccount } => {
    const settings: ProjectSettings = readProjectSettings(dataDirOf(projectId))
    const id = projectVendorAccount(settings, 'claude')
    const account = accountsOf().find((each) => each.vendor === 'claude' && each.id === id) ?? (id === firstVendorAccountId('claude') ? firstVendorAccount('claude') : undefined)
    if (account === undefined) throw new Error("the Project's Claude account is not on this Machine: choose another in Project settings")
    return { codex: settings.defaultVendor === 'codex', account }
  }

  return [
    defineHandler(integrationsList, ({ projectId }, { event }) => {
      const settings = readProjectSettings(dataDirOf(projectId))
      const entries = settings.integrations ?? []
      const choices = accountChoices()
      const labelOf = (id: string): string => choices.find((choice) => choice.id === id)?.label ?? id
      const items = store()
        .list()
        .map((integration) => ({
          integration: shownTo(event, integration),
          project: projectEntryOf(integration, entries),
          blocked: VENDOR_IDS.flatMap((vendor) => {
            const account = projectVendorAccount(settings, vendor)
            return integrationAllowed(integration, vendor, account) ? [] : [{ vendor, account: labelOf(account) }]
          }),
        }))
      return { items, accounts: choices }
    }),
    defineHandler(integrationsStatus, ({ projectId }) => {
      const machine = store()
      const used = readProjectIntegrations(dataDirOf(projectId))
      const statuses = machine
        .list()
        .filter((integration) => projectEntryOf(integration, used) !== null)
        .map((integration) => {
          const status = statusOf(machine, integration, errors)
          return { id: integration.id, status, ...keptOf(machine, integration.id, status), ...signingInOf(integration.id) }
        })
      return { statuses }
    }),
    defineHandler(integrationsSetOnIn, ({ projectId, id, onIn }, { event }) => {
      checkProject(projectId)
      integrationOf(id)
      const integration = store().setOnIn(id, onIn)
      // The Health check rows are the Projects' that have it on (integrations/health.ts).
      proxyOf().retell(id)
      return { integration: shownTo(event, integration) }
    }),
    defineHandler(integrationsSetAccounts, ({ projectId, id, vendor, accounts }, { event }) => {
      checkProject(projectId)
      integrationOf(id)
      if (accounts !== 'all') {
        const known = new Set(accountsOf().filter((account) => account.vendor === vendor).map((account) => account.id))
        const unknown = accounts.filter((account) => !known.has(account))
        if (unknown.length > 0) throw new Error(`no ${vendor} account ${unknown.join(', ')} on this Machine`)
      }
      return { integration: shownTo(event, store().setAccounts(id, vendor, accounts)) }
    }),
    defineHandler(integrationsSetEnabled, ({ projectId, id, enabled }) => {
      const changed = changeEntry(projectId, id, (entry) => ({ ...entry, enabled }))
      // The Health check rows are the Projects' that have it on (integrations/health.ts): they follow at once.
      proxyOf().retell(id)
      return changed
    }),
    defineHandler(integrationsSetTools, ({ projectId, id, tools }) => changeEntry(projectId, id, (entry) => ({ ...entry, tools }))),
    defineHandler(integrationsSetAutopilot, ({ projectId, id, autopilot }) => changeEntry(projectId, id, (entry) => ({ ...entry, autopilot }))),
    defineHandler(integrationsRename, ({ projectId, id, label }, { event }) => {
      dataDirOf(projectId)
      return { integration: shownTo(event, store().rename(id, label)) }
    }),
    defineHandler(integrationsAdd, ({ projectId, service, label, auth, transport, headerName }) => {
      const dataDir = dataDirOf(projectId)
      const integration = store().add({ service, label, auth, ...(transport === undefined ? {} : { transport }), ...(headerName === undefined ? {} : { headerName }) })
      const project = newProjectIntegration(integration.id)
      writeProjectIntegrations(dataDir, [...readProjectIntegrations(dataDir).filter((entry) => entry.id !== integration.id), project])
      return { integration, project }
    }),
    defineHandler(integrationsSignInWay, async ({ service }) => {
      const entry = mainServiceEntry(service)
      if (entry === undefined) throw new Error(`the catalogue has no service "${service}"`)
      if (entry.authFrom !== 'server' || entry.server.kind !== 'http') throw new Error(`${entry.name}: the catalogue lists its ways to sign in`)
      return signInWay(entry.server.url)
    }),
    defineHandler(integrationsClaudeAi, ({ projectId }) => {
      const { codex, account } = projectClaude(projectId)
      return { offered: !codex, account: claudeAiAccount(account) }
    }),
    defineHandler(integrationsAddToClaudeAi, async ({ projectId, service }) => {
      const entry = claudeAiOnlyEntry(service)
      if (entry === undefined) throw new Error(`"${service}" is not a row «claude.ai only»`)
      const { codex, account } = projectClaude(projectId)
      if (codex) throw new Error('the Project runs on Codex: a claude.ai connector does not reach Codex Sessions')
      const binary = await claudeAiOf.binary()
      let refusal: string | null = 'no Claude Code binary in this build'
      let page: string | null = null
      if (binary !== undefined) {
        const env = await claudeAiOf.env()
        // The first account is the folder Claude Code uses now, with no variable of its own (src/shared/vendors/account.ts).
        const folderEnv = account.folder === null ? env : { ...env, CLAUDE_CONFIG_DIR: account.folder }
        const run = await runClaude(binary, ['mcp', 'add', '--web', entry.name, entry.url], folderEnv, {
          timeoutMs: claudeAiOf.timeoutMs ?? CLAUDE_AI_TIMEOUT_MS,
          killAfterMs: claudeAiOf.killAfterMs ?? CLAUDE_AI_KILL_AFTER_MS,
        })
        refusal = refusalOf(run)
        page = claudeAiPageOf(`${run.stdout}\n${run.stderr}`)
      }
      // Accepted: the page Claude Code names, else the account's connectors, where Connect is clicked. Refused: the
      // install link, which only fills claude.ai's form in, in whichever account the browser is signed in to.
      const url = refusal === null ? (page ?? CLAUDE_AI_CONNECTORS_URL) : claudeAiInstallLink(entry)
      await claudeAiOf.open(url)
      return { way: refusal === null ? ('web' as const) : ('link' as const), url, refusal, account: claudeAiAccount(account) }
    }),
    defineHandler(integrationsSetSecret, async ({ id, part, value }) => {
      const machine = store()
      const changed = machine.secret(id, part as IntegrationSecretPart) !== value
      machine.setSecret(id, part as IntegrationSecretPart, value)
      const integration = integrationOf(id)
      if (part !== 'access' || !checksToken(integration)) return { status: statusOf(machine, integration, errors) }
      errors.delete(id)
      const status = await verifyTokenSignIn(machine, id, { check, changed })
      // A token replaced or signed out while the service answered: its error is not the Integration's any more.
      return { status: recordChecked(machine, id, value, status) }
    }),
    defineHandler(integrationsTools, async ({ projectId, id }, { event }) => {
      dataDirOf(projectId)
      const machine = store()
      const integration = integrationOf(id)
      const known = statusOf(machine, integration, errors)
      const token = machine.secret(id, 'access')
      // Without its secret the service would only refuse: nothing is started for it. A kept token is for the service to judge.
      if (known.state === 'needs-sign-in' && !(checksToken(integration) && token !== undefined)) return { status: known, ...keptOf(machine, id, known), tools: null, hidden: [] }
      const record = async (status: CheckedStatus): Promise<void> => (isRemoteCall(event) ? undefined : recordAnswer(machine, integration, token, status))
      const proxy = proxyOf()
      try {
        const tools = await proxy.serviceToolsOf(id)
        const after = proxy.status(id)
        if (after !== null) await record(after.status)
        const status = after?.status ?? { state: 'signed-in' as const }
        // A list kept from before a refused sign-in is not this answer's: the row shows the sign-in, not old tools.
        return { status, ...keptOf(machine, id, status), tools: status.state === 'signed-in' ? tools.map(toolInfo) : null, hidden: after?.hidden ?? [] }
      } catch (error) {
        const after = proxy.status(id)
        const status = after !== null && after.status.state !== 'signed-in' ? after.status : { state: 'error' as const, message: error instanceof Error ? error.message : 'the service did not list its tools' }
        await record(status)
        return { status, ...keptOf(machine, id, status), tools: null, hidden: after?.hidden ?? [] }
      }
    }),
    defineHandler(integrationsSignOut, async ({ id }) => {
      const machine = store()
      await signOutOf(machine, integrationOf(id))
      closeQuietly(id)
      return { status: statusOf(machine, integrationOf(id), errors) }
    }),
    defineHandler(integrationsMachine, () => {
      const machine = store()
      const integrations = machine.list()
      // A list not known whole (its file damaged and set aside, or missing) would make every entry an orphan: the
      // Integrations of the new list still show, only the orphans wait.
      const whole = machine.wholeList()
      const projects = projectsOf()
      const entries = projects.list().map((project) => ({ project, used: readProjectIntegrations(projects.dataDir(project.id)) }))
      const items = integrations.map((integration) => {
        const status = lastKnown(machine, integration)
        return {
          integration,
          status,
          ...keptOf(machine, integration.id, status),
          ...signingInOf(integration.id),
          // An Integration «On in: all» is in every Project, on unless the Project turned it off (projectEntryOf).
          projects: entries.flatMap(({ project, used }) => {
            const entry = projectEntryOf(integration, used)
            return entry === null ? [] : [{ id: project.id, name: project.name, enabled: entry.enabled }]
          }),
        }
      })
      const dangling = (whole === null ? [] : entries).flatMap(({ project, used }) => {
        const count = used.filter((entry) => !integrations.some((integration) => integration.id === entry.id)).length
        return count === 0 ? [] : [{ projectId: project.id, name: project.name, count }]
      })
      return { items, dangling, setAside: machine.setAsideFile(), accounts: accountChoices() }
    }),
    defineHandler(integrationsCleanUp, () => {
      const whole = store().wholeList()
      // Cleaning up against a list that could not be read would erase every Project's settings for good.
      if (whole === null) return { removed: 0 }
      const known = new Set(whole.map((integration) => integration.id))
      const projects = projectsOf()
      let removed = 0
      for (const project of projects.list()) {
        const dataDir = projects.dataDir(project.id)
        const entries = readProjectIntegrations(dataDir)
        const kept = entries.filter((entry) => known.has(entry.id))
        if (kept.length === entries.length) continue
        writeProjectIntegrations(dataDir, kept)
        removed += entries.length - kept.length
      }
      return { removed }
    }),
    defineHandler(integrationsGhOffer, async ({ projectId }) => {
      const { path } = projectOf(projectId)
      if (path === undefined) return { offer: null }
      const gh = await ghOf()
      return { offer: await offerGhToken({ account: await gh.account(path), run: gh.run, root: path }) }
    }),
    defineHandler(integrationsGhSignIn, async ({ projectId, id }) => {
      const { path } = projectOf(projectId)
      if (path === undefined) throw new Error('the Project has no folder for gh to run in')
      integrationOf(id)
      const gh = await ghOf()
      const machine = store()
      errors.delete(id)
      const status = await signInWithGhToken({ account: await gh.account(path), run: gh.run, root: path, store: machine, id, check })
      // The token checked is the copy signInWithGhToken kept; read back only for the error's keeping. A sign-in that came
      // in between makes verifyTokenSignIn record nothing, and its own answer replaces this error.
      return { status: recordChecked(machine, id, machine.secret(id, 'access'), status) }
    }),
    defineHandler(integrationsSignIn, async ({ projectId, id, via }) => {
      dataDirOf(projectId)
      integrationOf(id)
      // An Integration that does not sign in with OAuth is refused there.
      const signIn = await oauthOf().signIn(id, { via: via ?? 'window' })
      errors.delete(id)
      // A refusal the proxy remembered is the old sign-in's: the chip's row and the Health check row follow now.
      proxyOf().clearStatus(id)
      return { signIn }
    }),
    defineHandler(integrationsSignInFollow, async ({ projectId, id }) => {
      dataDirOf(projectId)
      integrationOf(id)
      return { signIn: await oauthOf().follow(id) }
    }),
    defineHandler(integrationsSignInOpenAgain, async ({ projectId, id }) => {
      dataDirOf(projectId)
      integrationOf(id)
      return { opened: await oauthOf().openAgain(id) }
    }),
    defineHandler(integrationsSignInCancel, async ({ projectId, id }) => {
      dataDirOf(projectId)
      integrationOf(id)
      return { cancelled: await oauthOf().cancel(id) }
    }),
    defineHandler(integrationsRemove, async ({ projectId, id, confirmed }) => {
      if (projectId !== undefined) dataDirOf(projectId)
      const integration = integrationOf(id)
      const projects = projectsOf()
      const others = projects.list().filter((project) => project.id !== projectId)
      const using = others.filter((project) => projectEntryOf(integration, readProjectIntegrations(projects.dataDir(project.id)))?.enabled === true)
      if (using.length > 0 && confirmed !== true) return { status: 'confirm' as const, projects: using.map((project) => project.name) }
      // Signed out first, while the store still has it: a refused revocation or partition does not keep it on the Machine.
      try {
        await signOutOf(store(), integrationOf(id))
      } catch (error) {
        console.warn(`[integrations] ${id}: the sign-out before the removal failed: ${error instanceof Error ? error.name : 'an error'}`)
      }
      store().remove(id)
      errors.delete(id)
      // Also after a sign-out that failed half-way: no row is left of an Integration that is gone.
      proxyOf().clearStatus(id)
      closeQuietly(id)
      for (const project of projects.list()) {
        const dataDir = projects.dataDir(project.id)
        const entries = readProjectIntegrations(dataDir)
        if (entries.some((entry) => entry.id === id)) writeProjectIntegrations(dataDir, entries.filter((entry) => entry.id !== id))
      }
      return { status: 'removed' as const }
    }),
  ]
}

/** The part of Electron's `app` endIntegrationsOnQuit uses. */
export interface QuitApp {
  on(event: 'will-quit', listener: (event: { preventDefault(): void }) => void): unknown
  quit(): void
}

/**
 * Holds the quit until `end` has ended the stdio servers of the Integrations; its wait is bounded (end-servers.ts). As
 * the link does (stopLinkOnQuit, src/main/link/service.ts), every `will-quit` is held while it goes on, since another
 * part that waits there, the shells, may quit again before it is done.
 */
export function endIntegrationsOnQuit(app: QuitApp, end: () => Promise<void> | undefined = endIntegrationConnections): void {
  let ending: Promise<void> | undefined
  let done = false
  app.on('will-quit', (event) => {
    if (done) return
    ending ??= end()
      ?.catch((error: unknown) => console.warn('[integrations] ending the stdio servers failed', error instanceof Error ? error.name : 'an error'))
      .then(() => {
        done = true
      })
    if (ending === undefined) return
    event.preventDefault()
    // On a later turn of the event loop: Electron ignores app.quit() until its `will-quit` dispatch has returned.
    void ending.then(() => setTimeout(() => app.quit(), 0))
  })
}

endIntegrationsOnQuit(app)

export default integrationsHandlers()
