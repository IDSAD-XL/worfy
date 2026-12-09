// Handlers of the `planPreset` domain (src/shared/ipc/plan-preset.ts, worfy-throughput ticket 42): the
// plan Claude Code is signed in with, and the preset of that plan written to a Project's Profile.
//
// The plan is the `subscriptionType` of the latest `account` event of any Session of the app
// (src/main/agent/session.ts); with none yet, the account part of the Claude driver is asked
// (src/main/vendors/claude/account.ts: a Claude Code process, as the first-run sign-in check asks it),
// and a plan it names is kept for the app's life. Only the Plan section of Settings reads it, and
// only while it is the section shown. An ask still in flight when the app quits is stopped: its
// Claude Code process is closed then, not at the ask's timeout.
//
// The Profile is read and written only through the Harness's `bin/profile-set --field workflow.agents
// --field agents` (ADR-0073): worfy never writes it itself (ADR-0002, ADR-0005). `planPreset.read`
// only reads; `planPreset.apply` — the click of Apply — writes the preset from the table in
// src/shared/agent/plan-preset.ts, then turns on the Autopilot budget of this Machine.
//
// The plan is that of the Claude Code account the Project uses (worfy-accounts ticket 07; owner's decision 9, story 24):
// a Pro account and a Max account each get their own preset, and the read names the account's label — never its
// e-mail — while Claude Code has two accounts or more. The budget switch stays one on the Machine: its reserve is a share
// of a window, and the window a run weighs it against is that of its Project's account (src/main/agent/project-limits.ts).
import { resolve } from 'node:path'
import { app } from 'electron'
import type { AgentEvent } from '../../shared/agent/events'
import { PLAN_PRESETS, planOf, presetFor } from '../../shared/agent/plan-preset'
import { planPresetApply, planPresetRead, type PlanPresetApplyResult, type PlanPresetProfile, type PlanPresetRead } from '../../shared/ipc/plan-preset'
import type { AppSettingsPatch } from '../../shared/settings/app-settings'
import { DEFAULT_FIRST_ACCOUNT_LABEL, type VendorAccount } from '../../shared/vendors/account'
import { sharedRegistry } from '../agent/app-registry'
import { appClaudeAccountOfCwd } from '../agent/project-limits'
import type { AccountInfoLike } from '../agent/session'
import type { EventSink } from '../agent/session/types'
import { realInsideProjects } from '../link/caller'
import { projectStore } from '../projects/store'
import { appSettingsStore } from '../settings/store'
import { claudeHome } from '../storage/paths'
import { harnessScriptEnv } from '../harness/script-env'
import { vendorAccountStore } from '../vendors/accounts-store'
import { vendorDriver } from '../vendors/registry'
import { HarnessScriptStartError, scriptFailureDetail, type ProfileRun } from '../workflow/profile'
import { defineHandler, type HandlerModule } from './index'
import { PROFILE_SET_BUSY, PROFILE_SET_CONFLICT, profileSetRunner, type ProfileSetRunner } from './pipeline'

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** The plan of this Machine's sign-in: what the latest Session reported, else an answer of Claude Code. */
export class PlanSource {
  /** The plan last named; null while none is (no Session reported one, or one reported no sign-in). */
  private known: string | null = null
  private asking: Promise<string | null> | null = null
  /** Stops the ask in flight; aborted for good by stop(). */
  private readonly stopping = new AbortController()

  /** `ask` must close its Claude Code process when `signal` aborts (askAccount does). */
  constructor(private readonly ask: (signal: AbortSignal) => Promise<Pick<AccountInfoLike, 'subscriptionType'>>) {}

  /** Every Session event of the app comes here; an `account` event sets the plan, or forgets it when it names none. */
  readonly note: EventSink = (_sessionId, event: AgentEvent) => {
    if (event.type === 'account') this.known = event.subscriptionType
  }

  /**
   * The plan; asks Claude Code when none is known. Two reads at a time share one ask. An answer
   * without a plan and a failed ask are not kept: the next read asks again.
   */
  async get(): Promise<{ subscriptionType: string | null; error: string | null }> {
    if (this.known !== null) return { subscriptionType: this.known, error: null }
    if (this.stopping.signal.aborted) return { subscriptionType: null, error: 'worfy is quitting' }
    this.asking ??= this.ask(this.stopping.signal)
      .then((info) => {
        // A Session that reported while the process was asked is newer: it stays.
        this.known ??= info.subscriptionType ?? null
        return this.known
      })
      .finally(() => {
        this.asking = null
      })
    try {
      return { subscriptionType: await this.asking, error: null }
    } catch (error) {
      return { subscriptionType: null, error: messageOf(error) }
    }
  }

  /** The app quits: the ask in flight, if any, closes its Claude Code process now, and no new one starts. */
  stop(): void {
    this.stopping.abort()
  }
}

const FIELDS = ['--field', 'workflow.agents', '--field', 'agents']

/** A run of `bin/profile-set --field`, or null when this Harness has none or an older one without `--field`. */
async function runOrTooOld(run: ProfileSetRunner, args: readonly string[], stdin?: string): Promise<ProfileRun | null> {
  try {
    const done = await run(args, stdin)
    // A profile-set older than --field refuses it as a usage error (exit 2, "unknown argument: --field").
    return done.code === 2 && /unknown argument: --field/u.test(done.stderr) ? null : done
  } catch (error) {
    if (error instanceof HarnessScriptStartError && error.code === 'ENOENT') return null
    throw error
  }
}

/** Why a run failed, in a line: its exit code and what its stderr says. */
function failure(run: ProfileRun, what: string): Error {
  const how = run.code === null ? `stopped${run.signal ? ` by ${run.signal}` : ''}` : `exit ${run.code}`
  const detail = scriptFailureDetail(run.stderr)
  return new Error(`bin/profile-set ${what} failed (${how})${detail ? `: ${detail}` : ''}`)
}

/** What `bin/profile-set --field … --read` printed, or a reason it is not that. */
function readOf(stdout: string): PlanPresetProfile {
  try {
    const json = JSON.parse(stdout) as { fields?: Record<string, unknown>; fingerprint?: unknown }
    if (json.fields !== undefined && typeof json.fingerprint === 'string' && /^sha256:[0-9a-f]{64}$/u.test(json.fingerprint)) {
      return { available: true, fields: { 'workflow.agents': json.fields['workflow.agents'] ?? null, agents: json.fields.agents ?? null }, fingerprint: json.fingerprint }
    }
  } catch {
    // Falls through to the reason below.
  }
  throw new Error(`bin/profile-set --read printed an unexpected answer: ${JSON.stringify(stdout.slice(0, 200))}`)
}

/** The plan of the Claude Code account a Project uses, and that account's label while there are two or more (worfy-accounts ticket 07). */
export interface AccountPlan {
  plan: Pick<PlanSource, 'get'>
  /** The label of the account, never its e-mail; null while Claude Code has one account on the Machine. */
  label: string | null
}

export interface PlanPresetHandlersOptions {
  /** The plan of the first Claude Code account: the one a root of no Project of this Machine is read with. */
  plan: Pick<PlanSource, 'get'>
  /** The plan of the account of the Project at `root` (a root of a Project of this Machine); `plan` unlabelled by default. */
  accountPlan?: (root: string) => AccountPlan
  projects?: () => readonly { readonly path: string }[]
  /** `bin/profile-set`; the app's (profileSetRunner) when absent. */
  profileSet?: ProfileSetRunner
  /** Changes this Machine's app settings; the app's store when absent. */
  setAppSettings?: (patch: AppSettingsPatch) => void
}

export function planPresetHandlers(options: PlanPresetHandlersOptions): HandlerModule {
  const projects = options.projects ?? (() => projectStore().list())
  const profileSet = options.profileSet ?? profileSetRunner(claudeHome(), harnessScriptEnv)
  const setAppSettings = options.setAppSettings ?? ((patch) => void appSettingsStore().set(patch))
  /** The root as a Project of this Machine, or null: a window that shows a Linked machine sends that Machine's roots here. */
  const projectOf = (root: string): string | null => realInsideProjects(resolve(root), projects())
  /** The plan of the account the Project at `checked` uses (worfy-accounts ticket 07); the first account's for no Project. */
  const accountPlan = (checked: string | null): AccountPlan => (checked === null || options.accountPlan === undefined ? { plan: options.plan, label: null } : options.accountPlan(checked))
  return [
    defineHandler(planPresetRead, async ({ root }): Promise<PlanPresetRead> => {
      const checked = projectOf(root)
      const { plan: source, label } = accountPlan(checked)
      const account = label === null ? {} : { account: label }
      const plan = await source.get()
      if (presetFor(plan.subscriptionType) === null) return { subscriptionType: plan.subscriptionType, planError: plan.error, profile: null, ...account }
      if (checked === null) return { subscriptionType: plan.subscriptionType, planError: null, profile: { available: false, reason: 'not a Project of this Machine' } }
      const run = await runOrTooOld(profileSet, ['-C', checked, ...FIELDS, '--read'])
      if (run === null) return { subscriptionType: plan.subscriptionType, planError: null, profile: { available: false, reason: 'this Harness has no bin/profile-set --field' }, ...account }
      if (run.code !== 0) throw failure(run, '--read')
      return { subscriptionType: plan.subscriptionType, planError: null, profile: readOf(run.stdout), ...account }
    }),
    defineHandler(planPresetApply, async ({ root, plan, expected }): Promise<PlanPresetApplyResult> => {
      const preset = PLAN_PRESETS[plan]
      if (preset === undefined) throw new Error(`planPreset.apply: the plan ${plan} has no preset`)
      const checked = projectOf(root)
      if (checked === null) throw new Error(`planPreset.apply: ${root} is not a Project of this Machine; a Profile is written on the Machine of its Project`)
      // The plan is main's, not the window's, and that of the Project's account: a window that read before the sign-in
      // changed gets no preset of the old plan.
      const now = await accountPlan(checked).plan.get()
      if (planOf(now.subscriptionType) !== plan) {
        throw new Error(`planPreset.apply: Claude Code is signed in with ${now.subscriptionType ?? 'no known plan'} now, not ${preset.label}; read the plan again`)
      }
      const run = await runOrTooOld(profileSet, ['-C', checked, ...FIELDS, '--expect', expected, '--set', '-'], JSON.stringify(preset.profile))
      if (run === null) return { status: 'too-old' }
      if (run.code === PROFILE_SET_CONFLICT) return { status: 'conflict' }
      if (run.code === PROFILE_SET_BUSY) return { status: 'busy' }
      if (run.code === 1) return { status: 'invalid', reason: scriptFailureDetail(run.stderr).replace(/^profile-set: /u, '') || 'bin/profile-set refused the preset' }
      if (run.code !== 0) throw failure(run, '--set')
      let warning: string | null = null
      try {
        warning = (JSON.parse(run.stdout) as { warning?: string | null }).warning ?? null
      } catch {
        // The write is done (exit 0); an answer that does not read leaves only the warning out.
      }
      // The budget only after the Profile is written: a refused preset changes nothing.
      setAppSettings({ autopilotBudget: preset.autopilotBudget })
      return { status: 'saved', warning }
    }),
  ]
}

/** The plan Settings → Plan shows when no Session has told it: the plan of the Claude driver's account.check(). */
export async function askDriverPlan(signal: AbortSignal): Promise<Pick<AccountInfoLike, 'subscriptionType'>> {
  const [connection] = await vendorDriver('claude').account.check(signal)
  return { subscriptionType: connection?.plan ?? undefined }
}

/** The plan of the Claude Code account kept in `folder`: accountInfo() of a Claude Code process with that CLAUDE_CONFIG_DIR. */
export async function askFolderPlan(folder: string, signal: AbortSignal): Promise<Pick<AccountInfoLike, 'subscriptionType'>> {
  const { askSignedInAccount } = await import('./first-run')
  return { subscriptionType: (await askSignedInAccount(signal, folder)).subscriptionType }
}

/**
 * The plan of each Claude Code account (worfy-accounts ticket 07; spec, owner's decision 9, story 24): a PlanSource per
 * account, made on first use. The first account's asks the Claude driver (askDriverPlan), another's asks Claude Code in
 * its own folder; a Session's `account` event sets the plan of the account it runs under (note).
 */
export class AccountPlans {
  private readonly sources = new Map<string, PlanSource>()
  private stopped = false

  /** `folderOf`: the folder of an account other than the first; null for the first, and for an account gone from the Machine. */
  constructor(
    private readonly folderOf: (account: string) => string | null,
    private readonly askFirst: (signal: AbortSignal) => Promise<Pick<AccountInfoLike, 'subscriptionType'>> = askDriverPlan,
    private readonly askFolder: (folder: string, signal: AbortSignal) => Promise<Pick<AccountInfoLike, 'subscriptionType'>> = askFolderPlan,
  ) {}

  /** The plan of `account`; of the first account for null or a first account. */
  of(account: string | null): PlanSource {
    const folder = account === null ? null : this.folderOf(account)
    const key = folder === null ? '' : (account as string)
    let source = this.sources.get(key)
    if (source === undefined) {
      source = new PlanSource(folder === null ? this.askFirst : (signal) => this.askFolder(folder, signal))
      if (this.stopped) source.stop()
      this.sources.set(key, source)
    }
    return source
  }

  /** A Session's event, given to the plan of the account `account` it runs under. */
  note(account: string | null, sessionId: string, event: AgentEvent): void {
    this.of(account).note(sessionId, event)
  }

  stop(): void {
    this.stopped = true
    for (const source of this.sources.values()) source.stop()
  }
}

/**
 * The app's plans: every Session's `account` event goes to the plan of the account of the Project it runs in, from the
 * time the IPC handlers are registered; an ask in flight stops when the app quits. A Project names its account in its
 * settings (appClaudeAccountOfCwd reads it); the label goes with the plan while Claude Code has two accounts or more.
 */
function appPlans(): Pick<PlanPresetHandlersOptions, 'plan' | 'accountPlan'> {
  const accounts = (): readonly VendorAccount[] => vendorAccountStore().list()
  const plans = new AccountPlans((account) => accounts().find((each) => each.id === account && each.vendor === 'claude')?.folder ?? null)
  const registry = sharedRegistry()
  registry.observe((sessionId, event) => {
    if (event.type !== 'account') return
    let account: string | null = null
    try {
      account = appClaudeAccountOfCwd(registry.get(sessionId).info().cwd)
    } catch {
      // A Session already gone: the event names the first account's plan, as before accounts.
    }
    plans.note(account, sessionId, event)
  })
  app.on('will-quit', () => plans.stop())
  return {
    plan: plans.of(null),
    accountPlan: (root) => {
      const account = appClaudeAccountOfCwd(root)
      const claude = accounts().filter((each) => each.vendor === 'claude')
      const label = claude.length < 2 ? null : (claude.find((each) => each.id === account)?.label ?? DEFAULT_FIRST_ACCOUNT_LABEL)
      return { plan: plans.of(account), label }
    },
  }
}

export default planPresetHandlers(appPlans())
