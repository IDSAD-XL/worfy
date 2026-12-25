// The actions of the first-run screen (worfy-harness ticket 19, question Q22): each one is run only
// after a dialog that names what it will do — the command, the folder, the download — and the
// user's "Confirm". Nothing runs by itself at start. After an action the checks run again; a failed
// action makes the row of its check `fail` with the action's error, until the next attempt or until
// the check itself passes.
//
// The work itself is the functions of earlier tickets, called and not changed: the Harness
// installer (src/main/harness/install.ts, ticket 13), qmd, its models and collections
// (src/main/harness/qmd.ts, ticket 17). The move of the old Harness (ticket 14) is not here: the
// screen opens its form, which asks on its own. `gh-login` is only confirmed here; the screen types
// `gh auth login` into a Terminal Node, where the user signs in. `limits-bridge` (Windows,
// worfy-windows ticket 13) points statusLine of Claude Code's settings.json at the Limits bridge of
// this build, with the command the move form builds (src/main/harness/status-line.ts).
// `use-login` ("Use <login>", worfy-auth-check ticket 05; owner's decision Q5) writes the Project's
// `github.account` on its click, with no dialog: the button names the login, and the click is the consent.
// It writes one field through the Harness's `bin/profile-set --field github.account` (`--read`, then
// `--set` with `--expect`), as the switch of Code stories does (src/main/ipc/code-stories-setting.ts);
// profile-set commits the change in the Harness home. It writes only while that login is still the one
// gh has that may push to every repository of the Project; never quietly, never another login.
import { existsSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { confirmationText, type InstallOutcome, type InstallPlan } from '../harness/install'
import {
  answerModels,
  installQmd,
  MODELS_ANSWER_FILE,
  modelCacheDir,
  modelPlan,
  npmPrefix,
  profileDocsLanguages,
  QMD_MODELS,
  QMD_PACKAGE,
  QMD_VERSION,
  setupCollections,
  type QmdHomes,
} from '../harness/qmd'
import { writeStatusLine } from '../harness/migrate/apply'
import { limitsBridgeState, placeBridge, refreshBridge } from '../harness/status-line'
import type { HarnessStatus } from '../../shared/ipc/harness'
import type { CheckId, FirstRunReport, RunnableAction } from '../../shared/ipc/first-run'
import type { ProfileRun } from '../workflow/profile'
import { formatBytes, type Env, type ProjectProfile } from './checks'

/** What the dialog shows; its buttons are "Confirm" and "Cancel". */
export interface Confirmation {
  message: string
  detail: string
}

/** The screen handles `migration-form` (the move form) and `update-log` (`update.showLog`) itself; the buttons of worfy-auth-check come with their rows. */
export type { RunnableAction }

export interface ActionDeps {
  /** Runs every check (runChecks with the app's dependencies). */
  checks: () => Promise<FirstRunReport>
  /** The dialog: true only for "Confirm". */
  confirm: (confirmation: Confirmation) => Promise<boolean>
  /** The login shell environment, where npm and qmd run. */
  env: () => Promise<Env>
  homes: QmdHomes
  /** The installer of ticket 13: shows `confirm` its plan before it writes anything. */
  installHarness: (confirm: (plan: InstallPlan) => Promise<boolean>) => Promise<{ outcome: InstallOutcome; status: HarnessStatus }>
  /** The connected Projects with their Profiles. */
  projects: () => Promise<readonly ProjectProfile[]>
  /** The Harness plugin's scripts: <harnessHome>/plugin/bin. */
  binDir: string
  /**
   * What the Limits action (Windows, worfy-windows ticket 13) changes: Claude Code's settings.json,
   * the bridge in the Harness home (null in a development build), the app's Resources it is copied
   * from (worfy-harness-standalone ticket 04; unset: none) and the system the command is for. Read at each click: a
   * Claude Code account may have been added since the last one.
   */
  limits?: () => {
    settingsFile: string
    bridge: string | null
    source?: string | null
    platform: NodeJS.Platform
    /**
     * The settings.json of each Claude Code account other than the first whose folder exists, with the account's id
     * (worfy-accounts ticket 07): its statusLine names the account, so the bridge writes that account's Limits file.
     */
    accounts?: readonly { settingsFile: string; account: string }[]
  }
  /**
   * "Use <login>" (worfy-auth-check ticket 05): the Project of a row by its id, with the one login that may
   * push to its repositories now (useLoginCandidate; null with none or several), and `bin/profile-set`.
   * Unset: the action fails, nothing is written.
   */
  githubAccount?: {
    candidate: (projectId: string) => Promise<{ root: string; name: string; login: string | null } | null>
    profileSet: (args: readonly string[]) => Promise<ProfileRun>
  }
}

/** What the action is about: the Project of the Terminal of `gh-login`, the Project and login of `use-login`. */
export interface ActionContext {
  projectName?: string | undefined
  projectId?: string | undefined
  login?: string | undefined
}

/** The Profile field "Use <login>" writes. */
export const GITHUB_ACCOUNT_FIELD = 'github.account'
/** The exit codes of `bin/profile-set`: the field changed since --read, another write holds the lock (src/main/ipc/pipeline.ts). */
const PROFILE_SET_CONFLICT = 5
const PROFILE_SET_BUSY = 6

export interface ActionResult {
  outcome: 'done' | 'declined' | 'failed' | 'confirmed'
  message: string | null
  report: FirstRunReport
}

/** The check whose row shows an action's failure; an action may name another one (`Outcome.check`). */
const CHECK_OF: Record<RunnableAction, CheckId> = {
  'harness-install': 'harness',
  'qmd-install': 'qmd',
  'qmd-models-download': 'qmd-models',
  'qmd-models-skip': 'qmd-models',
  'qmd-collections': 'qmd-collections',
  'gh-login': 'gh-auth',
  'limits-bridge': 'limits',
  'use-login': 'github-access',
}

type Outcome = { outcome: ActionResult['outcome']; message: string | null; check?: CheckId }
const declined: Outcome = { outcome: 'declined', message: null }
const done = (message: string | null = null): Outcome => ({ outcome: 'done', message })
const failed = (message: string, check?: CheckId): Outcome => ({ outcome: 'failed', message, ...(check === undefined ? {} : { check }) })
/** The rows one action answers for: a run that did not fail clears the failures of all of them. */
const ROWS_OF: Partial<Record<RunnableAction, readonly CheckId[]>> = { 'harness-install': ['harness', 'harness-dependencies'] }

/** The file `path` names on disk, through links; one that is not there yet, in the folder it would be in. */
function fileOnDisk(path: string): string {
  if (existsSync(path)) return realpathSync.native(path)
  const folder = dirname(path)
  return existsSync(folder) ? join(realpathSync.native(folder), basename(path)) : path
}

const tail = (text: string, lines = 5): string =>
  text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line !== '')
    .slice(-lines)
    .join('\n')

export class FirstRunActions {
  /**
   * The last failure of each check's action, shown in its row until the next attempt or until the
   * check itself passes, whichever comes first.
   */
  private readonly failures = new Map<CheckId, string>()
  private running = false
  private last: FirstRunReport | null = null

  constructor(private readonly deps: ActionDeps) {}

  /**
   * The checks, with the failures of the last actions on the rows whose check does not pass. A
   * check that passes now drops its row's failure for good: the cause was fixed, maybe outside
   * worfy, and the row shows the check as it is from then on.
   */
  async report(): Promise<FirstRunReport> {
    const report = await this.deps.checks()
    this.last = {
      ...report,
      checks: report.checks.map((check) => {
        if (check.status === 'ok') this.failures.delete(check.id)
        const failure = this.failures.get(check.id)
        return failure === undefined ? check : { ...check, status: 'fail', hint: `The last attempt failed: ${failure}` }
      }),
    }
    return this.last
  }

  /** Runs one action after its dialog; one at a time. `checking` — called when the checks after it begin, not when the last ones are given back. */
  async run(action: RunnableAction, context: ActionContext = {}, checking: () => void = () => undefined): Promise<ActionResult> {
    if (this.running) throw new Error('another action is running: wait for it to finish')
    this.running = true
    try {
      const { check, ...result } = await this.perform(action, context)
      const rows = ROWS_OF[action] ?? [CHECK_OF[action]]
      if (result.outcome !== 'declined') for (const row of rows) this.failures.delete(row)
      if (result.outcome === 'failed') this.failures.set(check ?? CHECK_OF[action], result.message ?? 'failed')
      // A confirmed gh-login goes on in the Terminal: checking now would only delay it, so the
      // screen keeps the last checks and the user checks again when signed in.
      const again = result.outcome === 'confirmed' ? this.last : null
      if (again === null) checking()
      const report = again ?? (await this.report())
      return { ...result, report }
    } finally {
      this.running = false
    }
  }

  private async perform(action: RunnableAction, context: ActionContext): Promise<Outcome> {
    switch (action) {
      case 'harness-install':
        return this.installHarness()
      case 'qmd-install':
        return this.installQmd()
      case 'qmd-models-download':
        return this.downloadModels()
      case 'qmd-models-skip':
        return this.skipModels()
      case 'qmd-collections':
        return this.setupCollections()
      case 'gh-login':
        return this.ghLogin(context.projectName)
      case 'limits-bridge':
        return this.limitsBridge()
      case 'use-login':
        return this.useLogin(context)
    }
  }

  private async installHarness(): Promise<Outcome> {
    let result: { outcome: InstallOutcome; status: HarnessStatus }
    try {
      result = await this.deps.installHarness((plan) => {
        const text = confirmationText(plan)
        // A dependency is downloaded by Claude Code, and the installer's text says from where.
        const download = plan.dependencyCommands.length === 0 ? '\n\nNothing is downloaded: the copy comes from this build.' : ''
        return this.deps.confirm({ message: text.message, detail: `${text.detail}${download}` })
      })
    } catch (error) {
      return failed(error instanceof Error ? error.message : String(error))
    }
    if (result.outcome === 'declined') return declined
    const { state } = result.status
    // A failed dependency step is shown on the dependencies' row; anything else on the plugin's.
    if (state.kind === 'error') return failed(`${state.step}: ${tail(state.reason)}`, state.step.startsWith('dependency') ? 'harness-dependencies' : undefined)
    return done(result.outcome === 'nothing-to-do' ? 'The Harness of this build is already installed' : null)
  }

  private async installQmd(): Promise<Outcome> {
    const env = await this.deps.env()
    const prefix = await npmPrefix(env)
    const confirmed = await this.deps.confirm({
      message: `Install qmd ${QMD_VERSION}?`,
      detail: [
        'worfy runs in your login shell:',
        `  npm install -g ${QMD_PACKAGE}@${QMD_VERSION}`,
        '',
        `npm puts it into its global folder: ${prefix ?? "npm's global prefix"}.`,
        `Download: the ${QMD_PACKAGE} package and its dependencies from the npm registry; npm reports their size as it goes. The models are a separate step.`,
      ].join('\n'),
    })
    if (!confirmed) return declined
    const result = await installQmd({ ...this.deps.homes, env, consent: true })
    switch (result.status) {
      case 'installed':
      case 'already':
        return done()
      case 'other-version':
        return done(result.warning)
      case 'no-node':
      case 'failed':
        return failed(result.error)
      case 'declined':
        return declined
    }
  }

  private async downloadModels(): Promise<Outcome> {
    const env = await this.deps.env()
    const plan = modelPlan(profileDocsLanguages(this.deps.homes))
    const variables = [`QMD_EMBED_MODEL=${QMD_MODELS.embed.uri}`, ...(plan.russian ? [`QMD_GENERATE_MODEL=${QMD_MODELS.generateRu.uri}`] : [])]
    const confirmed = await this.deps.confirm({
      message: `Download the qmd models (${formatBytes(plan.bytes)})?`,
      detail: [
        `${formatBytes(plan.bytes)} from Hugging Face:`,
        ...plan.models.map((model) => `  ${model.uri}  ${formatBytes(model.bytes)}`),
        '',
        `Into ${modelCacheDir(env)}. worfy runs in your login shell:`,
        `  ${variables.join(' ')} qmd pull`,
        '',
        `Then it writes the answer to ${join(this.deps.homes.harnessHome, MODELS_ANSWER_FILE)}.`,
      ].join('\n'),
    })
    if (!confirmed) return declined
    const result = await answerModels({ ...this.deps.homes, env, download: true })
    if (result.status === 'downloaded' || result.status === 'skipped') return done()
    if (result.status === 'no-qmd') return failed('qmd is not installed: install it first')
    return failed(result.error)
  }

  private async skipModels(): Promise<Outcome> {
    const confirmed = await this.deps.confirm({
      message: 'Skip the qmd models?',
      detail: [
        `worfy writes "skipped" to ${join(this.deps.homes.harnessHome, MODELS_ANSWER_FILE)}. Nothing is downloaded.`,
        '',
        'Without the models the Harness searches with grep. You can download them later from this screen.',
      ].join('\n'),
    })
    if (!confirmed) return declined
    const env = await this.deps.env()
    await answerModels({ ...this.deps.homes, env, download: false })
    return done()
  }

  private async setupCollections(): Promise<Outcome> {
    const projects = (await this.deps.projects()).filter((project) => project.profile !== null && project.collections.length === 0)
    if (projects.length === 0) return done('Every connected Project already has its collections')
    const names = projects.map((project) => project.profile ?? project.name)
    const script = join(this.deps.binDir, 'qmd-collections')
    const confirmed = await this.deps.confirm({
      message: `Set up qmd collections for ${names.join(', ')}?`,
      detail: [
        'worfy runs in your login shell:',
        ...names.map((name) => `  ${script} ${name}`),
        '',
        "Each Project gets three collections (<name>-docs, <name>-tickets, <name>-memory) in qmd's index (~/.config/qmd/index.yml), and their names go to its Profile.",
        'Download: in Full mode the script clones a copy of main from origin when there is none.',
      ].join('\n'),
    })
    if (!confirmed) return declined
    const env = await this.deps.env()
    const errors: string[] = []
    for (const name of names) {
      const result = await setupCollections({ ...this.deps.homes, env, binDir: this.deps.binDir, project: name })
      if (result.code !== 0) errors.push(`${name}: ${result.stopped ?? `qmd-collections exited ${String(result.code)}: ${tail(result.output, 3)}`}`)
    }
    return errors.length === 0 ? done() : failed(errors.join('\n'))
  }

  /**
   * Points statusLine of settings.json at the Limits bridge of this build, after a dialog that names
   * the file and the command before and after. Only the statusLine key changes, written as the move
   * form writes it (writeStatusLine); a file changed after the dialog is refused. The settings.json of each Claude Code
   * account other than the first (worfy-accounts ticket 07) gets the same bridge naming its account, in the same dialog.
   * Two accounts whose settings.json are one file on disk are refused before the dialog: the command names one account.
   */
  private async limitsBridge(): Promise<Outcome> {
    const limits = this.deps.limits?.()
    if (limits === undefined) return failed('this build does not set up the status line')
    const targets = [{ settingsFile: limits.settingsFile, account: null as string | null }, ...(limits.accounts ?? [])]
    const states = targets.map((target) => ({ target, state: limitsBridgeState({ ...limits, settingsFile: target.settingsFile, account: target.account, exists: existsSync }) }))
    const unavailable = states.find(({ state }) => state.kind === 'unavailable')
    if (unavailable !== undefined && unavailable.state.kind === 'unavailable') return failed(unavailable.state.reason)
    const seen = new Map<string, string>()
    for (const { settingsFile } of targets) {
      const file = fileOnDisk(settingsFile)
      const other = seen.get(file)
      if (other !== undefined)
        return failed(`${other} and ${settingsFile} are one file, ${file}. Its status line names one Claude Code account, so worfy cannot set up both: give each account a settings.json of its own. Nothing was changed`)
      seen.set(file, settingsFile)
    }
    const offers = states.flatMap(({ target, state }) => (state.kind === 'offer' ? [{ settingsFile: target.settingsFile, current: state.current, command: state.command }] : []))
    if (offers.length === 0) {
      // The copy is brought up to this build's on the way, as at the start of the app (refreshBridge).
      refreshBridge({ platform: limits.platform, settingsFile: limits.settingsFile, bridge: limits.bridge, source: limits.source ?? null })
      return done('The status line already runs the bridge in the Harness home')
    }
    const confirmed = await this.deps.confirm({
      message: 'Send the Limits of Claude Code in a terminal to worfy?',
      detail: [
        ...offers.flatMap((offer, index) => [...(index === 0 ? [] : ['']), `worfy changes statusLine.command in ${offer.settingsFile}:`, `  now: ${offer.current ?? '(none)'}`, `  new: ${offer.command}`]),
        '',
        'The bridge copies the Limits to worfy and runs the command you had with the same input; its output is what the status line shows. Nothing else in settings.json changes.',
        ...(limits.source === undefined || limits.source === null || limits.bridge === null
          ? []
          : ['', `First the bridge is copied from ${limits.source} into ${dirname(limits.bridge)}, where it keeps working without the app.`]),
      ].join('\n'),
    })
    if (!confirmed) return declined
    try {
      // The bridge goes into the Harness home before the status line names it.
      const source = limits.source ?? null
      if (source !== null && limits.bridge !== null) placeBridge(source, dirname(limits.bridge))
      for (const offer of offers) writeStatusLine(offer.settingsFile, offer.current, offer.command)
    } catch (error) {
      return failed(error instanceof Error ? error.message : String(error))
    }
    return done()
  }

  /**
   * Writes the Project's `github.account`: the login the button showed, and only while it is still the one
   * login gh has that may push to every repository of the Project. `--read` gives the fingerprint `--set`
   * expects, so a Profile changed in between is not written over.
   */
  private async useLogin(context: ActionContext): Promise<Outcome> {
    const { githubAccount } = this.deps
    const { projectId, login } = context
    if (githubAccount === undefined) return failed('this build does not write github.account')
    if (projectId === undefined || login === undefined) return failed('Use <login> needs the Project and the login of its row')
    const target = await githubAccount.candidate(projectId)
    if (target === null) return failed('the Project is not on this Machine, or none of its repositories is on GitHub')
    if (target.login !== login) {
      const now = target.login === null ? 'no single account of gh may push to every repository now' : `${target.login} is the account that may push now`
      return failed(`github.account was not written: ${now}. Check again`)
    }
    const field = ['-C', target.root, '--field', GITHUB_ACCOUNT_FIELD]
    try {
      const read = await githubAccount.profileSet([...field, '--read'])
      if (read.code !== 0) return failed(profileSetFailure(read, '--read'))
      const fingerprint = fingerprintOf(read.stdout)
      if (fingerprint === null) return failed('bin/profile-set --read printed no fingerprint')
      const set = await githubAccount.profileSet([...field, '--expect', fingerprint, '--set', JSON.stringify({ [GITHUB_ACCOUNT_FIELD]: login })])
      if (set.code === PROFILE_SET_CONFLICT) return failed('the Profile changed while it was written: check again')
      if (set.code === PROFILE_SET_BUSY) return failed('another write holds the Profile: try again in a moment')
      if (set.code !== 0) return failed(profileSetFailure(set, '--set'))
    } catch (error) {
      return failed(`bin/profile-set could not be run: ${error instanceof Error ? error.message : String(error)}`)
    }
    return done(`github.account of ${target.name} is now ${login}`)
  }

  private async ghLogin(projectName: string | undefined): Promise<Outcome> {
    if (projectName === undefined) return failed('there is no Project to open a Terminal in: copy the command and run it in a terminal')
    const confirmed = await this.deps.confirm({
      message: 'Sign in to GitHub in a Terminal?',
      detail: [
        `worfy opens a Terminal Node on the Canvas of ${projectName} and types:`,
        '  gh auth login',
        '',
        'gh asks its questions there and you answer them; worfy does not read them or sign in for you. Check again when you are done.',
      ].join('\n'),
    })
    return confirmed ? { outcome: 'confirmed', message: null } : declined
  }
}

/** The fingerprint `bin/profile-set --read` prints, or null when its answer has none. */
function fingerprintOf(stdout: string): string | null {
  try {
    const answer = JSON.parse(stdout) as { fingerprint?: unknown }
    return typeof answer.fingerprint === 'string' && answer.fingerprint !== '' ? answer.fingerprint : null
  } catch {
    return null
  }
}

/** Why a run of `bin/profile-set` failed, in a line: its exit code and the last line of its stderr. */
function profileSetFailure(run: ProfileRun, what: string): string {
  const how = run.code === null ? `stopped${run.signal ? ` by ${run.signal}` : ''}` : `exit ${run.code}`
  const said = tail(run.stderr, 1)
  return `bin/profile-set ${what} failed (${how})${said === '' ? '' : `: ${said}`}`
}
