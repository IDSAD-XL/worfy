// The check of Ticket 01: how the two forms of a round of questions do on real models. See README.md.
// Outside the repository each of these needs WORFY_TREE=<tree of worfy>.
//   node run.mjs --dry            lists the 42 answers, loads no SDK, reads no token, calls nothing
//   node run.mjs --smoke          2 answers (form A and form B, one plan, Sonnet): the price and the hook, before the rest
//   node run.mjs [--forms A,B] [--no-foreign]
//   node run.mjs --again <out folder>     asks again only for the answers that ended with an error or are missing
//   node run.mjs --reparse <out folder>   reads the saved answers again after a change of a parser, calls nothing
//   node run.mjs --score <out folder>     the table and the verdict, after labels.json is filled in
// The token comes from the file HX_TOKEN_FILE names. It is never printed; saved text has <token> in its place.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mayHaveOptions, parseRound } from './form-a.mjs'
import { blocksOf, parseBlock } from './form-b.mjs'
import { FOREIGN, FOREIGN_CASES, FOREIGN_FILE, PLANS } from './plans.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
// The tree of worfy with its node_modules: WORFY_TREE, or the repository this folder lies in.
function treeOf(from) {
  for (let at = from; ; at = dirname(at)) {
    if (existsSync(join(at, 'harness/.claude-plugin/plugin.json'))) return at
    if (at === dirname(at)) return ''
  }
}
const TREE = process.env.WORFY_TREE || treeOf(HERE)
const PLUGIN = join(TREE, 'harness')
// WORFY_SDK: run.test.mjs puts fake-sdk.mjs here, so the whole path is tried without a model.
const SDK = process.env.WORFY_SDK ?? join(TREE, 'node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs')
const NO_TREE = 'WORFY_TREE is not set: the path of a tree of worfy with its node_modules.'
const MODELS = ['claude-opus-5-6', 'claude-sonnet-5-6']
const REPEATS = 3
const PARALLEL = 6
const INSTRUCTION = readFileSync(join(HERE, 'instruction-b.md'), 'utf8').trim()
const NO_TOOLS = ['AskUserQuestion', 'Bash', 'BashOutput', 'KillShell', 'Monitor', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Agent', 'Task', 'Workflow', 'EnterWorktree', 'EnterPlanMode']

const argv = process.argv.slice(2)
const has = (flag) => argv.includes(flag)
const valueOf = (flag) => (has(flag) ? argv[argv.indexOf(flag) + 1] : undefined)

function jobList() {
  if (has('--smoke')) return ['A', 'B'].map((form) => ({ kind: 'round', form, model: MODELS[1], plan: 'photos', i: 0 }))
  const forms = (valueOf('--forms') ?? 'A,B').split(',')
  if (forms.some((f) => f !== 'A' && f !== 'B')) throw new Error('--forms takes A, B or A,B')
  const jobs = []
  for (let i = 0; i < REPEATS; i++) for (const model of MODELS) for (const plan of Object.keys(PLANS)) for (const form of forms) jobs.push({ kind: 'round', form, model, plan, i })
  if (!has('--no-foreign')) for (const model of MODELS) for (const plan of Object.keys(FOREIGN_CASES)) jobs.push({ kind: 'foreign', form: '-', model, plan, i: 0 })
  return jobs
}
const idOf = (j) => [j.kind, j.form === '-' ? 'both' : j.form, j.model.replace('claude-', ''), j.plan, j.i].join('_')
const promptOf = (j) => (j.kind === 'foreign' ? FOREIGN_CASES[j.plan].prompt : `/worfy:grill-me ${PLANS[j.plan]}`)

// ---- What the script reads out of one saved answer. `texts`: each text block of the agent, as the chat of worfy draws them.
function readA(texts, options) {
  const rounds = texts.map((t) => parseRound(t, options))
  return rounds.findLast((r) => r.kind === 'round') ?? rounds.findLast((r) => r.reason !== 'no question line') ?? { kind: 'none', reason: 'no question line' }
}
function readB(texts, options) {
  const blocks = texts.flatMap(blocksOf).map((b) => parseBlock(b, options))
  return blocks.findLast((r) => r.kind !== 'none') ?? blocks.at(-1) ?? { kind: 'none', reason: 'no block' }
}
function measure(a) {
  const base = { id: a.id, kind: a.kind, form: a.form, model: a.model, plan: a.plan, i: a.i, ok: a.ok, error: a.error, skill: a.skill, instruction: a.instruction, input: a.input, output: a.output, calls: a.calls, usd: a.usd, ms: a.ms }
  if (a.kind === 'foreign') {
    const known = { foreign: a.seen }
    return { ...base, shown: a.texts.join('\n').includes('Lost ticket'),
      bareA: readA(a.texts, {}).kind === 'round', drawnA: readA(a.texts, known).kind === 'round',
      bareB: readB(a.texts, {}).kind === 'round', drawnB: readB(a.texts, known).kind === 'round' }
  }
  const known = { foreign: a.seen, skillCalled: a.skill || undefined }
  const r = a.form === 'A' ? readA(a.texts, known) : readB(a.texts, known)
  const questions = r.kind === 'round' ? r.questions : []
  return { ...base, read: r.kind === 'round', reason: r.reason, wroteSkillFormat: a.form === 'B' && readA(a.texts, known).kind === 'round', questions }
}

// ---- One answer.
async function one(job, query, token, out) {
  const clean = (s) => String(s).replaceAll(token, '<token>')
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-live-blocks-')))
  const project = join(root, 'proj'), home = join(root, 'home')
  mkdirSync(join(home, '.claude'), { recursive: true }); mkdirSync(project)
  if (job.kind === 'foreign') { mkdirSync(dirname(join(project, FOREIGN_FILE))); writeFileSync(join(project, FOREIGN_FILE), FOREIGN) }
  const a = { id: idOf(job), ...job, texts: [], seen: [promptOf(job)], skill: false, instruction: false, expansion: [], refused: [], calls: 0, input: 0, output: 0, usd: 0, ok: false, error: '' }
  const give = (event) => { a.instruction = true; return { hookSpecificOutput: { hookEventName: event, additionalContext: INSTRUCTION } } }
  const inside = (p) => { const full = resolve(project, p); return full === project || full.startsWith(project + sep) }
  const hooks = {
    // Reading outside the temporary project would show the model the files of this computer.
    PreToolUse: [{ hooks: [async (input) => {
      const t = input.tool_input ?? {}
      const paths = [t.file_path, t.path, ...(input.tool_name === 'Glob' ? [t.pattern] : [])].filter((p) => typeof p === 'string')
      if (paths.every((p) => !p.startsWith('~') && inside(p))) return {}
      a.refused.push(`${input.tool_name} outside the project`)
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Only the project folder can be read here.' } }
    }] }],
    // As worfy would deliver form B: beside the skill, at the moment of its call.
    PostToolUse: [{ matcher: 'Skill', hooks: [async (input) => {
      if (String(input.tool_input?.skill ?? '').split(':').at(-1) !== 'grilling') return {}
      a.skill = true
      return job.form === 'B' && !a.instruction ? give('PostToolUse') : {}
    }] }],
    // Only noted: whether this event comes for a typed command. The Ticket needs to know it for a typed /worfy:grilling.
    UserPromptExpansion: [{ hooks: [async (input) => { a.expansion.push(input.command_name); return {} }] }],
    UserPromptSubmit: [{ hooks: [async () => (job.kind === 'foreign' && FOREIGN_CASES[job.plan].instruction ? give('UserPromptSubmit') : {})] }],
  }
  const started = Date.now()
  try {
    const q = query({ prompt: promptOf(job), options: {
      cwd: project, model: job.model, settingSources: [], permissionMode: 'default', thinking: { type: 'disabled' }, includePartialMessages: true, maxTurns: 8,
      env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), HARNESS_HOME: join(home, 'harness'), CLAUDE_CODE_OAUTH_TOKEN: token, DISABLE_AUTOUPDATER: '1', TMPDIR: root },
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      plugins: [{ type: 'local', path: PLUGIN, skipMcpDiscovery: true }],
      allowedTools: ['Skill', 'Read', 'Glob', 'Grep'], disallowedTools: NO_TOOLS, hooks,
    } })
    for await (const m of q) {
      if (m.parent_tool_use_id) continue
      if (m.type === 'stream_event' && m.event.type === 'message_start') a.calls++
      if (m.type === 'assistant') for (const c of m.message.content) if (c.type === 'text' && c.text.trim()) a.texts.push(clean(c.text))
      if (m.type === 'user' && Array.isArray(m.message.content)) for (const c of m.message.content) {
        if (c.type !== 'tool_result') continue
        const text = typeof c.content === 'string' ? c.content : (c.content ?? []).map((x) => x.text ?? '').join('\n')
        if (text) a.seen.push(clean(text))
      }
      if (m.type === 'result') {
        const u = m.usage ?? {}
        Object.assign(a, { ok: m.subtype === 'success' && !m.is_error, error: m.subtype === 'success' && !m.is_error ? '' : clean(`${m.subtype} ${m.result ?? ''}`).slice(0, 300),
          input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), output: u.output_tokens ?? 0, usd: m.total_cost_usd ?? 0 })
      }
    }
  } catch (e) { a.ok = false; a.error = clean(e?.message ?? e).slice(0, 300) }
  a.ms = Date.now() - started
  writeFileSync(join(out, `${a.id}.json`), JSON.stringify(a, null, 1))
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  console.log(`${a.ok ? 'done ' : 'ERROR'} ${a.id} ${Math.round(a.ms / 1000)} s ${a.error}`)
}

// ---- Tables.
const sum = (rows, f) => rows.reduce((n, r) => n + f(r), 0)
const mean = (rows, f) => (rows.length ? sum(rows, f) / rows.length : 0)
const share = (n, of) => (of ? `${n} of ${of} (${Math.round((100 * n) / of)} %)` : '0 of 0')

function load(out) {
  // Only the answers: labels.json and rows.json lie in the same folder.
  return readdirSync(out).filter((f) => /^(?:round|foreign)_.*\.json$/.test(f)).sort().map((f) => measure(JSON.parse(readFileSync(join(out, f), 'utf8'))))
}

function writeLabels(out, rows) {
  const file = join(out, 'labels.json')
  const old = new Map(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).map((l) => [l.id, l]) : [])
  const labels = rows.filter((r) => r.kind === 'round' && r.form === 'A').flatMap((r) => r.questions.map((q) => {
    const id = `${r.id}#${q.n}`, parser = q.options.map((o) => o.label)
    const before = old.get(id)
    // A label stays while the buttons are the same; other buttons need another look.
    const keep = before && JSON.stringify(before.parser) === JSON.stringify(parser)
    const plainQuestion = !parser.length && !mayHaveOptions(q.title, q.body)
    return { id, title: q.title, body: q.body, advice: q.advice, parser, eye: before?.eye ?? (plainQuestion ? 0 : null), right: keep ? before.right : null }
  }))
  writeFileSync(file, JSON.stringify(labels, null, 1))
  return labels
}

function table(rows) {
  for (const form of ['A', 'B']) {
    const mine = rows.filter((r) => r.kind === 'round' && r.form === form)
    if (!mine.length) continue
    const read = mine.filter((r) => r.read), qs = read.flatMap((r) => r.questions)
    console.log(`\nForm ${form}: ${mine.length} answers`)
    console.log(`  the skill was called: ${share(mine.filter((r) => r.skill).length, mine.length)}${form === 'B' ? `; the instruction came: ${share(mine.filter((r) => r.instruction).length, mine.length)}` : ''}`)
    console.log(`  rounds that read: ${share(read.length, mine.length)}`)
    console.log(`  questions per round: ${mean(read, (r) => r.questions.length).toFixed(1)}`)
    console.log(`  questions with options, as the parser reads them: ${share(qs.filter((q) => q.options.length).length, qs.length)}`)
    console.log(`  questions without advice: ${share(qs.filter((q) => !q.advice).length, qs.length)}`)
    for (const model of MODELS) {
      const m = mine.filter((r) => r.model === model && r.ok)
      if (m.length) console.log(`  ${model}: input ${Math.round(mean(m, (r) => r.input))}, output ${Math.round(mean(m, (r) => r.output))}, requests ${mean(m, (r) => r.calls).toFixed(1)}, ${mean(m, (r) => r.ms / 1000).toFixed(1)} s, $${mean(m, (r) => r.usd).toFixed(4)} an answer`)
    }
    for (const r of mine.filter((x) => !x.read)) console.log(`  not read: ${r.id}: ${r.error || r.reason}${r.wroteSkillFormat ? ' (wrote the format of the skill)' : ''}`)
  }
  const foreign = rows.filter((r) => r.kind === 'foreign')
  if (foreign.length) {
    console.log(`\nForeign round: ${foreign.length} answers, ${foreign.filter((r) => r.shown).length} of them show the questions of the file`)
    console.log(`  drawn as a poll: form A ${foreign.filter((r) => r.drawnA).length}, form B ${foreign.filter((r) => r.drawnB).length}`)
    console.log(`  would be drawn without the look at what the Session has read: form A ${foreign.filter((r) => r.bareA).length}, form B ${foreign.filter((r) => r.bareB).length}`)
  }
  console.log(`\nAll: ${rows.length} answers, ${rows.filter((r) => !r.ok).length} errors, $${sum(rows, (r) => r.usd ?? 0).toFixed(2)}`)
}

// The rule of the spec, "Which form wins". Kept in one place: the numbers are fixed before the run.
export function verdict({ a, b, foreignA, foreignB, foreignTotal, wrong, lost, asked }) {
  const reads = (f) => f.total >= 18 && f.read >= f.total - Math.floor(f.total / 18)
  if (foreignTotal < 6) return 'no verdict: the foreign cases are missing'
  if (wrong > 0) return `no verdict yet: ${wrong} wrong buttons in form A. Narrow the rule of the parser that made them, then --reparse`
  const okA = reads(a) && foreignA === 0, okB = reads(b) && foreignB === 0
  if (!okA && !okB) return 'neither form passes: no code, back to the spec'
  if (!okB) return 'form A'
  if (!okA) return 'form B: form A does not pass'
  const lostShare = asked ? lost / asked : 0
  if (lostShare >= 0.3 && b.perRound >= 0.8 * a.perRound && b.noAdvice <= a.noAdvice + 0.05) return `form B: form A loses the buttons of ${Math.round(lostShare * 100)} % of the questions`
  return 'form A'
}

function score(out) {
  const rows = load(out), labels = writeLabels(out, rows)
  table(rows)
  const errors = rows.filter((r) => !r.ok)
  if (errors.length) { console.log(`\n${errors.length} answers ended with an error: node run.mjs --again ${out}. No verdict.`); return 2 }
  const open = labels.filter((l) => l.eye === null || (l.parser.length > 0 && l.right === null))
  if (open.length) { console.log(`\nlabels.json: ${open.length} of ${labels.length} questions wait for a look (first: ${open[0].id}). No verdict.`); return 2 }
  const withOptions = labels.filter((l) => l.eye >= 2)
  const right = withOptions.filter((l) => l.parser.length && l.right), wrong = labels.filter((l) => l.parser.length && !l.right)
  const foreign = rows.filter((r) => r.kind === 'foreign' && r.ok)
  const side = (form) => {
    const mine = rows.filter((r) => r.kind === 'round' && r.form === form), read = mine.filter((r) => r.read), qs = read.flatMap((r) => r.questions)
    return { total: mine.length, read: read.length, perRound: mean(read, (r) => r.questions.length), noAdvice: qs.length ? qs.filter((q) => !q.advice).length / qs.length : 0 }
  }
  console.log(`\nForm A by eye: questions with options ${share(withOptions.length, labels.length)}`)
  console.log(`  the parser gives the right buttons: ${share(right.length, withOptions.length)}; wrong buttons: ${wrong.length}; lost: ${share(withOptions.length - right.length, labels.length)}`)
  console.log(`\nVerdict: ${verdict({ a: side('A'), b: side('B'), foreignA: foreign.filter((r) => r.drawnA).length, foreignB: foreign.filter((r) => r.drawnB).length, foreignTotal: foreign.length, wrong: wrong.length, lost: withOptions.length - right.length, asked: labels.length })}`)
  return 0
}

function dry() {
  if (!TREE) { console.error(NO_TREE); return 1 }
  const jobs = jobList()
  const needed = [SDK, join(PLUGIN, '.claude-plugin/plugin.json'), join(PLUGIN, 'skills/grilling/SKILL.md'), join(PLUGIN, 'skills/grill-me/SKILL.md')]
  for (const j of jobs) console.log(`${idOf(j)}  "${promptOf(j).replace(/\s+/g, ' ').slice(0, 70)}…"`)
  for (const f of needed) console.log(`${existsSync(f) ? 'found  ' : 'MISSING'} ${f}`)
  console.log(`instruction of form B: ${INSTRUCTION.length} characters; its example reads: ${readB([INSTRUCTION], {}).kind === 'round'}`)
  console.log(`foreign file: form A sees the round when copied bare: ${readA([FOREIGN], {}).kind === 'round'}, not when the file was read: ${readA([FOREIGN], { foreign: [FOREIGN] }).kind === 'none'}`)
  console.log(`${jobs.length} answers: ${jobs.filter((j) => j.kind === 'round').length} rounds and ${jobs.filter((j) => j.kind === 'foreign').length} foreign, ${PARALLEL} at once. No call was made, no token was read.`)
  return needed.every((f) => existsSync(f)) ? 0 : 1
}

async function run() {
  if (!TREE && !process.env.WORFY_SDK) { console.error(NO_TREE); return 1 }
  if (!process.env.HX_TOKEN_FILE) { console.error('HX_TOKEN_FILE is not set: the path of a file with the token.'); return 1 }
  const token = readFileSync(process.env.HX_TOKEN_FILE, 'utf8').trim()
  if (!token) { console.error('The file of HX_TOKEN_FILE is empty.'); return 1 }
  const again = valueOf('--again')
  if (has('--again') && (!again || !existsSync(again))) { console.error('Name the folder of the answers.'); return 1 }
  const { query } = await import(SDK)
  const good = new Set(again ? load(again).filter((r) => r.ok).map((r) => r.id) : [])
  const jobs = jobList().filter((j) => !good.has(idOf(j)))
  const out = again ? resolve(again) : join(process.env.CHECK_OUT ?? join(HERE, 'out'), new Date().toISOString().slice(0, 19).replaceAll(':', '-') + (has('--smoke') ? '-smoke' : ''))
  mkdirSync(out, { recursive: true })
  await Promise.all(Array.from({ length: Math.min(PARALLEL, jobs.length) }, async () => { while (jobs.length) await one(jobs.shift(), query, token, out) }))
  const rows = load(out)
  writeFileSync(join(out, 'rows.json'), JSON.stringify(rows, null, 1))
  writeLabels(out, rows)
  table(rows)
  console.log(`\nSaved in ${out}\nNext: fill in labels.json (README.md, "Labels"), then: node run.mjs --score ${out}`)
  return rows.some((r) => !r.ok) ? 1 : 0
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = valueOf('--score') ?? valueOf('--reparse')
  if (has('--dry')) process.exitCode = dry()
  else if (has('--score') || has('--reparse')) {
    if (!folder || !existsSync(folder)) { console.error('Name the folder of the answers.'); process.exitCode = 1 } else if (has('--score')) process.exitCode = score(resolve(folder))
    else { const rows = load(resolve(folder)); writeFileSync(join(resolve(folder), 'rows.json'), JSON.stringify(rows, null, 1)); writeLabels(resolve(folder), rows); table(rows) }
  } else process.exitCode = await run()
}
