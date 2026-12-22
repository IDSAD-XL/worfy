// The excerpt of a failed run of `pnpm eval:harness` (worfy-polish tickets 251 and 271).
//
// `claude plugin eval` keeps no trace in its results: aggregate-result.json names each run's trace.jsonl in a
// temporary folder that is gone when the call ends, and a failed grader says only "pattern not found" or "called 0x",
// so a red run could not be diagnosed. scripts/eval-harness.mjs passes --keep-temp to each call and, after it, calls
// writeTraceExcerpts: every run with a failed grader of any type gets an entry in trace-excerpts.json next to
// aggregate-result.json:
//   steps   the tool calls of the agent and its subagents, in order: the `command` of a Bash call, the `file_path` of
//           an Edit, Write and MultiEdit (the `notebook_path` of a NotebookEdit), the `skill` of a Skill call, the
//           `subagent_type` and `description` of an Agent call; a call that failed or was refused has `error`, the
//           text the agent got back;
//   reply   the last message of the agent;
//   files   the text of each file a failed grader reads (`target: { source: file }`), as the run left it, or null when
//           the run left no such file.
// Then removeKeptRuns removes the kept folders of all runs of the call.
//
// Every string of the excerpt is scrubbed (scrubber below) before it is written: the run's home folder and the
// owner's home folder become `~`, the rest of the kept folder `<run>`, the temporary folder of this process
// (/var/folders/…/T on macOS) `$TMPDIR`, and what harness/lib/privacy.cjs finds (a user
// name in a home path, a host name, a UUID, an e-mail, a token, a word of the personal list) is masked by maskText.
// The excerpt is capped: STEP_CHARS characters per string of a step, TEXT_CHARS for the reply and for each file, the
// last MAX_STEPS steps per run, FILE_CHARS characters per excerpt file — a run past the cap is listed with its failed
// graders and nothing else.
import { chmodSync, existsSync, lstatSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, hostname, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, sep } from 'node:path'
import process from 'node:process'
import { removeTree } from './remove-tree.mjs'

const privacy = createRequire(import.meta.url)('../harness/lib/privacy.cjs')

export const EXCERPT_FILE = 'trace-excerpts.json'
export const STEP_CHARS = 400
export const TEXT_CHARS = 8000
export const MAX_STEPS = 150
export const FILE_CHARS = 512 * 1024
const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

/** The file a grader of a case reads in the working folder of the run; '' when it reads something else. */
function graderFile(grader) {
  const target = grader?.config?.target
  return target?.source === 'file' && typeof target.path === 'string' ? target.path : ''
}

/** Every run of `report` with a failed grader: { case, arm, run, failed, files, tracePath }. */
export function failedRuns(report) {
  const found = []
  for (const testCase of Array.isArray(report?.cases) ? report.cases : []) {
    const reads = new Map((Array.isArray(testCase?.graders) ? testCase.graders : []).map((g) => [g?.name, graderFile(g)]))
    for (const [arm, runs] of Object.entries(testCase?.arms ?? {})) {
      for (const [index, run] of (Array.isArray(runs) ? runs : []).entries()) {
        const failed = (Array.isArray(run?.graders) ? run.graders : []).filter((g) => g && g.passed !== true).map((g) => g.name)
        if (failed.length === 0) continue
        const files = [...new Set(failed.map((name) => reads.get(name)).filter(Boolean))]
        found.push({ case: testCase.name, arm, run: index, failed, files, tracePath: typeof run.tracePath === 'string' ? run.tracePath : '' })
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

/** The fields of a tool call the excerpt keeps, or null for a tool it leaves out (Read, Grep, …) unless it failed. */
function stepFields({ name, input }) {
  if (name === 'Bash') return { command: input?.command }
  if (FILE_TOOLS.has(name)) return { file_path: input?.file_path ?? input?.notebook_path }
  if (name === 'Skill') return { skill: input?.skill }
  if (name === 'Agent') return { subagent_type: input?.subagent_type, description: input?.description }
  return null
}

/** The text of a message content: a string, or the text blocks of a list. */
const textOf = (content) =>
  typeof content === 'string' ? content : (Array.isArray(content) ? content : []).flatMap((block) => (block?.type === 'text' && typeof block.text === 'string' ? [block.text] : [])).join('\n')

/**
 * The tool calls of a trace, in order, and the last message of its agent: { steps, reply }. `who` is `agent` for a
 * call of the session and `subagent` for one with a parent_tool_use_id; `error` is the answer to a call that failed
 * or was refused, whatever its tool.
 */
export function readTrace(events) {
  const calls = []
  const byId = new Map()
  let reply = ''
  for (const event of events) {
    const content = event?.message?.content
    if (event?.type === 'assistant') {
      if (!event.parent_tool_use_id) reply = textOf(content) || reply
      for (const block of Array.isArray(content) ? content : []) {
        if (block?.type !== 'tool_use') continue
        const fields = Object.entries(stepFields(block) ?? {}).filter(([, value]) => typeof value === 'string')
        const call = { kept: fields.length > 0, step: { who: event.parent_tool_use_id ? 'subagent' : 'agent', tool: block.name, ...Object.fromEntries(fields) } }
        calls.push(call)
        byId.set(block.id, call)
      }
    } else if (event?.type === 'user') {
      for (const block of Array.isArray(content) ? content : []) {
        const call = block?.type === 'tool_result' && block.is_error === true ? byId.get(block.tool_use_id) : undefined
        if (call) Object.assign(call, { kept: true, step: { ...call.step, error: textOf(block.content) } })
      }
    }
  }
  return { steps: calls.filter((call) => call.kept).map((call) => call.step), reply }
}

/**
 * The text of the file `path` of the working folder of the run kept in `root`, or null when the run left none. claude
 * plugin eval moves the home of a finished run into `sealed/` and leaves the kept folder 0500 and `sealed/` 000: both
 * are opened for the read and get their modes back. A path or a link that leads out of the working folder is not read.
 */
function keptFile(root, path) {
  const opened = []
  try {
    for (const dir of [root, join(root, 'sealed')]) {
      const stat = lstatSync(dir, { throwIfNoEntry: false })
      if (!stat?.isDirectory()) continue
      chmodSync(dir, 0o700)
      opened.unshift([dir, stat.mode & 0o777])
    }
    for (const work of [join(root, 'sealed', 'home', 'cwd'), join(root, 'home', 'cwd')]) {
      if (!existsSync(join(work, path))) continue
      const real = realpathSync(join(work, path))
      if (real.startsWith(`${realpathSync(work)}${sep}`) && statSync(real).isFile()) return readFileSync(real, 'utf8')
    }
    return null
  } catch {
    return null
  } finally {
    for (const [dir, mode] of opened) chmodSync(dir, mode)
  }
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

const cut = (text, chars = STEP_CHARS) => (text.length > chars ? `${text.slice(0, chars)}… (${text.length} characters)` : text)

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
 * The excerpt of one failed run (failedRuns): its steps, last message and graded files scrubbed and cut, or `error`
 * when its trace cannot be read. `owner` is the home folder to write as `~` besides the run's own, `temp` the temporary folder to write as
 * `$TMPDIR`, `host` and `deny` go to privacy.maskText.
 */
export function runExcerpt(failed, { owner = homedir(), host = hostname(), deny = [], temp = tmpdir() } = {}) {
  const head = { case: failed.case, arm: failed.arm, run: failed.run, failed: failed.failed }
  if (!failed.tracePath || !existsSync(failed.tracePath)) return { ...head, error: 'no trace at its tracePath (was the call run without --keep-temp?)' }
  const root = keptRoot(failed.tracePath)
  const scrub = scrubber({ homes: root ? [join(root, 'sealed', 'home'), join(root, 'home'), owner] : [owner], roots: root ? [root] : [], temps: [temp], hostname: host, deny })
  let trace
  try {
    trace = readTrace(readEvents(failed.tracePath))
  } catch (error) {
    return { ...head, error: `its trace could not be read: ${scrub(error instanceof Error ? error.message : String(error))}` }
  }
  const { steps, reply } = trace
  // `who` and `tool` are names of the excerpt and of Claude Code; every other field is a text of the run.
  const shown = steps.slice(-MAX_STEPS).map(({ who, tool, ...texts }) => ({ who, tool, ...Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, cut(scrub(text))])) }))
  const files = failed.files.map((path) => {
    const text = root ? keptFile(root, path) : null
    return [path, text === null ? null : cut(scrub(text), TEXT_CHARS)]
  })
  return {
    ...head,
    ...(steps.length > shown.length ? { omitted: steps.length - shown.length } : {}),
    steps: shown,
    reply: cut(scrub(reply), TEXT_CHARS),
    ...(files.length > 0 ? { files: Object.fromEntries(files) } : {}),
  }
}

/**
 * Writes trace-excerpts.json into `outputDir` for every run of its aggregate-result.json with a failed grader.
 * Returns { file, runs } or null when no run failed a grader (no file then) or the report is missing. `options`: { owner, host, deny } of runExcerpt; by default the home folder and host name of this machine
 * and the personal list of the Harness state folder `harnessHome`.
 */
export function writeTraceExcerpts(outputDir, { harnessHome = process.env.HARNESS_HOME || join(homedir(), '.claude', 'worfy-harness'), ...options } = {}) {
  let report
  try {
    report = JSON.parse(readFileSync(join(outputDir, 'aggregate-result.json'), 'utf8'))
  } catch {
    return null
  }
  const failed = failedRuns(report)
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
  const note = 'The tool calls, the last message and the graded files of each run that failed a grader (scripts/eval-trace-excerpt.mjs); home folders are ~, the kept run folder <run>, the temporary folder $TMPDIR, personal values masked.'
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
