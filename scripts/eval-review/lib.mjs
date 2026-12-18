// The pure part of the Reviewer experiment stand, `pnpm eval:review` (scripts/eval-review.mjs,
// worfy-adaptive-rules ticket 01): the arguments of a variant and of the budget, the sample and its
// labels, the seeded order of the runs, the brief and the arguments of `claude`, the reading of a
// `claude -p --output-format json` answer, the findings of a Reviewer answer and their match against
// the known defects of a PR, and the summary of the runs with the stop rule of the experiment.
// Importing this module runs nothing and touches no file.
import { random } from '../eval-pilot/lib.mjs'
import { KEY_VARIABLES, PILOT_MODEL } from '../eval-run-env.mjs'

/** The depths of a Reviewer brief a variant may name; `medium` when it names none. */
export const DEPTHS = ['low', 'medium', 'high']
export const DEFAULT_DEPTH = 'medium'

/** The highest --max-cost-usd the stand takes: a typo of a few zeros must not reach a paid call. */
export const COST_CEILING_USD = 300

/** How far, in lines, a finding may stand from the line of a known defect and still find it. */
export const LINE_TOLERANCE = 15

/** The severities that count: a `low` finding neither finds a known defect nor is a new one. */
export const COUNTED_SEVERITIES = ['high', 'med']

/** The statuses of a run that called claude and got no answer to score. */
export const FAILED_STATUSES = ['error', 'timeout', 'limit']

/** Which commit of a PR a snapshot checks out: its reviewed head or its base. */
export const SNAPSHOTS = ['head', 'base']

/**
 * The permission mode of every run. The brief launches one read-only Reviewer that runs the checks
 * of the snapshot itself; in print mode nobody answers a permission prompt, so any other mode would
 * refuse its commands. The same mode as the plugin branch of the pilot (scripts/eval-pilot/lib.mjs).
 */
export const PERMISSION_MODE = 'bypassPermissions'

/**
 * The setting sources of every run: the project's, never the user's. The user's settings may enable
 * an installed copy of the Harness next to the variant's copy, and they differ between machines; a
 * run of one variant must differ from a run of another only by the plugin copy and the depth.
 */
export const SETTING_SOURCES = 'project,local'

/**
 * The flag of `claude` that caps the cost of one call. A paid run needs it: the stand refuses to run
 * when `claude --help` does not list it.
 */
export const CALL_BUDGET_FLAG = '--max-budget-usd'

/** The flag that keeps a print-mode run out of the transcripts, passed when `claude --help` lists it. */
export const NO_PERSISTENCE_FLAG = '--no-session-persistence'

/**
 * The cap of one run when --max-run-usd is not given (never above --max-cost-usd). A run whose answer
 * names no cost is counted at the cap it was given.
 */
export const DEFAULT_RUN_USD = 3

/** The tools no run may use: a historical snapshot has nothing to push and nothing to post. */
export const DISALLOWED_TOOLS = ['Bash(git push:*)', 'Bash(gh:*)']

/**
 * Variables the child `claude` never gets: the API key variables (the runs go on the subscription
 * only), the GitHub tokens (a historical snapshot has nothing to post) and the variables of an eval
 * run that would point the Harness scripts at another state folder or git (harness/bin/profile).
 */
export const DROPPED_VARIABLES = [...KEY_VARIABLES, 'GH_TOKEN', 'GITHUB_TOKEN', 'EVAL_HARNESS_HOME', 'EVAL_GIT']

/**
 * `--max-cost-usd` from its text: a plain decimal above 0 and at most COST_CEILING_USD, else null.
 * Number() alone would also read `Infinity`, `0x10` and `1e9`.
 */
export function parseCost(text) {
  if (typeof text !== 'string' || !/^\d+(?:\.\d+)?$/.test(text)) return null
  const value = Number(text)
  return value > 0 && value <= COST_CEILING_USD ? value : null
}

/**
 * One `--variant <name>=<git ref>[:<depth>]`: { name, ref, depth }, or { error }. The name is the key
 * of the variant in the results; the depth is one of DEPTHS, DEFAULT_DEPTH when the text names none.
 */
export function parseVariant(text) {
  const at = text.indexOf('=')
  if (at <= 0) return { error: `--variant takes <name>=<git ref>[:<depth>], not "${text}"` }
  const name = text.slice(0, at)
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) return { error: `a variant name is letters, digits, ".", "_" and "-", not "${name}"` }
  let ref = text.slice(at + 1)
  let depth = DEFAULT_DEPTH
  const colon = ref.lastIndexOf(':')
  if (colon >= 0 && DEPTHS.includes(ref.slice(colon + 1))) {
    depth = ref.slice(colon + 1)
    ref = ref.slice(0, colon)
  }
  if (ref === '' || ref.startsWith('-') || /\s/.test(ref)) return { error: `variant ${name}: "${ref}" is not a git ref` }
  return { name, ref, depth }
}

/**
 * The control of the experiment among `variants`: the one named `control`, else the first given. The
 * share of known defects of every variant is counted against what the control found.
 */
export const controlOf = (variants) => (variants.find((v) => v.name === 'control') ?? variants[0]).name

/**
 * The PRs of the sample (scripts/eval-review/sample.json) with the labels of `--labels` over them:
 * a Map of PR number → { head, base, known, findings }. Both files have the shape
 * `{ "prs": { "<number>": { "known": [...], "head": "<sha>", "base": "<sha>", "findings": [...] } } }`;
 * a field of the labels replaces the same field of the sample. A known defect is `path:line`, `path`
 * (the file alone matches) or a list of such places, any of which finds it.
 */
export function mergeLabels(sample, labels = null) {
  const prs = new Map()
  for (const source of [sample, labels]) {
    if (source === null) continue
    if (!source || typeof source !== 'object' || !source.prs || typeof source.prs !== 'object') throw new Error('the file has no "prs" object')
    for (const [key, value] of Object.entries(source.prs)) {
      if (!/^\d+$/.test(key) || !value || typeof value !== 'object') throw new Error(`PR "${key}" is not a number with an object`)
      const pr = Number(key)
      prs.set(pr, { head: null, base: null, known: [], findings: [], ...prs.get(pr), ...value })
    }
  }
  for (const [pr, entry] of prs) {
    if (!Array.isArray(entry.known)) throw new Error(`PR ${pr}: "known" is not a list`)
    for (const sha of [entry.head, entry.base]) {
      if (sha !== null && (typeof sha !== 'string' || !/^[0-9a-f]{7,64}$/.test(sha))) throw new Error(`PR ${pr}: "${sha}" is not a commit SHA`)
    }
  }
  return prs
}

/**
 * The runs in a random order: every PR × every variant, shuffled with `seed` (Fisher–Yates over the
 * pilot's generator), so the variants are mixed. Each entry: { id, pr, variant }.
 */
export function makeRuns(prs, variants, seed) {
  const entries = []
  for (const pr of prs) for (const variant of variants) entries.push({ pr, variant: variant.name })
  const next = random(seed)
  for (let i = entries.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[entries[i], entries[j]] = [entries[j], entries[i]]
  }
  return entries.map((entry, i) => ({ id: String(i + 1).padStart(3, '0'), ...entry }))
}

/**
 * The brief of the control and of every variant: the main Session launches one `worfy:reviewer` with
 * the lens of correctness and the depth of the variant on the diff of the PR, and prints its answer.
 */
export function defaultBrief({ pr, base, head, worktree, depth, snapshot }) {
  return [
    'Launch exactly one subagent, the agent `worfy:reviewer`, through the Agent tool. Do not review the code yourself and launch no other agent.',
    'Give it this brief, word for word:',
    '',
    `Review depth: ${depth}. One reviewer, no sceptic agents.`,
    'Lens: correctness.',
    `Repository: ${worktree}`,
    `Diff: \`git diff ${base}..${head}\` in that folder, pull request #${pr}; the folder is a checkout of ${snapshot}.`,
    'The folder is a historical snapshot for an experiment: read the code and run checks only; change no file, post nothing to GitHub, open no pull request.',
    '',
    'When it answers, print its answer exactly as it came, as your whole final answer.',
  ].join('\n')
}

/** The text of a `--brief` file with `<pr>`, `<base>`, `<head>`, `<worktree>` and `<depth>` put in. */
export function fillBrief(text, values) {
  return text.replace(/<(pr|base|head|worktree|depth)>/g, (_, key) => String(values[key]))
}

/**
 * The arguments of `claude` for one run: print mode with one JSON answer, the pilot model, the
 * permission mode and the setting sources above, DISALLOWED_TOOLS, the variant's plugin copy, the cap
 * of the call (`capUsd`) and, with `noPersistence`, NO_PERSISTENCE_FLAG.
 */
export function claudeArgs({ brief, pluginDir, capUsd, noPersistence = false }) {
  return [
    '-p',
    brief,
    '--output-format',
    'json',
    '--model',
    PILOT_MODEL,
    '--permission-mode',
    PERMISSION_MODE,
    '--setting-sources',
    SETTING_SOURCES,
    '--disallowedTools',
    ...DISALLOWED_TOOLS,
    '--plugin-dir',
    pluginDir,
    CALL_BUDGET_FLAG,
    capUsd.toFixed(2),
    ...(noPersistence ? [NO_PERSISTENCE_FLAG] : []),
  ]
}

/**
 * The environment of a child `claude`: `env` without DROPPED_VARIABLES, with the Harness state in
 * `harnessHome` (the hooks of the variant's plugin write there, and harness/hooks/gh-token-env.mjs
 * reads the project's GitHub account there: the stand's copy has none), the gh configuration in the
 * empty `ghConfigDir` (no hosts.yml), and `remote.origin.pushurl` set to
 * `pushUrl`, a path that is not a repository, through GIT_CONFIG_COUNT after any entries `env`
 * already has. A new object.
 */
export function runEnv(env, { harnessHome, ghConfigDir, pushUrl }) {
  const out = Object.fromEntries(Object.entries(env).filter(([key]) => !DROPPED_VARIABLES.includes(key)))
  const count = /^\d+$/.test(out.GIT_CONFIG_COUNT ?? '') ? Number(out.GIT_CONFIG_COUNT) : 0
  return {
    ...out,
    HARNESS_HOME: harnessHome,
    GH_CONFIG_DIR: ghConfigDir,
    GIT_CONFIG_COUNT: String(count + 1),
    [`GIT_CONFIG_KEY_${count}`]: 'remote.origin.pushurl',
    [`GIT_CONFIG_VALUE_${count}`]: pushUrl,
  }
}

/**
 * The budget before a run: it goes when what is spent plus the dearest run so far stays within
 * `limit`. { go, remaining } — remaining is what is left of the limit, never below 0.
 */
export function budgetAllows(spent, dearest, limit) {
  const remaining = Math.max(0, limit - spent)
  return { go: spent < limit && spent + dearest <= limit, remaining }
}

const sum = (values) => values.reduce((total, n) => total + (typeof n === 'number' && Number.isFinite(n) ? n : 0), 0)

/**
 * The answer of `claude -p --output-format json`: { text, subtype, isError, costUsd, durationMs, tokens }, or
 * null when stdout holds no JSON object. The tokens are those of `modelUsage` (every model of the run,
 * subagents too) when the answer has it, else those of `usage`; costUsd is `total_cost_usd`, the price
 * at API rates whoever pays.
 */
export function readAnswer(stdout) {
  let answer
  try {
    answer = JSON.parse(stdout.trim().split('\n').filter(Boolean).at(-1) ?? '')
  } catch {
    return null
  }
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return null
  const models = answer.modelUsage && typeof answer.modelUsage === 'object' ? Object.values(answer.modelUsage) : []
  const usage = answer.usage && typeof answer.usage === 'object' ? answer.usage : {}
  const tokens =
    models.length > 0
      ? {
          input: sum(models.map((m) => m?.inputTokens)),
          output: sum(models.map((m) => m?.outputTokens)),
          cache_read: sum(models.map((m) => m?.cacheReadInputTokens)),
          cache_creation: sum(models.map((m) => m?.cacheCreationInputTokens)),
        }
      : {
          input: sum([usage.input_tokens]),
          output: sum([usage.output_tokens]),
          cache_read: sum([usage.cache_read_input_tokens]),
          cache_creation: sum([usage.cache_creation_input_tokens]),
        }
  const subtype = typeof answer.subtype === 'string' ? answer.subtype : null
  return {
    text: typeof answer.result === 'string' ? answer.result : '',
    subtype,
    // An error result of the SDK (SDKResultError: error_during_execution, error_max_budget_usd, …) is an error even with is_error false.
    isError: answer.is_error === true || (subtype?.startsWith('error') ?? false),
    costUsd: typeof answer.total_cost_usd === 'number' && Number.isFinite(answer.total_cost_usd) ? answer.total_cost_usd : null,
    durationMs: typeof answer.duration_ms === 'number' ? answer.duration_ms : null,
    tokens: { ...tokens, total: tokens.input + tokens.output + tokens.cache_read + tokens.cache_creation },
  }
}

/** A finding line of a Reviewer answer (harness/agents/reviewer.md, "Answer format"), bullets and backticks allowed. */
const FINDING = /^\s*(?:[-*•]\s+)?(?:\*\*)?`?([^\s`:*]+):(\d+)(?:[-–]\d+)?`?:?(?:\*\*)?\s*\[(high|med|low)\]\s*(.*)$/

/** The findings of a Reviewer answer: one { path, line, severity, text } per line in the answer format. */
export function parseFindings(answer) {
  const findings = []
  for (const line of answer.split('\n')) {
    const match = FINDING.exec(line)
    if (match) findings.push({ path: match[1], line: Number(match[2]), severity: match[3], text: line.trim() })
  }
  return findings
}

/** A place of a known defect: `path:line` or `path`. */
export function parsePlace(text) {
  const match = /^(.*?)(?::(\d+))?$/.exec(text.trim())
  return { path: match[1], line: match[2] === undefined ? null : Number(match[2]) }
}

const clean = (path) => path.replace(/\\/g, '/').replace(/^\.\//, '')

/** Whether one path is the other or ends with it at a folder boundary: `src/a/b.ts` and `b.ts`, `a/b.ts`. */
export function sameFile(a, b) {
  const [x, y] = [clean(a), clean(b)]
  return x === y || x.endsWith(`/${y}`) || y.endsWith(`/${x}`)
}

/**
 * Whether `finding` finds the known `defect` (a place or a list of places): it is `high` or `med`,
 * names the same file and, when the place has a line, a line no more than LINE_TOLERANCE away.
 */
export function finds(finding, defect) {
  if (!COUNTED_SEVERITIES.includes(finding.severity)) return false
  return (Array.isArray(defect) ? defect : [defect]).some((text) => {
    const place = parsePlace(text)
    return sameFile(finding.path, place.path) && (place.line === null || Math.abs(finding.line - place.line) <= LINE_TOLERANCE)
  })
}

/**
 * The score of one answer against the known defects of its PR: the indexes of the defects found and
 * missed, and the new findings — every `high` and `med` finding that finds no known defect.
 */
export function scoreAnswer(answer, known) {
  const findings = parseFindings(answer)
  const found = []
  const missed = []
  known.forEach((defect, index) => (findings.some((f) => finds(f, defect)) ? found : missed).push(index))
  const fresh = findings.filter((f) => COUNTED_SEVERITIES.includes(f.severity) && !known.some((defect) => finds(f, defect)))
  return { found, missed, new: fresh }
}

/**
 * The summary of the counted runs (status `counted`, with `found`) for each variant: the known
 * defects it found, those the control found, the ones of these it lost, the share of them it kept,
 * its new findings, tokens, cost and time. Only the PRs both it and the control have a counted run of
 * enter the comparison. `stop` lists `stop: <variant>` for a variant that lost more than one of every
 * ten known defects the control found.
 *
 * A failed run (FAILED_STATUSES) leaves its PR out of that comparison, so a variant that fails where
 * the defects are would keep a full share. Such a variant gets no verdict to keep:
 * `incomplete: <variant> <n>`, n its failed runs on PRs where the control found a known defect; for
 * the control, its failed runs on PRs with a known defect, which leave those PRs out for every
 * variant. An `env-failed` run is the snapshot's failure, the same for every variant, and stays out.
 */
export function summarize(runs, variants, control) {
  const counted = runs.filter((r) => r.status === 'counted' && Array.isArray(r.found))
  const keys = (name) => new Map(counted.filter((r) => r.variant === name).map((r) => [r.pr, new Set(r.found.map((i) => `${r.pr}#${i}`))]))
  const controlKeys = keys(control)
  const out = {}
  const stop = []
  const incomplete = []
  for (const { name } of variants) {
    const failedRuns = runs.filter(
      (r) => r.variant === name && FAILED_STATUSES.includes(r.status) && (name === control ? (r.known?.length ?? 0) > 0 : (controlKeys.get(r.pr)?.size ?? 0) > 0),
    ).length
    if (failedRuns > 0) incomplete.push(`incomplete: ${name} ${failedRuns}`)
    const mine = counted.filter((r) => r.variant === name)
    const own = keys(name)
    let controlFound = 0
    let kept = 0
    for (const [pr, found] of own) {
      const theirs = controlKeys.get(pr)
      if (!theirs) continue
      controlFound += theirs.size
      for (const key of theirs) if (found.has(key)) kept++
    }
    const lost = controlFound - kept
    const all = runs.filter((r) => r.variant === name)
    out[name] = {
      runs: mine.length,
      known_found: mine.reduce((n, r) => n + r.found.length, 0),
      control_found: controlFound,
      lost,
      share: controlFound === 0 ? null : kept / controlFound,
      new: mine.reduce((n, r) => n + r.new.length, 0),
      cost_usd: sum(all.map((r) => r.cost_usd)),
      tokens: sum(all.map((r) => r.tokens?.total)),
      duration_ms: sum(all.map((r) => r.duration_ms)),
      incomplete: failedRuns,
    }
    if (name !== control && lost * 10 > controlFound) stop.push(`stop: ${name}`)
  }
  return { variants: out, stop, incomplete }
}
