// The worker thread of «Fork from here» (src/main/vendors/claude/fork-worker.ts) bundled for a test as electron-vite
// bundles it for the app: one ES module, the Agent SDK outside it.
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** What the tests use of esbuild's API. */
interface Esbuild {
  build(options: {
    entryPoints: string[]
    bundle: true
    platform: 'node'
    format: 'esm'
    outfile: string
    metafile: true
    logLevel: 'silent'
    plugins: { name: string; setup(build: { onResolve(filter: { filter: RegExp }, found: () => { path: string; external: true }): void }): void }[]
  }): Promise<{ metafile: { inputs: Record<string, unknown> } }>
}
const require = createRequire(import.meta.url)
/** esbuild, as vite (a dev dependency) has it: the bundler electron-vite's own builds run on. */
const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild') as Esbuild

const SDK = '@anthropic-ai/claude-agent-sdk'
const FORK_WORKER = join(__dirname, '..', '..', 'src', 'main', 'vendors', 'claude', 'fork-worker.ts')

/** The folder of the installed Agent SDK. */
export const SDK_FOLDER = join(__dirname, '..', '..', 'node_modules', ...SDK.split('/'))

/**
 * Bundles the worker to `file`: the files it was made of. The SDK is the installed one wherever `file` lies, or with
 * `bySdkName` the package of that name, as in the app.
 */
export async function bundleForkWorker(file: string, { bySdkName = false } = {}): Promise<string[]> {
  const path = bySdkName ? SDK : pathToFileURL(join(SDK_FOLDER, 'sdk.mjs')).href
  const sdk = { name: 'the Agent SDK', setup: (build: Parameters<Parameters<Esbuild['build']>[0]['plugins'][number]['setup']>[0]) => build.onResolve({ filter: /^@anthropic-ai\/claude-agent-sdk$/ }, () => ({ path, external: true })) }
  const built = await esbuild.build({ entryPoints: [FORK_WORKER], bundle: true, platform: 'node', format: 'esm', outfile: file, metafile: true, logLevel: 'silent', plugins: [sdk] })
  return Object.keys(built.metafile.inputs)
}

/** @electron/asar, as electron-builder (a dev dependency) packs app.asar with it. */
export function packAsar(folder: string, archive: string): Promise<void> {
  const builder = createRequire(require.resolve('electron-builder/package.json'))
  const asar = createRequire(builder.resolve('app-builder-lib/package.json'))('@electron/asar') as { createPackage(source: string, target: string): Promise<void> }
  return asar.createPackage(folder, archive)
}
