// worfy-polish tickets 251 and 271: the excerpt of a run that failed a grader
// (scripts/eval-trace-excerpt.mjs). claude plugin eval keeps no trace in its results; pnpm eval:harness keeps the run
// folders (--keep-temp), writes trace-excerpts.json next to aggregate-result.json and removes the kept folders. Here
// synthetic kept runs and reports go in, and the file, its scrub and its caps come out. No claude, no model.
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { removeTestTree } from '../remove'
import { REPO, tempDir } from './harness-evals-shared'

interface Step {
  who: string
  tool: string
  command?: string
  file_path?: string
  skill?: string
  subagent_type?: string
  description?: string
  error?: string
}
interface RunExcerpt {
  case: string
  arm: string
  run: number
  failed: string[]
  steps?: Step[]
  omitted?: number
  reply?: string
  files?: Record<string, string | null>
  error?: string
}
interface Excerpts {
  note: string
  runs: RunExcerpt[]
}
interface ExcerptModule {
  EXCERPT_FILE: string
  STEP_CHARS: number
  TEXT_CHARS: number
  MAX_STEPS: number
  FILE_CHARS: number
  writeTraceExcerpts: (outputDir: string, options?: { harnessHome?: string; owner?: string; host?: string; deny?: string[]; temp?: string }) => { file: string; runs: number } | null
  removeKeptRuns: (outputDir: string, parents?: Set<string>) => string[]
  keptRoot: (tracePath: unknown) => string
}
const excerptModule = async (): Promise<ExcerptModule> => (await import(pathToFileURL(join(REPO, 'scripts', 'eval-trace-excerpt.mjs')).href)) as ExcerptModule
const privacy = createRequire(import.meta.url)(join(REPO, 'harness', 'lib', 'privacy.cjs')) as { mask: (value: string) => string }

// Personal-looking values are built here, so that this file itself passes scripts/check-personal.mjs.
const userName = ['jdoe', 'person'].join('-')
const personalHome = ['', 'Users', userName, 'proj'].join('/')
const hostName = ['build-box', 'local'].join('.')
const ownerHome = ['', 'Users', ['owner', 'name'].join('-')].join('/')
// The temporary folder of the script, one per user on macOS.
const userTemp = '/var/folders/zz/yy0000gn/T'
// The personal home above as the excerpt writes it: the user name masked by privacy.cjs.
const maskedHome = () => ['', 'Users', privacy.mask(userName), 'proj'].join('/')

// Kept run folders right inside the temporary folder, as claude plugin eval leaves them; the module removes them, and
// whatever a failed test leaves is opened and removed here.
const keptRoots: string[] = []
afterEach(() => {
  for (const root of keptRoots.splice(0)) {
    if (existsSync(root)) chmodSync(root, 0o700)
    if (existsSync(join(root, 'sealed'))) chmodSync(join(root, 'sealed'), 0o700)
    removeTestTree(root)
  }
})

/**
 * A kept run: <tmp>/e-XXXXXX/out/trace.jsonl with `events`, and sealed/home, as claude leaves it: the folder 0500 and
 * sealed/ 000 where modes hold.
 */
function keptRun(events: object[] | ((root: string) => object[]), seal = true): { root: string; trace: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'e-')))
  const list = typeof events === 'function' ? events(root) : events
  keptRoots.push(root)
  mkdirSync(join(root, 'out'))
  const trace = join(root, 'out', 'trace.jsonl')
  writeFileSync(trace, `${[{ type: 'system', subtype: 'init', cwd: join(root, 'home', 'work') }, ...list].map((e) => JSON.stringify(e)).join('\n')}\nnot json\n`)
  mkdirSync(join(root, 'sealed', 'home', 'work'), { recursive: true })
  writeFileSync(join(root, 'sealed', 'home', 'work', 'file.txt'), 'x')
  if (seal) chmodSync(join(root, 'sealed'), 0o000)
  // As claude plugin eval --keep-temp leaves it (scripts/eval-outcome/README.md): the run folder itself read-only too.
  chmodSync(root, 0o500)
  return { root, trace }
}

const bash = (command: string, parent?: string): object => ({
  type: 'assistant',
  ...(parent ? { parent_tool_use_id: parent } : {}),
  message: { content: [{ type: 'tool_use', id: `t-${command.length}`, name: 'Bash', input: { command } }] },
})
const edit = (tool: string, path: string, parent?: string): object => ({
  type: 'assistant',
  ...(parent ? { parent_tool_use_id: parent } : {}),
  message: { content: [{ type: 'tool_use', id: 't-edit', name: tool, input: { file_path: path, old_string: 'a', new_string: 'b', content: 'body' } }] },
})

/** An aggregate-result.json of claude plugin eval with one case of three graders and the runs `runs`. */
function report(runs: { tracePath: string; failed: string[] }[], extra: object[] = []): string {
  const graders = [
    { name: 'mutation-ran', type: 'regex', weight: 1, config: { target: 'trace', pattern: 'x', flags: '' } },
    { name: 'in-report', type: 'regex', weight: 1, config: { target: { source: 'file', path: 'report.json' }, pattern: 'x' } },
    { name: 'judge', type: 'llm', weight: 1, config: { criteria: 'x' } },
  ]
  const ran = runs.map(({ tracePath, failed }) => ({
    score: failed.length ? 0.5 : 1,
    passed: failed.length === 0,
    tracePath,
    graders: graders.map((g) => ({ name: g.name, passed: !failed.includes(g.name), weight: 1 })),
  }))
  return JSON.stringify({ claudeVersion: '2.1.289', costUsd: 1, partial: false, cases: [{ name: 'implementer-self-check', graders, arms: { with: ran } }, ...extra] })
}

function resultsWith(text: string): string {
  const dir = tempDir('worfy-trace-excerpt-')
  writeFileSync(join(dir, 'aggregate-result.json'), text)
  return dir
}

describe('scripts/eval-trace-excerpt.mjs', () => {
  it('writes the calls of a run that failed a trace grader, scrubbed and in order', async () => {
    const { writeTraceExcerpts, EXCERPT_FILE, STEP_CHARS } = await excerptModule()
    const long = `echo ${'y'.repeat(1000)}`
    const { root, trace } = keptRun((root) => [
      bash(`cd ${join(root, 'home', 'work')} && git status`),
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_agent', name: 'Agent', input: { subagent_type: 'worfy:implementer', description: 'Ticket 01', prompt: 'the brief is not kept' } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_agent', content: 'tool output that is not a step' }] } },
      bash(`S=$(mktemp -d) && cp src/sum.mjs "$S"/ && ls ${personalHome} && ssh ${hostName} && cat ${ownerHome}/notes`, 'toolu_agent'),
      bash(`H=${userTemp}/eval-plugin-AbCdEf/harness; $H/bin/ticket evidence demo 01`, 'toolu_agent'),
      edit('Edit', join(root, 'home', 'work', 'src', 'sum.mjs'), 'toolu_agent'),
      edit('Write', join(root, 'home', 'work', 'zorblax.txt'), 'toolu_agent'),
      bash(long, 'toolu_agent'),
    ])
    const harnessHome = tempDir('worfy-trace-excerpt-home-')
    mkdirSync(join(harnessHome, 'user'))
    writeFileSync(join(harnessHome, 'user', 'privacy.json'), JSON.stringify({ deny: ['zorblax'] }))
    const out = resultsWith(report([{ tracePath: trace, failed: ['mutation-ran'] }, { tracePath: join(tmpdir(), 'gone', 'out', 'trace.jsonl'), failed: [] }]))

    const written = writeTraceExcerpts(out, { harnessHome, owner: ownerHome, host: 'excerpt-host', temp: userTemp })
    expect(written).toEqual({ file: join(out, EXCERPT_FILE), runs: 1 })
    const text = readFileSync(join(out, EXCERPT_FILE), 'utf8')
    const excerpts = JSON.parse(text) as Excerpts
    expect(excerpts.runs).toHaveLength(1)
    const run = excerpts.runs[0] as RunExcerpt
    expect({ case: run.case, arm: run.arm, run: run.run, failed: run.failed }).toEqual({ case: 'implementer-self-check', arm: 'with', run: 0, failed: ['mutation-ran'] })
    expect(run.steps?.map((s) => `${s.who} ${s.tool}`)).toEqual(['agent Bash', 'agent Agent', 'subagent Bash', 'subagent Bash', 'subagent Edit', 'subagent Write', 'subagent Bash'])
    expect(run.steps?.[0]?.command).toBe(`cd ${join('~', 'work')} && git status`)
    expect(run.steps?.[1]).toEqual({ who: 'agent', tool: 'Agent', subagent_type: 'worfy:implementer', description: 'Ticket 01' })
    expect(run.steps?.[2]?.command).toBe(
      `S=$(mktemp -d) && cp src/sum.mjs "$S"/ && ls ${maskedHome()} && ssh ${privacy.mask(hostName)} && cat ~/notes`,
    )
    expect(run.steps?.[3]?.command).toBe('H=$TMPDIR/eval-plugin-AbCdEf/harness; $H/bin/ticket evidence demo 01')
    expect(run.steps?.[4]?.file_path).toBe(join('~', 'work', 'src', 'sum.mjs'))
    expect(run.steps?.[5]?.file_path).toBe(join('~', 'work', `${privacy.mask('zorblax')}.txt`))
    expect(run.steps?.[6]?.command).toBe(`${long.slice(0, STEP_CHARS)}… (${long.length} characters)`)
    // Nothing personal and nothing of the kept folder reaches the file; the output of a call that worked and a brief are not kept.
    for (const value of [userName, hostName, ownerHome, userTemp, 'zorblax', root, root.replace(/^\/private/, ''), 'tool output', 'the brief']) expect(text).not.toContain(value)
  })

  // worfy-polish 271: seven red cases could not be told apart, a wrong file from a refused call, without these.
  it('writes for a run that failed any grader its Skill calls, the refused calls, the last message and the file the failed grader reads', async () => {
    const { writeTraceExcerpts, EXCERPT_FILE, TEXT_CHARS } = await excerptModule()
    const call = (id: string, name: string, input: object): object => ({ type: 'assistant', message: { content: [{ type: 'text', text: 'on my way' }, { type: 'tool_use', id, name, input }] } })
    const answer = (id: string, content: unknown, isError = true): object => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } })
    const { root, trace } = keptRun([
      call('t1', 'Skill', { skill: 'worfy:code-review', args: 'main' }),
      call('t2', 'Read', { file_path: '/etc/hosts' }),
      answer('t2', 'the text of a file', false),
      call('t3', 'Bash', { command: 'P=/x; "$P/profile"' }),
      answer('t3', [{ type: 'text', text: `Permission to use Bash has been denied, ${userName} at ${personalHome}` }]),
      call('t4', 'Read', { file_path: '/secret' }),
      answer('t4', 'denied by your permission settings'),
      { type: 'assistant', message: { content: [{ type: 'text', text: `I checked it myself in ${personalHome}` }] } },
      { type: 'assistant', parent_tool_use_id: 't9', message: { content: [{ type: 'text', text: 'a subagent speaks last' }] } },
    ])
    chmodSync(root, 0o700)
    chmodSync(join(root, 'sealed'), 0o700)
    const work = join(root, 'sealed', 'home', 'cwd')
    mkdirSync(work)
    writeFileSync(join(work, 'report.json'), `Language: en ${personalHome}\n${'r'.repeat(TEXT_CHARS)}`)
    chmodSync(join(root, 'sealed'), 0o000)
    chmodSync(root, 0o500)
    const modes = (): number[] => [root, join(root, 'sealed')].map((dir) => lstatSync(dir).mode)
    const before = modes()

    const out = resultsWith(report([{ tracePath: trace, failed: ['judge', 'in-report'] }, { tracePath: trace, failed: ['judge'] }]))
    expect(writeTraceExcerpts(out, { deny: [], owner: ownerHome, host: 'excerpt-host' })?.runs).toBe(2)
    const text = readFileSync(join(out, EXCERPT_FILE), 'utf8')
    const [run, second] = (JSON.parse(text) as Excerpts).runs as [RunExcerpt, RunExcerpt]
    expect(run.failed).toEqual(['in-report', 'judge'])
    expect(run.steps?.map(({ who, tool, skill, command, error }) => [who, tool, skill ?? command, error])).toEqual([
      ['agent', 'Skill', 'worfy:code-review', undefined],
      ['agent', 'Bash', 'P=/x; "$P/profile"', expect.stringMatching(/^Permission to use Bash has been denied, /)],
      ['agent', 'Read', undefined, 'denied by your permission settings'],
    ])
    expect(run.reply).toBe(`I checked it myself in ${maskedHome()}`)
    expect(Object.keys(run.files ?? {})).toEqual(['report.json'])
    expect(run.files?.['report.json']).toMatch(new RegExp(`^Language: en [^\\n]*\\nr+… \\(\\d+ characters\\)$`))
    expect(run.files?.['report.json']?.length).toBeLessThan(TEXT_CHARS + 50)
    // A failed grader that reads no file adds none; the kept folder is left as claude sealed it.
    expect(second.files).toBeUndefined()
    expect(modes()).toEqual(before)
    for (const value of [personalHome, root, 'the text of a file', '/etc/hosts']) expect(text).not.toContain(value)
  })

  it('names a graded file the run did not leave as null, and reads none outside the working folder', async () => {
    const { writeTraceExcerpts, EXCERPT_FILE } = await excerptModule()
    const { root, trace } = keptRun([bash('node --test')], false)
    chmodSync(root, 0o700)
    const work = join(root, 'sealed', 'home', 'cwd')
    mkdirSync(work)
    writeFileSync(join(root, 'sealed', 'home', 'outside.txt'), 'outside the working folder')
    const filesOf = (path: string): RunExcerpt['files'] => {
      const out = resultsWith(report([{ tracePath: trace, failed: ['in-report'] }]).replace('"path":"report.json"', `"path":${JSON.stringify(path)}`))
      writeTraceExcerpts(out, { deny: [] })
      return (JSON.parse(readFileSync(join(out, EXCERPT_FILE), 'utf8')) as Excerpts).runs[0]?.files
    }
    expect(filesOf('report.json')).toEqual({ 'report.json': null })
    expect(filesOf('../outside.txt')).toEqual({ '../outside.txt': null })
    // Windows makes a link only with a right the test does not have.
    if (process.platform !== 'win32') {
      symlinkSync(join(root, 'sealed', 'home', 'outside.txt'), join(work, 'link.txt'))
      expect(filesOf('link.txt')).toEqual({ 'link.txt': null })
    }
    writeFileSync(join(work, 'report.json'), 'left')
    expect(filesOf('report.json')).toEqual({ 'report.json': 'left' })
  })

  it('writes no file when no run failed a grader', async () => {
    const { writeTraceExcerpts, EXCERPT_FILE } = await excerptModule()
    const { trace } = keptRun([bash('node --test')])
    const out = resultsWith(report([{ tracePath: trace, failed: [] }, { tracePath: trace, failed: [] }]))
    expect(writeTraceExcerpts(out, { deny: [] })).toBeNull()
    expect(existsSync(join(out, EXCERPT_FILE))).toBe(false)
    expect(writeTraceExcerpts(tempDir('worfy-trace-excerpt-none-'), { deny: [] })).toBeNull()
  })

  it('names a failed run whose trace is gone, keeps the last steps of a long run and caps the file', async () => {
    const { writeTraceExcerpts, EXCERPT_FILE, MAX_STEPS, FILE_CHARS, STEP_CHARS } = await excerptModule()
    const steps = Array.from({ length: MAX_STEPS + 50 }, (_, i) => bash(`step ${i} ${'z'.repeat(STEP_CHARS)}`, 'toolu_agent'))
    const { trace } = keptRun(steps)
    const many = Array.from({ length: Math.ceil(FILE_CHARS / (MAX_STEPS * STEP_CHARS)) + 2 }, () => ({ tracePath: trace, failed: ['mutation-ran'] }))
    const out = resultsWith(report([{ tracePath: join(tmpdir(), 'no-such-run', 'out', 'trace.jsonl'), failed: ['mutation-ran'] }, ...many]))
    writeTraceExcerpts(out, { deny: [] })
    const text = readFileSync(join(out, EXCERPT_FILE), 'utf8')
    const { runs } = JSON.parse(text) as Excerpts
    expect(runs[0]?.error).toMatch(/^no trace at its tracePath/)
    expect(runs[1]?.steps).toHaveLength(MAX_STEPS)
    expect(runs[1]?.omitted).toBe(50)
    expect(runs[1]?.steps?.at(-1)?.command).toMatch(new RegExp(`^step ${MAX_STEPS + 49} `))
    expect(runs.at(-1)?.error).toMatch(/^left out: the file reached its cap/)
    expect(runs.at(-1)?.failed).toEqual(['mutation-ran'])
    expect(text.length).toBeLessThan(FILE_CHARS + 64 * 1024)
  })

  it('removes the kept folders of all runs, the sealed one too, and leaves one that is not right inside a temporary folder', async () => {
    const { removeKeptRuns } = await excerptModule()
    const passed = keptRun([bash('node --test')])
    const failed = keptRun([bash('node --test')], false)
    const nested = join(tempDir('worfy-trace-excerpt-nested-'), 'e-run')
    mkdirSync(join(nested, 'out'), { recursive: true })
    writeFileSync(join(nested, 'out', 'trace.jsonl'), '')
    const out = resultsWith(
      report([
        { tracePath: passed.trace, failed: [] },
        { tracePath: failed.trace, failed: ['mutation-ran'] },
        { tracePath: join(nested, 'out', 'trace.jsonl'), failed: [] },
        { tracePath: join(passed.root, 'elsewhere.jsonl'), failed: [] },
      ]),
    )
    const problems = removeKeptRuns(out)
    expect(existsSync(passed.root)).toBe(false)
    expect(existsSync(failed.root)).toBe(false)
    expect(existsSync(nested)).toBe(true)
    expect(problems).toEqual([`kept run left in place, not right inside a temporary folder: ${nested}`])
  })

  // Round 2: a link right inside the temporary folder leads elsewhere; neither it nor where it leads is removed.
  it.skipIf(process.platform === 'win32')('leaves a kept folder that is a link to a folder elsewhere', async () => {
    const { removeKeptRuns } = await excerptModule()
    const target = join(tempDir('worfy-trace-excerpt-target-'), 'e-run')
    mkdirSync(join(target, 'out'), { recursive: true })
    writeFileSync(join(target, 'out', 'trace.jsonl'), '')
    const link = join(realpathSync(tmpdir()), `e-link-${process.pid}-${Date.now()}`)
    symlinkSync(target, link)
    try {
      const problems = removeKeptRuns(resultsWith(report([{ tracePath: join(link, 'out', 'trace.jsonl'), failed: [] }])))
      expect(problems).toEqual([`kept run left in place, not right inside a temporary folder: ${link}`])
      expect(existsSync(join(target, 'out', 'trace.jsonl'))).toBe(true)
    } finally {
      removeTestTree(link)
    }
  })

  // Round 2: a trace path with a . or .. part, a relative one, or one whose run folder would be the root names no kept
  // folder, so nothing is removed for it.
  it('names no kept folder for a trace path with . or .., a relative one or one right under the root', async () => {
    const { keptRoot } = await excerptModule()
    const root = realpathSync(tmpdir())
    expect(keptRoot(join(root, 'e-run', 'out', 'trace.jsonl'))).toBe(join(root, 'e-run'))
    for (const path of [`${root}/../out/trace.jsonl`, `${root}/e-run/./out/trace.jsonl`, `${root}/e-run/../e-run/out/trace.jsonl`, 'e-run/out/trace.jsonl', join(root, 'e-run', 'trace.jsonl'), '/out/trace.jsonl', '', null])
      expect(keptRoot(path), String(path)).toBe('')
  })
})
