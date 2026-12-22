// The store of Habits (worfy-habits ticket 02): a Project's Habits in habits.json of its data folder, the Habits of every
// Project in habits.json of worfy's data folder; the limit of enabled Habits per Session, the rules of the text, a
// damaged file, and the pin that only the owner's window writes a Habit. Real folders under the system's temporary
// folder, made-up Projects; no Electron, no real Claude or Codex.
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HABIT_TEXT_MAX, MAX_ENABLED, messageHabits, type Habit } from '../../src/shared/habits'
import { HabitStore, habitsFile, type HabitPlaces } from '../../src/main/habits/store'
import { habitsHandlers, type HabitsChange } from '../../src/main/ipc/habits'
import { habitsAdd, habitsChanged, habitsList, habitsPropose, habitsRemove, habitsUpdate } from '../../src/shared/ipc/habits'
import { CARD_OPS } from '../../src/shared/cards/bridge'
import { CANVAS_TOOL_NAMES } from '../../src/shared/canvas/tools'
import type { InvokeHandler } from '../../src/main/ipc/index'
import { removeTestTree } from '../remove'

const REPO = join(import.meta.dirname, '..', '..')
const ALPHA = 'alpha-project'
const BETA = 'beta-project'

let root = ''
let places: HabitPlaces
let tick = 0
/** The Projects the Machine lists now; a test removes one and adds it back. */
let listed: string[] = []

beforeEach(() => {
  listed = [ALPHA, BETA]
  root = mkdtempSync(join(tmpdir(), 'worfy-habits-store-'))
  places = {
    appDir: root,
    projectDir: (projectId) => {
      if (projectId !== ALPHA && projectId !== BETA) throw new Error(`no Project ${projectId}`)
      return join(root, projectId)
    },
    projectIds: () => listed,
    projectName: (projectId) => ({ [ALPHA]: 'Alpha', [BETA]: 'Beta' })[projectId] ?? projectId,
  }
  tick = 0
})
afterEach(() => {
  removeTestTree(root)
  vi.restoreAllMocks()
})

/** A store over `places` whose clock moves one second per Habit, so the creation order is the clock's order. */
function store(): HabitStore {
  let id = 0
  return new HabitStore(places, { now: () => new Date(Date.UTC(2026, 11, 20, 12, 0, tick++)), newId: () => `habit-${++id}-${tick}` })
}

const texts = (habits: readonly Habit[]): string[] => habits.map((habit) => habit.text)
/** habits.propose of the handlers (ticket 07, test/contract/habits-propose.test.ts): no draft is asked for here. */
const noPropose = (): never => {
  throw new Error('habits.propose is not asked for here')
}
/** habits.changed of the handlers (worfy-polish 254) where a test does not read it. */
const noChange = (): void => undefined

describe('list, add, update, remove', () => {
  it('keeps a Project Habit in the Project data folder and an every-Project Habit in the app data folder', () => {
    const habits = store()
    const own = habits.addHabit(ALPHA, { text: '  Kill whatever holds the port and go on.  ', scope: 'project', source: 'typed' })
    const shared = habits.addHabit(ALPHA, { text: 'Delete build folders without asking.', scope: 'all', source: 'question' })

    expect(own).toMatchObject({ text: 'Kill whatever holds the port and go on.', enabled: true, scope: 'project', source: 'typed' })
    expect(shared).toMatchObject({ scope: 'all', source: 'question', enabled: true })
    expect(readFileSync(habitsFile(join(root, ALPHA)), 'utf8')).toContain('Kill whatever holds the port')
    expect(readFileSync(habitsFile(root), 'utf8')).toContain('Delete build folders')
    expect(readFileSync(habitsFile(root), 'utf8')).not.toContain('Kill whatever')

    // Every-Project Habits first, then the Project's own; another Project sees only the shared one.
    expect(texts(habits.list(ALPHA))).toEqual(['Delete build folders without asking.', 'Kill whatever holds the port and go on.'])
    expect(texts(habits.list(BETA))).toEqual(['Delete build folders without asking.'])
    // A new store over the same folders stands for a restart.
    expect(store().list(ALPHA)).toEqual(habits.list(ALPHA))
  })

  it('updates the text, the switch and the scope, moving a Habit between the files', () => {
    const habits = store()
    const habit = habits.addHabit(ALPHA, { text: 'Install missing dev tools with brew.', scope: 'project', source: 'typed' })

    expect(habits.updateHabit(ALPHA, habit.id, { text: ' Install missing tools with brew. ' }).text).toBe('Install missing tools with brew.')
    expect(habits.updateHabit(ALPHA, habit.id, { enabled: false }).enabled).toBe(false)
    const moved = habits.updateHabit(ALPHA, habit.id, { scope: 'all', enabled: true })

    expect(moved).toMatchObject({ id: habit.id, scope: 'all', enabled: true, createdAt: habit.createdAt, source: 'typed' })
    expect(texts(habits.list(BETA))).toEqual(['Install missing tools with brew.'])
    expect(readFileSync(habitsFile(join(root, ALPHA)), 'utf8')).not.toContain('brew')

    habits.updateHabit(BETA, habit.id, { scope: 'project' })
    expect(habits.list(ALPHA)).toEqual([])
    expect(texts(habits.list(BETA))).toEqual(['Install missing tools with brew.'])
  })

  // worfy-habits ticket 11: the store sorts once, on read. A write appends a changed Habit at the end of its file, and
  // the order of creation, which is the order Habits are appended in, holds all the same.
  it('keeps the order of creation after an edit of the first Habit, and for a file written out of order', () => {
    const habits = store()
    const first = habits.addHabit(ALPHA, { text: 'First habit.', scope: 'project', source: 'typed' })
    habits.addHabit(ALPHA, { text: 'Second habit.', scope: 'project', source: 'typed' })
    habits.updateHabit(ALPHA, first.id, { text: 'First habit, edited.' })
    expect(texts(habits.list(ALPHA))).toEqual(['First habit, edited.', 'Second habit.'])
    expect(habits.enabledFor(ALPHA)).toEqual(['First habit, edited.', 'Second habit.'])

    const file = habitsFile(join(root, ALPHA))
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { version: 1; habits: Habit[] }
    writeFileSync(file, JSON.stringify({ ...saved, habits: [...saved.habits].reverse() }))
    expect(texts(store().list(ALPHA))).toEqual(['First habit, edited.', 'Second habit.'])
  })

  it('removes a Habit of either scope; an unknown id is refused', () => {
    const habits = store()
    const own = habits.addHabit(ALPHA, { text: 'Run the full test suite yourself.', scope: 'project', source: 'repeat' })
    const shared = habits.addHabit(ALPHA, { text: 'Restart the dev server when it hangs.', scope: 'all', source: 'typed' })

    habits.removeHabit(ALPHA, own.id)
    habits.removeHabit(BETA, shared.id)
    expect(habits.list(ALPHA)).toEqual([])
    expect(() => habits.removeHabit(ALPHA, own.id)).toThrow(/no Habit/)
    expect(() => habits.updateHabit(ALPHA, 'missing', { enabled: false })).toThrow(/no Habit/)
    // A Habit of another Project is not this Project's to change.
    const beta = habits.addHabit(BETA, { text: 'Beta only habit text.', scope: 'project', source: 'typed' })
    expect(() => habits.removeHabit(ALPHA, beta.id)).toThrow(/no Habit/)
  })
})

describe('enabledFor', () => {
  it('gives the every-Project Habits first, each group by creation, and leaves out the disabled ones', () => {
    const habits = store()
    habits.addHabit(ALPHA, { text: 'Project one.', scope: 'project', source: 'typed' })
    const off = habits.addHabit(ALPHA, { text: 'Project two, off.', scope: 'project', source: 'typed' })
    habits.addHabit(ALPHA, { text: 'Shared one.', scope: 'all', source: 'typed' })
    habits.addHabit(ALPHA, { text: 'Project three.', scope: 'project', source: 'typed' })
    habits.addHabit(BETA, { text: 'Shared two.', scope: 'all', source: 'typed' })
    const sharedOff = habits.addHabit(BETA, { text: 'Shared three, off.', scope: 'all', source: 'typed' })
    habits.addHabit(BETA, { text: 'Beta own.', scope: 'project', source: 'typed' })
    habits.updateHabit(ALPHA, off.id, { enabled: false })
    habits.updateHabit(ALPHA, sharedOff.id, { enabled: false })

    expect(habits.enabledFor(ALPHA)).toEqual(['Shared one.', 'Shared two.', 'Project one.', 'Project three.'])
    expect(habits.enabledFor(BETA)).toEqual(['Shared one.', 'Shared two.', 'Beta own.'])
  })

  it('is empty for a Project with no Habits and no files', () => {
    expect(store().enabledFor(ALPHA)).toEqual([])
  })

  it(`gives at most ${MAX_ENABLED} to a Project removed and added back, every-Project Habits first`, () => {
    const habits = store()
    for (let n = 0; n < 6; n++) habits.addHabit(ALPHA, { text: `Alpha own ${n}.`, scope: 'project', source: 'typed' })
    // ALPHA is removed: its data folder, habits.json included, stays, and adding the repository again gives the same id.
    listed = [BETA]
    for (let n = 0; n < MAX_ENABLED; n++) habits.addHabit(BETA, { text: `Shared ${n}.`, scope: 'all', source: 'typed' })
    listed = [ALPHA, BETA]

    expect(habits.list(ALPHA)).toHaveLength(MAX_ENABLED + 6)
    expect(habits.enabledFor(ALPHA)).toEqual(Array.from({ length: MAX_ENABLED }, (_, n) => `Shared ${n}.`))
  })
})

describe('a Habit in both files', () => {
  /** Writes `habit` into habits.json of `dir` as it is, beside what the file holds. */
  function plant(dir: string, habit: Habit): void {
    mkdirSync(dir, { recursive: true })
    const file = habitsFile(dir)
    const saved = readdirSync(dir).includes('habits.json') ? (JSON.parse(readFileSync(file, 'utf8')) as { habits: Habit[] }).habits : []
    writeFileSync(file, JSON.stringify({ version: 1, habits: [...saved, habit] }))
  }

  it('is listed and appended once, and a change or a removal clears both files', () => {
    const habit: Habit = { id: 'twin', text: 'Twin habit text.', enabled: true, scope: 'all', source: 'typed', createdAt: '2026-12-20T12:00:00.000Z' }
    plant(root, habit)
    plant(join(root, ALPHA), { ...habit, scope: 'project', text: 'Twin habit, old copy.' })
    const habits = store()

    expect(habits.list(ALPHA)).toEqual([habit])
    expect(habits.enabledFor(ALPHA)).toEqual(['Twin habit text.'])
    habits.updateHabit(ALPHA, 'twin', { scope: 'project' })
    expect(readFileSync(habitsFile(root), 'utf8')).not.toContain('twin')
    expect(texts(habits.list(ALPHA))).toEqual(['Twin habit text.'])

    plant(root, habit)
    habits.removeHabit(ALPHA, 'twin')
    expect(habits.list(ALPHA)).toEqual([])
    expect(readFileSync(habitsFile(join(root, ALPHA)), 'utf8')).not.toContain('twin')
  })

  // A folder made read-only refuses the write on macOS and Linux; Windows ignores the mode of a folder.
  it.skipIf(process.platform === 'win32')('a change of scope whose write fails keeps the Habit where it was', () => {
    const habits = store()
    const habit = habits.addHabit(ALPHA, { text: 'Moving habit text.', scope: 'project', source: 'typed' })
    chmodSync(root, 0o500)
    try {
      expect(() => habits.updateHabit(ALPHA, habit.id, { scope: 'all' })).toThrow()
    } finally {
      chmodSync(root, 0o700)
    }
    expect(habits.list(ALPHA)).toEqual([habit])
  })
})

describe(`at most ${MAX_ENABLED} enabled Habits per Session`, () => {
  /** Fills Project ALPHA with `shared` every-Project and `own` Project Habits, all enabled. */
  function fill(habits: HabitStore, shared: number, own: number): void {
    for (let n = 0; n < shared; n++) habits.addHabit(ALPHA, { text: `Shared habit ${n}.`, scope: 'all', source: 'typed' })
    for (let n = 0; n < own; n++) habits.addHabit(ALPHA, { text: `Own habit ${n}.`, scope: 'project', source: 'typed' })
  }

  it('refuses the 11th enabled Habit with the reason, and keeps the ten', () => {
    const habits = store()
    fill(habits, 4, 6)
    expect(habits.enabledFor(ALPHA)).toHaveLength(MAX_ENABLED)

    expect(() => habits.addHabit(ALPHA, { text: 'The eleventh habit.', scope: 'project', source: 'typed' })).toThrow(
      /at most 10 enabled Habits.*turn one off/,
    )
    expect(habits.list(ALPHA)).toHaveLength(MAX_ENABLED)
    // A disabled one is still accepted, and turning it on is refused the same way.
    const off = habits.addHabit(ALPHA, { text: 'The eleventh habit.', scope: 'project', source: 'typed', enabled: false })
    expect(off.enabled).toBe(false)
    expect(() => habits.updateHabit(ALPHA, off.id, { enabled: true })).toThrow(/at most 10 enabled Habits/)
    expect(habits.enabledFor(ALPHA)).toHaveLength(MAX_ENABLED)
  })

  it('counts an every-Project Habit against each Project', () => {
    const habits = store()
    fill(habits, 0, MAX_ENABLED)
    // From the other Project too: Project ALPHA would get eleven.
    expect(() => habits.addHabit(BETA, { text: 'Shared from beta.', scope: 'all', source: 'typed' })).toThrow(/at most 10 enabled Habits/)
    const own = habits.addHabit(BETA, { text: 'Beta own habit.', scope: 'project', source: 'typed' })
    expect(() => habits.updateHabit(BETA, own.id, { scope: 'all' })).toThrow(/at most 10 enabled Habits/)
    expect(habits.enabledFor(ALPHA)).toHaveLength(MAX_ENABLED)
    expect(habits.enabledFor(BETA)).toEqual(['Beta own habit.'])
  })

  // worfy-habits ticket 11: the owner learns where to turn one off, by the Project's name, not its id.
  it('names the Project that already has 10 when a Habit of every Project is refused', () => {
    const habits = store()
    fill(habits, 0, MAX_ENABLED)
    let refusal = ''
    try {
      habits.addHabit(BETA, { text: 'Shared from beta.', scope: 'all', source: 'typed' })
    } catch (error) {
      refusal = (error as Error).message
    }
    expect(refusal).toMatch(/at most 10 enabled Habits/)
    expect(refusal).toContain('Project "Alpha" already has 10 enabled')
    expect(refusal).not.toContain('Beta')
    expect(refusal).not.toContain(ALPHA)
    // A Habit of this Project names this Project.
    habits.addHabit(BETA, { text: 'Beta own habit.', scope: 'project', source: 'typed' })
    expect(() => habits.addHabit(ALPHA, { text: 'The eleventh habit.', scope: 'project', source: 'typed' })).toThrow('Project "Alpha" already has 10 enabled')
  })

  it('lets an edit of an enabled Habit through at the limit', () => {
    const habits = store()
    fill(habits, 0, MAX_ENABLED)
    const first = habits.list(ALPHA)[0]!
    expect(habits.updateHabit(ALPHA, first.id, { text: 'Own habit edited.', enabled: true }).text).toBe('Own habit edited.')
  })
})

describe('more than 10 enabled: a Project removed and added back (worfy-polish 292)', () => {
  /** Twelve enabled Habits of ALPHA in its file, h0 to h11. */
  function twelve(): HabitStore {
    mkdirSync(join(root, ALPHA), { recursive: true })
    const saved = Array.from({ length: 12 }, (_, n): Habit => ({ id: `h${n}`, text: `Own habit ${n}.`, enabled: true, scope: 'project', source: 'typed', createdAt: `2026-12-20T10:00:${String(n).padStart(2, '0')}.000Z` }))
    writeFileSync(habitsFile(join(root, ALPHA)), JSON.stringify({ version: 1, habits: saved }))
    return store()
  }
  const sent = (habits: HabitStore): string[] => messageHabits(habits.list(ALPHA)).sent.map((habit) => habit.id)
  const firstTen = Array.from({ length: 10 }, (_, n) => `h${n}`)

  it('takes a new text of an enabled Habit, and the twelfth still reaches no message', () => {
    const habits = twelve()
    expect(habits.updateHabit(ALPHA, 'h3', { text: 'Own habit 3, edited.' }).text).toBe('Own habit 3, edited.')
    expect(habits.updateHabit(ALPHA, 'h11', { text: 'Own habit 11, edited.' }).text).toBe('Own habit 11, edited.')
    expect(habits.list(ALPHA)).toHaveLength(12)
    expect(sent(habits)).toEqual(firstTen)
  })

  it('still refuses one more: a new one, one turned on, and one moved to a Project that is full without it', () => {
    const habits = twelve()
    expect(() => habits.addHabit(ALPHA, { text: 'The thirteenth habit.', scope: 'project', source: 'typed' })).toThrow(/at most 10 enabled Habits/)
    habits.updateHabit(ALPHA, 'h11', { enabled: false })
    expect(() => habits.updateHabit(ALPHA, 'h11', { enabled: true })).toThrow(/at most 10 enabled Habits/)
    const own = habits.addHabit(BETA, { text: 'Beta own habit.', scope: 'project', source: 'typed' })
    expect(() => habits.updateHabit(BETA, own.id, { scope: 'all' })).toThrow('Project "Alpha" already has 10 enabled')
    expect(sent(habits)).toEqual(firstTen)
  })
})

describe('a placeholder of Masking in the text (worfy-polish 292)', () => {
  it('is refused with the reason while it stands there, in a new Habit and in a new text, every time', () => {
    const habits = store()
    const add = (text: string) => habits.addHabit(ALPHA, { text, scope: 'project', source: 'question' })
    // Twice: the pattern of Masking is a global one, and a call must not leave its place to the next.
    for (let n = 0; n < 2; n++) expect(() => add('Write to ‹EMAIL_1› without asking.')).toThrow(/^‹EMAIL_1› is a name Masking gave to a value in one Session.*write what it stands for/)
    expect(readdirSync(root)).toEqual([])
    const saved = add('Write to the release list without asking.')
    expect(() => habits.updateHabit(ALPHA, saved.id, { text: 'Use ‹API_KEY_12› and go on.' })).toThrow(/^‹API_KEY_12› /)
    expect(texts(habits.list(ALPHA))).toEqual(['Write to the release list without asking.'])
    // Angle quotes that are no placeholder are ordinary text.
    expect(add('Answer ‹yes› to the installer and go on.').text).toBe('Answer ‹yes› to the installer and go on.')
  })
})

describe('the text of a Habit', () => {
  it.each([
    ['a line break', 'Kill the port\nand go on.'],
    ['a line break at the end', 'Kill the port and go on.\n'],
    ['a tab', 'Kill the port\tand go on.'],
    ['another control character', 'Kill the port\u0007 and go on.'],
    ['a line separator', 'Kill the port\u2028and go on.'],
    // Invisible format characters (Unicode Cf): what the owner sees in the field is not what the model reads.
    ['a right-to-left override', 'Kill the port\u202e and go on.'],
    ['a zero-width space', 'Kill the\u200bport and go on.'],
    ['a byte order mark', '\ufeffKill the port and go on.'],
    ['a tag character', 'Kill the port and go on.\u{e0041}'],
    ['nothing', ''],
    ['only spaces', '      '],
    ['two characters after trim', '  ok  '],
    [`${HABIT_TEXT_MAX + 1} characters`, 'x'.repeat(HABIT_TEXT_MAX + 1)],
  ])('refuses %s, writing nothing', (_name, text) => {
    const habits = store()
    expect(() => habits.addHabit(ALPHA, { text, scope: 'project', source: 'typed' })).toThrow(/Habit/)
    expect(readdirSync(root)).toEqual([])
  })

  it(`accepts ${HABIT_TEXT_MAX} characters after trim and refuses a bad edit`, () => {
    const habits = store()
    const habit = habits.addHabit(ALPHA, { text: ` ${'y'.repeat(HABIT_TEXT_MAX)} `, scope: 'project', source: 'typed' })
    expect(habit.text).toHaveLength(HABIT_TEXT_MAX)
    expect(() => habits.updateHabit(ALPHA, habit.id, { text: 'two\nlines' })).toThrow(/one line/)
    expect(habits.list(ALPHA)[0]!.text).toBe(habit.text)
  })
})

describe('a damaged file', () => {
  it.each([
    ['of the Project', () => join(root, ALPHA)],
    ['of every Project', () => root],
  ])('%s reads as an empty list with a log line, and the next write starts over', (_name, dirOf) => {
    const dir = dirOf()
    mkdirSync(dir, { recursive: true })
    writeFileSync(habitsFile(dir), '{"version": 1, "habits": [{"id": 7')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const habits = store()
    expect(habits.list(ALPHA)).toEqual([])
    expect(habits.enabledFor(ALPHA)).toEqual([])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('habits.json could not be read'))
    // Set aside next to itself, as every store of worfy does (src/main/storage/json-file.ts).
    expect(readdirSync(dir).some((name) => name.startsWith('habits.json.unreadable-'))).toBe(true)

    habits.addHabit(ALPHA, { text: 'Fresh habit after damage.', scope: dir === root ? 'all' : 'project', source: 'typed' })
    expect(texts(store().list(ALPHA))).toEqual(['Fresh habit after damage.'])
  })

  it('a file of the wrong shape reads as empty too', () => {
    mkdirSync(join(root, ALPHA), { recursive: true })
    writeFileSync(habitsFile(join(root, ALPHA)), JSON.stringify({ version: 1, habits: [{ id: 'x', text: 'No other fields.' }] }))
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(store().list(ALPHA)).toEqual([])
  })

  it('leaves no temporary file behind a write', () => {
    store().addHabit(ALPHA, { text: 'Atomic write habit.', scope: 'project', source: 'typed' })
    expect(readdirSync(join(root, ALPHA))).toEqual(['habits.json'])
  })
})

describe('the IPC handlers', () => {
  const handler = (channel: { name: string }): InvokeHandler => {
    const found = habitsHandlers({ store: store(), propose: noPropose, changed: noChange }).find((item) => item.channel.name === channel.name)
    if (found === undefined) throw new Error(`no handler for ${channel.name}`)
    return found
  }
  const call = async (channel: { name: string }, input: unknown): Promise<unknown> => handler(channel).handle(input as never, { event: {} as never })

  it('list, add, update and remove go to the store', async () => {
    const habits = store()
    const handlers = habitsHandlers({ store: habits, propose: noPropose, changed: noChange })
    const byName = (name: string) => handlers.find((item) => item.channel.name === name)!
    const ctx = { event: {} as never }

    const { habit } = (await byName(habitsAdd.name).handle({ projectId: ALPHA, text: 'Via IPC habit.', scope: 'project', source: 'typed' } as never, ctx)) as { habit: Habit }
    await byName(habitsUpdate.name).handle({ projectId: ALPHA, id: habit.id, enabled: false } as never, ctx)
    const listed = (await byName(habitsList.name).handle({ projectId: ALPHA } as never, ctx)) as { habits: Habit[] }
    // The limit is MAX_ENABLED of src/shared/habits.ts, which the renderer imports: the list does not repeat it.
    expect(listed).toEqual({ habits: [{ ...habit, enabled: false }] })
    await byName(habitsRemove.name).handle({ projectId: ALPHA, id: habit.id } as never, ctx)
    expect(habits.list(ALPHA)).toEqual([])
  })

  it('a refusal of the store reaches the caller with its reason', async () => {
    await expect(call(habitsAdd, { projectId: ALPHA, text: 'no\nway', scope: 'project', source: 'typed' })).rejects.toThrow(/one line/)
  })

  it('tells every window after each write that went through, with the file it changed, and after nothing else', async () => {
    const heard: HabitsChange[] = []
    const handlers = habitsHandlers({ store: store(), propose: noPropose, changed: (change) => void heard.push(change) })
    const byName = (name: string) => handlers.find((item) => item.channel.name === name)!
    const ctx = { event: {} as never }
    const run = async (channel: { name: string }, input: Record<string, unknown>): Promise<unknown> => byName(channel.name).handle(input as never, ctx)

    const { habit: own } = (await run(habitsAdd, { projectId: ALPHA, text: 'Own habit text.', scope: 'project', source: 'typed' })) as { habit: Habit }
    const { habit: shared } = (await run(habitsAdd, { projectId: BETA, text: 'Shared habit text.', scope: 'all', source: 'typed' })) as { habit: Habit }
    expect(heard.splice(0)).toEqual([
      { projectId: ALPHA, scope: 'project' },
      { projectId: BETA, scope: 'all' },
    ])

    await run(habitsUpdate, { projectId: ALPHA, id: own.id, enabled: false })
    await run(habitsUpdate, { projectId: ALPHA, id: shared.id, text: 'Shared habit edited.' })
    // A move between the files changes every Project's file, whichever way it goes.
    await run(habitsUpdate, { projectId: ALPHA, id: own.id, scope: 'all' })
    await run(habitsUpdate, { projectId: ALPHA, id: own.id, scope: 'project' })
    expect(heard.splice(0)).toEqual([
      { projectId: ALPHA, scope: 'project' },
      { projectId: ALPHA, scope: 'all' },
      { projectId: ALPHA, scope: 'all' },
      { projectId: ALPHA, scope: 'all' },
    ])

    await run(habitsRemove, { projectId: BETA, id: shared.id })
    await run(habitsRemove, { projectId: ALPHA, id: own.id })
    expect(heard.splice(0)).toEqual([
      { projectId: BETA, scope: 'all' },
      { projectId: ALPHA, scope: 'project' },
    ])

    // A refused write wrote nothing, and a read writes nothing.
    await expect(run(habitsAdd, { projectId: ALPHA, text: 'no\nway', scope: 'project', source: 'typed' })).rejects.toThrow(/one line/)
    await expect(run(habitsRemove, { projectId: ALPHA, id: own.id })).rejects.toThrow(/no Habit/)
    await run(habitsList, { projectId: ALPHA })
    expect(heard).toEqual([])
  })
})

/** The source files under `dir`, relative to the repository with `/`, and their text. */
function sources(dir: string): { path: string; text: string }[] {
  return readdirSync(join(REPO, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx|mts|mjs|js)$/.test(entry.name))
    .map((entry) => {
      const path = join(entry.parentPath, entry.name)
      return { path: relative(REPO, path).split(sep).join('/'), text: readFileSync(path, 'utf8') }
    })
}

describe('only the owner window writes a Habit', () => {
  it('the habits channels are the six of this domain, all local: a Linked machine reaches none', () => {
    const channels = [habitsList, habitsAdd, habitsUpdate, habitsRemove, habitsPropose, habitsChanged]
    expect(channels.map((channel) => channel.name)).toEqual(['habits.list', 'habits.add', 'habits.update', 'habits.remove', 'habits.propose', 'habits.changed'])
    for (const channel of channels) expect(channel.access).toBe('local')
    // Five calls the window makes, and one event main sends (worfy-polish 254). The event has no handler, so nothing
    // answers it, and it carries no Habit: it only says which file changed.
    expect(channels.map((channel) => channel.kind)).toEqual(['invoke', 'invoke', 'invoke', 'invoke', 'invoke', 'event'])
    expect(Object.keys(habitsChanged.payload.shape).sort()).toEqual(['projectId', 'scope'])
    expect(habitsHandlers({ store: store(), propose: noPropose, changed: noChange }).map((item) => item.channel.name).sort()).toEqual(['habits.add', 'habits.list', 'habits.propose', 'habits.remove', 'habits.update'])
  })

  it('no other IPC channel, Card API operation or canvas tool names a Habit', () => {
    const declared = sources('src/shared/ipc').flatMap(({ path, text }) =>
      [...text.matchAll(/(?:invokeChannel|eventChannel)\(\s*'([^']+)'/g)].map((match) => ({ path, name: match[1]! })),
    )
    expect(declared.length).toBeGreaterThan(100)
    expect(declared.filter(({ name }) => /habit/i.test(name))).toEqual(
      ['habits.list', 'habits.add', 'habits.update', 'habits.remove', 'habits.propose', 'habits.changed'].map((name) => ({ path: 'src/shared/ipc/habits.ts', name })),
    )
    expect(CARD_OPS.filter((op) => /habit/i.test(op))).toEqual([])
    expect(CANVAS_TOOL_NAMES.filter((name) => /habit/i.test(name))).toEqual([])
  })

  it('the store writes are called only by the IPC handlers of this domain', () => {
    const writers = sources('src')
      .filter(({ text }) => /\b(addHabit|updateHabit|removeHabit)\s*\(/.test(text))
      .map(({ path }) => path)
    expect(writers.sort()).toEqual(['src/main/habits/store.ts', 'src/main/ipc/habits.ts'])
    // The agent side never imports the store: the canvas and the Card runtime, the MCP servers, the Vendors' drivers.
    const agentSide = [...sources('src/main/mcp'), ...sources('src/main/vendors'), ...sources('src/main/cards'), ...sources('src/card-runtime')]
    expect(agentSide.filter(({ text }) => /habits\/store|ipc\/habits/.test(text)).map(({ path }) => path)).toEqual([])
    // Nor does any module reach the files past the store: their name and the helper that builds their path stay in it.
    expect(
      sources('src')
        .filter(({ path, text }) => path !== 'src/main/habits/store.ts' && /habits\.json|\bhabitsFile\b/.test(text))
        .map(({ path }) => path),
    ).toEqual([])
  })
})
