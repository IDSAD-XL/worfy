// The Sitting and its Check copy (worfy-guided-acceptance ticket 06, src/main/acceptance/check-copy-driver.ts) over the real Sitting
// with its file: the process of the copy is a stand-in whose words the test says, and the queue is given. What the person
// answers in either window counts once, and the other window goes on with it.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CheckCopyDriver, type DriverSources, type RunningCopy } from '../../src/main/acceptance/check-copy-driver'
import type { StartInput } from '../../src/main/acceptance/check-copy'
import { checkWindowOpen } from '../../src/main/acceptance/check-window'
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
  ask: CheckAsk
  /** The answers it was told are not taken. */
  refused: NonNullable<CheckAsk['refused']>[]
  /** How often it was brought to the front. */
  raised: number
  ended: boolean
  /** It was told to go, and may take its time (`ending`). */
  leaving: boolean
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
/** Why no copy starts, and why nothing can be written to one that runs; null: it can. */
let failing: string | null
let unwritten: string | null
let broken: { step: string; error: string }[]
let pictures: AcceptancePictures
let sources: DriverSources
/** What the start and the end of a copy wait for, and how many starts were asked for. */
let starting: Promise<void> | null
let ending: Promise<void> | null
let asked: number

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
  asked += 1
  if (failing !== null) throw new Error(failing)
  if (starting !== null) await starting
  // The window before has gone: two never stand beside each other, and its folder is not in the way.
  expect(copies.filter(({ ended }) => !ended)).toEqual([])
  const ask = first({ nodes: new Map([['Orchestrator', 'orch']]), script: 'check-copy' })
  const fake: Fake = { input, ask, refused: [], raised: 0, ended: false, leaving: false, running: true, seq: 0, picture: null }
  copies.push(fake)
  const copy: RunningCopy = {
    get running() {
      return fake.running
    },
    refuse: (refused) => {
      if (unwritten !== null) throw new Error(unwritten)
      fake.refused.push(refused)
    },
    toFront: () => void (fake.raised += 1),
    takePicture: () => fake.picture,
    end: async () => {
      fake.leaving = true
      if (ending !== null) await ending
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
const say = (answer: CheckAnswer, of = copy()): void => of.input.onSaid({ seq: (of.seq += 1), answer })
/** The next check stands in a window of its own. */
const opened = (count: number): Promise<void> => until(() => expect(copies).toHaveLength(count))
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
  unwritten = null
  starting = null
  ending = null
  asked = 0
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
  sources = { acceptance, sitting, rootOf: (id) => (id === SHOP ? join(scratch, 'shop') : undefined), dataDir: (id) => join(scratch, id), readData: async () => ({ files: new Map(), data: { version: 1, sessions: [] } }), start, build: () => BUILD, plain: (reason) => reason.replaceAll(scratch, '~') }
  driver = new CheckCopyDriver(
    sources,
    (state) => states.push(state),
  )
})
afterEach(async () => {
  sitting.stop()
  await driver.close()
  removeTestTree(scratch)
})

describe('the window for a check of a screen', () => {
  it('opens on the place of the check, with its steps, and can be answered once it is shown', async () => {
    await sitting.start()
    const [first] = await ids()
    expect(await driver.show(first!)).toMatchObject({ check: first, state: 'opening', build: BUILD })
    expect(copy().ask).toEqual({
      title: 'Check 1',
      ref: 'Shop · demo 01 · 1',
      at: 1,
      of: 3,
      open: { view: 'session', node: 'orch' },
      look: [{ do: 'Look', see: 'A row' }],
      notReal: 'No model answers',
      refused: null,
    })
    say({ kind: 'shown' })
    await until(() => expect(last()).toEqual({ check: first, state: 'shown', build: BUILD, left: null }))
  })

  it('a Yes given there is kept by the Sitting with the build, and the next check over the same data gets a window of its own', async () => {
    const [first, second] = await shown()
    const before = copy()
    say({ kind: 'yes' })
    await opened(2)
    expect(last()).toMatchObject({ check: second, state: 'opening', left: first })
    expect((await sitting.get()).checks[0]).toMatchObject({ answer: 'yes', shown: 'long-talk', commit: BUILD })
    // What the person did in the first window is not under the second check.
    expect(before.ended).toBe(true)
    expect(copy().ask).toMatchObject({ title: 'Check 2', at: 2 })
    expect(copy().input.data).toEqual(before.input.data)
    // The view hears of the answer before it is told to go on.
    expect(sittingStates.at(-1)?.checks[0]?.answer).toBe('yes')
  })

  it('what is wrong comes with its words and step; Skip comes too', async () => {
    await shown()
    say({ kind: 'wrong', words: 'The row is cut', step: 1, picture: false })
    await opened(2)
    say({ kind: 'skip' })
    await opened(3)
    expect((await sitting.get()).checks).toMatchObject([{ answer: 'wrong', words: 'The row is cut', step: 1 }, { answer: 'skip' }, { answer: null }])
  })

  it('the picture of the window comes with what is wrong; without the tick there is none, and an earlier one goes', async () => {
    const [first] = await shown()
    copy().picture = Buffer.from('a picture')
    say({ kind: 'wrong', words: 'The row is cut', step: 1, picture: true })
    await opened(2)
    const name = (await sitting.get()).checks[0]!.picture!
    expect(readFileSync(pictures.path(SHOP, name)!, 'utf8')).toBe('a picture')
    // The person comes back to the check, and sends other words without the tick.
    await driver.show(first!)
    copy().picture = Buffer.from('another picture')
    say({ kind: 'shown' })
    say({ kind: 'wrong', words: 'Only cut at 700 px', step: null, picture: false })
    await until(async () => expect((await sitting.get()).checks[0]).toMatchObject({ words: 'Only cut at 700 px' }))
    await settled()
    expect((await sitting.get()).checks[0]).not.toHaveProperty('picture')
    expect(pictures.path(SHOP, name)).toBeNull()
  })

  it('says that a picture asked for did not come, and keeps the words in the strip', async () => {
    const [first] = await shown()
    say({ kind: 'wrong', words: 'The row is cut', step: 1, picture: true })
    await until(() => expect(copy().refused).toEqual([{ seq: 2, text: 'The picture did not come: try again, or take the tick off and send your words alone' }]))
    expect(last()).toMatchObject({ check: first, state: 'shown' })
    expect(await answers()).toEqual([null, null, null])
  })

  it('"Bring it to the front" of the check it shows starts nothing anew: what is typed there stays', async () => {
    const [first] = await shown()
    expect(await driver.show(first!)).toMatchObject({ check: first, state: 'shown' })
    expect(copies).toHaveLength(1)
    expect(copy()).toMatchObject({ raised: 1, ended: false, refused: [] })
  })

  it('is work that an Update waits for while it opens and while it is shown', async () => {
    expect(checkWindowOpen()).toBe(false)
    const [first] = await shown()
    expect(checkWindowOpen()).toBe(true)
    copy().running = false
    copy().input.onGone({ closed: true, stderr: '' })
    await until(() => expect(last().state).toBe('closed'))
    expect(checkWindowOpen()).toBe(false)
    await driver.show(first!)
    expect(last().state).toBe('opening')
    expect(checkWindowOpen()).toBe(true)
    await driver.close()
    expect(checkWindowOpen()).toBe(false)
  })

  it('goes on when the check is answered in the Acceptance view', async () => {
    const [first, second] = await shown()
    const before = copy()
    const { version } = await sitting.get()
    await sitting.answer({ id: first!, version, answer: { kind: 'skip' } })
    await driver.answered(first!)
    // `left` is for an answer the view has not given itself.
    expect(last()).toMatchObject({ check: second, state: 'opening', left: null })
    // A late word of the window that was left counts no more, and neither does its end.
    say({ kind: 'yes' }, before)
    before.input.onLate('')
    before.input.onGone({ closed: false, stderr: '' })
    await settled()
    expect(await answers()).toEqual(['skip', null, null])
    expect(last()).toMatchObject({ check: second, state: 'opening' })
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

  it('a quit takes the window that starts, and the one that is being closed, and opens no more', async () => {
    const all = await shown()
    const first = copy()
    let end!: () => void
    ending = new Promise((done) => (end = done))
    say({ kind: 'yes' })
    await until(() => expect(first.leaving).toBe(true))
    driver.quit()
    expect(first.ended).toBe(true)
    end()
    await settled()
    expect(copies).toHaveLength(1)
    ending = null

    // Another worfy: it quits while the process of its window starts.
    driver = new CheckCopyDriver(sources)
    let go!: () => void
    starting = new Promise((done) => (go = done))
    const opens = driver.show(all[1]!)
    await until(() => expect(asked).toBe(2))
    driver.quit()
    go()
    await opens
    expect(copies).toHaveLength(2)
    expect(copy().ended).toBe(true)
  })

  it('a window that has just closed by itself opens anew with a press, before worfy has heard of it', async () => {
    const all = await shown()
    copy().running = false
    copy().ended = true
    await driver.show(all[0]!)
    expect(copies).toHaveLength(2)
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
    copy().input.onLate('')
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
    copy().input.onLate('')
    await until(() => expect(last()).toMatchObject({ check: null, left: null }))
    expect((await sitting.get()).checks[0]).toMatchObject({ answer: 'yes', problem: expect.stringContaining('within 60 seconds') as string })
  })
})

describe('an answer the Sitting does not take', () => {
  it('stays in the strip with the reason, and the check with it', async () => {
    const [first] = await shown()
    texts[0] = '(manual) first, with other words'
    say({ kind: 'yes' })
    await until(() => expect(copy().refused).toEqual([{ seq: 2, text: 'This check changed: close this window and open it again in the Acceptance view' }]))
    expect(last()).toMatchObject({ check: first, state: 'shown' })
    expect(await answers()).toEqual([null, null, null])
  })

  it('and cannot say so in the strip, which waits for it: the check says why, and the window goes', async () => {
    const [first] = await shown()
    texts[0] = '(manual) first, with other words'
    unwritten = `no space at ${scratch}/shop`
    say({ kind: 'yes' })
    await until(() => expect(copy().ended).toBe(true))
    expect(last()).toMatchObject({ check: null, state: null })
    expect((await sitting.get()).checks.find(({ id }) => id === first)).not.toMatchObject({ answer: 'yes' })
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
