// The rules of a Check recipe exist twice: in the Harness (harness/lib/recipe.cjs, used by `check-recipe` before the PR)
// and in worfy (src/shared/acceptance/recipe.ts, for the Acceptance view). A recipe the implementer was told is right must
// open in worfy, so both copies read the shared cases of the Harness (harness/bin/tests/fixtures/recipe/cases.json) here
// and must give the answer written there, word for word, as the two copies of the Evidence rules do
// (test/contract/evidence-rules-agree.test.ts).
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as ours from '../../src/shared/acceptance/recipe'
import { evidenceFileOf } from '../../src/shared/workflow/evidence'
import { findSection } from '../../src/shared/workflow/section-edit'

type Rules = Pick<
  typeof ours,
  | 'RECIPE_PLACES'
  | 'RECIPE_PLACES_LATER'
  | 'RECIPE_CANNOT'
  | 'RECIPE_VIEWS'
  | 'RECIPE_THEMES'
  | 'RECIPE_FILE_BYTES'
  | 'RECIPE_DATA_FILES'
  | 'RECIPE_DATA_BYTES'
  | 'readRecipe'
  | 'recipeNameOf'
  | 'recipePictureOf'
  | 'recipeDataOf'
  | 'recipeIsStale'
  | 'readRecipeSessions'
  | 'readRecipeTalk'
  | 'readRecipeScript'
  | 'readRecipeData'
  | 'recipeFileAllowed'
> & { findSection: typeof findSection }

const harness = createRequire(join(process.cwd(), 'package.json'))('./harness/lib/recipe.cjs') as Rules
/** worfy's copy, with the rule of a section it has already. */
const worfy: Rules = { ...ours, findSection }

interface Cases {
  recipes: { name: string; recipe?: Record<string, unknown>; text?: string; problems?: [string, string, string][] }[]
  names: [string, { ticket: number; item: number } | null][]
  pictures: [string, string | null][]
  data: [string, string | null][]
  sections: { name: string; file: string; heading: string; answer: { from: number; to: number } | 'no-section' | 'ambiguous' }[]
  stale: { name: string; item: string; hash: string; checked: boolean; stale: boolean }[]
  sessions: { name: string; text: string; problems?: [string, string, string][] }[]
  talks: { name: string; text: string; lines?: number; problem?: [string, string, string] }[]
  scripts: { name: string; text: string; problem?: [string, string, string] }[]
  file_names: [string, boolean][]
  folders: { name: string; open: { view: string; session?: string }; files: Record<string, string>; sessions?: number; problems?: [string, string, string][] }[]
}
const cases = JSON.parse(readFileSync(join(process.cwd(), 'harness', 'bin', 'tests', 'fixtures', 'recipe', 'cases.json'), 'utf8')) as Cases

const COPIES = [
  ['the Harness', harness],
  ['worfy', worfy],
] as const

/** A recipe that reads, to change one field of. */
const whole = { version: 1, item: '3f0c9a1be27d4410', title: 'T', place: 'text', open: { from: 'epic' }, look: [{ do: 'D', see: 'S' }], written_for: '3f2a1b9c' }

describe.each(COPIES)('the Check recipe rules of %s', (_copy, rules) => {
  it.each(cases.recipes.map((one) => [one.name, one] as const))('read the shared case "%s"', (_name, one) => {
    const text = one.text ?? JSON.stringify(one.recipe)
    const read = rules.readRecipe(text)
    if (one.problems === undefined) expect(read).toEqual({ ok: true, recipe: one.recipe })
    else expect(read).toEqual({ ok: false, problems: one.problems.map(([kind, field, why]) => ({ kind, field, text: why })) })
  })

  it.each([
    ['title', 120],
    ['look[0].do', 200],
    ['look[0].see', 200],
    ['prepared[0]', 200],
    ['not_real', 200],
    ['why', 200],
  ])('take %s of exactly %i characters and refuse one more', (field, most) => {
    const withLength = (length: number): string => {
      const line = 'a'.repeat(length)
      if (field === 'title') return JSON.stringify({ ...whole, title: line })
      if (field === 'look[0].do') return JSON.stringify({ ...whole, look: [{ do: line, see: 'S' }] })
      if (field === 'look[0].see') return JSON.stringify({ ...whole, look: [{ do: 'D', see: line }] })
      if (field === 'prepared[0]') return JSON.stringify({ ...whole, prepared: [line] })
      if (field === 'not_real') return JSON.stringify({ ...whole, not_real: line })
      return JSON.stringify({ version: 1, item: whole.item, title: 'T', cannot: 'time', why: line, written_for: whole.written_for })
    }
    expect(rules.readRecipe(withLength(most))).toMatchObject({ ok: true })
    expect(rules.readRecipe(withLength(most + 1))).toEqual({ ok: false, problems: [{ kind: 'form', field, text: `is longer than ${most} characters` }] })
  })

  it('take a file of exactly 64 KB, counted in bytes, and refuse one more', () => {
    // Two bytes a letter: a count of characters would let twice as much through.
    const room = 64 * 1024 - Buffer.byteLength(JSON.stringify(whole))
    const text = (extra: number): string => `${JSON.stringify(whole)}${' '.repeat(extra)}`
    expect(rules.RECIPE_FILE_BYTES).toBe(64 * 1024)
    expect(rules.readRecipe(text(room))).toMatchObject({ ok: true })
    const problems = [{ kind: 'form', field: '', text: 'is larger than 64 KB' }]
    expect(rules.readRecipe(text(room + 1))).toEqual({ ok: false, problems })
    expect(rules.readRecipe(JSON.stringify({ ...whole, title: '\u044f'.repeat(33 * 1024) }))).toEqual({ ok: false, problems })
  })

  it('read a file with a byte order mark and Windows line ends', () => {
    expect(rules.readRecipe(`\ufeff${JSON.stringify(whole, null, 2).replace(/\n/g, '\r\n')}`)).toEqual({ ok: true, recipe: whole })
  })

  it('answer a file that nests deep without a crash', () => {
    const deep = `${'['.repeat(20_000)}${']'.repeat(20_000)}`
    expect(rules.readRecipe(`{"version":1,"place":"text","open":${deep}}`)).toMatchObject({ ok: false })
  })

  it.each(cases.names)('read the file name %s', (name, answer) => {
    expect(rules.recipeNameOf(name)).toEqual(answer)
  })

  it.each(cases.pictures)('resolve the picture %j', (path, answer) => {
    expect(rules.recipePictureOf('demo', path)).toBe(answer)
  })

  it.each(cases.data)('resolve the data folder %j', (path, answer) => {
    expect(rules.recipeDataOf('demo', path)).toBe(answer)
  })

  it.each(cases.sessions.map((one) => [one.name, one] as const))('read the Sessions of the data: %s', (_name, { text, problems }) => {
    const read = rules.readRecipeSessions(text)
    if (problems === undefined) expect(read).toEqual({ ok: true, data: JSON.parse(text.replace('\ufeff', '')) as unknown })
    else expect(read).toEqual({ ok: false, problems: problems.map(([kind, field, why]) => ({ kind, field, text: why })) })
  })

  it.each(cases.talks.map((one) => [one.name, one] as const))('read a talk of the data: %s', (_name, { text, lines, problem }) => {
    const read = rules.readRecipeTalk(text)
    if (problem === undefined) expect(read.ok && read.lines.length).toBe(lines)
    else expect(read).toEqual({ ok: false, problems: [{ kind: problem[0], field: problem[1], text: problem[2] }] })
  })

  it.each(cases.scripts.map((one) => [one.name, one] as const))('read a script of the stand-in agent: %s', (_name, { text, problem }) => {
    expect(rules.readRecipeScript(text)).toEqual(problem === undefined ? null : { kind: problem[0], field: problem[1], text: problem[2] })
  })

  it.each(cases.file_names)('judge the name %j of a file of the data', (name, answer) => {
    expect(rules.recipeFileAllowed(name)).toBe(answer)
  })

  it.each(cases.folders.map((one) => [one.name, one] as const))('read the folder of the data: %s', (_name, { open, files, sessions, problems }) => {
    const read = rules.readRecipeData(open, (name) => (Object.hasOwn(files, name) ? files[name]! : null))
    if (problems === undefined) {
      expect(read).toMatchObject({ ok: true })
      expect(read.ok && read.data.sessions.map(({ title, kind, talk, lines }) => [title.length > 0, kind.length > 0, lines.length > 0 === (talk !== undefined)])).toEqual(Array.from({ length: sessions! }, () => [true, true, true]))
    } else expect(read).toEqual({ ok: false, problems: problems.map(([kind, field, why]) => ({ kind, field, text: why })) })
  })

  it.each(cases.sections.map((one) => [one.name, one] as const))('find a section: %s', (_name, { file, heading, answer }) => {
    expect(rules.findSection(file, heading)).toEqual(typeof answer === 'string' ? { ok: false, reason: answer } : { ok: true, ...answer })
  })

  it.each(cases.stale.map((one) => [one.name, one] as const))('tell a stale recipe: %s', (_name, { item, hash, checked, stale }) => {
    expect(rules.recipeIsStale({ item }, { hash, checked })).toBe(stale)
  })
})

describe('the Check recipe rules of the Harness and of worfy agree', () => {
  it('have the same lists and limits', () => {
    for (const name of ['RECIPE_PLACES', 'RECIPE_PLACES_LATER', 'RECIPE_CANNOT', 'RECIPE_VIEWS', 'RECIPE_THEMES', 'RECIPE_FILE_BYTES', 'RECIPE_DATA_FILES', 'RECIPE_DATA_BYTES'] as const) {
      expect(harness[name], name).toEqual(worfy[name])
    }
    expect([worfy.RECIPE_DATA_FILES, worfy.RECIPE_DATA_BYTES]).toEqual([50, 2 * 1024 * 1024])
  })

  it('take a picture only where the Evidence rule finds one', () => {
    for (const [path, answer] of cases.pictures) if (answer !== null) expect(evidenceFileOf('demo', `\`${path}\``), path).toBe(answer)
  })

  it('the shared cases hold a recipe of each place and each reason that reads', () => {
    const read = cases.recipes.filter((one) => one.problems === undefined).map((one) => one.recipe?.['place'] ?? 'cannot')
    expect([...new Set(read)].sort()).toEqual(['app', 'cannot', 'pictures', 'text'])
  })
})
