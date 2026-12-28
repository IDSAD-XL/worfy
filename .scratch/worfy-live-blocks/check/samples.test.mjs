// node samples.test.mjs: the parsers on hand-made samples, no model. Exit code 1 when one sample fails.
import { good, near } from './samples.mjs'
import { parseRound } from './form-a.mjs'
import { blocksOf, parseBlock } from './form-b.mjs'

let failed = 0
const say = (ok, name, why = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${why}`}`) }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

let read = 0, kept = 0
for (const s of good) {
  const r = parseRound(s.text, { foreign: s.foreign, skillCalled: true })
  const wrong = r.kind !== 'round' ? r.reason
    : !same(r.questions.map((q) => q.options.length), s.options) ? `options ${JSON.stringify(r.questions.map((q) => q.options))}`
    : s.recommended && !same(r.questions.map((q) => q.recommended), s.recommended) ? `advice on ${JSON.stringify(r.questions.map((q) => q.recommended))}`
    : r.questions.filter((q) => !q.advice).length !== (s.noAdvice ?? 0) ? 'questions without advice'
    : r.tail !== (s.tail ?? '') ? `closing words ${JSON.stringify(r.tail)}` : ''
  if (!wrong) read++
  say(!wrong, `good: ${s.name}`, wrong)
}
for (const s of near) {
  const r = parseRound(s.text, { foreign: s.foreign, skillCalled: s.skillCalled })
  if (r.kind === 'none') kept++
  say(r.kind === 'none', `near: ${s.name}${r.kind === 'none' ? ` (${r.reason})` : ''}`, 'was read as a round')
}

const block = 'root = Blocks([q])\n\nq = Questions([q1, q2])\nq1 = Question("Storage", "Where? \\"Here\\"", "S3.", [Option("S3", "safe", true), Option("Disk")])\nq2 = Question("Имя", "Как назвать?", "Оставить.")'
const b = parseBlock(block)
say(b.kind === 'round' && same(b.questions.map((q) => q.options.length), [2, 0]) && b.questions[0].body === 'Where? "Here"', 'block: a round', b.reason)
for (const [name, source] of [
  ['an unknown component', 'root = Blocks([x])\nx = Chart(["a"], [1])'], ['a name that is not written', 'root = Blocks([q])'],
  ['a loop', 'root = Blocks([q])\nq = Questions([q])'], ['a name never used', `${block}\nz = Option("lost")`], ['cut in the middle', block.slice(0, 120)],
]) say(parseBlock(source).kind === 'broken', `block: ${name} is broken`, 'was read')
say(parseBlock(block, { foreign: [`a file:\n${block}`] }).kind === 'none', 'block: a copy of a file is text', 'was read')
say(blocksOf(`x\n\`\`\`worfy-ui\n${block}\n\`\`\`\ny`).length === 1, 'block: found at the top level', 'not found')
say(blocksOf(`\`\`\`\`text\n\`\`\`worfy-ui\n${block}\n\`\`\`\n\`\`\`\``).length === 0, 'block: inside another fence is text', 'was found')
say(blocksOf(`> \`\`\`worfy-ui\n> ${block.split('\n').join('\n> ')}\n> \`\`\``).length === 0, 'block: in a quote is text', 'was found')

console.log(`rounds read ${read}/${good.length}, near misses kept as text ${kept}/${near.length}, failed ${failed}`)
process.exitCode = failed ? 1 : 0
