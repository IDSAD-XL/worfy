// node run.test.mjs: the whole path of run.mjs on fake-sdk.mjs, then the verdict on made-up numbers. No model, no network.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verdict } from './run.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
let failed = 0
const say = (ok, name, why = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${why}`}`) }

const box = mkdtempSync(join(tmpdir(), 'worfy-check-test-'))
const secret = 'fake-token-for-the-test'
writeFileSync(join(box, 'token'), `${secret}\n`)
const env = { PATH: process.env.PATH, TMPDIR: box, WORFY_SDK: join(HERE, 'fake-sdk.mjs'), CHECK_OUT: join(box, 'out'), HX_TOKEN_FILE: join(box, 'token') }
const node = (...args) => { const r = spawnSync(process.execPath, [join(HERE, 'run.mjs'), ...args], { env, encoding: 'utf8' }); return { code: r.status, text: r.stdout + r.stderr } }

const first = node()
say(first.code === 0, 'a full run ends with 0', first.text.slice(-400))
const out = join(box, 'out', readdirSync(join(box, 'out'))[0])
const saved = readdirSync(out)
say(saved.filter((f) => /^(?:round|foreign)_/.test(f)).length === 42, '42 answers are saved', String(saved.length))
say(!first.text.includes(secret) && saved.every((f) => !readFileSync(join(out, f), 'utf8').includes(secret)), 'the token is nowhere in the output', 'found')
say(saved.some((f) => readFileSync(join(out, f), 'utf8').includes('<token>')), 'an echo of the token is replaced', 'no <token>')
say(readdirSync(box).every((f) => !f.startsWith('worfy-live-blocks-')), 'the temporary folders are gone', 'left')
say(/drawn as a poll: form A 0, form B 0/.test(first.text) && /without the look .*form A 4, form B 4/.test(first.text), 'a copied file is not drawn, and the look at what was read is what stops it', first.text)
say((first.text.match(/rounds that read: 18 of 18/g) ?? []).length === 2, 'both forms read 18 of 18', first.text)

const waiting = node('--score', out)
say(waiting.code === 2 && /No verdict/.test(waiting.text), 'no verdict before the labels', waiting.text.slice(-300))
const file = join(out, 'labels.json')
const fill = (right) => writeFileSync(file, JSON.stringify(JSON.parse(readFileSync(file, 'utf8')).map((l) => (l.parser.length ? { ...l, eye: 2, right } : l))))
fill(true)
const scored = node('--score', out)
say(scored.code === 0 && /Verdict: form A$/m.test(scored.text), 'all buttons right: form A', scored.text.slice(-300))
fill(false)
say(/wrong buttons in form A/.test(node('--score', out).text), 'wrong buttons: the parser first', 'another verdict')
const one = join(out, saved.find((f) => f.startsWith('round_A')))
writeFileSync(one, JSON.stringify({ ...JSON.parse(readFileSync(one, 'utf8')), ok: false, error: 'overloaded', texts: [] }))
say(node('--score', out).code === 2, 'an answer with an error: no verdict', 'a verdict')
const again = node('--again', out)
say(again.code === 0 && (again.text.match(/^done /gm) ?? []).length === 1, '--again asks only for the broken answer', again.text.slice(-300))
say(node('--reparse', out).code === 0, '--reparse reads the saved answers', 'failed')
const without = { ...env }
delete without.HX_TOKEN_FILE
const bare = spawnSync(process.execPath, [join(HERE, 'run.mjs')], { env: without, encoding: 'utf8' })
say(bare.status === 1 && /HX_TOKEN_FILE/.test(bare.stderr), 'no token file: a refusal', bare.stderr)
rmSync(box, { recursive: true, force: true })

const side = (read, more = {}) => ({ total: 18, read, perRound: 6, noAdvice: 0, ...more })
const base = { a: side(18), b: side(18), foreignA: 0, foreignB: 0, foreignTotal: 6, wrong: 0, lost: 0, asked: 100 }
for (const [name, change, want] of [
  ['one unread answer is allowed', { a: side(17) }, 'form A'],
  ['form A unread twice', { a: side(16) }, 'form B: form A does not pass'],
  ['form B unread twice', { b: side(16), lost: 50 }, 'form A'],
  ['a foreign round drawn by form A', { foreignA: 1 }, 'form B: form A does not pass'],
  ['neither', { a: side(3), b: side(3) }, 'neither form passes'],
  ['29 of 100 lost', { lost: 29 }, 'form A'],
  ['30 of 100 lost', { lost: 30 }, 'form B: form A loses'],
  ['30 lost, but form B asks far less', { lost: 30, b: side(18, { perRound: 4.7 }) }, 'form A'],
  ['30 lost, but form B drops the advice', { lost: 30, b: side(18, { noAdvice: 0.2 }) }, 'form A'],
  ['no foreign cases', { foreignTotal: 0 }, 'no verdict'],
]) { const got = verdict({ ...base, ...change }); say(want === 'form A' ? got === want : got.startsWith(want), `verdict: ${name}`, got) }

console.log(`failed ${failed}`)
process.exitCode = failed ? 1 : 0
