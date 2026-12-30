#!/usr/bin/env node
// Whether Hermes, the JavaScript engine of React Native, takes every regular expression of the code the phone app shares
// with worfy (worfy-mobile ticket 24):
//
//   node scripts/hermes-check.mjs [<file> ...]
//
// The files are TypeScript or JavaScript modules, by a path from the current folder; without one, every module of
// src/shared/. The modules they import are checked too, packages as well.
//
// Hermes knows no `(?i:...)`, no flag `v` and no name used twice in one expression: a literal with one of them stops the
// build of the app, a `new RegExp` throws when its module loads, and the app does not start. The compiler of Hermes finds
// the literals alone. So this script bundles the files with vite, reads the literals out of the modules, loads the modules
// in Node with a RegExp that writes down what is created, writes all of them as literals and compiles that one file. It
// runs nothing of what the compiler makes.
//
// What to write instead: both forms of a letter in place of `(?i:...)` (`[Pp]ort`), classes without the flag `v`, and a name
// of its own for each group.
//
// What it does not see:
// - an expression that a function creates when it is called, from text: only what a module creates while it loads;
// - an expression that a method of a string makes of its text, also while a module loads: `text.match('(?i:...)')`;
// - what a module behind `import()` creates from text, unless it is one of the files: it is built, but not loaded;
// - the files of a package that a phone gets, when Node gets others: those for Node are checked;
// - any other syntax: Babel rewrites that when the app is built, and it leaves regular expressions as they are.
// An expression that Hermes takes may still find something else there than in Node: worfy-mobile ticket 01 tests that.
//
// Exit codes: 0: Hermes takes every expression. 1: it refuses some, each named on stderr with its module. 2: nothing was
// checked: a file is missing, a module does not build or load, no module is known for an expression, or there is no
// compiler for this system.
//
// It needs `pnpm install` and no network, takes a few seconds and runs on macOS, Windows and Linux x64: the package
// hermes-compiler has no build for another Linux.
import { spawnSync } from 'node:child_process'
import { globSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'
import { removeTree } from './remove-tree.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** The code the phone app may load. All of it, not a list of what the app loads today: that list grows with every ticket of it. */
const SHARED = 'src/shared/**/*.{ts,mjs}'

/** The compiler in hermes-compiler/hermesc, by process.platform. */
const COMPILERS = { darwin: 'osx-bin/hermesc', linux: 'linux64-bin/hermesc', win32: 'win64-bin/hermesc.exe' }

function compiler() {
  const file = process.platform === 'linux' && process.arch !== 'x64' ? undefined : COMPILERS[process.platform]
  if (file === undefined) throw new Error(`hermes-compiler has no build for ${process.platform} ${process.arch}`)
  return join(dirname(createRequire(import.meta.url).resolve('hermes-compiler/package.json')), 'hermesc', file)
}

/** Calls `found` with each regular expression literal of a syntax tree. */
function eachLiteral(node, found) {
  if (node === null || typeof node !== 'object') return
  if (node.type === 'Literal' && node.regex) found(`/${node.regex.pattern}/${node.regex.flags}`)
  for (const child of Object.values(node)) eachLiteral(child, found)
}

/** Runs `load` with a RegExp that hands `created` each expression made with it. */
async function watchingRegExp(created, load) {
  const Original = globalThis.RegExp
  const made = (expression) => {
    created(Original.prototype.toString.call(expression))
    return expression
  }
  globalThis.RegExp = new Proxy(Original, {
    apply: (target, self, args) => made(Reflect.apply(target, self, args)),
    // newTarget: the class that extends RegExp, when it is one that is created.
    construct: (target, args, newTarget) => made(Reflect.construct(target, args, newTarget)),
  })
  try {
    await load()
  } finally {
    globalThis.RegExp = Original
  }
}

/** Every expression of `files` and of what they import, as a literal, with the modules it stands in; `folder` takes the built modules. */
async function expressionsOf(files, folder) {
  const expressions = new Map()
  const modules = new Set()
  // Some packages have another build for development, which vite would take under vitest: the app ships this one.
  process.env.NODE_ENV = 'production'
  const add = (expression, id) => {
    const places = expressions.get(expression) ?? new Set()
    places.add(relative(root, id).replaceAll('\\', '/'))
    expressions.set(expression, places)
  }
  const result = await build({
    configFile: false,
    root,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hermes-check',
        enforce: 'post',
        transform(code, id) {
          if (id.startsWith('\0')) return
          modules.add(id)
          eachLiteral(this.parse(code), (literal) => add(literal, id))
        },
      },
    ],
    build: {
      ssr: true,
      outDir: folder,
      minify: false,
      // Nothing rewritten for an older engine, nothing left out, and a file for each module, which tells where an expression was created.
      target: 'esnext',
      rollupOptions: { input: files, treeshake: false, output: { format: 'es', preserveModules: true, entryFileNames: '[name].mjs' } },
    },
    ssr: { noExternal: true },
  })
  const built = new Map()
  for (const chunk of result.output) if (chunk.type === 'chunk') built.set(pathToFileURL(join(folder, chunk.fileName)).href, chunk)
  const nowhere = []
  const created = (expression) => {
    // An address goes to the line and the column behind it: the name of a module or of a folder may hold `)` or `.mjs`.
    const urls = [...new Error('where').stack.matchAll(/file:\/\/\S+?\.mjs(?=:\d+:\d+)/g)]
    const from = urls.map(([url]) => built.get(url)).find((chunk) => chunk !== undefined)
    if (from === undefined) nowhere.push(expression)
    else add(expression, from.facadeModuleId)
  }
  await watchingRegExp(created, async () => {
    for (const [url, chunk] of built) if (chunk.isEntry) await import(url)
  })
  if (nowhere.length > 0) throw new Error(`no module is known for ${nowhere.join(' and ')}, created while the modules loaded`)
  return { expressions, modules: modules.size }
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

async function main() {
  const given = process.argv.slice(2).map((file) => resolve(file))
  const files = given.length > 0 ? given : globSync(SHARED, { cwd: root }).map((file) => join(root, file))
  // The real path: the place of a created expression is told by the address of its built module, which Node resolves.
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-hermes-')))
  try {
    const { expressions, modules } = await expressionsOf(files, folder)
    const refused = refusals([...expressions.keys()], folder)
    if (refused.size === 0) {
      process.stdout.write(`hermes-check: Hermes takes ${expressions.size} regular expressions of ${modules} modules\n`)
      return
    }
    for (const [at, [literal, places]] of [...expressions].entries()) {
      if (refused.has(at)) process.stderr.write(`${[...places].join(', ')}: ${literal}\n    ${refused.get(at)}\n`)
    }
    process.stderr.write(
      `hermes-check: Hermes refuses ${refused.size} of ${expressions.size} regular expressions: the phone app would not start\n` +
        'Instead, write both forms of a letter ([Pp]) in place of (?i:...), no flag v, and a name of its own for each group. More: the header of scripts/hermes-check.mjs\n',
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
