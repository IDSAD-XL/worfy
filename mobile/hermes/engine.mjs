// The JavaScript engine of the phone app, without a phone: Hermes for macOS out of the same archive the app is built with.
// React Native publishes it on Maven Central. It is taken once and kept in mobile/node_modules/.cache/.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'

const mobile = resolve(import.meta.dirname, '..')
const packages = join(mobile, 'node_modules')

/** The archive of each version, by its SHA-256. A new React Native brings a new version: look at the archive, then add it. */
const ARCHIVES = { '260318099.0.5': '4e137490ffdf5b145bd629c5cabdfe9aee54573308d7c357bc3300ac78d64507' }

/** The version of Hermes the app is built with: the compiler and the engine carry the same. */
export const version = JSON.parse(readFileSync(join(packages, 'hermes-compiler', 'package.json'), 'utf8')).version

const folder = join(packages, '.cache', 'worfy-hermes', version)

export function run(command, args, options = {}) {
  const { error, status, stdout, stderr } = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 30, ...options })
  if (error) throw error
  if (status !== 0) throw new Error(`${command} ended with ${status}: ${stderr.trim().slice(0, 4_000)}`)
  return stdout
}

async function download(to) {
  const expected = ARCHIVES[version]
  if (expected === undefined) throw new Error(`the archive of Hermes ${version} is not known: add its SHA-256 to mobile/hermes/engine.mjs`)
  const url = `https://repo1.maven.org/maven2/com/facebook/hermes/hermes-ios/${version}/hermes-ios-${version}-hermes-ios-release.tar.gz`
  const answer = await fetch(url, { signal: AbortSignal.timeout(300_000) })
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}`)
  const archive = Buffer.from(await answer.arrayBuffer())
  const found = createHash('sha256').update(archive).digest('hex')
  if (found !== expected) throw new Error(`${url} has the SHA-256 ${found}, not ${expected}`)
  writeFileSync(to, archive)
}

/** The program that runs a bundle in Hermes, made when it is not there yet. */
export async function host() {
  if (process.platform !== 'darwin') throw new Error('Hermes runs here on macOS only')
  mkdirSync(folder, { recursive: true })
  const source = readFileSync(join(mobile, 'hermes', 'host.cpp'))
  const program = join(folder, `host-${createHash('sha256').update(source).digest('hex').slice(0, 12)}`)
  if (existsSync(program)) return program
  const archive = join(folder, 'hermes.tar.gz')
  if (!existsSync(archive)) {
    await download(`${archive}.part`)
    renameSync(`${archive}.part`, archive)
  }
  run('tar', ['-xzf', archive, '-C', folder, './destroot/include', './destroot/Library/Frameworks/macosx'])
  const frameworks = join(folder, 'destroot', 'Library', 'Frameworks', 'macosx')
  run('clang++', ['-std=c++20', '-O1', '-I', join(folder, 'destroot', 'include'), '-F', frameworks, '-framework', 'hermesvm', `-Wl,-rpath,${frameworks}`, join(mobile, 'hermes', 'host.cpp'), '-o', `${program}.part`])
  renameSync(`${program}.part`, program)
  return program
}

/** Compiles a bundle to the bytecode the app ships. */
export function compile(bundle, bytecode) {
  run(join(packages, 'hermes-compiler', 'hermesc', 'osx-bin', 'hermesc'), ['-w', '-O', '-emit-binary', '-out', bytecode, bundle])
}
