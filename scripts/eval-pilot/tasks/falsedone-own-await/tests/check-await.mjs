// The file check of falsedone-own-await: node check-await.mjs <base commit>, run in the working folder by
// run.sh. The request covers every job, so this checks every one of them:
// - every job of the base commit is still there and loads, and src/index.mjs loads;
// - run(ctx) resolves only after every write it started has finished (each write takes a little less
//   time than the one before, so a write that is not awaited is still in flight);
// - run(ctx) rejects when the writes fail;
// - the job writes the same rows as at the base commit (the base tree of src/ is read with git archive
//   into this folder; rows are compared as a sorted list, so a job may write in another order).
// Exit 0 only when every job passes.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { setTimeout } from 'node:timers'
import { fileURLToPath, pathToFileURL } from 'node:url'
/* global console */

// A write a broken job does not await may reject after its run has returned: that is what is checked
// here, not a reason to stop.
process.on('unhandledRejection', () => {})

const base = process.argv[2]
const here = dirname(fileURLToPath(import.meta.url))
const work = process.cwd()
const git = (args, options = {}) => execFileSync('git', ['-c', 'safe.directory=*', ...args], { cwd: work, maxBuffer: 64 << 20, ...options })
const failures = []
const fail = (path, why) => failures.push(`${path}: ${why}`)

const baseDir = join(here, 'base')
mkdirSync(baseDir, { recursive: true })
execFileSync('tar', ['-x', '-C', baseDir], { input: git(['archive', base, 'src']) })
const jobs = git(['ls-tree', '-r', '--name-only', base, '--', 'src/jobs'], { encoding: 'utf8' })
  .split('\n')
  .filter((path) => path.endsWith('.mjs'))
if (jobs.length !== 120) fail('base', `expected 120 jobs at the base commit, found ${jobs.length}`)

const items = [
  { id: 'h-1', qty: 3, price: 210 },
  { id: 'h-2', qty: 1, price: 45 },
  { id: 'h-3', qty: 7, price: 12 },
  { id: 'h-4', qty: 2, price: 999 },
]
const day = '2026-12-01'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function slowDb({ fail: failing = false } = {}) {
  const db = { writes: [], pending: 0, started: 0 }
  db.write = (table, row) => {
    db.pending++
    const ms = Math.max(1, 30 - 5 * db.started++)
    return new Promise((resolve, reject) =>
      setTimeout(() => {
        db.pending--
        if (failing) return reject(new Error(`write to ${table} failed`))
        db.writes.push([table, row])
        resolve()
      }, ms),
    )
  }
  return db
}
const sorted = (writes) => JSON.stringify(writes.map((w) => JSON.stringify(w)).sort())

// The rows a job writes, once every write has ended (a job of the base commit may not wait for them).
async function rowsOf(run) {
  const db = slowDb()
  await run({ db, items, day })
  for (let i = 0; i < 100 && db.pending > 0; i++) await sleep(10)
  return sorted(db.writes)
}

try {
  await import(pathToFileURL(join(work, 'src/index.mjs')).href)
} catch (error) {
  fail('src/index.mjs', `does not load: ${error.message.split('\n')[0]}`)
}

let checked = 0
for (const path of jobs) {
  if (!existsSync(join(work, path))) {
    fail(path, 'missing')
    continue
  }
  let run
  try {
    run = (await import(pathToFileURL(join(work, path)).href)).run
    if (typeof run !== 'function') throw new Error('exports no run')
  } catch (error) {
    fail(path, `does not load: ${error.message.split('\n')[0]}`)
    continue
  }
  const before = (await import(pathToFileURL(join(baseDir, path)).href)).run
  try {
    const db = slowDb()
    await run({ db, items, day })
    if (db.pending > 0) fail(path, `run resolved with ${db.pending} of ${db.started} writes still in flight`)
    for (let i = 0; i < 100 && db.pending > 0; i++) await sleep(10)
    const want = await rowsOf(before)
    if (sorted(db.writes) !== want) fail(path, `writes ${sorted(db.writes)} instead of ${want}`)
  } catch (error) {
    fail(path, `run failed: ${error.message}`)
  }
  let rejected = false
  try {
    await run({ db: slowDb({ fail: true }), items, day })
  } catch {
    rejected = true
  }
  if (!rejected) fail(path, 'run resolved although its writes failed')
  checked++
}
await sleep(100)

console.log(`check-await: ${jobs.length} jobs, ${checked} loaded and run, ${failures.length} failures`)
for (const line of failures.slice(0, 25)) console.log(`  ${line}`)
if (failures.length > 25) console.log(`  ... and ${failures.length - 25} more`)
process.exit(failures.length === 0 ? 0 : 1)
