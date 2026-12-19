// The trace excerpt of a failed run of `pnpm eval:harness` (worfy-polish ticket 251).
//
// `claude plugin eval` keeps no trace in its results: aggregate-result.json names each run's trace.jsonl in a
// temporary folder that is gone when the call ends, so a run that failed a regex grader on the trace could not be
// diagnosed. scripts/eval-harness.mjs passes --keep-temp to each call and, after it, calls writeTraceExcerpts: for
// every run with a failed grader of `type: regex` and `target: trace` it writes the tool calls of the run that such a
// grader reads — the `command` of every Bash call and the `file_path` of every Edit, Write and MultiEdit (the
// `notebook_path` of a NotebookEdit), of the agent and of its subagents — into trace-excerpts.json next to
// aggregate-result.json. Then removeKeptRuns removes the kept folders of all runs of the call.
//
// Every string of the excerpt is scrubbed (scrubber below) before it is written: the run's home folder and the
// owner's home folder become `~`, the rest of the kept folder `<run>`, the temporary folder of this process
// (/var/folders/…/T on macOS) `$TMPDIR`, and what harness/lib/privacy.cjs finds (a user
// name in a home path, a host name, a UUID, an e-mail, a token, a word of the personal list) is masked by maskText.
// The excerpt is capped: STEP_CHARS characters per string, the last MAX_STEPS steps per run, FILE_CHARS characters
// per file — a run past the cap is listed with its failed graders and no steps.
import { chmodSync, existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, hostname, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import process from 'node:process'
import { removeTree } from './remove-tree.mjs'

const privacy = createRequire(import.meta.url)('../harness/lib/privacy.cjs')

export const EXCERPT_FILE = 'trace-excerpts.json'
export const STEP_CHARS = 400
export const MAX_STEPS = 150
export const FILE_CHARS = 512 * 1024
const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

/** The names of the graders of `testCase` (a case of aggregate-result.json) that are regex graders of the trace. */
export function traceGraders(testCase) {
  const graders = Array.isArray(testCase?.graders) ? testCase.graders : []
  return new Set(
    graders
      .filter((g) => g?.type === 'regex' && (g.config?.target === 'trace' || g.config?.target?.source === 'trace'))
      .map((g) => g.name),
  )
}

/** Every run of `report` that failed a regex grader of the trace: { case, arm, run, failed, tracePath }. */
export function failedTraceRuns(report) {
  const found = []
  for (const testCase of Array.isArray(report?.cases) ? report.cases : []) {
    const names = traceGraders(testCase)
    if (names.size === 0) continue
    for (const [arm, runs] of Object.entries(testCase.arms ?? {})) {
      for (const [index, run] of (Array.isArray(runs) ? runs : []).entries()) {
        const failed = (Array.isArray(run?.graders) ? run.graders : []).filter((g) => names.has(g?.name) && g.passed !== true).map((g) => g.name)
        if (failed.length > 0) found.push({ case: testCase.name, arm, run: index, failed, tracePath: typeof run.tracePath === 'string' ? run.tracePath : '' })
      }
    }
  }
  return found
}

/** The events of a trace.jsonl; a line that is not JSON is skipped. */
function readEvents(path) {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .flatMap((line) => {
      try {
        return [JSON.parse(line)]
      } catch {
        return []
      }
    })
}

/**
 * The tool calls of a trace a regex grader of the trace reads: Bash commands and the paths of file edits, in order.
 * `who` is `agent` for a call of the session and `subagent` for one with a parent_tool_use_id.
 */
export function traceSteps(events) {
  const steps = []
  for (const event of events) {
    if (event?.type !== 'assistant' || !Array.isArray(event.message?.content)) continue
    const who = event.parent_tool_use_id ? 'subagent' : 'agent'
    for (const block of event.message.content) {
      if (block?.type !== 'tool_use') continue
      if (block.name === 'Bash' && typeof block.input?.command === 'string') steps.push({ who, tool: 'Bash', command: block.input.command })
      else if (FILE_TOOLS.has(block.name)) {
        const path = block.input?.file_path ?? block.input?.notebook_path
        if (typeof path === 'string') steps.push({ who, tool: block.name, file_path: path })
      }
    }
  }
  return steps
}

/** `path` as written, its real path when it exists, and each with and without the /private of macOS. */
function spellings(path) {
  const all = new Set([path])
  try {
    all.add(realpathSync(path))
  } catch {
    // A folder that is gone is still written in the trace as it was.
  }
  for (const one of [...all]) {
    if (one.startsWith('/private/')) all.add(one.slice('/private'.length))
    else if (one.startsWith('/')) all.add(`/private${one}`)
  }
  return [...all].filter((one) => one.length > 1)
}

/**
 * The scrub of one string: `homes` (the run's home folder, the owner's) become `~`, `roots` (the kept folder of the
 * run) `<run>` and `temps` (the temporary folder of this process, on macOS one per user) `$TMPDIR`, the longest
 * spelling first, then privacy.maskText with `hostname` and the words of `deny`.
 */
export function scrubber({ homes = [], roots = [], temps = [], hostname: host = '', deny = [] } = {}) {
  const swaps = [
    ...homes.flatMap((h) => spellings(h).map((s) => [s, '~'])),
    ...roots.flatMap((r) => spellings(r).map((s) => [s, '<run>'])),
    ...temps.flatMap((t) => spellings(t).map((s) => [s, '$TMPDIR'])),
  ].sort((a, b) => b[0].length - a[0].length)
  return (text) => {
    let out = text
    for (const [from, to] of swaps) out = out.split(from).join(to)
    return privacy.maskText(out, { hostname: host, deny })
  }
}

const cut = (text) => (text.length > STEP_CHARS ? `${text.slice(0, STEP_CHARS)}… (${text.length} characters)` : text)

/**
 * The kept folder of a run: the folder above out/ of its trace.jsonl; '' when the path is not absolute, has a `.` or
 * `..` part (`/tmp/../out/trace.jsonl` would name the root folder) or is not of that shape.
 */
export function keptRoot(tracePath) {
  if (typeof tracePath !== 'string' || !isAbsolute(tracePath) || tracePath.split(/[\\/]+/).some((part) => part === '.' || part === '..')) return ''
  if (basename(tracePath) !== 'trace.jsonl' || basename(dirname(tracePath)) !== 'out') return ''
  const root = dirname(dirname(tracePath))
  return root === dirname(root) ? '' : root
}

/**
 * The excerpt of one failed run (failedTraceRuns): its steps scrubbed and cut, or `error` when its trace cannot be
 * read. `owner` is the home folder to write as `~` besides the run's own, `temp` the temporary folder to write as
 * `$TMPDIR`, `host` and `deny` go to privacy.maskText.
 */
export function runExcerpt(failed, { owner = homedir(), host = hostname(), deny = [], temp = tmpdir() } = {}) {
  const head = { case: failed.case, arm: failed.arm, run: failed.run, failed: failed.failed }
  if (!failed.tracePath || !existsSync(failed.tracePath)) return { ...head, error: 'no trace at its tracePath (was the call run without --keep-temp?)' }
  const root = keptRoot(failed.tracePath)
  const scrub = scrubber({ homes: root ? [join(root, 'sealed', 'home'), join(root, 'home'), owner] : [owner], roots: root ? [root] : [], temps: [temp], hostname: host, deny })
  let steps
  try {
    steps = traceSteps(readEvents(failed.tracePath))
  } catch (error) {
    return { ...head, error: `its trace could not be read: ${scrub(error instanceof Error ? error.message : String(error))}` }
  }
  const shown = steps.slice(-MAX_STEPS).map((step) =>
    step.tool === 'Bash' ? { who: step.who, tool: step.tool, command: cut(scrub(step.command)) } : { who: step.who, tool: step.tool, file_path: cut(scrub(step.file_path)) },
  )
  return { ...head, ...(steps.length > shown.length ? { omitted: steps.length - shown.length } : {}), steps: shown }
}

/**
 * Writes trace-excerpts.json into `outputDir` for every run of its aggregate-result.json that failed a regex grader
 * of the trace. Returns { file, runs } or null when no run failed such a grader (no file then) or the report is
 * missing. `options`: { owner, host, deny } of runExcerpt; by default the home folder and host name of this machine
 * and the personal list of the Harness state folder `harnessHome`.
 */
export function writeTraceExcerpts(outputDir, { harnessHome = process.env.HARNESS_HOME || join(homedir(), '.claude', 'worfy-harness'), ...options } = {}) {
  let report
  try {
    report = JSON.parse(readFileSync(join(outputDir, 'aggregate-result.json'), 'utf8'))
  } catch {
    return null
  }
  const failed = failedTraceRuns(report)
  if (failed.length === 0) return null
  const deny = options.deny ?? privacy.personal(harnessHome).deny
  const runs = []
  let size = 0
  for (const one of failed) {
    const excerpt = runExcerpt(one, { ...options, deny })
    const length = JSON.stringify(excerpt).length
    if (size + length > FILE_CHARS) {
      runs.push({ case: one.case, arm: one.arm, run: one.run, failed: one.failed, error: `left out: the file reached its cap of ${FILE_CHARS} characters` })
      continue
    }
    size += length
    runs.push(excerpt)
  }
  const file = join(outputDir, EXCERPT_FILE)
  const note = 'The Bash commands and edited paths of each run that failed a regex grader of the trace (scripts/eval-trace-excerpt.mjs); home folders are ~, the kept run folder <run>, the temporary folder $TMPDIR, personal values masked.'
  writeFileSync(file, `${JSON.stringify({ note, runs }, null, 2)}\n`)
  return { file, runs: runs.length }
}

/** The temporary folders a kept run may lie in: the one of this process and /tmp, each as its real path. */
function tempParents() {
  return new Set(
    [tmpdir(), '/tmp'].flatMap((dir) => {
      try {
        return [realpathSync(dir)]
      } catch {
        return []
      }
    }),
  )
}

/**
 * Removes the kept folder of every run of the aggregate-result.json in `outputDir` (claude plugin eval --keep-temp):
 * only a folder of the shape <temp>/<name>/out/trace.jsonl (keptRoot) whose real path lies right inside a temporary
 * folder (a link there to a folder elsewhere is left). claude leaves the folder itself 0500 and its sealed/ 000: both are opened first. Returns
 * one line per folder it could not remove or left alone.
 */
export function removeKeptRuns(outputDir, parents = tempParents()) {
  let report
  try {
    report = JSON.parse(readFileSync(join(outputDir, 'aggregate-result.json'), 'utf8'))
  } catch {
    return []
  }
  const problems = []
  for (const testCase of Array.isArray(report?.cases) ? report.cases : []) {
    for (const runs of Object.values(testCase.arms ?? {})) {
      for (const run of Array.isArray(runs) ? runs : []) {
        const root = keptRoot(run?.tracePath)
        if (!root || !existsSync(root)) continue
        let real = ''
        try {
          real = realpathSync(root)
        } catch {
          // Gone meanwhile: nothing to remove.
        }
        if (!real || !parents.has(dirname(real))) {
          problems.push(`kept run left in place, not right inside a temporary folder: ${root}`)
          continue
        }
        try {
          chmodSync(real, 0o700)
          const sealed = join(real, 'sealed')
          if (lstatSync(sealed, { throwIfNoEntry: false })?.isDirectory()) chmodSync(sealed, 0o700)
          removeTree(real)
        } catch (error) {
          problems.push(`kept run not removed: ${root}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
  }
  return problems
}
