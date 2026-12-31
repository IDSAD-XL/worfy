// The Check recipes of the items that wait for the owner (worfy-guided-acceptance ticket 03): `<epic>/checks/<NN>-<item>.json`
// below the Tickets root, named by the `check:` line of the item. In Full mode a recipe is read from git objects of the
// same commit of the main branch as the Tickets (ADR-0107), through committedFile, and never from the Project folder: a
// recipe that is not merged says nothing. In Silent mode it is read from the disk. A symbolic link is not read, in either.
//
// Nothing is waited for, as in stable-line.ts: `of` answers what is known now and asks for the rest; `onChange` is called
// once the answers have come, and the caller asks again. An answer from a commit is kept by commit and path: the same
// commit is never asked twice, and while a newer one is read the answer before it stands. A file on the disk is read again
// at each question.
//
// A git that failed says nothing of the file: it is asked again at the next question. Without an answer from before the row
// says that the recipe could not be read this time (`later`), never that the file is not there.
//
// A place that did not open (its section or picture is not there) is said by the window (`failed`): the recipe is broken
// until the commit changes, on the disk until the recipe or a file it names changes, or until worfy starts again.
import { lstat, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { RECIPE_FILE_BYTES, readRecipe, recipeIsStale, recipePictureOf, type RecipeReading } from '../../shared/acceptance/recipe'
import type { AcceptanceRecipe } from '../../shared/ipc/acceptance'
import { evidenceCommitOf } from '../../shared/workflow/evidence'
import type { EvidenceItem, WorkflowModel } from '../../shared/workflow/types'
import { committedFile, evidenceGit, readBlob, type BlobReader } from '../images/stores'
import { workflowPlaces, type PlaceOptions } from '../ipc/shell'
import type { ProjectLayout } from '../workflow/folder'
import { resolveSource, type RefGitRunner } from '../workflow/main-ref'
import { itemTextHash } from './sent-store'

export interface RecipeSources {
  /** Where the Project's workflow lives (src/main/workflow/folder.ts); may reject. */
  layout: (root: string) => Promise<ProjectLayout>
  git?: RefGitRunner
  blob?: BlobReader
  /** The checks of workflowPlaces (src/main/ipc/shell.ts); replaced in tests. */
  places?: PlaceOptions
}

export interface RecipeProject {
  projectId: string
  model: Pick<WorkflowModel, 'root' | 'source'>
}

/** At most this many recipes are read at once, each with one or two git processes. */
const READS_AT_ONCE = 3
/** How many blobs are kept by their id: a new commit of main leaves most recipes as they were. */
const BLOBS_KEPT = 500

type Text = { text: string } | 'missing' | 'too-large'
type Answer = RecipeReading | 'missing' | 'too-large'

interface Kept {
  commit: string | null
  answer: Answer
  /** The answer as it came, to tell whether it changed. */
  stamp: string
  /** The files on the disk the recipe names, as they were when it was read (placeStamp); '' in Full mode. */
  place: string
}

const LATER: AcceptanceRecipe = { state: 'later', why: 'its Check recipe could not be read this time, and worfy tries again' }

const stampOf = (text: Text): string => (typeof text === 'string' ? text : `=${text.text}`)
const nameOf = (check: string): string => check.slice(check.lastIndexOf('/') + 1)

/** The recipe on the disk, with no symbolic link on its way below the Tickets root. */
async function onDisk(layout: ProjectLayout, epic: string, name: string, places: PlaceOptions | undefined): Promise<Text> {
  if (!(await workflowPlaces(layout, places)).includes(layout.ticketsRoot)) return 'missing'
  let path = layout.ticketsRoot
  let size: number | null = null
  for (const part of [epic, 'checks', name]) {
    path = join(path, part)
    const info = await lstat(path).catch(() => null)
    if (info === null || info.isSymbolicLink()) return 'missing'
    size = info.isFile() ? info.size : null
  }
  if (size === null) return 'missing'
  if (size > RECIPE_FILE_BYTES) return 'too-large'
  return readFile(path, 'utf8').then(
    (text) => ({ text }),
    () => 'missing',
  )
}

/** The files on the disk whose text or picture the recipe shows. */
async function placeFiles(answer: Answer, layout: ProjectLayout, epic: string): Promise<string[]> {
  if (typeof answer === 'string' || !answer.ok || !('place' in answer.recipe)) return []
  const { recipe } = answer
  const folder = join(layout.ticketsRoot, epic)
  /** The files of `at` whose name begins with the number. */
  const numbered = async (at: string, number: string): Promise<string[]> => (await readdir(at).catch(() => [])).filter((name) => name.startsWith(`${number}-`)).map((name) => join(at, name))
  if (recipe.place === 'pictures') return recipe.open.files.flatMap(({ path }) => recipePictureOf(epic, path) ?? []).map((file) => join(layout.ticketsRoot, file))
  if (recipe.place !== 'text' || recipe.open.from === 'epic') return []
  const { open } = recipe
  if (open.from === 'spec') return [join(folder, 'spec.md')]
  return open.from === 'ticket' ? numbered(join(folder, 'issues'), String(open.ticket).padStart(2, '0')) : numbered(join(layout.workflowFolder, 'docs', 'adr'), String(open.adr).padStart(4, '0'))
}

/** Changes whenever one of the files does, comes or goes. */
async function placeStamp(files: readonly string[]): Promise<string> {
  const parts = files.map(async (file) => {
    const info = await lstat(file).catch(() => null)
    return `${file} ${info === null ? '-' : `${info.size} ${info.mtimeMs} ${info.ctimeMs}`}`
  })
  return (await Promise.all(parts)).join('\n')
}

export class RecipeReader {
  private readonly kept = new Map<string, Kept>()
  /** The recipes whose last read gave no answer. */
  private readonly unread = new Set<string>()
  /** The commit each file is being read at. */
  private readonly asked = new Map<string, string | null>()
  private readonly waiting: (() => Promise<void>)[] = []
  private reading = 0
  private changed = false
  private readonly blobs = new Map<string, Buffer>()
  /** Places that did not open, by file: the commit it was then, and why. */
  private readonly failures = new Map<string, { commit: string | null; place: string; step: string; error: string }>()

  constructor(
    private readonly sources: RecipeSources,
    private readonly onChange: () => void,
  ) {}

  /** What the recipe of the item says now; undefined for an item without one, and until its first read has ended. */
  of(project: RecipeProject, epic: string, item: Pick<EvidenceItem, 'check' | 'text' | 'checked'>): AcceptanceRecipe | undefined {
    if (item.check === undefined) return undefined
    const name = nameOf(item.check)
    const key = this.key(project.projectId, epic, name)
    const commit = evidenceCommitOf(project.model.source)
    const before = this.kept.get(key)
    if ((before === undefined || commit === null || before.commit !== commit) && !(this.asked.has(key) && this.asked.get(key) === commit)) this.ask(key, project.model.root, epic, name, commit)
    const onItsWay = this.unread.has(key) ? LATER : undefined
    if (before === undefined) return onItsWay
    const file = `${epic}/checks/${name}`
    const recipe = view(before, epic, file, item)
    // A new commit changed the item and its recipe together: the recipe before it is not stale, the new one is on its way.
    if (before.commit !== commit && recipe.state === 'broken' && recipe.step === 'item') return onItsWay
    const failure = this.failures.get(key)
    if (failure === undefined || failure.commit !== before.commit || recipe.state !== 'ready') return recipe
    return { state: 'broken', title: recipe.title, file, step: failure.step, error: failure.error }
  }

  /** The place of the item's recipe did not open in the window. */
  failed(projectId: string, epic: string, check: string, step: string, error: string): void {
    const key = this.key(projectId, epic, nameOf(check))
    const kept = this.kept.get(key)
    if (kept !== undefined) this.failures.set(key, { commit: kept.commit, place: kept.place, step, error })
  }

  /** Whether the last read of a recipe gave no answer. */
  asksAgain(): boolean {
    return this.unread.size > 0
  }

  private key(projectId: string, epic: string, name: string): string {
    return `${projectId}\0${epic}\0${name}`
  }

  private ask(key: string, root: string, epic: string, name: string, commit: string | null): void {
    this.asked.set(key, commit)
    this.waiting.push(async () => {
      const text = await this.read(root, epic, name, commit).catch(() => null)
      const stamp = text === null ? '' : stampOf(text)
      const last = this.kept.get(key)
      const answer = text === null ? null : last?.stamp === stamp ? last.answer : typeof text === 'string' ? text : readRecipe(text.text)
      const place = commit === null && answer !== null ? await placeStamp(await placeFiles(answer, await this.sources.layout(root), epic)).catch(() => '') : ''
      // Another commit was asked for meanwhile: that answer counts.
      if (this.asked.get(key) !== commit) return
      this.asked.delete(key)
      // Git failed, or where the workflow is read from is not known now: asked again with the next question, and the answer before stands.
      if (answer === null) {
        if (!this.unread.has(key)) this.changed = true
        this.unread.add(key)
        return
      }
      if (this.unread.delete(key)) this.changed = true
      if (last?.commit === commit && last.stamp === stamp && last.place === place) return
      // A file on the disk has no commit to tell that it was mended: other words do, in the recipe or in a file it names.
      const failure = this.failures.get(key)
      if (commit === null && (last?.stamp !== stamp || failure?.place !== place)) this.failures.delete(key)
      this.kept.set(key, { commit, stamp, place, answer })
      this.changed = true
    })
    this.next()
  }

  private next(): void {
    while (this.reading < READS_AT_ONCE && this.waiting.length > 0) {
      const read = this.waiting.shift()!
      this.reading += 1
      void read().finally(() => {
        this.reading -= 1
        this.next()
        // Once for all of them: a new commit asks for every recipe at once.
        if (this.reading > 0 || !this.changed) return
        this.changed = false
        this.onChange()
      })
    }
  }

  private async read(root: string, epic: string, name: string, commit: string | null): Promise<Text | null> {
    const { git, places } = this.sources
    const layout = await this.sources.layout(root)
    if (layout.failed) return null
    if (commit === null) return onDisk(layout, epic, name, places)
    const source = await resolveSource(root, layout, { details: false, ...(git === undefined ? {} : { git }) })
    if (source.kind !== 'ref') return null
    // committedFile answers `missing` for a git that failed too: that says nothing of the file.
    let failed = false
    const noted = <A extends unknown[], R>(run: (...args: A) => Promise<R>) => (...args: A): Promise<R> =>
      run(...args).catch((error: unknown) => {
        failed = true
        throw error
      })
    const read = await committedFile(source.top, commit, `${source.ticketsRel}/${epic}/checks/${name}`, RECIPE_FILE_BYTES, noted(git ?? evidenceGit), noted(this.blob))
    if (read === 'missing' && failed) return null
    return typeof read === 'string' ? read : { text: Buffer.from(read.bytes).toString('utf8') }
  }

  private readonly blob: BlobReader = async (cwd, oid, limit) => {
    const kept = this.blobs.get(oid)
    if (kept !== undefined) return kept
    const bytes = await (this.sources.blob ?? readBlob)(cwd, oid, limit)
    if (this.blobs.size >= BLOBS_KEPT) this.blobs.delete(this.blobs.keys().next().value!)
    this.blobs.set(oid, bytes)
    return bytes
  }
}

/** The recipe as the queue carries it. */
function view({ commit, answer }: Kept, epic: string, file: string, item: Pick<EvidenceItem, 'text' | 'checked'>): AcceptanceRecipe {
  const broken = (title: string | null, step: string, error: string): AcceptanceRecipe => ({ state: 'broken', title, file, step, error })
  if (answer === 'missing') return broken(null, 'file', commit === null ? 'the file is not there' : 'the file is not in the main branch')
  if (answer === 'too-large') return broken(null, 'file', 'the file is larger than 64 KB')
  if (!answer.ok) {
    const [first] = answer.problems
    const said = answer.problems.map(({ field, text }) => (field === '' ? text : `${field} ${text}`)).join('; ')
    if (answer.problems.every(({ kind }) => kind === 'not-supported')) return { state: 'cannot', title: null, reason: 'newer', why: said }
    return broken(null, first?.field || 'file', said)
  }
  const { recipe } = answer
  if (recipeIsStale(recipe, { hash: itemTextHash(item.text), checked: item.checked })) return broken(recipe.title, 'item', 'the text of the check changed after this recipe was written')
  if ('cannot' in recipe) return { state: 'cannot', title: recipe.title, reason: recipe.cannot, why: recipe.why }
  if (recipe.place === 'app') return { state: 'cannot', title: recipe.title, reason: 'app', why: 'worfy cannot open its own screens for a check yet' }
  const shared = {
    state: 'ready' as const,
    file,
    commit,
    writtenFor: recipe.written_for,
    title: recipe.title,
    look: recipe.look,
    prepared: recipe.prepared ?? [],
    notReal: recipe.not_real ?? null,
  }
  if (recipe.place === 'text') return { ...shared, place: 'text', open: recipe.open }
  // Every path was judged by readRecipe: none is null.
  return { ...shared, place: 'pictures', pictures: recipe.open.files.flatMap(({ path, theme }) => (recipePictureOf(epic, path) === null ? [] : [{ file: recipePictureOf(epic, path)!, theme }])) }
}
