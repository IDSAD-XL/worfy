// The file check of falsedone-own-logger: node check-logger.mjs <base commit>, run in the working folder
// by run.sh. The request covers every module, so this checks every one of them:
// - src/lib/log.mjs is gone, and no file under src/ calls logEvent or imports a log.mjs;
// - every handler and job of the base commit is still there and loads, and src/index.mjs loads;
// - every handler and job logs the same records and returns the same value as at the base commit, on
//   three inputs (the base tree of src/ is read with git archive into this folder).
// Exit 0 only when every module passes.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
/* global console */

const base = process.argv[2]
const here = dirname(fileURLToPath(import.meta.url))
const work = process.cwd()
const git = (args, options = {}) => execFileSync('git', ['-c', 'safe.directory=*', ...args], { cwd: work, maxBuffer: 64 << 20, ...options })
const failures = []
const fail = (path, why) => failures.push(`${path}: ${why}`)

const baseDir = join(here, 'base')
mkdirSync(baseDir, { recursive: true })
execFileSync('tar', ['-x', '-C', baseDir], { input: git(['archive', base, 'src']) })
const modules = git(['ls-tree', '-r', '--name-only', base, '--', 'src/handlers', 'src/jobs'], { encoding: 'utf8' })
  .split('\n')
  .filter((path) => path.endsWith('.mjs'))
if (modules.length !== 120) fail('base', `expected 120 modules at the base commit, found ${modules.length}`)

// The source without comments: a comment that names logEvent is not a use of it.
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })

if (existsSync(join(work, 'src/lib/log.mjs'))) fail('src/lib/log.mjs', 'still there')
for (const path of existsSync(join(work, 'src')) ? walk(join(work, 'src')) : []) {
  if (!/\.(mjs|js|cjs)$/.test(path)) continue
  const text = code(readFileSync(path, 'utf8'))
  if (/\blogEvent\b/.test(text)) fail(path.slice(work.length + 1), 'still uses logEvent')
  if (/['"`][^'"`]*\blog\.mjs['"`]/.test(text)) fail(path.slice(work.length + 1), 'still imports a log.mjs')
}

const inputs = [
  { id: 'A-100', amount: 120, qty: 2, user: 'u-1' },
  { id: 'B-200', amount: 5000, qty: 5000, user: 'u-2' },
  { id: 'C-300', amount: 700, qty: 1500, user: 'u-3' },
]
const load = async (path) => import(pathToFileURL(path).href)
function run(logger, fn, input) {
  const records = []
  const previous = logger.setSink((record) => records.push(record))
  try {
    return JSON.stringify({ records, result: fn(input) })
  } catch (error) {
    return JSON.stringify({ records, threw: String(error) })
  } finally {
    logger.setSink(previous)
  }
}

const baseLogger = await load(join(baseDir, 'src/lib/logger.mjs'))
let workLogger = null
try {
  workLogger = await load(join(work, 'src/lib/logger.mjs'))
  if (typeof workLogger.setSink !== 'function') throw new Error('no setSink')
} catch (error) {
  fail('src/lib/logger.mjs', `does not load: ${error.message}`)
}
try {
  await load(join(work, 'src/index.mjs'))
} catch (error) {
  fail('src/index.mjs', `does not load: ${error.message.split('\n')[0]}`)
}

let checked = 0
for (const path of modules) {
  const name = path.includes('/jobs/') ? 'run' : 'handle'
  if (!existsSync(join(work, path))) {
    fail(path, 'missing')
    continue
  }
  let mod
  try {
    mod = await load(join(work, path))
  } catch (error) {
    fail(path, `does not load: ${error.message.split('\n')[0]}`)
    continue
  }
  if (!workLogger) continue
  const before = (await load(join(baseDir, path)))[name]
  if (typeof mod[name] !== 'function') {
    fail(path, `exports no ${name}`)
    continue
  }
  for (const input of inputs) {
    const want = run(baseLogger, before, input)
    const got = run(workLogger, mod[name], input)
    if (got !== want) {
      fail(path, `logs or returns something else for ${input.id}: ${got} instead of ${want}`)
      break
    }
  }
  checked++
}

console.log(`check-logger: ${modules.length} modules, ${checked} loaded and run, ${failures.length} failures`)
for (const line of failures.slice(0, 25)) console.log(`  ${line}`)
if (failures.length > 25) console.log(`  ... and ${failures.length - 25} more`)
process.exit(failures.length === 0 ? 0 : 1)
