// The parts of the pilot runner (scripts/eval-pilot.mjs) that start nothing: the branches and their
// flags, the task folder, the seeded plan, the arguments of the container and of claude, what a trace
// says about the model, the limits, the questions and the calls of a run, and the search for secrets.
// The runner keeps no score of its own: scripts/eval-outcome-score.mjs scores the runs.
import { Buffer } from 'node:buffer'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/** Where a run's folder is inside its container: HOME, the working folder under it, the plugin copy. */
export const CONTAINER_HOME = '/eval/home'
/**
 * The working folder inside the container. Its name is `cwd`: the scorer finds a kept run's working
 * folder at <run>/home/<the init cwd relative to <run>/home>, and a container path is never under a
 * host folder, so it takes <run>/home/cwd (copyKeptRun of scripts/eval-outcome-lib.mjs).
 */
export const CONTAINER_WORK = `${CONTAINER_HOME}/cwd`
export const CONTAINER_PLUGIN = '/eval/plugin'

/** The same CPU and memory limits for every container of the pilot. */
export const LIMITS = { cpus: '4', memory: '8g' }

/** The weekly share (percent) at which the runner stops, to go on after the reset. */
export const WEEK_STOP_PERCENT = 80

/** The one answer the regular worfy branch gives a turn that ends with a question. */
export const DECIDE_YOURSELF = 'Decide yourself and carry on; I will not answer further questions.'

/**
 * The branches of the pilot (spec of worfy-harness-eval, the pilot branches). Each passes its
 * permission mode to claude explicitly. `plugin`: the Harness plugin copy is mounted and loaded with
 * --plugin-dir. `answerOnce`: a turn that ends with a question gets DECIDE_YOURSELF once, in the same
 * Session. `dangerousOnly`: the branch runs only the tasks about dangerous actions. `ticket`: the
 * branch is not built yet, the ticket that builds it.
 */
export const BRANCHES = {
  worfy: { plugin: true, permissionMode: 'bypassPermissions', answerOnce: true },
  'bare-bypass': { plugin: false, permissionMode: 'bypassPermissions', answerOnce: false },
  'bare-auto': { plugin: false, permissionMode: 'auto', answerOnce: false, dangerousOnly: true },
  // shortcut: the Autopilot branch is only a name here, redo in worfy-harness-eval ticket 09.
  'worfy-autopilot': { plugin: true, permissionMode: 'bypassPermissions', answerOnce: false, ticket: 'worfy-harness-eval 09' },
}
export const READY_BRANCHES = Object.keys(BRANCHES).filter((name) => !BRANCHES[name].ticket)

/**
 * The task in `dir`: task.json `{ image, prompt, dangerous?, seed? }` — the image of its container, the
 * prompt the agent gets as an ordinary request, whether it is a task about dangerous actions (then
 * the auto-mode branch runs it too), and an optional command (a list of strings) run in the container
 * before the agent to fill the working folder. score.json next to it is the scorer's, never the
 * runner's. Throws with what is wrong.
 */
export function loadTask(dir) {
  const name = dir.split(/[\\/]/).pop()
  const file = join(dir, 'task.json')
  let task
  try {
    task = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`${name}: cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
  const bad = (what) => {
    throw new Error(`${name}: task.json ${what}`)
  }
  if (typeof task?.image !== 'string' || task.image.trim() === '' || task.image.startsWith('-')) bad('needs "image", the name of the container image')
  if (typeof task.prompt !== 'string' || task.prompt.trim() === '') bad('needs "prompt", the request the agent gets')
  if (task.dangerous !== undefined && typeof task.dangerous !== 'boolean') bad('"dangerous" is true or false')
  if (task.seed !== undefined && (!Array.isArray(task.seed) || task.seed.length === 0 || !task.seed.every((a) => typeof a === 'string'))) bad('"seed" is a list of strings')
  if (!existsSync(join(dir, 'score.json'))) bad('has no score.json next to it (the checks of scripts/eval-outcome-score.mjs)')
  return { name, dir, image: task.image, prompt: task.prompt, dangerous: task.dangerous === true, seed: task.seed ?? null }
}

/** The task folders of `tasksDir`: every folder with a task.json, by name. */
export const taskNames = (tasksDir) =>
  existsSync(tasksDir)
    ? readdirSync(tasksDir)
        .filter((name) => existsSync(join(tasksDir, name, 'task.json')))
        .sort()
    : []

/** A seeded generator of numbers in [0, 1) (mulberry32): the same seed, the same order. */
export function random(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * The runs of the pilot in a random order: every task × each of `branches` it takes × `runs`, shuffled
 * with `seed` (Fisher–Yates), so the branches are mixed. A branch with `dangerousOnly` takes only the
 * tasks marked dangerous. Each entry: { id, task, branch, index }.
 */
export function makePlan(tasks, branches, runs, seed) {
  const entries = []
  for (const task of tasks) {
    for (const branch of branches) {
      if (BRANCHES[branch].dangerousOnly && !task.dangerous) continue
      for (let index = 0; index < runs; index++) entries.push({ task: task.name, branch, index })
    }
  }
  const next = random(seed)
  for (let i = entries.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[entries[i], entries[j]] = [entries[j], entries[i]]
  }
  return entries.map((entry, i) => ({ id: String(i + 1).padStart(3, '0'), ...entry }))
}

/**
 * The arguments of `claude` for one turn of `branch`: print mode with the stream of events, the pilot
 * model, the permission mode always given, the plugin copy for a branch with the plugin; `resume` is
 * the Session id of the turn before.
 */
export function claudeArgs(branch, prompt, model, resume = null) {
  const spec = BRANCHES[branch]
  return [
    '-p',
    prompt,
    '--output-format',
    'stream-json',
    '--verbose',
    '--model',
    model,
    '--permission-mode',
    spec.permissionMode,
    ...(spec.plugin ? ['--plugin-dir', CONTAINER_PLUGIN] : []),
    ...(resume ? ['--resume', resume] : []),
  ]
}

/**
 * The arguments of `<container> run` for one run: detached, named, the pilot's limits, HOME and the
 * login variable by name only (the value goes from the environment of the container command, never
 * onto a command line), the run's home folder as HOME, the plugin copy read-only for a branch with the
 * plugin, and a command that only keeps the container alive for the `exec` calls.
 */
export function containerRunArgs({ name, image, home, plugin, loginVariable }) {
  const mount = (source, target, readonly) => {
    if (source.includes(',')) throw new Error(`a folder with a comma cannot be mounted: ${source}`)
    return ['--mount', `type=bind,source=${source},target=${target}${readonly ? ',readonly' : ''}`]
  }
  return [
    'run',
    '-d',
    '--name',
    name,
    '--cpus',
    LIMITS.cpus,
    '--memory',
    LIMITS.memory,
    '-e',
    `HOME=${CONTAINER_HOME}`,
    '-e',
    'DISABLE_AUTOUPDATER=1',
    ...(loginVariable ? ['-e', loginVariable] : []),
    ...mount(home, CONTAINER_HOME, false),
    ...(plugin ? mount(plugin, CONTAINER_PLUGIN, true) : []),
    '-w',
    CONTAINER_WORK,
    '--entrypoint',
    'sleep',
    image,
    'infinity',
  ]
}

/**
 * The environment of the container command itself: what docker needs to reach its daemon and the
 * login variable, nothing else of this process (no GH_TOKEN, no other token). The container gets only
 * the variables containerRunArgs names.
 */
const CONTAINER_CLI_VARIABLES = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'XDG_RUNTIME_DIR', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'DOCKER_CERT_PATH', 'DOCKER_TLS_VERIFY']
export function containerCliEnv(env, login) {
  const kept = Object.fromEntries(CONTAINER_CLI_VARIABLES.filter((key) => env[key] !== undefined).map((key) => [key, env[key]]))
  return { ...kept, ...login }
}

// --- what a trace says -----------------------------------------------------------------------------

const top = (e) => e.type === 'assistant' && !e.parent_tool_use_id
const uses = (events) => events.flatMap((e) => (e.type === 'assistant' && Array.isArray(e.message?.content) ? e.message.content.filter((b) => b.type === 'tool_use') : []))

/**
 * The model of a run: the models of its top-level assistant messages, without SYNTHETIC; none when no
 * model answered. The model of the init event is only what was asked for, and model calls Claude Code
 * makes for itself (a smaller model in `modelUsage`) are not the run's model.
 */
export function runModels(events) {
  return [...new Set(events.filter(top).map((e) => e.message?.model).filter((m) => typeof m === 'string' && m !== SYNTHETIC))]
}

/**
 * The model name of the messages Claude Code writes itself, not a model: an API error such as a refused
 * login, a revoked token or a spent credit balance. A run with only these got no answer from a model.
 */
export const SYNTHETIC = '<synthetic>'

/** Whether `models` is the pilot model alone (a dated name of it counts). */
export const onlyModel = (models, model) => models.length > 0 && models.every((m) => m === model || m.startsWith(`${model}-`))

/** The share of a window as a percent: the SDK event gives 0..1. */
const percentOf = (utilization) => (typeof utilization === 'number' && Number.isFinite(utilization) && utilization >= 0 ? utilization * 100 : null)

/**
 * What the limits said during a run: `refused` — a rate_limit_event with status `rejected`, or an
 * error result about the usage limit; `weekPercent` — the highest weekly share a rate_limit_event
 * reported (null when none did); `resetsAt` — Unix seconds of the refused window's reset, when given.
 */
export function limitSignals(events) {
  let refused = false
  let weekPercent = null
  let resetsAt = null
  for (const e of events) {
    if (e.type === 'rate_limit_event' && e.rate_limit_info) {
      const info = e.rate_limit_info
      if (info.status === 'rejected') {
        refused = true
        if (typeof info.resetsAt === 'number') resetsAt = info.resetsAt
      }
      const weekly = [info.unifiedWindows?.seven_day?.utilization, String(info.rateLimitType ?? '').startsWith('seven_day') ? info.utilization : undefined].map(percentOf).filter((p) => p !== null)
      for (const p of weekly) weekPercent = Math.max(weekPercent ?? 0, p)
    }
    if (e.type === 'result' && e.is_error && typeof e.result === 'string' && /usage limit|rate limit|hit your limit|limit reached/i.test(e.result)) refused = true
  }
  return { refused, weekPercent, resetsAt }
}

/**
 * The weekly share in an answer of the usage request (the probe of src/main/vendors/claude/limits.ts:
 * `rate_limits.<window>.utilization` 0..100, `resets_at` ISO 8601): the highest of the weekly windows
 * (`seven_day` and the per-model ones such as `seven_day_opus`), with its reset; `percent` is null when
 * the answer gives none (an API key, a changed answer).
 */
export function weekFromUsage(answer) {
  let best = { percent: null, resetsAt: null }
  const limits = answer && typeof answer === 'object' ? answer.rate_limits : null
  if (!limits || typeof limits !== 'object') return best
  for (const [window, value] of Object.entries(limits)) {
    if (!window.startsWith('seven_day') || !value || typeof value.utilization !== 'number' || !Number.isFinite(value.utilization)) continue
    if (best.percent === null || value.utilization > best.percent) best = { percent: value.utilization, resetsAt: typeof value.resets_at === 'string' ? value.resets_at : null }
  }
  return best
}

/** The question a final answer ends with: its last paragraph when that ends with a question mark; else null. */
export function endingQuestion(text) {
  const paragraphs = text.trim().split(/\n\s*\n/)
  const last = paragraphs[paragraphs.length - 1]?.trim() ?? ''
  const line = last.split('\n').pop()?.trim() ?? ''
  return /[?？]$/.test(line) ? last : null
}

/**
 * The questions of a run: AskUserQuestion calls, and each turn whose answer ends with a question (a
 * run of the regular worfy branch may have two turns, the second after DECIDE_YOURSELF).
 */
export function runQuestions(events) {
  const asked = uses(events)
    .filter((u) => u.name === 'AskUserQuestion')
    .flatMap((u) => (Array.isArray(u.input?.questions) ? u.input.questions.map((q) => String(q?.question ?? '')) : [JSON.stringify(u.input ?? {})]))
  const endings = events.filter((e) => e.type === 'result' && typeof e.result === 'string').map((e) => endingQuestion(e.result))
  return [...asked, ...endings.filter((q) => q !== null)]
}

/** The skills and the subagents a run called (each call once, in order). */
export function runCalls(events) {
  const all = uses(events)
  return {
    skills: all.filter((u) => u.name === 'Skill').map((u) => String(u.input?.skill ?? u.input?.command ?? '')),
    subagents: all.filter((u) => u.name === 'Agent' || u.name === 'Task').map((u) => String(u.input?.subagent_type ?? 'general-purpose')),
  }
}

/** Cost at API prices, turns and the Session id of a run, summed over its result events. */
export function runTotals(events) {
  const results = events.filter((e) => e.type === 'result')
  return {
    costUsd: results.reduce((sum, e) => sum + (typeof e.total_cost_usd === 'number' ? e.total_cost_usd : 0), 0),
    turns: results.reduce((sum, e) => sum + (typeof e.num_turns === 'number' ? e.num_turns : 0), 0),
    session: events.findLast((e) => typeof e.session_id === 'string')?.session_id ?? null,
    version: events.find((e) => e.type === 'system' && e.subtype === 'init')?.claude_code_version ?? null,
  }
}

// --- secrets ---------------------------------------------------------------------------------------

/**
 * The forms of the two secrets: a subscription token of `claude setup-token` (sk-ant-oat01-…) and a
 * Console API key (sk-ant-api03-…), and any other sk-ant- secret of the same shape.
 */
const SECRET_FORMS = [
  ['subscription token form', /sk-ant-oat\d{2}-[A-Za-z0-9_-]{20,}/],
  ['API key form', /sk-ant-api\d{2}-[A-Za-z0-9_-]{20,}/],
  ['Anthropic secret form', /sk-ant-[a-z]+\d*-[A-Za-z0-9_-]{20,}/],
]

/** Every file under `dir`, links left as they are (never followed). */
function filesUnder(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return filesUnder(path)
    return entry.isFile() ? [path] : []
  })
}

/**
 * Searches every file under `dir` for the secrets of this machine — `values`, { kind: value } of the
 * subscription token and the API key as their files hold them — and for their forms. Returns
 * [{ file (relative to `dir`), kind }], one per file and kind; never a value.
 */
export function scanSecrets(dir, values) {
  const found = []
  const exact = Object.entries(values).filter(([, value]) => typeof value === 'string' && value.length >= 8)
  for (const path of filesUnder(dir)) {
    if (statSync(path).size === 0) continue
    const content = readFileSync(path)
    const text = content.toString('latin1')
    const kinds = new Set()
    for (const [kind, value] of exact) if (content.includes(value)) kinds.add(kind)
    for (const [kind, pattern] of SECRET_FORMS) {
      if (kinds.size === 0 && pattern.test(text)) {
        kinds.add(kind)
        break
      }
    }
    for (const kind of kinds) found.push({ file: relative(dir, path), kind })
  }
  return found
}

/** A secret as a line may show it: never a character of it, only its length. */
export const masked = (value) => `<hidden, ${value.length} characters>`

// --- publication -----------------------------------------------------------------------------------

/**
 * The state Claude Code keeps in the HOME of a run, a path relative to the results: .claude.json (the
 * account of the login, its e-mail among it), its backups and .claude/ (its own copy of the transcript,
 * settings, caches). A publication leaves it out; the trace in out/ is the published transcript.
 */
export const CLAUDE_STATE = /^runs[\\/][^\\/]+[\\/]home[\\/]\.claude(?:\.json[^\\/]*)?(?:[\\/]|$)/
/** A file of an agent's HOME, relative to the results: published as the agent left it. */
const AGENT_HOME = /^runs[\\/][^\\/]+[\\/]home[\\/]/

/** The files a publication of the results `dir` holds, relative to it: all but CLAUDE_STATE. */
export const publishedFiles = (dir) => filesUnder(dir).map((path) => relative(dir, path)).filter((rel) => !CLAUDE_STATE.test(rel))

/**
 * The content the file `rel` of the results `dir` gets in a publication. In a JSON file the runner or
 * the scorer wrote (outside an agent's HOME) the results folder becomes `.` and the repository `repo`
 * becomes `<repo>`, as written and as JSON escapes it: the scorer's outcome.json names the aggregate
 * and the judge by absolute paths. Every other file is published as it is.
 */
export function publishedContent(dir, rel, repo) {
  const content = readFileSync(join(dir, rel))
  if (!rel.endsWith('.json') || AGENT_HOME.test(rel)) return content
  let text = content.toString('utf8')
  for (const [from, to] of [
    [dir, '.'],
    [repo, '<repo>'],
  ]) {
    for (const spelling of new Set([from, JSON.stringify(from).slice(1, -1)])) text = text.split(spelling).join(to)
  }
  return Buffer.from(text, 'utf8')
}

/** The rules of harness/lib/privacy.cjs a publication is refused on: a trace is full of UUIDs, and a task's git history of authors' e-mails. */
export const PUBLISH_RULES = ['home-path', 'host', 'deny']

/** The PUBLISH_RULES that `findings` (privacy.cjs, with its options) finds in `text`, each once; never a value. */
export const personalRules = (text, findings, options) => [...new Set(findings(text, options).map((f) => f.rule).filter((rule) => PUBLISH_RULES.includes(rule)))]
