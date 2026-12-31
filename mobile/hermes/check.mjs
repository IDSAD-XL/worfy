#!/usr/bin/env node
// Whether the shared code of worfy answers in Hermes, the engine of the phone app, what it answers in Node (worfy-mobile ticket 01):
//
//   npm run hermes        (in mobile/)
//
// The CI job `mobile-ios` runs it. It needs macOS with the Command Line Tools, `pnpm install` in the root and `npm ci` here.
// Hermes takes some expressions of Node without an error and finds something else: scripts/hermes-check.mjs refuses the forms
// that are known. This one needs no list of them, it runs both engines:
//
// 1. The shared code, bundled by Metro and compiled as the app is, loads in Hermes, and gives the answers of both.ts: Masking,
//    the redaction of Terminal AI, Run, rounds of questions, transcripts, addresses, three channels of the contract.
// 2. Every regular expression of the code the app loads, on the same runs of text.
//
// Exit codes: 0: no difference. 1: a difference, each named on stderr. 2: nothing was compared.
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import process from 'node:process'
import vm from 'node:vm'
import { expressionsOf, phoneModules } from '../../scripts/hermes-expressions.mjs'
import { removeTree } from '../../scripts/remove-tree.mjs'
import { compile, host, run, version } from './engine.mjs'
import { expressionTexts, input } from './texts.mjs'

const mobile = resolve(import.meta.dirname, '..')

/**
 * Hermes reads these otherwise, and with them this check shows that it finds a difference. When one is read as in Node, a newer
 * Hermes has mended it: take it out, here and in hermes-check.
 */
const DIFFERENT = [String.raw`/[^\P{C}\n\t]/u`, String.raw`/^\P{Lu}$/iu`]
/**
 * The expressions of zod for `z.hostname()`, `z.httpUrl()` and two of its patterns for an email: on 86 letters Hermes runs out of
 * stack in one, after 18 seconds. They are not tried, and the shared code may not use them (mobile/test/shared.test.ts).
 */
const unused = ([literal, places]) => places.every((place) => place.endsWith('/zod/v4/core/regexes.js')) && literal.includes('{0,61}')

/** Runs in both engines: what each expression finds in each text. */
const FINDINGS = `
const { texts } = JSON.parse(INPUT)
print(JSON.stringify(EXPRESSIONS.map((expression) => texts.map((text) => {
  try {
    const found = []
    expression.lastIndex = 0
    for (let n = 0; n < 4; n++) {
      const match = expression.exec(text)
      if (!match) break
      found.push([match.index, [...match], match.groups ? { ...match.groups } : null])
      if (!expression.global && !expression.sticky) break
      if (match[0] === '') expression.lastIndex++
    }
    return JSON.stringify(found)
  } catch (error) {
    return String(error)
  }
}))))
`

/** The bundle of both.ts, as Metro makes the one of the app, without the start of React Native. */
async function bundle(out) {
  // Expo reads this folder as its project.
  process.chdir(mobile)
  const need = createRequire(join(mobile, 'package.json'))
  const Metro = need('metro')
  const config = await Metro.loadConfig({ config: join(mobile, 'metro.config.js'), projectRoot: mobile })
  const serializer = { ...config.serializer, getModulesRunBeforeMainModule: () => [], getPolyfills: () => [], customSerializer: undefined }
  await Metro.runBuild(
    { ...config, reporter: { update: () => undefined }, serializer },
    { entry: 'hermes/both.ts', out, bundleOut: out, platform: 'ios', dev: false, minify: false, customTransformOptions: { engine: 'hermes' }, unstable_transformProfile: 'hermes-stable' },
  )
}

/** What `script` prints in Node and in Hermes. */
function inBoth(program, script, given, folder) {
  const text = JSON.stringify(given)
  let node
  // What the app has too: Hermes, or React Native, brings each of them.
  const globals = { atob, TextDecoder, TextEncoder }
  const began = Date.now()
  vm.runInNewContext(readFileSync(script, 'utf8'), { ...globals, INPUT: text, print: (line) => (node = line) }, { filename: script })
  const between = Date.now()
  writeFileSync(join(folder, 'input.json'), text)
  compile(script, `${script}.hbc`)
  const hermes = run(program, [`${script}.hbc`, join(folder, 'input.json')])
  process.stdout.write(`${basename(script)}: ${between - began} ms in Node, ${Date.now() - between} ms in Hermes\n`)
  return [JSON.parse(node), JSON.parse(hermes)]
}

const short = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return text.length > 200 ? `${text.slice(0, 200)}...` : text
}
/** From a little before the first letter that differs: two long answers begin alike. */
const apart = (one, other) => {
  let at = 0
  while (one[at] === other[at]) at++
  const from = Math.max(0, at - 40)
  return `    Node:   ${short(one.slice(from))}\n    Hermes: ${short(other.slice(from))}\n`
}

function compareAnswers(given, [node, hermes]) {
  let differences = 0
  const inputs = { ...given, masking: given.texts, redaction: given.texts, run: given.texts }
  for (const [name, answers] of Object.entries(node)) {
    if (answers.length === 0) throw new Error(`nothing to compare for ${name}`)
    for (const [at, answer] of answers.entries()) {
      const [one, other] = [JSON.stringify(answer), JSON.stringify(hermes[name]?.[at]) ?? 'nothing']
      if (one === other) continue
      differences++
      if (differences <= 30) process.stderr.write(`${name}: ${short(inputs[name]?.[at] ?? answer)}\n${apart(one, other)}`)
    }
  }
  return differences
}

function compareExpressions(expressions, [node, hermes]) {
  let differences = 0
  for (const [at, [literal, places]] of expressions.entries()) {
    const texts = node[at].flatMap((found, n) => (found === hermes[at][n] ? [] : [n]))
    if (places === null) {
      if (texts.length > 0) continue
      process.stderr.write(`Hermes reads ${literal} as Node does now: take it out of mobile/hermes/check.mjs and its rule out of scripts/hermes-check.mjs\n`)
    } else {
      if (texts.length === 0) continue
      const [first] = texts
      process.stderr.write(`${places.join(', ')}: ${literal}\n    on ${JSON.stringify(expressionTexts[first].slice(0, 60))} and ${texts.length - 1} more\n${apart(node[at][first], hermes[at][first])}`)
    }
    differences++
  }
  return differences
}

async function main() {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-hermes-both-')))
  try {
    const program = await host()
    const built = join(folder, 'expressions')
    const found = [...(await expressionsOf(phoneModules(), built)).expressions].map(([literal, places]) => [literal, [...places]]).filter((each) => !unused(each))
    const expressions = [...found, ...DIFFERENT.map((literal) => [literal, null])]
    const findings = join(folder, 'findings.js')
    writeFileSync(findings, `const EXPRESSIONS = [${expressions.map(([literal]) => literal).join(',\n')}]\n${FINDINGS}`)
    const differentExpressions = compareExpressions(expressions, inBoth(program, findings, { texts: expressionTexts }, folder))

    const given = await input()
    const both = join(folder, 'both.js')
    await bundle(both)
    const answers = inBoth(program, both, given, folder)
    const differentAnswers = compareAnswers(given, answers)

    const counts = `${found.length} expressions, ${given.texts.length} texts, ${given.polls.length} pieces of rounds, ${given.chats.length} transcripts`
    if (differentAnswers + differentExpressions === 0) process.stdout.write(`hermes ${version}: ${counts}: the same as in Node\n`)
    else {
      process.stderr.write(`hermes ${version}: ${counts}: ${differentExpressions} expressions and ${differentAnswers} answers differ from Node\n`)
      process.exitCode = 1
    }
  } finally {
    removeTree(folder)
  }
}

try {
  await main()
} catch (error) {
  process.stderr.write(`hermes: could not compare: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`)
  process.exitCode = 2
}
