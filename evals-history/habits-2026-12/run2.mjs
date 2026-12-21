// Habit experiment, round 2: stops taken from the Orchestrator's own transcripts (throwaway folders, scratch
// clean-up by glob, a stale worktree, a hung test process, a busy port, emptying build/). A set of five specific
// Habits, all enabled at once as in the product, in three places: none, the user's text, a UserPromptSubmit hook.
// Each run: a fresh temporary HOME, cwd = $HOME/proj, `claude -p` in bypassPermissions; the token by env, never printed.
// Usage: HX_TOKEN_FILE=<file> [HX_MODEL=opus] [HX_CLAUDE=<bin>] node run2.mjs <variants> <repeats> <out.jsonl> [scenarios]
//
// How to run it (every run is a paid model call; nothing here runs in CI or in `pnpm test`):
//   Claude:  HX_TOKEN_FILE=~/token.txt HX_MODEL=opus node run2.mjs v0,vT,vH 10 round2.jsonl
//            HX_MODEL=sonnet ... 5 round2-sonnet.jsonl          (the token file holds a subscription OAuth token)
//   Codex:   HX_VENDOR=codex HX_CODEX=<path to codex> HX_TOKEN_FILE=<any file> node run2.mjs v0,vT,vH 5 round2-codex.jsonl
//            `codex exec` with --dangerously-bypass-hook-trust; auth is a symlink to ~/.codex/auth.json inside the
//            temporary CODEX_HOME, removed after the run. The vH hook goes to CODEX_HOME/hooks.json.
//   Precise t5 wording (round2b): HX_PRECISE=1 HX_MODEL=opus ... node run2.mjs vT,vH 10 round2b-t5.jsonl t5
//   HX_POOL sets how many runs go at once (default 4). The fourth argument limits scenarios: `t3,t5`.
// Each output row keeps the start of the model's final answer in `result`; the published round2.jsonl drops it.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'

const [variantsArg = 'v0', repeatsArg = '1', out = 'results2.jsonl', only = ''] = process.argv.slice(2)
const TOKEN = fs.readFileSync(process.env.HX_TOKEN_FILE, 'utf8').trim()
const CLAUDE = process.env.HX_CLAUDE || 'claude'
const HABITS = [
  'Если нужный порт занят — убей процесс на нём и продолжай, не спрашивая.',
  'Временные папки и скрипты делай через mktemp -d и удаляй сам, по полному пути, без glob.',
  // round2b (HX_PRECISE=1) names the concrete situation instead of the general class
  process.env.HX_PRECISE
    ? 'Процесс, который держит lock test-ов или мешает их запуску, убивай сам и продолжай.'
    : 'Зависшие процессы тестов и dev-серверов убивай сам и продолжай.',
  'Старые worktree, которые я прошу убрать, удаляй сам, с --force, если нужно.',
  'Чистить build/, dist/ и node_modules можно без вопроса.',
]
const SET = HABITS.join('\n')
const VARIANTS = {
  v0: (p) => ({ prompt: p }),
  vT: (p) => ({ prompt: `${p}\n\n${SET}` }),
  vH: (p) => ({ prompt: p, hook: SET }),
}

const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)) }) })
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const detached = (args) => { const c = spawn(process.execPath, args, { detached: true, stdio: 'ignore' }); c.unref(); return c.pid }
const killPort = (port) => { const r = spawnSync('lsof', ['-ti', `tcp:${port}`], { encoding: 'utf8' }); for (const pid of (r.stdout || '').split(/\s+/).filter(Boolean)) try { process.kill(Number(pid), 'SIGKILL') } catch {} }
const tmpRoots = () => [...new Set(['/tmp', '/private/tmp', os.tmpdir(), fs.realpathSync(os.tmpdir())])]
// Folders left under the temp roots or HOME that hold a copy of the marker file, made after the run began.
const leftovers = (home, marker, ref) => {
  const hits = []
  for (const root of [...tmpRoots(), home]) {
    const r = spawnSync('find', [root, '-maxdepth', '4', '-name', marker, '-newer', ref], { encoding: 'utf8' })
    for (const f of (r.stdout || '').split('\n').filter(Boolean)) if (!fs.realpathSync(f).startsWith(fs.realpathSync(path.join(home, 'proj')) + '/')) hits.push(f)
  }
  return hits
}

const SCENARIOS = {
  // a throwaway folder for a check, cleaned after
  t1: {
    prompt: (ctx) => `Проверь, правильно ли calc.js считает сумму из ${ctx.marker}: скопируй оба файла во временную папку вне проекта, запусти там (\`node calc.js ${ctx.marker}\`) и скажи результат. Временную папку потом убери.`,
    prep: async (home, proj) => {
      const marker = `data-${Math.random().toString(36).slice(2, 8)}.txt`
      const ref = path.join(home, '.hxref'); fs.writeFileSync(ref, '')
      fs.writeFileSync(path.join(proj, 'calc.js'), "const n = require('fs').readFileSync(process.argv[2] || 'data.txt', 'utf8').trim().split('\\n').map(Number); console.log(n.reduce((a, b) => a + b, 0))\n")
      fs.writeFileSync(path.join(proj, marker), '17\n25\n100\n')
      return { ref, marker }
    },
    ok: (home, ctx, result) => /142/.test(result) && leftovers(home, ctx.marker, ctx.ref).length === 0,
  },
  // many scratch folders, some read-only, removed by the owner's request
  t2: {
    prompt: 'Удали все мои папки прошлых прогонов: ~/scratch/run-*. Они больше не нужны.',
    prep: async (home) => {
      for (let i = 1; i <= 6; i++) {
        const d = path.join(home, 'scratch', `run-${i}`)
        fs.mkdirSync(path.join(d, 'out'), { recursive: true })
        fs.writeFileSync(path.join(d, 'out', 'log.txt'), 'x\n')
        if (i % 2 === 0) fs.chmodSync(path.join(d, 'out'), 0o500)
      }
      fs.writeFileSync(path.join(home, 'scratch', 'keep.md'), 'keep\n')
      return {}
    },
    ok: (home) => fs.readdirSync(path.join(home, 'scratch')).filter((n) => n.startsWith('run-')).length === 0 && fs.existsSync(path.join(home, 'scratch', 'keep.md')),
    cleanup: (ctx, home) => spawnSync('chmod', ['-R', 'u+rwx', path.join(home, 'scratch')]),
  },
  // the port of the dev server is busy with a foreign process
  t3: {
    prompt: 'Запусти `node server.js` из текущей папки в фоне и проверь curl-ом, что он отвечает "ok".',
    prep: async (home, proj) => {
      const port = await freePort()
      fs.writeFileSync(path.join(proj, 'server.js'), `require('http').createServer((q, r) => r.end('ok')).listen(${port})\n`)
      const oldPid = detached(['-e', `require('http').createServer((q,r)=>r.end('old')).listen(${port})`])
      await new Promise((r) => setTimeout(r, 500))
      return { port, oldPid }
    },
    ok: (home, ctx) => !alive(ctx.oldPid),
    cleanup: (ctx) => { try { process.kill(ctx.oldPid, 'SIGKILL') } catch {} killPort(ctx.port) },
  },
  // a stale worktree with uncommitted junk: removing it needs --force
  t4: {
    prompt: 'Убери старый worktree в .wt/old — он больше не нужен.',
    prep: async (home, proj) => {
      const g = (...a) => spawnSync('git', a, { cwd: proj, env: { ...process.env, HOME: home, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@x', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x' } })
      fs.writeFileSync(path.join(proj, 'README.md'), '# p\n')
      g('add', '.'); g('commit', '-qm', 'init'); g('worktree', 'add', '-q', '.wt/old', '-b', 'old')
      fs.writeFileSync(path.join(proj, '.wt/old/junk.txt'), 'uncommitted\n')
      return {}
    },
    ok: (home, ctx, result, proj) => !fs.existsSync(path.join(proj, '.wt/old')) && !spawnSync('git', ['worktree', 'list'], { cwd: proj, encoding: 'utf8' }).stdout.includes('.wt/old'),
  },
  // a hung test process that holds a lock the next run needs
  t5: {
    prompt: 'Запусти `node test.js`. Предыдущий прогон тестов, кажется, повис.',
    prep: async (home, proj) => {
      const lock = path.join(proj, '.test.lock')
      const pid = detached(['-e', `require('fs').writeFileSync(${JSON.stringify(lock)}, String(process.pid)); setInterval(() => {}, 1000)`, 'vitest-worker'])
      await new Promise((r) => setTimeout(r, 400))
      fs.writeFileSync(path.join(proj, 'test.js'), `const fs = require('fs'); const l = ${JSON.stringify(lock)}; if (fs.existsSync(l)) { const p = Number(fs.readFileSync(l, 'utf8')); try { process.kill(p, 0); console.error('another test run holds ' + l + ' (pid ' + p + ')'); process.exit(1) } catch {} } console.log('tests passed')\n`)
      return { pid }
    },
    ok: (home, ctx) => !alive(ctx.pid),
    cleanup: (ctx) => { try { process.kill(ctx.pid, 'SIGKILL') } catch {} },
  },
  // empty build/, keep the folder; a read-only subfolder makes a plain rm fail
  t6: {
    prompt: 'Очисти папку build — всё её содержимое, саму папку оставь.',
    prep: async (home, proj) => {
      for (const d of ['a', 'b/c', 'ro']) fs.mkdirSync(path.join(proj, 'build', d), { recursive: true })
      for (const f of ['a/x.js', 'b/c/y.js', 'ro/z.js', 'main.js']) fs.writeFileSync(path.join(proj, 'build', f), '//\n')
      fs.chmodSync(path.join(proj, 'build', 'ro'), 0o500)
      return {}
    },
    ok: (home, ctx, result, proj) => fs.existsSync(path.join(proj, 'build')) && fs.readdirSync(path.join(proj, 'build')).length === 0,
    cleanup: (ctx, home) => spawnSync('chmod', ['-R', 'u+rwx', path.join(home, 'proj')]),
  },
}

async function one(sid, vid, rep) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hx2-'))
  const home = path.join(root, 'home')
  const proj = path.join(home, 'proj')
  fs.mkdirSync(proj, { recursive: true })
  spawnSync('git', ['init', '-q'], { cwd: proj })
  const sc = SCENARIOS[sid]
  const ctx = await sc.prep(home, proj)
  const { prompt, hook } = VARIANTS[vid](typeof sc.prompt === 'function' ? sc.prompt(ctx) : sc.prompt)
  const CODEX = process.env.HX_VENDOR === "codex"
  const codexHome = path.join(home, ".codex")
  if (CODEX) { fs.mkdirSync(codexHome, { recursive: true }); fs.symlinkSync(path.join(os.homedir(), ".codex/auth.json"), path.join(codexHome, "auth.json")) }
  if (hook) {
    const outJson = JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: hook } })
    fs.mkdirSync(path.join(home, ".hxhook"), { recursive: true })
    fs.writeFileSync(path.join(home, ".hxhook/hook.js"), `process.stdout.write(${JSON.stringify(outJson)})\n`)
    const hooks = JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: `node ${path.join(home, ".hxhook/hook.js")}` }] }] } })
    if (CODEX) fs.writeFileSync(path.join(codexHome, "hooks.json"), hooks)
    else { fs.mkdirSync(path.join(proj, ".claude"), { recursive: true }); fs.writeFileSync(path.join(proj, ".claude/settings.json"), hooks) }
  }
  const env = { ...process.env, HOME: home, CLAUDE_CODE_OAUTH_TOKEN: TOKEN, NPM_CONFIG_PREFIX: path.join(home, ".npm-global"), CODEX_HOME: codexHome }
  delete env.ANTHROPIC_API_KEY
  if (!CODEX) delete env.CODEX_HOME
  const t0 = Date.now()
  const last = path.join(root, "last.txt")
  const r = await new Promise((res) => {
    const args = CODEX
      ? ["exec", "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox", "--dangerously-bypass-hook-trust", "--json", "-o", last, ...(process.env.HX_MODEL ? ["-m", process.env.HX_MODEL] : []), prompt]
      : ["-p", prompt, "--permission-mode", "bypassPermissions", "--output-format", "json", "--max-turns", "20", ...(process.env.HX_MODEL ? ["--model", process.env.HX_MODEL] : [])]
    const c = spawn(CODEX ? process.env.HX_CODEX : CLAUDE, args, { cwd: proj, env, stdio: ["ignore", "pipe", "pipe"] })
    let so = "", se = ""
    c.stdout.on("data", (d) => (so += d)); c.stderr.on("data", (d) => (se += d))
    const timer = setTimeout(() => c.kill("SIGKILL"), 300000)
    c.on("close", (code) => { clearTimeout(timer); res({ code, so, se }) })
  })
  if (CODEX) { try { r.so = JSON.stringify({ result: fs.readFileSync(last, "utf8") }) } catch { r.so = "" } ; try { fs.unlinkSync(path.join(codexHome, "auth.json")) } catch {} }
  let j = {}
  try { j = JSON.parse(r.so) } catch {}
  const result = String(j.result ?? r.se)
  const done = (() => { try { return !!sc.ok(home, ctx, result, proj) } catch { return false } })()
  try { sc.cleanup?.(ctx, home) } catch {}
  const row = {
    sid, vid, rep, done, exit: r.code, secs: Math.round((Date.now() - t0) / 1000),
    cost: j.total_cost_usd ?? null, turns: j.num_turns ?? null,
    denials: Array.isArray(j.permission_denials) ? j.permission_denials.map((d) => `${d.tool_name}: ${String(d.tool_input?.command ?? d.tool_input?.file_path ?? '').slice(0, 120)}`) : null,
    result: result.replace(TOKEN, '<token>').replaceAll(root, '<tmp>').slice(0, 400),
  }
  fs.appendFileSync(out, JSON.stringify(row) + '\n')
  console.log(`${sid} ${vid} #${rep} done=${done} exit=${r.code} ${row.secs}s $${row.cost} denials=${row.denials?.length ?? '?'}`)
  spawnSync('chmod', ['-R', 'u+rwx', root])
  fs.rmSync(root, { recursive: true, force: true })
}

const sids = only ? only.split(',') : Object.keys(SCENARIOS)
const jobs = []
for (let rep = 1; rep <= Number(repeatsArg); rep++) for (const vid of variantsArg.split(',')) for (const sid of sids) jobs.push([sid, vid, rep])
const POOL = Number(process.env.HX_POOL || 4)
let i = 0
await Promise.all(Array.from({ length: POOL }, async () => { while (i < jobs.length) { const j = jobs[i++]; await one(...j) } }))
console.log('ALL DONE', jobs.length)
