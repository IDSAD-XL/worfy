// qmd as part of the Harness (worfy-harness ticket 17; ADR-0043): what is on the machine, the
// install through npm, the models with their size and the user's consent, and the collections of a
// Project. The buttons and the confirmation are the first-run screen's (ticket 19); this module
// only reads, and writes or runs something only when the call carries the user's answer.
//
// - The state: `qmd` on the PATH of the login shell (ADR-0007, src/main/agent/env.ts), else in the
//   global folder of npm, as the Harness scripts look for it (findQmd below), and its version, node
//   (qmd needs 22.14 or newer), which models are in qmd's cache, and the answer the user gave about
//   the models. On Windows `npm` and `qmd` are the `.cmd` files npm leaves, which only
//   cmd.exe starts (toolStart of src/main/first-run/tools.ts).
// - installQmd: `npm install -g @tobilu/qmd@<QMD_VERSION>` in the login shell environment, only with
//   `consent: true`. The version is pinned: the Harness scripts rely on the behaviour of this one
//   (qmd-refresh reads index.yml itself; qmd-mcp sets the query expansion model through the
//   environment, because 2.8.3 does not read `generate:` from index.yml). A newer qmd comes as a PR
//   to harness/ together with a check of the scripts; another version on the PATH is a warning, and
//   nothing reinstalls it by itself. No node or one older than 22.14 — npm is not run, the answer
//   names `brew install node`, on Windows `winget install OpenJS.NodeJS.LTS`: worfy installs nothing
//   of the system (Q22).
// - The models: the list and its size before the consent, from the table below (QMD_MODELS, the
//   sizes of the files in the owner's ~/.cache/qmd/models on 2026-10-08). The Russian query
//   expansion model replaces the default one when any Project writes its documents in Russian
//   (`language.docs: ru`). The consent runs `qmd pull` with the model variables qmd-mcp sets, and
//   writes the answer to <harnessHome>/qmd-models (MODELS_ANSWER_FILE): `downloaded` and the model
//   URIs `qmd pull` reported, or `skipped`. Without `downloaded` qmd-mcp does not start the server, otherwise qmd would
//   download the models itself on the first query.
// - setupCollections runs the Harness script `bin/qmd-collections <project>` as `node <script>`
//   (src/main/workflow/profile.ts, runHarnessScript): the three collections of a Project in the
//   global index and their names in its Profile.
import { spawn } from 'node:child_process'
import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { z } from 'zod'
import { agentEnv, getVar } from '../agent/env'
import { installCommand, toolStart, windowsProgram } from '../first-run/tools'
import { endOnExit, killTree, runHarnessScript, type SpawnProcess } from '../workflow/profile'
import { parseJsonText } from '../storage/json-text'
import { moveWhenFree } from '../storage/move'

type Env = Readonly<Record<string, string | undefined>>

/** The npm package of qmd. */
export const QMD_PACKAGE = '@tobilu/qmd'
/**
 * The qmd version the Harness scripts are checked with (ticket 17 pins it; ADR-0043 left the choice to it).
 * harness/lib/qmd-common.cjs keeps the same package, version and model sizes for bin/qmd-install, the install
 * without the app; test/contract/harness-qmd.test.ts checks they agree.
 */
export const QMD_VERSION = '2.8.3'
/** The node the Harness scripts need; qmd 2.8.3 declares the same `engines.node >= 22`, but see qmdRunsOnNode. */
export const MIN_NODE_MAJOR = 22
/**
 * The node qmd 2.8.3 really runs on: its better-sqlite3 13 is built for N-API 10, which came in 22.14 on
 * the 22 line and in 23.6 on the 23 line, and a node without it dies loading the module, without a word.
 * The Harness scripts draw the same line (nodeTooOld of harness/lib/qmd-common.cjs), and a contract test
 * checks that they agree.
 */
export const qmdRunsOnNode = (version: string): boolean => {
  const [major = 0, minor = 0] = version.split('.').map(Number)
  return major >= 24 || (major === 23 && minor >= 6) || (major === 22 && minor >= 14)
}
export const QMD_NODE_NEED = '22.14 or newer (23.6 or newer on the 23 line)'
/** The answer about the models, in the Harness home; qmd-mcp, qmd-refresh and qmd-collections read it. */
export const MODELS_ANSWER_FILE = 'qmd-models'

export type QmdModelRole = 'embed' | 'rerank' | 'generate'

export interface QmdModel {
  role: QmdModelRole
  /** What qmd-mcp passes to qmd (QMD_EMBED_MODEL, QMD_GENERATE_MODEL) or qmd's own default. */
  uri: string
  /** The file name qmd gives it in its model cache. */
  file: string
  bytes: number
}

/**
 * The models qmd-mcp runs with. The URIs are also in harness/lib/qmd-common.cjs, which the qmd scripts of
 * the Harness share; test/contract/harness-qmd.test.ts checks they agree.
 */
export const QMD_MODELS = Object.freeze({
  embed: {
    role: 'embed',
    uri: 'hf:Qwen/Qwen3-Embedding-0.6B-GGUF/Qwen3-Embedding-0.6B-Q8_0.gguf',
    file: 'hf_Qwen_Qwen3-Embedding-0.6B-Q8_0.gguf',
    bytes: 639_150_592,
  },
  rerank: {
    role: 'rerank',
    uri: 'hf:ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF/qwen3-reranker-0.6b-q8_0.gguf',
    file: 'hf_ggml-org_qwen3-reranker-0.6b-q8_0.gguf',
    bytes: 639_153_184,
  },
  generateRu: {
    role: 'generate',
    uri: 'hf:AGmind/qmd-query-expansion-ru/qmd-query-expansion-ru-q4_k_m.gguf',
    file: 'hf_AGmind_qmd-query-expansion-ru_qmd-query-expansion-ru-q4_k_m.gguf',
    bytes: 1_107_409_152,
  },
  generateDefault: {
    role: 'generate',
    uri: 'hf:tobil/qmd-query-expansion-1.7B-gguf/qmd-query-expansion-1.7B-q4_k_m.gguf',
    file: 'hf_tobil_qmd-query-expansion-1.7B-q4_k_m.gguf',
    bytes: 1_282_438_912,
  },
} satisfies Record<string, QmdModel>)

export interface ModelPlan {
  models: QmdModel[]
  /** The sum of the models' sizes. */
  bytes: number
  /** Whether the Russian query expansion model is in the list. */
  russian: boolean
}

/** The models to download for Projects whose documents are in these languages (`language.docs`). */
export function modelPlan(docsLanguages: readonly (string | null | undefined)[]): ModelPlan {
  const russian = docsLanguages.includes('ru')
  const models: QmdModel[] = [QMD_MODELS.embed, QMD_MODELS.rerank, russian ? QMD_MODELS.generateRu : QMD_MODELS.generateDefault]
  return { models, bytes: models.reduce((sum, model) => sum + model.bytes, 0), russian }
}

/** The environment of `qmd pull` and of the server: the variables qmd-mcp sets for this plan. */
export function modelEnv(plan: ModelPlan, env: Env): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = { ...env, QMD_EMBED_MODEL: QMD_MODELS.embed.uri }
  if (plan.russian) out.QMD_GENERATE_MODEL = QMD_MODELS.generateRu.uri
  else delete out.QMD_GENERATE_MODEL
  return out
}

/** Where `<harnessHome>/projects/<name>/profile.json` and, during the transition, `<claudeHome>/profiles/<name>/profile.json` lie. */
export interface QmdHomes {
  harnessHome: string
  claudeHome: string
}

/**
 * `language.docs` of every Profile on the machine, read straight from profile.json: the list is
 * about the machine, not about one folder, so `bin/profile -C` has nothing to resolve. A Profile
 * that cannot be read gives no language.
 */
export function profileDocsLanguages(homes: QmdHomes): string[] {
  const languages: string[] = []
  for (const root of [join(homes.harnessHome, 'projects'), join(homes.claudeHome, 'profiles')]) {
    let names: string[]
    try {
      names = readdirSync(root)
    } catch {
      continue
    }
    for (const name of names) {
      try {
        const profile = parseJsonText(readFileSync(join(root, name, 'profile.json'), 'utf8')) as { language?: { docs?: unknown } }
        if (typeof profile.language?.docs === 'string') languages.push(profile.language.docs)
      } catch {
        // no profile.json or a broken one: no language from it
      }
    }
  }
  return languages
}

/** qmd's model cache: $XDG_CACHE_HOME/qmd/models, or .cache/qmd/models in qmd's home folder: HOME, then USERPROFILE, on Windows too. */
export function modelCacheDir(env: Env): string {
  const xdg = getVar(env, 'XDG_CACHE_HOME')
  if (xdg) return join(xdg, 'qmd', 'models')
  return join(getVar(env, 'HOME') || getVar(env, 'USERPROFILE') || '', '.cache', 'qmd', 'models')
}

export type ModelsAnswer = 'downloaded' | 'skipped'

/** The answer file: null when there is none or its first line is neither answer. */
export function readModelsAnswer(harnessHome: string): { answer: ModelsAnswer; models: string[] } | null {
  let lines: string[]
  try {
    lines = readFileSync(join(harnessHome, MODELS_ANSWER_FILE), 'utf8').split('\n')
  } catch {
    return null
  }
  const answer = lines[0]
  if (answer !== 'downloaded' && answer !== 'skipped') return null
  return { answer, models: lines.slice(1).filter((line) => line.startsWith('hf:')) }
}

function writeModelsAnswer(harnessHome: string, answer: ModelsAnswer, models: readonly string[]): void {
  mkdirSync(harnessHome, { recursive: true })
  const file = join(harnessHome, MODELS_ANSWER_FILE)
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, [answer, ...models, ''].join('\n'))
  moveWhenFree(tmp, file)
}

interface RunResult {
  code: number | null
  stdout: string
  stderr: string
  /** The command is not on the PATH (or not executable). */
  missing: boolean
  /** The command did not end within the limit, and worfy ended it. */
  timedOut: boolean
}

const MAX_OUTPUT = 1024 * 1024

/**
 * Runs a command with `env`, the PATH of `env` finding it, a `.cmd` on Windows through cmd.exe (toolStart). Never rejects.
 * npm's qmd is a launcher that starts the real program with its own streams. So outside Windows the command leads a
 * process group: at `timeoutMs`, and on the exit of worfy (endOnExit), the whole group is ended. At the limit the answer
 * does not wait for the streams to close, because a process that left the group may hold them.
 */
function runCommand(command: string, args: readonly string[], env: Env, timeoutMs: number): Promise<RunResult> {
  const start = toolStart(command, args, env, process.platform)
  if (start === null) return Promise.resolve({ code: null, stdout: '', stderr: `${command}: not found on the PATH`, missing: true, timedOut: false })
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    const child = spawn(start.file, start.args, { env: env as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: start.shell, detached: process.platform !== 'win32' })
    const release = endOnExit(child)
    let settled = false
    const settle = (result: Omit<RunResult, 'stdout' | 'stderr'>, error = ''): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      release()
      resolve({ ...result, stdout, stderr: stderr || error })
    }
    const timer = setTimeout(() => {
      // A command that has ended on Windows took its tree with it, and its pid may be another process by now.
      if (process.platform !== 'win32' || (child.exitCode === null && child.signalCode === null)) killTree(child)
      child.stdout.destroy()
      child.stderr.destroy()
      settle({ code: null, missing: false, timedOut: true })
    }, timeoutMs)
    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT) stderr += chunk.toString('utf8')
    })
    child.on('error', (error: NodeJS.ErrnoException) => settle({ code: null, missing: error.code === 'ENOENT' || error.code === 'EACCES', timedOut: false }, error.message))
    child.on('close', (code) => settle({ code, missing: false, timedOut: false }))
  })
}

const lastLine = (text: string): string =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .at(-1) ?? ''

/** What is said of a command that worfy stopped at its limit. */
function pastLimit(command: string, limitMs: number): string {
  const minutes = limitMs / 60_000
  return `${command} did not end within ${minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`}, and worfy stopped it`
}

/** Why `command` failed: its exit code with the last line of its stderr, or the limit it did not keep. */
function failure(command: string, run: RunResult, limitMs: number): { status: 'failed'; code: number | null; stderr: string; error: string } {
  const stderr = lastLine(run.stderr)
  const error = run.timedOut ? pastLimit(command, limitMs) : `${command} exited ${String(run.code)}: ${stderr}`
  return { status: 'failed', code: run.code, stderr, error }
}

/** The first `name` on the PATH of `env` that may be run, as qmdIn of harness/lib/qmd-common.cjs takes it; on Windows the `.exe` or `.cmd` of that name. */
function onPath(name: string, env: Env): string | null {
  if (process.platform === 'win32') return windowsProgram(name, env)?.file ?? null
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (!dir) continue
    const candidate = join(dir, name)
    try {
      accessSync(candidate, constants.X_OK)
      if (statSync(candidate).isFile()) return candidate
    } catch {
      // not in this folder, or without the right to run
    }
  }
  return null
}

const SHORT_TIMEOUT_MS = 15_000
const NPM_TIMEOUT_MS = 10 * 60_000
const PULL_TIMEOUT_MS = 2 * 60 * 60_000
const COLLECTIONS_TIMEOUT_MS = 30 * 60_000

export interface QmdOptions extends QmdHomes {
  /** The login shell environment; agentEnv() when absent. */
  env?: Env
}

const loginEnv = async (options: QmdOptions): Promise<Env> => options.env ?? (await agentEnv()).env

export interface NodeState {
  /** `node --version` without the `v`; null when there is no node. */
  version: string | null
  /** Whether qmd runs on it (qmdRunsOnNode). */
  ok: boolean
}

async function nodeState(env: Env): Promise<NodeState> {
  const run = await runCommand('node', ['--version'], env, SHORT_TIMEOUT_MS)
  const match = /v?(\d+)\.(\d+)\.(\d+)/.exec(run.stdout)
  if (run.code !== 0 || !match) return { version: null, ok: false }
  const version = `${match[1]}.${match[2]}.${match[3]}`
  return { version, ok: qmdRunsOnNode(version) }
}

export interface QmdBinaryState {
  path: string
  /** The version `qmd --version` prints; null when it printed none. */
  version: string | null
}

/** `npm prefix -g`: the global folder of npm, where `npm install -g` puts qmd. Read only; null when npm does not answer. */
export async function npmPrefix(env: Env): Promise<string | null> {
  const run = await runCommand('npm', ['prefix', '-g'], env, SHORT_TIMEOUT_MS)
  return run.code === 0 ? run.stdout.trim() || null : null
}

/** Where qmd is, or, when it is nowhere, the folder of npm's global commands that was looked at (null: npm named none). */
type FoundQmd = { path: string } | { path: null; npmCommands: string | null }

/**
 * qmd on the PATH, else in the global folder of npm, which need not be on the PATH (`npm config set prefix`): the order of
 * findQmd of harness/lib/qmd-common.cjs, which looks in nvm after that (qmdOnNvm). npm starts only when the PATH has no qmd.
 */
async function findQmd(env: Env): Promise<FoundQmd> {
  const path = onPath('qmd', env)
  if (path !== null) return { path }
  const prefix = await npmPrefix(env)
  if (prefix === null) return { path: null, npmCommands: null }
  const npmCommands = process.platform === 'win32' ? prefix : join(prefix, 'bin')
  const installed = onPath('qmd', { PATH: npmCommands, PATHEXT: getVar(env, 'PATHEXT') })
  return installed === null ? { path: null, npmCommands } : { path: installed }
}

async function qmdBinary(env: Env, path: string | null): Promise<QmdBinaryState | null> {
  if (path === null) return null
  const run = await runCommand(path, ['--version'], env, SHORT_TIMEOUT_MS)
  return { path, version: /(\d+\.\d+\.\d+)/.exec(run.stdout)?.[1] ?? null }
}

const otherVersionWarning = (qmd: QmdBinaryState): string =>
  `qmd ${qmd.version ?? '(unknown version)'} is installed (${qmd.path}); the Harness is checked with ${QMD_VERSION} and does not reinstall it by itself`

export interface QmdState {
  qmd: QmdBinaryState | null
  /** `ok` — the pinned version; `warn` — another one (see `warning`); `missing` — no qmd on the PATH or in the global folder of npm. */
  version: 'ok' | 'warn' | 'missing'
  warning: string | null
  node: NodeState
  /** The version of the newest node of nvm at or above the limit that has qmd beside it, or null: the Harness scripts run on it. */
  qmdOnNvm: string | null
  /** What would be downloaded, and which of those files are already in qmd's cache. */
  models: ModelPlan & { present: string[] }
  answer: ModelsAnswer | null
}

/**
 * What the Harness scripts find in nvm when the first node on the PATH is too old or qmd is not on the PATH
 * (findQmd and rerunOnNvmNode of harness/lib/qmd-common.cjs). The files are only looked at: a node of nvm that
 * cannot start is not known here.
 */
function qmdOnNvm(env: Env): string | null {
  const root = join(getVar(env, 'HOME') || getVar(env, 'USERPROFILE') || '', '.nvm', 'versions', 'node')
  let versions: string[]
  try {
    versions = readdirSync(root).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
  } catch {
    return null
  }
  const windows = process.platform === 'win32'
  for (const version of versions) {
    const bin = join(root, version, 'bin')
    const hasQmd = existsSync(join(bin, 'qmd')) || (windows && existsSync(join(bin, 'qmd.cmd')))
    if (hasQmd && existsSync(join(bin, windows ? 'node.exe' : 'node')) && qmdRunsOnNode(version.replace(/^v/, ''))) return version.replace(/^v/, '')
  }
  return null
}

/** What is on the machine. Runs `node --version`, `qmd --version` and, with no qmd on the PATH, `npm prefix -g`; writes nothing. */
export async function qmdState(options: QmdOptions): Promise<QmdState> {
  const env = await loginEnv(options)
  const [qmd, node] = await Promise.all([findQmd(env).then((found) => qmdBinary(env, found.path)), nodeState(env)])
  const plan = modelPlan(profileDocsLanguages(options))
  const cache = modelCacheDir(env)
  const present = plan.models.filter((model) => existsSync(join(cache, model.file))).map((model) => model.uri)
  const version = qmd === null ? 'missing' : qmd.version === QMD_VERSION ? 'ok' : 'warn'
  return {
    qmd,
    version,
    warning: version === 'warn' && qmd !== null ? otherVersionWarning(qmd) : null,
    node,
    qmdOnNvm: qmdOnNvm(env),
    models: { ...plan, present },
    answer: readModelsAnswer(options.harnessHome)?.answer ?? null,
  }
}

export type InstallResult =
  | { status: 'declined' }
  | { status: 'installed'; version: string | null }
  | { status: 'already'; version: string }
  | { status: 'other-version'; version: string | null; warning: string }
  | { status: 'no-node'; error: string }
  | { status: 'failed'; code: number | null; stderr: string; error: string }

/**
 * `npm install -g @tobilu/qmd@<QMD_VERSION>` in the login shell environment. Without `consent: true`
 * it runs nothing. With qmd already there (findQmd) it installs nothing either: the pinned version is
 * `already`, another one is `other-version` with the warning. One attempt: a failed npm is an error
 * with its exit code and the last line of its stderr, and an npm that ended well but left no qmd where
 * worfy and the Harness look is an error with its global folder.
 */
export async function installQmd(options: QmdOptions & { consent: boolean }): Promise<InstallResult> {
  if (options.consent !== true) return { status: 'declined' }
  const env = await loginEnv(options)
  const node = await nodeState(env)
  if (!node.ok) {
    const found = node.version === null ? 'there is no node' : `node is ${node.version}`
    return { status: 'no-node', error: `qmd needs node ${QMD_NODE_NEED}, and ${found}: install it with \`${installCommand(process.platform === 'win32', 'node')}\`` }
  }
  const present = await qmdBinary(env, (await findQmd(env)).path)
  if (present !== null) {
    if (present.version === QMD_VERSION) return { status: 'already', version: QMD_VERSION }
    return { status: 'other-version', version: present.version, warning: otherVersionWarning(present) }
  }
  const command = `npm install -g ${QMD_PACKAGE}@${QMD_VERSION}`
  const run = await runCommand('npm', ['install', '-g', `${QMD_PACKAGE}@${QMD_VERSION}`], env, NPM_TIMEOUT_MS)
  if (run.code !== 0) return failure(command, run, NPM_TIMEOUT_MS)
  const found = await findQmd(env)
  if (found.path === null) {
    const folder = found.npmCommands === null ? '' : ` (${found.npmCommands})`
    return { status: 'failed', code: run.code, stderr: lastLine(run.stderr), error: `${command} ended, but there is no qmd on the PATH or in the global folder of npm${folder}` }
  }
  return { status: 'installed', version: (await qmdBinary(env, found.path))?.version ?? null }
}

export type ModelsResult =
  | { status: 'downloaded'; models: string[] }
  | { status: 'skipped' }
  | { status: 'no-qmd' }
  | { status: 'failed'; code: number | null; stderr: string; error: string }

/**
 * The user's answer about the models. `download: true` runs `qmd pull` with the variables of
 * qmd-mcp and, once it exits 0, writes `downloaded` with the models; a failed pull writes nothing.
 * `download: false` writes `skipped` and runs nothing.
 */
export async function answerModels(options: QmdOptions & { download: boolean }): Promise<ModelsResult> {
  const plan = modelPlan(profileDocsLanguages(options))
  if (options.download !== true) {
    writeModelsAnswer(options.harnessHome, 'skipped', [])
    return { status: 'skipped' }
  }
  const env = await loginEnv(options)
  const qmd = (await findQmd(env)).path
  if (qmd === null) return { status: 'no-qmd' }
  const run = await runCommand(qmd, ['pull'], modelEnv(plan, env), PULL_TIMEOUT_MS)
  if (run.code !== 0) return failure('qmd pull', run, PULL_TIMEOUT_MS)
  const pulled = pulledModels(run.stdout)
  const models = pulled.length > 0 ? pulled : plan.models.map((model) => model.uri)
  writeModelsAnswer(options.harnessHome, 'downloaded', models)
  return { status: 'downloaded', models }
}

/**
 * The models `qmd pull` reports (`- <uri> -> <file> (<size>, …)`, qmd 2.8.3). They can differ from
 * the plan: the first qmd command on a machine writes the models it resolved into index.yml, and
 * those win over the environment. The answer lists what is really on disk, so qmd-mcp picks among
 * those and qmd never downloads one by itself.
 */
export function pulledModels(stdout: string): string[] {
  const plain = stdout.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '')
  return [...plain.matchAll(/^- (hf:\S+) -> /gm)].map((match) => match[1] ?? '').filter((uri) => uri !== '')
}

export interface CollectionsResult {
  code: number | null
  /** The script's output, stdout then stderr. */
  output: string
  /** The script did not end within its limit and worfy stopped it: that, with the limit. */
  stopped?: string
}

/**
 * `<binDir>/qmd-collections <project>` (the Harness script) with the login shell environment and
 * HARNESS_HOME: the Project's collections in the global qmd index, their names in its Profile. It
 * starts as every Harness script does, `node <script> <project>` (runHarnessScript, worfy-windows
 * ticket 30): Windows does not run the file by its `#!` line. A script that could not be started
 * gives code null and the reason as its output; one stopped at the limit, code null and `stopped`.
 */
export async function setupCollections(options: QmdOptions & { binDir: string; project: string; spawn?: SpawnProcess }): Promise<CollectionsResult> {
  const env = await loginEnv(options)
  try {
    const run = await runHarnessScript(join(options.binDir, 'qmd-collections'), [options.project], { ...env, HARNESS_HOME: options.harnessHome }, { timeoutMs: COLLECTIONS_TIMEOUT_MS, spawn: options.spawn })
    const output = `${run.stdout}${run.stderr}`
    // No code and no signal: the runner itself ended it, and only the limit does that here (ProfileRun).
    const stopped = run.code === null && (run.signal ?? null) === null
    return { code: run.code, output, ...(stopped ? { stopped: pastLimit('qmd-collections', COLLECTIONS_TIMEOUT_MS) } : {}) }
  } catch (error) {
    return { code: null, output: error instanceof Error ? error.message : String(error) }
  }
}

/** A collection of the index that qmd cannot update since its folder is not there: what to do in words, and as a command when one does it. */
const missingFolderSchema = z.object({ name: z.string(), text: z.string(), command: z.string().nullable() })
export type MissingFolder = z.infer<typeof missingFolderSchema>

/**
 * `<binDir>/qmd-collections --missing`: the collections of the index whose folder is gone. The script only reads.
 * None when the script does not answer with that: one of an older Harness ends with a usage error, and the rows of
 * the Harness say what else is wrong with it.
 */
export async function missingFolders(options: QmdOptions & { binDir: string; timeoutMs?: number }): Promise<MissingFolder[]> {
  const env = await loginEnv(options)
  try {
    const run = await runHarnessScript(join(options.binDir, 'qmd-collections'), ['--missing'], { ...env, HARNESS_HOME: options.harnessHome }, { timeoutMs: options.timeoutMs ?? 15_000 })
    return z.array(missingFolderSchema).parse(JSON.parse(run.stdout))
  } catch {
    return []
  }
}
