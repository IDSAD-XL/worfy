#!/usr/bin/env node
// Builds the bundle the app ships and looks at what is in it:
//
//   npm run bundle        (in mobile/)
//
// Refused: a module of worfy outside src/shared/, a package from the node_modules of the desktop app, and two copies of zod or
// react. Then the compiler of Hermes reads the bundle, as the build of the app does. Exit code 0 or 1. No Xcode, no network.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import process from 'node:process'

const mobile = resolve(import.meta.dirname, '..')
const root = join(mobile, '..')
const out = join(mobile, 'build')
const [bundle, map] = [join(out, 'main.jsbundle'), join(out, 'main.jsbundle.map')]

function run(command, args) {
  const { error, status } = spawnSync(command, args, { cwd: mobile, stdio: 'inherit' })
  if (error) throw error
  if (status !== 0) throw new Error(`${command} ended with ${status}`)
}

/** What must not be in a bundle whose modules are `sources`, paths from the root of the repository. */
export function problemsOf(sources) {
  const problems = sources.filter((source) => /^(?:src\/(?!shared\/)|node_modules\/|test\/|scripts\/)/.test(source) || source.startsWith('..')).map((source) => `${source} does not belong in the app`)
  for (const name of ['zod', 'react']) {
    const copies = new Set(sources.map((source) => source.split(`node_modules/${name}/`)).filter((parts) => parts.length > 1).map((parts) => `${parts.slice(0, -1).join(`node_modules/${name}/`)}node_modules/${name}`))
    if (copies.size !== 1) problems.push(`${copies.size} copies of ${name}: ${[...copies].join(', ')}`)
  }
  // zod has each file twice, for `import` and for `require`: both in one bundle are two zods too.
  if (new Set(sources.filter((source) => source.includes('node_modules/zod/')).map((source) => source.split('.').at(-1))).size > 1) problems.push('zod is there as .js and as .cjs')
  if (!sources.includes('src/shared/ipc/link.ts')) problems.push('src/shared/ipc/link.ts is not in it')
  return problems
}

if (process.argv[1] === import.meta.filename) {
  mkdirSync(out, { recursive: true })
  const expo = join(mobile, 'node_modules', 'expo', 'bin', 'cli')
  run(process.execPath, [expo, 'export:embed', '--platform', 'ios', '--dev', 'false', '--minify', 'false', '--entry-file', 'index.ts', '--bundle-output', bundle, '--sourcemap-output', map, '--assets-dest', join(out, 'assets'), '--reset-cache'])
  const read = JSON.parse(readFileSync(map, 'utf8'))
  // Metro writes one map, or one for each module.
  const sources = read.sources ?? read.sections.flatMap((section) => section.map.sources)
  const named = [...new Set(sources)].filter((source) => source !== '__prelude__' && !source.startsWith('\0')).map((source) => relative(root, join(mobile, source)).replaceAll('\\', '/'))
  const problems = problemsOf(named)
  for (const problem of problems) process.stderr.write(`bundle: ${problem}\n`)
  const system = { darwin: 'osx-bin/hermesc', linux: 'linux64-bin/hermesc', win32: 'win64-bin/hermesc.exe' }[process.platform]
  run(join(mobile, 'node_modules', 'hermes-compiler', 'hermesc', system), ['-w', '-O', '-emit-binary', '-out', join(out, 'main.hbc'), bundle])
  if (problems.length > 0) process.exitCode = 1
  else process.stdout.write(`bundle: ${named.length} modules, ${named.filter((source) => source.startsWith('src/shared/')).length} of them from src/shared; Hermes takes it\n`)
}
