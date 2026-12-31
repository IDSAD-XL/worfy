// The ten checks of the trial of worfy-guided-acceptance ticket 01, rewritten in the format of ticket 02: the items have the
// words of the real Tickets, so the format is held to what an owner was really asked to look at. Both readers take them:
// `check-recipe` of the Harness, run as an implementer runs it, and worfy's own copy of the rules.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { itemTextHash } from '../../src/main/acceptance/sent-store'
import { readRecipe, recipeIsStale, recipeNameOf } from '../../src/shared/acceptance/recipe'
import { evidenceItems } from '../../src/shared/workflow/evidence'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'

const ROOT = join(__dirname, '..', 'fixtures', 'recipe-trial')
const CHECK_RECIPE = join(__dirname, '..', '..', 'harness', 'bin', 'check-recipe')

const recipes = readdirSync(ROOT).flatMap((epic) =>
  readdirSync(join(ROOT, epic, 'checks'))
    .filter((name) => name.endsWith('.json'))
    .map((name) => [epic, name] as const),
)

let home: string | undefined
afterEach(() => {
  if (home !== undefined) removeTestTree(home)
  home = undefined
})

describe('the ten checks of the trial, in the format of a Check recipe', () => {
  it('pass check-recipe', () => {
    home = mkdtempSync(join(tmpdir(), 'worfy-recipe-trial-'))
    mkdirSync(join(home, 'gate'))
    // No Profile: the fixture reads the same whatever is registered on this machine.
    writeFileSync(join(home, 'gate', 'config.json'), '{"repos":[]}')
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', HOME: home, USERPROFILE: home, HARNESS_HOME: home, CLAUDE_GATE_CONFIG: join(home, 'gate', 'config.json') }
    const run = spawnSync(scriptNode(), [CHECK_RECIPE, '--root', ROOT, '--json'], { encoding: 'utf8', env })
    expect([run.status, run.stderr, run.stdout]).toEqual([0, '', '{"checked":10,"findings":[]}\n'])
  })

  it('are ten, of three places', () => {
    const places = recipes.map(([epic, name]) => (JSON.parse(readFileSync(join(ROOT, epic, 'checks', name), 'utf8')) as { place: string }).place)
    expect(places.sort()).toEqual(['app', 'app', 'app', 'app', 'pictures', 'pictures', 'text', 'text', 'text', 'text'])
  })

  it.each(recipes)('%s %s reads in worfy, and its item names it', (epic, name) => {
    const read = readRecipe(readFileSync(join(ROOT, epic, 'checks', name), 'utf8'))
    if (!read.ok) throw new Error(JSON.stringify(read.problems))
    const { ticket, item: index } = recipeNameOf(name)!
    const file = readdirSync(join(ROOT, epic, 'issues')).find((each) => Number.parseInt(each, 10) === ticket)!
    const item = evidenceItems(readFileSync(join(ROOT, epic, 'issues', file), 'utf8')).find((each) => each.index === index)!
    expect(item).toMatchObject({ manual: true, checked: false, check: `../checks/${name}` })
    expect(recipeIsStale(read.recipe, { hash: itemTextHash(item.text), checked: item.checked })).toBe(false)
  })
})
