// The Sitting and its Check copy (worfy-guided-acceptance ticket 06, src/main/acceptance/check-copy-driver.ts) over the real Sitting
// with its file: the process of the copy is a stand-in whose words the test says, and the queue is given. What the person
// answers in either window counts once, and the other window goes on with it.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CheckCopyDriver, type DriverSources, type RunningCopy } from '../../src/main/acceptance/check-copy-driver'
import type { StartInput } from '../../src/main/acceptance/check-copy'
import { acceptanceHandlers } from '../../src/main/ipc/acceptance'
import { AcceptancePictures } from '../../src/main/acceptance/pictures'
import { SittingService } from '../../src/main/acceptance/sitting'
import { ACCEPTANCE_GROUPS, sittingAnswer, type AcceptanceItemRow, type AcceptanceRecipe, type AcceptanceState, type SittingState } from '../../src/shared/ipc/acceptance'
import type { CheckAnswer, CheckAsk, CheckCopyState } from '../../src/shared/ipc/check-copy'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { on: () => undefined, getPath: () => tmpdir() },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
}))

const SHOP = 'shop-0000000a'
const BUILD = '1234567890abcdef1234567890abcdef12345678'

/** One start of a copy: what it was asked, and what the test lets it say. */
interface Fake {
  input: StartInput
  asks: CheckAsk[]
  ended: boolean
  running: boolean
  seq: number
  /** What lies in its folder as the picture of its window. */
  picture: Buffer | null
}

let scratch: string
let recipes: AcceptanceRecipe[]
let texts: string[]
let copies: Fake[]
let states: CheckCopyState[]
let sitting: SittingService
let sittingStates: SittingState[]
let driver: CheckCopyDriver
let failing: string | null
let broken: { step: string; error: string }[]
let pictures: AcceptancePictures

const recipe = (n: number, over: Record<string, unknown> = {}): AcceptanceRecipe =>
  ({ state: 'ready', file: `demo/checks/01-${n}.json`, commit: 'abcdef1', writtenFor: 'abcdef1', title: `Check ${n}`, look: [{ do: 'Look', see: 'A row' }], prepared: ['A Session'], notReal: 'No model answers', place: 'app', open: { view: 'session', session: 'Orchestrator' }, data: 'demo/checks/data/long-talk', ...over }) as AcceptanceRecipe

const rows = (): AcceptanceItemRow[] =>
  recipes.map((each, at) => ({
    kind: 'item',
    ticket: { projectId: SHOP, projectName: 'Shop', epic: 'demo', num: 1, title: 'Ticket 1', state: 'done', pr: null, blockedReason: null },
    item: { index: at + 1, text: texts[at]!, manual: true, checked: false, state: 'open', evidence: [], check: `../checks/01-${at + 1}.json` } as unknown as AcceptanceItemRow['item'],
    prepared: [],
    sent: null,
    stable: null,
    recipe: each,
  }))
const queue = (): AcceptanceState => ({ groups: ACCEPTANCE_GROUPS.map((group) => ({ group, rows: group === 'ready' ? rows() : [] })) })

const start: DriverSources['start'] = async (input, first) => {
  if (failing !== null) throw new Error(failing)
  const laid = { nodes: new Map([['Orchestrator', 'orch']]), script: 'check-copy' }
  const fake: Fake = { input, asks: [first(laid)], ended: false, running: true, seq: 0, picture: null }
  copies.push(fake)
  const copy: RunningCopy = {
    laid,
    get running() {
      return fake.running
    },
    ask: (ask) => void fake.asks.push(ask),
    takePicture: () => fake.picture,
    end: async () => {
      fake.ended = true
      fake.running = false
    },
    endNow: () => {
      fake.ended = true
      fake.running = false
    },
  }
  return copy
}

const copy = (): Fake => copies.at(-1)!
/** The copy says `answer` of the check it shows. */
const say = (answer: CheckAnswer, of = copy()): void => of.input.onSaid({ seq: (of.seq += 1), n: of.asks.at(-1)!.n, answer })
const until = (check: () => void | Promise<void>): Promise<void> => vi.waitFor(check, { timeout: ms(10_000), interval: 5 })
const last = (): CheckCopyState => driver.state()
const ids = async (): Promise<string[]> => (await sitting.get()).checks.map(({ id }) => id)
const answers = async (): Promise<(string | null)[]> => (await sitting.get()).checks.map(({ answer }) => answer)
/** Everything the driver has to do so far is done. */
const settled = async (): Promise<void> => void (await driver.answered('none'))

/** The Sitting with its first check on the screen of a copy. */
async function shown(): Promise<string[]> {
  await sitting.start()
  const all = await ids()
  await driver.show(all[0]!)
  say({ kind: 'shown' })
  await until(() => expect(last().state).toBe('shown'))
  return all
}

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-check-driver-')))
  mkdirSync(join(scratch, SHOP))
  recipes = [recipe(1), recipe(2), recipe(3)]
  texts = ['(manual) first', '(manual) second', '(manual) third']
  copies = []
  states = []
  sittingStates = []
  failing = null
  broken = []
  pictures = new AcceptancePictures((id) => join(scratch, id))
  const acceptance = {
    get: async () => queue(),
    placeFailed: (_projectId: string, { item }: { item: number }, step: string, error: string) => {
      broken.push({ step, error })
      recipes[item - 1] = { state: 'broken', title: null, file: 'x', step, error }
    },
  }
  sitting = new SittingService(
    { acceptance, projects: () => [{ id: SHOP, name: 'Shop', path: join(scratch, 'shop') }], dataDir: (id) => join(scratch, id), pictures, launcher: () => Promise.reject(new Error('nothing is sent')), autopilotRuns: () => false, orchestrator: () => Promise.reject(new Error('nothing is sent')), platform: 'mac' },
    (state) => {
      sittingStates.push(state)
      driver.follow(state)
    },
  )
  driver = new CheckCopyDriver(
    { acceptance, sitting, rootOf: (id) => (id === SHOP ? join(scratch, 'shop') : undefined), dataDir: (id) => join(scratch, id), readData: async () => ({ files: new Map(), data: { version: 1, sessions: [] } }), start, build: () => BUILD, plain: (reason) => reason.replaceAll(scratch, '~') },
    (state) => states.push(state),
  )
})
afterEach(async () => {
  sitting.stop()
  await settled()
  removeTestTree(scratch)
})

describe('the window for a check of a screen', () => {
  it('opens on the place of the check, with its steps, and can be answered once it is shown', async () => {
    await sitting.start()
    const [first] = await ids()
    expect(await driver.show(first!)).toMatchObject({ check: first, state: 'opening', build: BUILD })
    expect(copy().asks).toEqual([
      { n: 1, title: 'Check 1', ref: 'Shop · demo 01 · 1', at: 1, of: 3, open: { view: 'session', node: 'orch' }, look: [{ do: 'Look', see: 'A row' }], notReal: 'No model answers', refused: null },
    ])
    say({ kind: 'shown' })
    await until(() => expect(last()).toEqual({ check: first, state: 'shown', build: BUILD, left: null }))
  })

  it('a Yes given there is kept by the Sitting with the build, and the same window shows the next check', async () => {
    const [first, second] = await shown()
    say({ kind: 'yes' })
    await until(() => expect(last()).toMatchObject({ check: second, state: 'opening', left: first }))
    expect((await sitting.get()).checks[0]).toMatchObject({ answer: 'yes', shown: 'long-talk', commit: BUILD })
    expect(copies).toHaveLength(1)
    expect(copy().asks.map(({ n, title }) => [n, title])).toEqual([[1, 'Check 1'], [2, 'Check 2']])
    // The view hears of the answer before it is told to go on.
    expect(sittingStates.at(-1)?.checks[0]?.answer).toBe('yes')
  })

  it('what is wrong comes with its words and step; Skip comes too', async () => {
    await shown()
    say({ kind: 'wrong', words: 'The row is cut', step: 1, picture: false })
    await until(() => expect(copy().asks).toHaveLength(2))
    say({ kind: 'skip' })
    await until(() => expect(copy().asks).toHaveLength(3))
    expect((await sitting.get()).checks).toMatchObject([{ answer: 'wrong', words: 'The row is cut', step: 1 }, { answer: 'skip' }, { answer: null }])
  })

  it('the picture of the window comes with what is wrong; without the tick there is none', async () => {
    await shown()
    copy().picture = Buffer.from('a picture')
    say({ kind: 'wrong', words: 'The row is cut', step: 1, picture: true })
    await until(() => expect(copy().asks).toHaveLength(2))
    say({ kind: 'wrong', words: 'Also cut', step: null, picture: false })
    await until(() => expect(copy().asks).toHaveLength(3))
    const { checks } = await sitting.get()
    expect(readFileSync(pictures.path(SHOP, checks[0]!.picture!)!, 'utf8')).toBe('a picture')
    expect(checks[1]).not.toHaveProperty('picture')
  })

  it('a picture that did not come refuses nothing: the words count without it', async () => {
    await shown()
    say({ kind: 'wrong', words: 'The row is cut', step: 1, picture: true })
    await until(() => expect(copy().asks).toHaveLength(2))
    expect((await sitting.get()).checks[0]).toMatchObject({ answer: 'wrong', words: 'The row is cut' })
    expect((await sitting.get()).checks[0]).not.toHaveProperty('picture')
  })

  it('goes on when the check is answered in the Acceptance view', async () => {
    const [first, second] = await shown()
    const { version } = await sitting.get()
    await sitting.answer({ id: first!, version, answer: { kind: 'skip' } })
    await driver.answered(first!)
    // `left` is for an answer the view has not given itself.
    expect(last()).toMatchObject({ check: second, state: 'opening', left: null })
    // A late word of the check that was left counts no more.
    copy().input.onSaid({ seq: 9, n: 1, answer: { kind: 'yes' } })
    await settled()
    expect(await answers()).toEqual(['skip', null, null])
  })

  it('starts anew for other data, after the window before has gone', async () => {
    recipes[1] = recipe(2, { data: 'demo/checks/data/product-map' })
    await shown()
    const before = copy()
    say({ kind: 'yes' })
    await until(() => expect(copies).toHaveLength(2))
    expect(before.ended).toBe(true)
    expect(copy().asks[0]).toMatchObject({ title: 'Check 2' })
  })

  it('goes when the next check is no screen: that one stands in the Acceptance view', async () => {
    recipes[1] = recipe(2, { place: 'text', open: { from: 'spec', section: '## A' } })
    await sitting.start()
    // A text stands before a screen in the Sitting, so it is the next one after the last.
    expect((await sitting.get()).checks.map(({ item }) => item)).toEqual([2, 1, 3])
    const third = (await ids())[2]!
    await driver.show(third)
    say({ kind: 'shown' })
    say({ kind: 'yes' })
    await until(() => expect(last()).toEqual({ check: null, state: null, build: BUILD, left: third }))
    await settled()
    expect(copies).toHaveLength(1)
    expect(copy().ended).toBe(true)
  })

  it('closes with the last answer', async () => {
    recipes = [recipe(1)]
    const [first] = await shown()
    say({ kind: 'yes' })
    await until(() => expect(copy().ended).toBe(true))
    expect(last()).toEqual({ check: null, state: null, build: BUILD, left: first })
  })

  it('closes with the Sitting, and on "Finish later"', async () => {
    await shown()
    await driver.close()
    expect(copy().ended).toBe(true)
    expect(last()).toMatchObject({ check: null, state: null })
    expect(await answers()).toEqual([null, null, null])
    await driver.show((await ids())[1]!)
    driver.follow({ checks: [] })
    await until(() => expect(copy().ended).toBe(true))
  })
})

describe('without an answer', () => {
  it('a window the person closes leaves the check open, and it opens again', async () => {
    const [first] = await shown()
    copy().running = false
    copy().input.onGone({ closed: true, stderr: '' })
    await until(() => expect(last()).toMatchObject({ check: first, state: 'closed' }))
    expect(await answers()).toEqual([null, null, null])
    await driver.show(first!)
    expect(copies).toHaveLength(2)
    expect(last()).toMatchObject({ check: first, state: 'opening' })
  })

  it('a window closed while it opens is no fault of the recipe', async () => {
    await sitting.start()
    const [first] = await ids()
    await driver.show(first!)
    copy().running = false
    copy().input.onGone({ closed: true, stderr: '' })
    await until(() => expect(last()).toMatchObject({ check: first, state: 'closed' }))
    expect(broken).toEqual([])
  })

  it('a window that is closed right after the answer does not come back by itself', async () => {
    const [first] = await shown()
    say({ kind: 'yes' })
    copy().running = false
    copy().input.onGone({ closed: true, stderr: '' })
    await until(() => expect(last()).toEqual({ check: null, state: null, build: BUILD, left: first }))
    expect(copies).toHaveLength(1)
    expect(await answers()).toEqual(['yes', null, null])
  })
})

describe('a check that could not be prepared', () => {
  const couldNot = async (id: string): Promise<void> => {
    await until(() => expect(last()).toEqual({ check: null, state: null, build: BUILD, left: id }))
    await settled()
  }

  it('the data does not read: the reason stands without the folders of the person, and no window opens by itself after it', async () => {
    failing = `no space at ${scratch}/shop`
    await sitting.start()
    const [first] = await ids()
    await driver.show(first!)
    await couldNot(first!)
    expect((await sitting.get()).checks[0]).toMatchObject({ answer: 'broken', problem: 'no space at ~/shop' })
    expect(broken).toEqual([{ step: 'open', error: 'no space at ~/shop' }])
    expect(copies).toEqual([])
  })

  it('it breaks off before it shows anything: its last lines are the reason', async () => {
    await sitting.start()
    const [first] = await ids()
    await driver.show(first!)
    copy().running = false
    copy().input.onGone({ closed: false, stderr: 'no display' })
    await couldNot(first!)
    expect((await sitting.get()).checks[0]?.problem).toBe('The check window ended before it showed anything:\nno display')
  })

  it('it does not show the check in time', async () => {
    await sitting.start()
    const [first] = await ids()
    await driver.show(first!)
    copy().input.onLate(1, '')
    await couldNot(first!)
    expect((await sitting.get()).checks[0]?.problem).toBe('The check window did not show this check within 60 seconds')
    expect(copy().ended).toBe(true)
  })

  it('it says itself that the view did not open', async () => {
    await sitting.start()
    const [first] = await ids()
    await driver.show(first!)
    say({ kind: 'failed', error: 'There is no such Session' })
    await couldNot(first!)
    expect((await sitting.get()).checks[0]?.problem).toBe('There is no such Session')
  })

  it('takes no answer given before away, and the view stays on it', async () => {
    const [first] = await shown()
    say({ kind: 'yes' })
    await until(() => expect(last().state).toBe('opening'))
    await driver.show(first!)
    copy().input.onLate(copy().asks.at(-1)!.n, '')
    await until(() => expect(last()).toMatchObject({ check: null, left: null }))
    expect((await sitting.get()).checks[0]).toMatchObject({ answer: 'yes', problem: expect.stringContaining('within 60 seconds') as string })
  })
})

describe('an answer the Sitting does not take', () => {
  it('stays in the strip with the reason, and the check with it', async () => {
    const [first] = await shown()
    texts[0] = '(manual) first, with other words'
    say({ kind: 'yes' })
    await until(() => expect(copy().asks).toHaveLength(2))
    expect(copy().asks[1]).toEqual({ ...copy().asks[0], refused: { seq: 2, text: 'This check changed: look again' } })
    expect(last()).toMatchObject({ check: first, state: 'shown' })
    expect(await answers()).toEqual([null, null, null])
  })

  it('a check that is none of a screen any more does not open', async () => {
    await sitting.start()
    const [first] = await ids()
    recipes[0] = { state: 'broken', title: null, file: 'x', step: 'look', error: 'x' }
    await expect(driver.show(first!)).rejects.toThrow('This check changed: look again')
    await expect(driver.show('nobody')).rejects.toThrow('This check changed: look again')
    expect(copies).toEqual([])
  })
})

describe('the handler of an answer', () => {
  it('tells the second window once the Sitting has it, and not when it was refused', async () => {
    const told = vi.fn(async () => undefined)
    const refusing = { answer: vi.fn().mockResolvedValueOnce({ version: 1 }).mockRejectedValueOnce(new Error('no')) }
    const none = (() => undefined) as never
    const handler = acceptanceHandlers(none, none, none, (() => refusing) as never, told).find(({ channel }) => channel === sittingAnswer)!
    const answer = { id: 'a', version: 0, answer: { kind: 'skip' } } as never
    await handler.handle(answer, {} as never)
    expect(told).toHaveBeenCalledExactlyOnceWith('a')
    await expect(handler.handle(answer, {} as never)).rejects.toThrow('no')
    expect(told).toHaveBeenCalledOnce()
  })
})
