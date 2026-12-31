// The folder of `data` of an `app` Check recipe (worfy-guided-acceptance ticket 06), read as the recipe itself is (recipes.ts):
// from git objects of the commit the recipe was read at, never from the Project folder; in Silent mode from the disk. The
// files are written into the folder of a Check copy, so a name is judged before: a plain relative path that both systems can
// hold, and no `.git`, whose configuration could name a program (recipeFileAllowed). So is the script of the stand-in agent,
// which may name no path at all (readRecipeScript). A link is refused, in either.
import { lstat, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readRecipeData, RECIPE_DATA_BYTES, RECIPE_DATA_FILES, recipeDataOf, recipeFileAllowed } from '../../shared/acceptance/recipe'
import type { AcceptanceReady } from '../../shared/ipc/acceptance'
import { COMMIT_SHA } from '../../shared/workflow/evidence'
import { evidenceGit, readBlob, type BlobReader } from '../images/stores'
import { workflowPlaces, type PlaceOptions } from '../ipc/shell'
import type { ProjectLayout } from '../workflow/folder'
import { resolveSource, type RefGitRunner } from '../workflow/main-ref'
import type { CopyData } from './check-copy-folder'

type AppReady = Extract<AcceptanceReady, { place: 'app' }>

/** What is wrong with the data, in words for the person: the check "could not be prepared". */
export class DataProblem extends Error {}

/** One file of the folder: its path below it, its size, and how its bytes are read. */
interface Listed {
  name: string
  size: number
  bytes: () => Promise<Uint8Array>
}

function judged(files: readonly Listed[]): readonly Listed[] {
  if (files.length > RECIPE_DATA_FILES) throw new DataProblem(`the data of the recipe has more than ${RECIPE_DATA_FILES} files`)
  if (files.reduce((sum, { size }) => sum + size, 0) > RECIPE_DATA_BYTES) throw new DataProblem('the data of the recipe is larger than 2 MB')
  if (files.some(({ name }) => !recipeFileAllowed(name))) throw new DataProblem('the data of the recipe has a file whose name is not allowed')
  return files
}

async function inCommit(top: string, commit: string, folder: string, git: RefGitRunner, blob: BlobReader): Promise<Listed[]> {
  const out = await git(top, ['--literal-pathspecs', 'ls-tree', '-r', '-z', '-l', '--full-tree', `${commit}^{commit}`, '--', `${folder}/`])
  return out
    .split('\0')
    .filter((record) => record !== '')
    .map((record) => {
      const tab = record.indexOf('\t')
      const [mode, , oid = '', size] = record.slice(0, tab).trim().split(/\s+/u)
      // A link is 120000, a submodule 160000.
      if (mode !== '100644' && mode !== '100755') throw new DataProblem('the data of the recipe holds a link')
      return { name: record.slice(tab + 1 + folder.length + 1), size: Number(size), bytes: () => blob(top, oid, RECIPE_DATA_BYTES) }
    })
}

async function onDisk(root: string, parts: readonly string[]): Promise<Listed[]> {
  let folder = root
  for (const part of parts) {
    folder = join(folder, part)
    const info = await lstat(folder).catch(() => null)
    if (info === null) return []
    if (!info.isDirectory()) throw new DataProblem('the data of the recipe holds a link')
  }
  const found: Listed[] = []
  const walk = async (at: string, below: string): Promise<void> => {
    for (const name of (await readdir(at)).sort()) {
      if (found.length > RECIPE_DATA_FILES) return
      const path = join(at, name)
      const info = await lstat(path)
      if (info.isDirectory()) await walk(path, `${below}${name}/`)
      else if (info.isFile()) found.push({ name: `${below}${name}`, size: info.size, bytes: () => readFile(path) })
      else throw new DataProblem('the data of the recipe holds a link')
    }
  }
  await walk(folder, '')
  return found
}

export interface DataSources {
  layout: (root: string) => Promise<ProjectLayout>
  git?: RefGitRunner
  blob?: BlobReader
  places?: PlaceOptions
}

/**
 * The data of an app recipe of `epic`, as it was at `commit` (null: on the disk). Without `data` the copy opens an empty
 * Project. Rejects with a DataProblem that says what is wrong.
 */
export async function readData(sources: DataSources, root: string, epic: string, recipe: Pick<AppReady, 'data' | 'open'>, commit: string | null): Promise<CopyData> {
  const { git = evidenceGit, blob = readBlob } = sources
  const files = new Map<string, Uint8Array>()
  if (recipe.data !== null) {
    const path = recipeDataOf(epic, recipe.data)
    if (path === null) throw new DataProblem('the data of the recipe lies outside checks/ of its Epic')
    const layout = await sources.layout(root)
    let listed: Listed[]
    if (commit === null) {
      if (!(await workflowPlaces(layout, sources.places)).includes(layout.ticketsRoot)) throw new DataProblem('the data of the recipe could not be read')
      listed = await onDisk(layout.ticketsRoot, path.split('/'))
    } else {
      const source = layout.failed ? null : await resolveSource(root, layout, { details: false, ...(sources.git === undefined ? {} : { git }) })
      if (source?.kind !== 'ref' || !COMMIT_SHA.test(commit)) throw new DataProblem('the data of the recipe could not be read')
      listed = await inCommit(source.top, commit, `${source.ticketsRel}/${path}`, git, blob)
    }
    if (listed.length === 0) throw new DataProblem(commit === null ? 'the data of the recipe is not there' : 'the data of the recipe is not in the main branch')
    for (const { name, bytes } of judged(listed)) files.set(name, await bytes())
  }
  const text = (name: string): string | null => {
    const bytes = files.get(name)
    return bytes === undefined ? null : Buffer.from(bytes).toString('utf8')
  }
  const said = readRecipeData(recipe.open, text)
  if (!said.ok) throw new DataProblem(said.problems.map(({ field, text: reason }) => `${field} ${reason}`).join('; '))
  return { files, data: said.data }
}
