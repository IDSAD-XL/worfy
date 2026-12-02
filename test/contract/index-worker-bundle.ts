// The worker thread of the transcript index (src/main/usage/transcript-index/worker.ts) bundled for a test as
// electron-vite bundles it for the app: one CommonJS file that plain Node's worker thread runs.
import { createRequire } from 'node:module'
import { join } from 'node:path'

/** What the tests use of esbuild's API. */
interface Esbuild {
  build(options: { entryPoints: string[]; bundle: true; platform: 'node'; format: 'cjs'; outfile: string; metafile: true; logLevel: 'silent' }): Promise<{ metafile: { inputs: Record<string, unknown> } }>
}
/** esbuild, as vite (a dev dependency) has it: the bundler electron-vite's own builds run on. */
const esbuild = createRequire(createRequire(import.meta.url).resolve('vite/package.json'))('esbuild') as Esbuild

/** The app's worker. */
export const INDEX_WORKER = join(__dirname, '..', '..', 'src', 'main', 'usage', 'transcript-index', 'worker.ts')
/** The same index with no watch of the file system: every question takes the names and stamps anew, so a test waits for no event. */
export const UNWATCHED_INDEX_WORKER = join(__dirname, 'unwatched-index-worker.ts')

/** The same index with a watch that runs and tells of nothing: every event is lost. */
export const SILENT_INDEX_WORKER = join(__dirname, 'silent-index-worker.ts')

/** Bundles the worker `entry` into `folder`: the file, and the files it was made of. */
export async function bundleIndexWorker(folder: string, entry: string = INDEX_WORKER): Promise<{ file: string; inputs: string[] }> {
  const file = join(folder, 'worker.cjs')
  const built = await esbuild.build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile: file, metafile: true, logLevel: 'silent' })
  return { file, inputs: Object.keys(built.metafile.inputs) }
}
