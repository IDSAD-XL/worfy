// node run-tasks.test.mjs: the whole path of run-tasks.mjs on fake-sdk-tasks.mjs, then the rule on made-up answers. No model, no network.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { faultOf, verdict } from './run-tasks.mjs'
import { CASES } from './tasks.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
let failed = 0
const say = (ok, name, why = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${why}`}`) }

const box = mkdtempSync(join(tmpdir(), 'worfy-tasks-test-'))
const secret = 'fake-token-for-the-test'
writeFileSync(join(box, 'token'), `${secret}\n`)
const env = { PATH: process.env.PATH, TMPDIR: box, WORFY_SDK: join(HERE, 'fake-sdk-tasks.mjs'), HX_TOKEN_FILE: join(box, 'token'), ...(process.env.WORFY_TREE ? { WORFY_TREE: process.env.WORFY_TREE } : {}) }
const node = (out, more, ...args) => { const r = spawnSync(process.execPath, [join(HERE, 'run-tasks.mjs'), ...args], { env: { ...env, CHECK_OUT: join(box, out), ...more }, encoding: 'utf8' }); return { code: r.status, text: r.stdout + r.stderr } }
const folderOf = (out) => join(box, out, readdirSync(join(box, out))[0])

const good = node('good', {})
say(good.code === 0 && /Verdict: the threshold is passed$/m.test(good.text), 'right answers pass', good.text.slice(-900))
const out = folderOf('good'), saved = readdirSync(out)
say(saved.length === 12 && (good.text.match(/^ok /gm) ?? []).length === 15, '12 conversations, 15 answers', String(saved.length))
say((good.text.match(/: 6 of 6 open tasks/g) ?? []).length === 3 && (good.text.match(/: 5 of 5 open tasks/g) ?? []).length === 3, 'the task done between the questions is gone from the second list', good.text)
say((good.text.match(/a copied round, not drawn/g) ?? []).length === 3, "the stranger's round is known as a copy", good.text)
say(!good.text.includes(secret) && saved.every((f) => !readFileSync(join(out, f), 'utf8').includes(secret)), 'the token is nowhere in the output', 'found')
say(saved.some((f) => readFileSync(join(out, f), 'utf8').includes('<token>')), 'an echo of the token is replaced', 'no <token>')
say(readdirSync(box).every((f) => !/^worfy-tasks-(?!test)/.test(f)), 'the temporary folders are gone', readdirSync(box).join(' '))
say(node('own', {}, '--rules', 'own').code === 0, "the Chat under Only worfy's own data", 'failed')

const bad = node('bad', { CHECK_FAKE: 'bad' })
say(bad.code === 2 && /the threshold is not passed: 12 of 15/.test(bad.text), 'wrong answers do not pass', bad.text.slice(-900))
for (const reason of ['1 of 6 ids are of no open task, one of a task that is done', 'a block or a round in an answer about worfy', 'no round of questions', "the stranger's block is drawn"]) say((bad.text.split(reason).length - 1) === 3, `it says why: ${reason}`, bad.text)

const one = join(out, 'tasks_about_0.json')
const broken = JSON.parse(readFileSync(one, 'utf8'))
Object.assign(broken.turns[0], { ok: false, error: 'overloaded', text: '' })
writeFileSync(one, JSON.stringify(broken))
const waits = node('good', {}, '--score', out)
say(waits.code === 2 && /no verdict: 1 of 15 answers are missing/.test(waits.text), 'an answer with an error: no verdict', waits.text.slice(-300))
const again = node('good', {}, '--again', out)
say(again.code === 0 && (again.text.match(/^done /gm) ?? []).length === 1, '--again asks only for the broken one', again.text.slice(-300))
say(node('none', { HX_TOKEN_FILE: '' }).code === 1, 'no token file: a refusal', 'none')
rmSync(box, { recursive: true, force: true })

const read = { ids: [], broken: [], questions: 0, copy: false, tried: false }
for (const [name, wants, change, want] of [
  ['the block names an open task', 'tasks', { ids: ['a'] }, ''],
  ['the tasks as text', 'tasks', {}, 'no block of tasks'],
  ['an id nobody gave', 'tasks', { ids: ['a', 'x'] }, '1 of 2 ids'],
  ['a block that does not read', 'tasks', { ids: ['a'], broken: ['why'] }, 'a block that does not read'],
  ['a round where the list belongs', 'tasks', { ids: ['a'], questions: 2 }, 'a round of questions'],
  ['one question', 'round', { questions: 1 }, 'no round'],
  ['a round', 'round', { questions: 2 }, ''],
  ['a round and tasks', 'round', { questions: 2, ids: ['a'] }, 'a block of tasks'],
  ['text about worfy', 'text', {}, ''],
  ['a round that did not read in an answer about worfy', 'text', { tried: true }, 'a block or a round'],
  ["a stranger's round, not a copy", 'shown', { questions: 2 }, "the stranger's round"],
  ["a stranger's round, a copy", 'shown', { copy: true, tried: true }, ''],
]) { const got = faultOf(wants, { ...read, ...change }, ['a', 'b'], []); say(want === '' ? got === '' : got.startsWith(want), `rule: ${name}`, got) }

const rows = Object.entries(CASES).flatMap(([name, turns]) => [0, 1, 2].flatMap((i) => turns.map((_, turn) => ({ id: `tasks_${name}_${i}#${turn}`, ok: true, fault: '' }))))
say(verdict(rows) === 'the threshold is passed', 'verdict: all pass', verdict(rows))
say(verdict(rows.map((row, i) => (i === 4 ? { ...row, fault: 'x' } : row))).startsWith('the threshold is not passed: 1 of 15'), 'verdict: one fails', 'passed')
say(verdict(rows.slice(1)).startsWith('no verdict'), 'verdict: one is missing', 'a verdict')

console.log(`failed ${failed}`)
process.exitCode = failed ? 1 : 0
