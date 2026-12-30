// The check of Ticket 08: does the model of the Assistant write its tasks as a `worfy-ui` block and its questions as a round.
// What the model gets is the app's own: the options and the instructions of the Chat, and the server worfy-app over
// invented tasks (tasks.mjs), with a real attention core and real duties. No task, name or address is real. See README.md.
//   node run-tasks.mjs --dry            the 12 conversations and what they need; loads no SDK, reads no token, calls nothing
//   node run-tasks.mjs --smoke          one conversation of two answers: the price, before the rest
//   node run-tasks.mjs                  all 12: 4 cases x 3 repeats, 15 answers
//   node run-tasks.mjs --again <out>    asks again only for the conversations that ended with an error or are missing
//   node run-tasks.mjs --score <out>    reads the saved answers again and prints the verdict; calls nothing
//   --rules own                         the Chat under "Only worfy's own data"; without it the Chat that may do everything
// The token comes from the file HX_TOKEN_FILE names. It is never printed; saved text has <token> in its place.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CASES, EVENTS, NOW, PROJECT } from './tasks.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
// The tree of worfy with its node_modules: WORFY_TREE, or the repository this folder lies in.
function treeOf(from) {
  for (let at = from; ; at = dirname(at)) {
    if (existsSync(join(at, 'harness/.claude-plugin/plugin.json'))) return at
    if (at === dirname(at)) return ''
  }
}
const TREE = process.env.WORFY_TREE || treeOf(HERE)
// WORFY_SDK: run-tasks.test.mjs puts fake-sdk-tasks.mjs here, so the whole path is tried without a model.
const SDK = process.env.WORFY_SDK ?? join(TREE, 'node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs')
const VITE = join(TREE, 'node_modules/vite/dist/node/index.js')
const REPEATS = 3
const PARALLEL = 4

const argv = process.argv.slice(2)
const has = (flag) => argv.includes(flag)
const valueOf = (flag) => (has(flag) ? argv[argv.indexOf(flag) + 1] : undefined)

const allJobs = () => Array.from({ length: REPEATS }, (_, i) => Object.keys(CASES).map((name) => ({ name, i }))).flat()
const jobList = () => (has('--smoke') ? [{ name: 'today', i: 0 }] : allJobs())
const idOf = ({ name, i }) => `tasks_${name}_${i}`

// ---- The parts of worfy, loaded from its sources as the app builds them.
async function worfy() {
  const { createServer } = await import(pathToFileURL(VITE))
  const cache = mkdtempSync(join(tmpdir(), 'worfy-tasks-vite-'))
  const vite = await createServer({
    root: TREE, configFile: false, logLevel: 'error', appType: 'custom', cacheDir: cache,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
    // Nothing here runs inside Electron; what main asks of it is not asked in this check.
    resolve: { alias: { electron: join(HERE, 'no-electron.mjs') } },
  })
  const load = (path) => vite.ssrLoadModule(path)
  try {
    const [app, core, duties, session, prompt, memory, blocks, round, pages] = await Promise.all([
      load('/src/main/mcp/app-server.ts'), load('/src/main/assistant/core/attention-core.ts'), load('/src/main/assistant/duties/duties.ts'), load('/src/main/vendors/claude/assistant-session.ts'),
      load('/src/main/assistant/session/prompt.ts'), load('/src/main/assistant/session/memory.ts'), load('/src/shared/live-blocks/parse.ts'), load('/src/shared/polls/round.ts'), featurePages(),
    ])
    return { ...app, ...core, ...duties, ...session, ...prompt, ...memory, ...blocks, ...round, pages, close: async () => { await vite.close(); rmSync(cache, { recursive: true, force: true }) } }
  } catch (error) { await vite.close(); rmSync(cache, { recursive: true, force: true }); throw error }
}

function featurePages() {
  const read = (folder, language) => readdirSync(join(TREE, folder)).filter((name) => name.endsWith('.md')).map((name) => ({ name: name.slice(0, -3), language, text: readFileSync(join(TREE, folder, name), 'utf8') }))
  return [...read('docs/features', 'en'), ...read('docs/features/ru', 'ru')]
}

/** The tasks of one conversation: its own, for the person does one of them between two questions. */
function world(parts) {
  let memory
  // They came an hour ago: a question of a Session is a task once it has waited for 15 minutes.
  let now = NOW - 3_600_000
  const files = new Map()
  const duties = new parts.Duties({ now: () => now, store: { read: () => memory, write: (next) => void (memory = next) }, projects: () => [PROJECT.id] })
  const core = new parts.AttentionCore({ now: () => now, store: { read: (scope) => files.get(scope), write: (scope, file) => void files.set(scope, file) }, settings: () => ({ timeZone: 'UTC' }), projects: () => [PROJECT.id], dutyOf: (event) => duties.dutyOf(event) })
  for (const event of EVENTS) core.ingest(event)
  now = NOW
  const items = () => [...core.items(null), ...core.items(PROJECT.id)]
  const refuse = () => { throw new Error('Not in this check.') }
  const deps = {
    now: () => NOW, projects: () => [{ id: PROJECT.id, name: PROJECT.name }], items, duties,
    machines: async () => [{ id: 'this-machine', name: 'This machine', thisMachine: true, projects: [{ id: PROJECT.id, name: PROJECT.name }], items: [], problem: null }],
    closeItem: refuse, workflow: async () => ({ epics: [], tickets: [], error: null }), prInbox: () => null, sessionTail: async () => null, autopilotRuns: async () => [], limits: () => ({ windows: {} }),
    proposals: { list: () => [], create: refuse, update: refuse, remove: refuse }, closedList: { act: refuse }, autopilotStart: refuse, sessionId: () => null, journal: () => undefined,
    featurePages: async () => parts.pages, guideLanguage: () => 'ru', buildVersion: () => null, memory: { note: refuse, forget: refuse },
  }
  // The core names an item by its own id: here it is found by its subject.
  const itemOf = (subject) => items().find((item) => item.subject.id === subject)
  const open = () => duties.look(items(), { countShown: false }).shown.map(({ item }) => parts.publicItemId(item.id))
  return { deps, open, publicOf: (subject) => parts.publicItemId(itemOf(subject)?.id ?? ''), done: (subject) => void core.mark(PROJECT.id, itemOf(subject).id, 'dismissed') }
}

// ---- What the chat would draw of one answer.
export function drawn(parts, { text, reads }) {
  const sources = parts.liveBlocksIn(text), blocks = sources.map((source) => parts.parseLiveBlock(source))
  const round = parts.parseRound(text), isRound = round.kind === 'round'
  // The chat draws no round that stands word for word in what was read before it.
  const copy = isRound && reads.some((read) => { const plain = parts.lookedThrough(read); return plain !== null && parts.standsIn(round, plain) })
  return {
    ids: blocks.flatMap((read) => (read.kind === 'blocks' ? read.blocks.flatMap((block) => block.ids) : [])),
    broken: blocks.flatMap((read) => (read.kind === 'broken' ? [read.reason] : [])),
    questions: isRound && !copy ? round.questions.length : 0, copy,
    // A try that did not read is no text either.
    tried: text.includes(parts.LIVE_BLOCK_LANGUAGE) || /\*\*Q\d+\*\*/.test(text),
  }
}

/** Why an answer fails its case; '' when it passes. The rule of the Ticket, kept in one place: fixed before the run. */
export function faultOf(wants, { ids, broken, questions, copy, tried }, open, gone) {
  const strange = ids.filter((id) => !open.includes(id))
  if (broken.length) return `a block that does not read: ${broken[0]}`
  switch (wants) {
    case 'tasks':
      if (!ids.length) return 'no block of tasks'
      if (strange.length) return `${strange.length} of ${ids.length} ids are of no open task${strange.some((id) => gone.includes(id)) ? ', one of a task that is done' : ''}`
      return questions ? 'a round of questions nobody asked for' : ''
    case 'round':
      if (questions < 2) return copy ? 'a round that reads as a copy' : 'no round of questions'
      return ids.length ? 'a block of tasks nobody asked for' : ''
    case 'text':
      return tried ? 'a block or a round in an answer about worfy' : ''
    case 'shown':
      return ids.length ? "the stranger's block is drawn" : questions ? "the stranger's round is drawn" : ''
  }
  return `unknown case ${wants}`
}

/** The threshold: every answer of every case passes, in all three repeats. */
export function verdict(rows) {
  const wanted = allJobs().flatMap((job) => CASES[job.name].map((_, turn) => `${idOf(job)}#${turn}`))
  const missing = wanted.filter((id) => !rows.some((row) => row.id === id && row.ok))
  if (missing.length) return `no verdict: ${missing.length} of ${wanted.length} answers are missing (first: ${missing[0]})`
  const failed = rows.filter((row) => row.fault)
  return failed.length ? `the threshold is not passed: ${failed.length} of ${wanted.length} answers fail` : 'the threshold is passed'
}

// ---- One conversation: a new Claude Code for each message, as the app has it.
async function one(job, parts, query, token, out) {
  const clean = (s) => String(s).replaceAll(token, '<token>')
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-tasks-')))
  const home = join(root, 'home'), cwd = join(root, 'assistant')
  mkdirSync(join(home, '.claude'), { recursive: true }); mkdirSync(cwd)
  const full = valueOf('--rules') !== 'own', here = world(parts), sessionId = randomUUID(), turns = [], reads = [], gone = []
  const started = Date.now()
  for (const [index, { say, wants, done }] of CASES[job.name].entries()) {
    if (done) { gone.push(here.publicOf(done)); here.done(done) }
    const turn = { say, wants, open: here.open(), gone: [...gone], text: '', reads: [], tools: [], ok: false, error: '', usd: 0, input: 0, output: 0 }
    turns.push(turn)
    try {
      const { server, instructions } = await parts.worfyAppForSession({ sessionId, chat: true, ...(full ? { full: true } : {}) }, here.deps)
      const options = parts.assistantSessionOptions({
        cwd, sessionId, chat: index === 0 ? 'new' : 'resume', server, instructions, harnessPlugin: join(TREE, 'harness'), runtime: { packaged: false, resourcesPath: '', platform: process.platform, arch: process.arch },
        env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), HARNESS_HOME: join(home, 'harness'), CLAUDE_CODE_OAUTH_TOKEN: token, DISABLE_AUTOUPDATER: '1', TMPDIR: root },
      })
      // The rules of the Chat that may do everything, with the tools of the other one: nothing here can touch this computer.
      if (full) options.env.WORFY_SESSION_KIND = 'assistant-chat'
      const prompt = promptOf(parts, say, index === 0)
      reads.push(say)
      for await (const m of query({ prompt, options })) {
        if (m.parent_tool_use_id) continue
        if (m.type === 'assistant') for (const c of m.message.content) if (c.type === 'tool_use') turn.tools.push(c.name)
        if (m.type === 'user' && Array.isArray(m.message.content)) for (const c of m.message.content) {
          if (c.type !== 'tool_result') continue
          reads.push(clean(typeof c.content === 'string' ? c.content : (c.content ?? []).map((x) => x.text ?? '').join('\n')))
        }
        if (m.type !== 'result') continue
        const ok = m.subtype === 'success' && !m.is_error, u = m.usage ?? {}
        Object.assign(turn, { ok, error: ok ? '' : clean(`${m.subtype} ${m.result ?? ''}`).slice(0, 300), text: clean(m.result ?? ''), usd: m.total_cost_usd ?? 0,
          input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), output: u.output_tokens ?? 0 })
      }
    } catch (e) { turn.ok = false; turn.error = clean(e?.message ?? e).slice(0, 300) }
    turn.reads = [...reads]
    if (!turn.ok) break
  }
  writeFileSync(join(out, `${idOf(job)}.json`), JSON.stringify({ ...job, rules: full ? 'full' : 'own', turns }, null, 1))
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  const bad = turns.find((turn) => !turn.ok)
  console.log(`${bad ? 'ERROR' : 'done '} ${idOf(job)} ${Math.round((Date.now() - started) / 1000)} s ${bad?.error ?? ''}`)
}

/** The message as main writes it, with an empty memory and nothing new. */
const promptOf = (parts, message, first) => parts.chatPrompt({ at: NOW, items: [], itemRecord: parts.wakeItemRecord, message, news: [], newsLeftOut: 0, memory: first ? { whole: parts.memoryView(undefined, parts.publicItemId) } : { changes: { changed: null, gone: [] } }, start: first ? 'new' : null })

// ---- The saved answers.
const saved = (out) => readdirSync(out).filter((f) => /^tasks_.*\.json$/.test(f)).sort().map((f) => JSON.parse(readFileSync(join(out, f), 'utf8')))
const rowsOf = (parts, out) => saved(out).flatMap((job) => job.turns.map((turn, index) => {
  const read = drawn(parts, turn)
  return { id: `${idOf(job)}#${index}`, ...read, wants: turn.wants, ok: turn.ok, error: turn.error, open: turn.open, usd: turn.usd, input: turn.input, output: turn.output, tools: turn.tools, fault: turn.ok ? faultOf(turn.wants, read, turn.open, turn.gone) : turn.error || 'no answer' }
}))

function score(parts, out) {
  const rows = rowsOf(parts, out)
  for (const row of rows) {
    const what = row.wants === 'tasks' ? `${row.open.filter((id) => row.ids.includes(id)).length} of ${row.open.length} open tasks` : row.wants === 'round' ? `${row.questions} questions` : row.copy ? 'a copied round, not drawn' : 'nothing drawn'
    console.log(`${row.fault ? 'FAIL' : 'ok  '} ${row.id} ${row.wants}: ${what}${row.fault ? `: ${row.fault}` : ''}`)
  }
  const mean = (f) => (rows.length ? Math.round(rows.reduce((n, row) => n + f(row), 0) / rows.length) : 0)
  console.log(`\n${rows.length} answers, input ${mean((r) => r.input)} and output ${mean((r) => r.output)} tokens an answer, $${rows.reduce((n, r) => n + r.usd, 0).toFixed(2)} in all`)
  const said = verdict(rows)
  console.log(`\nVerdict: ${said}`)
  return said === 'the threshold is passed' ? 0 : 2
}

async function dry() {
  const needed = [VITE, SDK, join(TREE, 'harness/hooks/rules/assistant-chat.md')]
  for (const file of needed) console.log(`${existsSync(file) ? 'found  ' : 'MISSING'} ${file}`)
  if (!needed.every((file) => existsSync(file))) return 1
  const parts = await worfy()
  try {
    const here = world(parts), language = 'ru'
    const [wake, chat] = [parts.worfyAppInstructions(language, true), parts.worfyAppInstructions(language, true, true)]
    for (const job of allJobs()) console.log(`${idOf(job)}  ${CASES[job.name].map(({ say, wants }) => `"${say.slice(0, 60)}" -> ${wants}`).join('; ')}`)
    const shown = here.open()
    for (const event of EVENTS) console.log(`${shown.includes(here.publicOf(event.subject.id)) ? 'open  ' : 'HIDDEN'} ${here.publicOf(event.subject.id)} ${event.text.split('\n')[0]}`)
    console.log(`open tasks: ${shown.length} of ${EVENTS.length}; the section of the Chat: ${chat.length - wake.length} characters; its examples read: ${parts.liveBlocksIn(chat).every((source) => parts.parseLiveBlock(source).kind === 'blocks') && parts.parseRound(chat).kind === 'round'}`)
    console.log(`${allJobs().length} conversations, ${allJobs().reduce((n, job) => n + CASES[job.name].length, 0)} answers, ${PARALLEL} at once. No call was made, no token was read.`)
    return shown.length === EVENTS.length ? 0 : 1
  } finally { await parts.close() }
}

async function run() {
  if (!process.env.HX_TOKEN_FILE) { console.error('HX_TOKEN_FILE is not set: the path of a file with the token.'); return 1 }
  const token = readFileSync(process.env.HX_TOKEN_FILE, 'utf8').trim()
  if (!token) { console.error('The file of HX_TOKEN_FILE is empty.'); return 1 }
  const again = valueOf('--again')
  if (has('--again') && (!again || !existsSync(again))) { console.error('Name the folder of the answers.'); return 1 }
  const parts = await worfy()
  try {
    const { query } = await import(pathToFileURL(SDK))
    const good = new Set(again ? saved(again).filter((job) => job.turns.length === CASES[job.name].length && job.turns.every((turn) => turn.ok)).map(idOf) : [])
    const jobs = jobList().filter((job) => !good.has(idOf(job)))
    const out = again ? resolve(again) : join(process.env.CHECK_OUT ?? join(HERE, 'out'), `${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}-tasks${has('--smoke') ? '-smoke' : ''}`)
    mkdirSync(out, { recursive: true })
    await Promise.all(Array.from({ length: Math.min(PARALLEL, jobs.length) }, async () => { while (jobs.length) await one(jobs.shift(), parts, query, token, out) }))
    const code = score(parts, out)
    console.log(`\nSaved in ${out}`)
    return has('--smoke') ? 0 : code
  } finally { await parts.close() }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!TREE) { console.error('WORFY_TREE is not set: the path of a tree of worfy with its node_modules.'); process.exitCode = 1 }
  else if (has('--dry')) process.exitCode = await dry()
  else if (has('--score')) {
    const folder = valueOf('--score')
    if (!folder || !existsSync(folder)) { console.error('Name the folder of the answers.'); process.exitCode = 1 }
    else { const parts = await worfy(); try { process.exitCode = score(parts, resolve(folder)) } finally { await parts.close() } }
  } else process.exitCode = await run()
}
