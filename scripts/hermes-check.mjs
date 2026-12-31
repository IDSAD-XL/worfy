#!/usr/bin/env node
// Whether Hermes, the JavaScript engine of React Native, takes every regular expression of the code the phone app loads, and
// reads it as Node does (worfy-mobile tickets 24 and 01):
//
//   node scripts/hermes-check.mjs [<file> ...]
//
// The files are TypeScript or JavaScript modules, by a path from the current folder; without one, every module of
// src/shared/ and of the app in mobile/. The modules they import are checked too, packages as well, but for React, React
// Native, Expo and what stands on them: those load only in an app.
//
// Hermes knows no `(?i:...)`, no flag `v` and no name used twice in one expression: a literal with one of them stops the
// build of the app, a `new RegExp` throws when its module loads, and the app does not start. The compiler of Hermes finds
// the literals alone. So this script bundles the files with vite, reads the literals out of the modules, loads the modules
// in Node with a RegExp that writes down what is created, writes all of them as literals and compiles that one file. It
// runs nothing of what the compiler makes.
//
// Three more things Hermes takes and reads in another way than Node, with no error, so this script refuses them itself:
// - `\P{...}` between square brackets: `[^\P{C}]` finds nothing there;
// - `\P{...}` with the flags `i` and `u` together;
// - `matchAll` of which `groups` or `indices.groups` are read: they are undefined there.
//
// What to write instead: both forms of a letter in place of `(?i:...)` (`[Pp]ort`), classes without the flag `v`, a name of its
// own for each group, `(?![\n])\p{C}` for `[^\P{C}\n]`, and execAll of src/shared/exec-all.ts for `matchAll` with groups.
//
// What it does not see:
// - an expression that a function creates when it is called, from text: only what a module creates while it loads;
// - an expression that a method of a string makes of its text, also while a module loads: `text.match('(?i:...)')`;
// - what a module behind `import()` creates from text, unless it is one of the files: it is built, but not loaded;
// - the files of a package that a phone gets, when Node gets others: those for Node are checked;
// - `groups` read in another statement than its `matchAll`: `const all = [...text.matchAll(P)]`, and `all[0].groups` later, or
//   in a function of its own that gets the match;
// - `matchAll` called without its name, `P[Symbol.matchAll](text)`, and `groups` under a name made of text, `match[key]`;
// - any other syntax: Babel rewrites that when the app is built, and it leaves regular expressions as they are.
// An expression that Hermes takes may still find something else there than in Node, or run out of stack: mobile/hermes/check.mjs
// runs them all in Hermes itself, on a Mac.
//
// Exit codes: 0: Hermes takes every expression. 1: it refuses some or reads them in another way, each named on stderr with its
// module. 2: nothing was checked: a file is missing, a module does not build or load, no module is known for an expression, or
// there is no compiler for this system.
//
// It needs `pnpm install` and no network, takes a few seconds and runs on macOS, Windows and Linux x64: the package
// hermes-compiler has no build for another Linux.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { expressionsOf, phoneModules } from './hermes-expressions.mjs'
import { removeTree } from './remove-tree.mjs'

/** The compiler in hermes-compiler/hermesc, by process.platform. */
const COMPILERS = { darwin: 'osx-bin/hermesc', linux: 'linux64-bin/hermesc', win32: 'win64-bin/hermesc.exe' }

function compiler() {
  const file = process.platform === 'linux' && process.arch !== 'x64' ? undefined : COMPILERS[process.platform]
  if (file === undefined) throw new Error(`hermes-compiler has no build for ${process.platform} ${process.arch}`)
  return join(dirname(createRequire(import.meta.url).resolve('hermes-compiler/package.json')), 'hermesc', file)
}

/** What Hermes says of each literal it refuses, by its place in the list. */
function refusals(literals, folder) {
  // The name of the file begins each message; a line of the file, which follows a message, begins with a slash.
  const name = 'expressions.js'
  writeFileSync(join(folder, name), literals.map((literal) => `${literal};\n`).join(''))
  const { error, status, stderr } = spawnSync(compiler(), ['-w', '-O0', '-ferror-limit=0', '-emit-binary', '-out', 'expressions.hbc', name], { cwd: folder, encoding: 'utf8' })
  if (error) throw error
  const refused = new Map()
  for (const [, line, message] of stderr.matchAll(/^expressions\.js:(\d+):\d+: error: ([^\r\n]*)/gm)) refused.set(Number(line) - 1, message)
  if ((status === 0) !== (refused.size === 0)) throw new Error(`the compiler ended with ${status}: ${stderr.trim()}`)
  return refused
}

/** Why Hermes reads `literal` in another way than Node; null when no reason is known. */
function misreading(literal) {
  const end = literal.lastIndexOf('/')
  const [pattern, flags] = [literal.slice(1, end), literal.slice(end + 1)]
  if (!flags.includes('u')) return null
  let inClass = false
  for (const [piece] of pattern.matchAll(/\\[^]|[^]/g)) {
    if (piece === '[') inClass = true
    else if (piece === ']') inClass = false
    else if (piece === '\\P') {
      if (inClass) return '\\P{...} between square brackets matches every character in Hermes'
      if (flags.includes('i')) return '\\P{...} with the flags i and u finds other characters in Hermes'
    }
  }
  return null
}

async function main() {
  const given = process.argv.slice(2).map((file) => resolve(file))
  const files = given.length > 0 ? given : phoneModules()
  // The real path: the place of a created expression is told by the address of its built module, which Node resolves.
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-hermes-')))
  try {
    const { expressions, matchAlls, modules } = await expressionsOf(files, folder)
    const literals = [...expressions.keys()]
    const refused = refusals(literals, folder)
    for (const [at, literal] of literals.entries()) {
      const why = refused.has(at) ? null : misreading(literal)
      if (why !== null) refused.set(at, why)
    }
    if (refused.size === 0 && matchAlls.size === 0) {
      process.stdout.write(`hermes-check: Hermes takes ${expressions.size} regular expressions of ${modules} modules\n`)
      return
    }
    for (const [at, [literal, places]] of [...expressions].entries()) {
      if (refused.has(at)) process.stderr.write(`${[...places].join(', ')}: ${literal}\n    ${refused.get(at)}\n`)
    }
    for (const [call, places] of matchAlls) process.stderr.write(`${[...places].join(', ')}: ${call}\n    matchAll gives no groups in Hermes\n`)
    const counts = [
      refused.size > 0 ? `Hermes refuses or misreads ${refused.size} of ${expressions.size} regular expressions` : '',
      matchAlls.size > 0 ? `${matchAlls.size} ${matchAlls.size === 1 ? 'call' : 'calls'} of matchAll with groups` : '',
    ]
    process.stderr.write(
      `hermes-check: ${counts.filter((count) => count !== '').join(', ')}: the phone app would not start, or would find something else\n` +
        'Instead, write both forms of a letter ([Pp]) in place of (?i:...), no flag v, a name of its own for each group, \\p{...} behind (?!...) in place of [^\\P{...}], and execAll (src/shared/exec-all.ts) in place of matchAll. More: the header of scripts/hermes-check.mjs\n',
    )
    process.exitCode = 1
  } finally {
    // A folder that stays changes nothing of the answer.
    try {
      removeTree(folder)
    } catch (error) {
      process.stderr.write(`hermes-check: the temporary folder ${folder} stays: ${error instanceof Error ? error.message : String(error)}\n`)
    }
  }
}

try {
  await main()
} catch (error) {
  process.stderr.write(`hermes-check: could not check: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 2
}
