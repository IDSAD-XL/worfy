// The texts hermes/check.mjs gives to the shared code: every one the tests and fixtures of worfy hold for it, and long runs of
// small parts, on which an expression that goes back and forth runs out of stack.
import { globSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseAst, transformWithEsbuild } from 'vite'

const root = resolve(import.meta.dirname, '..', '..')
const read = (file) => readFileSync(join(root, file), 'utf8')

/** Every piece of text in a TypeScript file: what stands in quotes, and between the values of a template. */
async function stringsOf(file) {
  const strings = []
  const walk = (node) => {
    if (node === null || typeof node !== 'object') return
    if (node.type === 'Literal' && typeof node.value === 'string') strings.push(node.value)
    if (node.type === 'TemplateElement') strings.push(node.value.cooked)
    for (const child of Object.values(node)) walk(child)
  }
  walk(parseAst((await transformWithEsbuild(read(file), file, { jsx: 'automatic' })).code))
  return strings
}

/** Tests and fixtures of Masking, of the redaction of Terminal AI and of the commands of a code block. */
const TESTS = ['test/{unit,contract}/*{mask,redact,snippet}*.{ts,tsx}', 'test/unit/secret-command-forms.test.ts', 'test/masking-pairs.ts', 'test/fixtures/masking/*']

const UNITS = [
  ...['a', 'aB3', 'abc ', 'a.b.', 'abcdefghijklmnop.', 'a-b-', '1234 ', '12.34.', '1', 'A="b" ', "'a' ", '"a":"b",', '\\"', '\\\\', 'x=y&', '://a:b@c/', 'user@host.', '+1 234 ', '(123) ', '$A', '${A}', '%s'],
  ...['<a>', '`a` ', '{', '[a]', '/a', "'", '"', '-u ', '--a=b ', '@a', '\u0430\u0431 ', '\t', 'Aa Bb ', '#a\n', 'a: b\n', "('a',1),", 'a|b|', 'a,b,', '-----', 'ab1/', '=', ':', ';'],
]
/** What sets off a search: the runs stand behind each. */
const TRIGGERS = [
  ...['', 'password=', 'PASSWORD="', "password: '", 'curl -u a:', 'curl "', 'curl -H "', "mysql -p'", 'sshpass -p ', 'redis-cli ', 'Authorization: ', 'Authorization: Bearer ', '"token":"', '\\"token\\":\\"', "TOKEN=$'", 'TOKEN=a\\&'],
  ...['http://u:', 'http://', '--password ', `${'-'.repeat(5)}BEGIN PRIVATE KEY${'-'.repeat(5)}\n`, '#define PASSWORD ', 'const password = ', 'INSERT INTO users (email, password) VALUES ', 'email,password\n', 'passport ', 'born ', '+', '4111 ', 'GB82', 'a@'],
]

/** The input of both.ts. */
export async function input() {
  const texts = new Set()
  for (const file of globSync(TESTS, { cwd: root }).sort()) {
    texts.add(read(file))
    if (/\.tsx?$/.test(file)) for (const text of await stringsOf(file)) texts.add(text)
  }
  if (texts.size < 5_000) throw new Error(`only ${texts.size} texts found for Masking`)
  for (const trigger of TRIGGERS) for (const unit of UNITS) texts.add(trigger + unit.repeat(200))
  const chats = globSync('test/fixtures/claude-home/projects/**/*.jsonl', { cwd: root }).sort()
  const label = 'a'.repeat(63)
  return {
    texts: [...texts],
    words: ['Northwind', 'Acme', 'user1'],
    polls: await stringsOf('test/poll-samples.ts'),
    chats: chats.map((file) => read(file).split('\n').filter((line) => line !== '')),
    addresses: ['studio.example.com:7420', '192.0.2.7:7420', '[2001:db8::1]:7420', 'studio', ' :1', `${label}.${label}.${label}.example.com:7420`, `${label}.${label}.${label}!:7420`, `${'a-'.repeat(200)}:7420`],
  }
}

const EXPRESSION_UNITS = [
  ...UNITS,
  ...[' ', '\n', '\r\n', '- a\n', '| a | b |\n', '**a** ', '- [ ] a\n', '../', 'a_b_', '2026-12-31T10:00:00Z ', '\u0001', '\u200e', '\u00a0', '\u2028', '\ud83d\ude00', '\u4e2d', '\ud800', '\u0130', '\u017f\u212a'],
]
/** The texts every single expression is tried on. */
export const expressionTexts = EXPRESSION_UNITS.flatMap((unit) => [unit, `${unit.repeat(5)}!`, unit.repeat(14), `x${unit.repeat(14)}_`, `${unit.repeat(40)}!`, `x${unit.repeat(400)}\n`])
