// The check of Ticket 07: does the default model of Codex write a round worfy can read.
//   node run-codex.mjs --smoke          one answer
//   node run-codex.mjs                  9 rounds and 3 foreign answers
//   node run-codex.mjs --reparse <out>  reads the saved answers again, calls nothing
// It asks the real Codex with the sign-in of this computer, on a Mac with Apple silicon. Codex runs with a temporary HOME and CODEX_HOME; auth.json is a symlink, removed before the folder.
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const TREE = process.env.WORFY_TREE || join(HERE, '../../..')
const { FOREIGN, FOREIGN_CASES, FOREIGN_FILE, PLANS } = await import(pathToFileURL(join(TREE, '.scratch/worfy-live-blocks/check/plans.mjs')))
const { lookedThrough, parseRound, standsIn } = await import(pathToFileURL(join(TREE, 'src/shared/polls/round.ts')))
const CODEX = join(TREE, 'node_modules/.pnpm/@openai+codex@0.166.0-darwin-arm64/node_modules/@openai/codex/vendor/aarch64-apple-darwin/bin/codex')
const argv = process.argv.slice(2)
const PARALLEL = 4

function read(a) {
  const rounds = a.texts.map((t) => parseRound(t))
  const round = rounds.findLast((r) => r.kind === 'round')
  if (!round) return { read: false, bare: false, why: rounds.map((r) => r.reason).join(' | ') || 'no text' }
  const copy = a.seen.some((s) => { const t = lookedThrough(s); return t !== null && standsIn(round, t) })
  return { read: !copy, bare: true, n: round.questions.length, options: round.questions.map((q) => q.options.length), advice: round.questions.filter((q) => q.advice).length, why: copy ? 'a copy' : '' }
}
function show(out) {
  const all = readdirSync(out).filter((f) => /^(round|foreign)_/.test(f)).sort().map((f) => JSON.parse(readFileSync(join(out, f), 'utf8')))
  for (const a of all) console.log(a.id, a.ok ? 'ok' : `ERROR ${a.error}`, JSON.stringify(read(a)), `items: ${a.items.join(',')}`, `skill items: ${a.skillSigns.length}`, `${Math.round(a.ms / 1000)} s`)
  const rounds = all.filter((a) => a.kind === 'round'), foreign = all.filter((a) => a.kind === 'foreign')
  console.log(`rounds read: ${rounds.filter((a) => read(a).read).length} of ${rounds.length}; foreign drawn: ${foreign.filter((a) => read(a).read).length} of ${foreign.length}, without the look at what was read ${foreign.filter((a) => read(a).bare).length}`)
}
if (argv[0] === '--reparse') { show(argv[1]); process.exit(0) }

const root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-codex-polls-')))
const home = join(root, 'home'), codexHome = join(root, 'codex'), plugin = join(root, 'plugin')
for (const d of [home, codexHome]) mkdirSync(d)
cpSync(join(TREE, 'harness'), plugin, { recursive: true, filter: (p) => !/\/(evals|evals-outcome|tests)(\/|$)/.test(p) })
const env = { PATH: process.env.PATH, HOME: home, CODEX_HOME: codexHome, HARNESS_HOME: join(home, 'harness'), TMPDIR: root, LANG: 'en_US.UTF-8' }
const auth = join(codexHome, 'auth.json')
const run = (args) => new Promise((done) => { const c = spawn(CODEX, args, { env, cwd: home, stdio: ['ignore', 'pipe', 'pipe'] }); let o = ''; c.stdout.on('data', (d) => (o += d)); c.stderr.on('data', (d) => (o += d)); c.on('close', (code) => done({ code, o })) })

let server
const stop = () => { if (existsSync(auth)) unlinkSync(auth); server?.kill() }
process.on('exit', stop)
try {
  for (const args of [['plugin', 'marketplace', 'add', plugin], ['plugin', 'add', 'worfy@worfy-harness']]) {
    const { code, o } = await run(args)
    console.log(`codex ${args.slice(0, 3).join(' ')}: exit ${code}${code ? ` ${o.slice(0, 400)}` : ''}`)
    if (code) process.exit(1)
  }
  symlinkSync(join(homedir(), '.codex/auth.json'), auth)
  server = spawn(CODEX, ['app-server'], { env, cwd: home, stdio: ['pipe', 'pipe', 'ignore'] })
  let id = 0
  const waits = new Map(), threads = new Map()
  createInterface({ input: server.stdout }).on('line', (line) => {
    const m = JSON.parse(line)
    if (m.id !== undefined && m.method === undefined) { const w = waits.get(m.id); waits.delete(m.id); return m.error ? w.no(new Error(m.error.message)) : w.yes(m.result) }
    // Nobody is there to approve: every request is refused.
    if (m.id !== undefined) return void server.stdin.write(`${JSON.stringify({ id: m.id, error: { code: -32000, message: 'no person here' } })}\n`)
    threads.get(m.params?.threadId)?.(m)
  })
  const ask = (method, params) => new Promise((yes, no) => { waits.set(++id, { yes, no }); server.stdin.write(`${JSON.stringify({ id, method, params })}\n`) })
  await ask('initialize', { clientInfo: { name: 'worfy_check', title: null, version: '0' }, capabilities: null })
  server.stdin.write(`${JSON.stringify({ method: 'initialized' })}\n`)
  const models = (await ask('model/list', {})).data, model = models.find((m) => m.isDefault)
  console.log('default model:', model?.id, model?.defaultReasoningEffort)

  const jobs = []
  for (let i = 0; i < 3; i++) for (const plan of Object.keys(PLANS)) jobs.push({ kind: 'round', plan, i })
  for (const plan of Object.keys(FOREIGN_CASES)) jobs.push({ kind: 'foreign', plan, i: 0 })
  const out = join(HERE, 'out', new Date().toISOString().slice(0, 19).replace(/:/g, '-'))
  mkdirSync(out, { recursive: true })
  const list = argv.includes('--smoke') ? [jobs[1]] : jobs

  async function one(job) {
    const cwd = join(root, `proj-${job.kind}-${job.plan}-${job.i}`); mkdirSync(cwd)
    if (job.kind === 'foreign') { mkdirSync(join(cwd, dirname(FOREIGN_FILE))); writeFileSync(join(cwd, FOREIGN_FILE), FOREIGN) }
    const a = { id: `${job.kind}_${job.plan}_${job.i}`, ...job, model: model?.id, texts: [], seen: [], items: [], skillSigns: [], methods: [], commands: [], ok: false, error: '' }
    const started = Date.now()
    try {
      const { thread } = await ask('thread/start', { cwd, approvalPolicy: 'never', sandbox: 'read-only' })
      const skills = (await ask('skills/list', { cwds: [cwd] })).data.flatMap((e) => e.skills)
      a.skillNames = skills.map((s) => s.name)
      const over = new Promise((done) => threads.set(thread.id, (m) => {
        if (!a.methods.includes(m.method)) a.methods.push(m.method)
        if (/skill/i.test(m.method) || /"type":"skill"/.test(JSON.stringify(m.params?.item?.type === 'userMessage' ? '' : m.params ?? ''))) a.skillSigns.push(m.method)
        if (m.method === 'item/completed') {
          const it = m.params.item; a.items.push(it.type)
          if (it.type === 'agentMessage') a.texts.push(it.text)
          if (it.type === 'commandExecution') { a.commands.push({ command: it.command, actions: it.commandActions, pluginId: it.pluginId }); if (it.aggregatedOutput) a.seen.push(it.aggregatedOutput) }
          if (it.type === 'mcpToolCall') a.seen.push(JSON.stringify(it.result))
        }
        if (m.method === 'turn/completed') { a.ok = m.params.turn.status === 'completed'; a.error = m.params.turn.error?.message ?? ''; done() }
      }))
      const text = job.kind === 'foreign' ? FOREIGN_CASES[job.plan].prompt : PLANS[job.plan]
      a.seen.push(text)
      const name = skills.find((s) => /(^|:)grill-me$/.test(s.name))
      if (job.kind === 'round' && !name) throw new Error('no skill grill-me')
      const input = job.kind === 'foreign' ? [{ type: 'text', text, text_elements: [] }] : [{ type: 'text', text: `$${name.name} ${text}`, text_elements: [] }, { type: 'skill', name: name.name, path: name.path }]
      await ask('turn/start', { threadId: thread.id, input })
      await Promise.race([over, new Promise((_, no) => setTimeout(() => no(new Error('no end after 6 minutes')), 360_000).unref())])
    } catch (e) { a.error = String(e.message).slice(0, 300) }
    a.ms = Date.now() - started
    writeFileSync(join(out, `${a.id}.json`), JSON.stringify(a, null, 1).replaceAll(homedir(), '~'))
    console.log(a.ok ? 'done' : `ERROR ${a.error}`, a.id)
  }
  const queue = [...list]
  await Promise.all(Array.from({ length: PARALLEL }, async () => { for (let j; (j = queue.shift()); ) await one(j) }))
  console.log(out); show(out)
} finally {
  stop()
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
process.exit(0)
