// The side of the Check copy itself (worfy-guided-acceptance ticket 06, src/main/acceptance/check-copy-side.ts) over real files: what
// it reads and writes in its folder, and when it ends. The worfy that started it is a real process, killed as a crash would;
// that the copy is the child of it is said by the test.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isAlive, sweepCheckCopies } from '../../src/main/acceptance/check-copy'
import { copyFolder, type CopyFolder } from '../../src/main/acceptance/check-copy-folder'
import { CheckCopySide, takePicture, type SideSystem } from '../../src/main/acceptance/check-copy-side'
import { checkCopyHandlers } from '../../src/main/ipc/check-copy'
import type { CheckAsk } from '../../src/shared/ipc/check-copy'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { isPackaged: true, on: () => undefined }, BrowserWindow: { getAllWindows: () => [] } }))

let scratch: string
let folder: CopyFolder
let side: CheckCopySide
let asks: { n: number; fresh: boolean; refused: string | null }[]
let exits: number
let parent: ChildProcess

const until = (check: () => void) => vi.waitFor(check, { timeout: ms(10_000), interval: 20 })
const ask = (n: number, over: Partial<CheckAsk> = {}): CheckAsk => ({ n, title: `Check ${n}`, ref: 'shop 03', at: n, of: 2, open: { view: 'canvas', node: null }, look: [{ do: 'Look', see: 'A row' }], notReal: '', refused: null, ...over })
const put = (value: CheckAsk | null): void => writeFileSync(folder.ask, JSON.stringify({ version: 1, parent: parent.pid, ask: value }))
const answer = (): unknown => JSON.parse(readFileSync(folder.answer, 'utf8'))

function start(over: Partial<SideSystem> = {}): CheckCopySide {
  side = new CheckCopySide(folder, ({ n, refused }, fresh) => void asks.push({ n, fresh, refused: refused?.text ?? null }), { platform: 'win32', ppid: () => -1, alive: isAlive, exit: () => void (exits += 1), ...over })
  side.start()
  return side
}

beforeEach(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-copy-side-')))
  folder = copyFolder(join(scratch, 'copy'))
  mkdirSync(folder.root)
  asks = []
  exits = 0
  parent = spawn(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'], { stdio: 'ignore', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  await until(() => expect(parent.pid).toBeDefined())
  put(ask(1))
})

afterEach(async () => {
  side.stop()
  if (parent.exitCode === null && parent.signalCode === null) {
    const gone = new Promise((resolve) => parent.once('exit', resolve))
    parent.kill('SIGKILL')
    await gone
  }
  removeTestTree(scratch)
})

describe('the side of the copy', () => {
  it('knows the check before its window asks, and hears the next one once', async () => {
    start()
    expect(side.ask()).toEqual(ask(1))
    put(ask(1))
    put(ask(2))
    await until(() => expect(asks).toEqual([{ n: 1, fresh: true, refused: null }, { n: 2, fresh: true, refused: null }]))
    put(ask(2, { refused: { seq: 1, text: 'The check changed' } }))
    await until(() => expect(asks.at(-1)).toEqual({ n: 2, fresh: false, refused: 'The check changed' }))
    expect(exits).toBe(0)
  })

  it('writes each answer under a number of its own, and none for a check that has left', () => {
    start()
    side.say(1, { kind: 'shown' })
    expect(answer()).toEqual({ version: 1, seq: 1, n: 1, answer: { kind: 'shown' } })
    side.say(1, { kind: 'yes' })
    expect(answer()).toMatchObject({ seq: 2, answer: { kind: 'yes' } })
    if (process.platform !== 'win32') expect(statSync(folder.answer).mode & 0o777).toBe(0o600)
    expect(() => side.say(2, { kind: 'yes' })).toThrow('not open any more')
    expect(answer()).toMatchObject({ seq: 2 })
  })

  it.each([
    ['is asked to', () => put(null)],
    ['has no folder any more', () => removeTestTree(folder.root)],
  ])('ends when it %s', async (_what, happens) => {
    start()
    happens()
    await until(() => expect(exits).toBe(1))
    expect(side.ask()).toBeNull()
    // The answer of a late click does not make the folder again.
    expect(() => side.say(1, { kind: 'yes' })).toThrow('not open any more')
    expect(existsSync(folder.answer)).toBe(false)
  })

  it('ends when the worfy that started it was killed, and the next start of worfy removes the folder', async () => {
    const project = join(scratch, 'project')
    folder = copyFolder(join(project, 'check-copy', '0a1b2c3d4e5f'))
    mkdirSync(folder.root, { recursive: true })
    put(ask(1))
    start()
    parent.kill('SIGKILL')
    await until(() => expect(exits).toBe(1))
    await sweepCheckCopies([project])
    expect(existsSync(folder.root)).toBe(false)
  })

  it('on macOS and Linux sees it by its own parent, whatever runs under the old number by then', async () => {
    let ppid = parent.pid!
    start({ platform: 'darwin', ppid: () => ppid })
    put(ask(2))
    await until(() => expect(asks).toHaveLength(2))
    expect(exits).toBe(0)
    // The process with the number is there still: it is another program's now.
    ppid = 1
    await until(() => expect(exits).toBe(1))
    expect(isAlive(parent.pid!)).toBe(true)
  })
})

describe('the picture of "Something is wrong"', () => {
  const PNG = Buffer.from('a picture')
  const image = (empty = false) => async () => ({ isEmpty: () => empty, toPNG: () => PNG })
  const wrong = (picture: boolean) => ({ kind: 'wrong' as const, words: 'The row is cut', step: 1, picture })

  it('is a file only when it goes with the words, for the user alone', async () => {
    start()
    expect(await takePicture(side, image())).toBe(true)
    expect(existsSync(folder.picture)).toBe(false)
    side.say(1, wrong(false))
    expect([existsSync(folder.picture), answer()]).toMatchObject([false, { answer: { picture: false } }])
    side.say(1, wrong(true))
    expect(readFileSync(folder.picture)).toEqual(PNG)
    expect(answer()).toMatchObject({ answer: { picture: true } })
    if (process.platform !== 'win32') expect(statSync(folder.picture).mode & 0o777).toBe(0o600)
  })

  it('that the system did not give is not promised, nor one of the check before', async () => {
    start()
    expect(await takePicture(side, image(true))).toBe(false)
    expect(await takePicture(side, () => Promise.reject(new Error('no window')))).toBe(false)
    // A window that is not painted may never give one: the person still gets the field for the words.
    let late: (picture: Awaited<ReturnType<ReturnType<typeof image>>>) => void = () => undefined
    expect(await takePicture(side, () => new Promise((resolve) => (late = resolve)), 20)).toBe(false)
    late(await image()())
    await new Promise((resolve) => setImmediate(resolve))
    side.say(1, wrong(true))
    expect(answer()).toMatchObject({ answer: { picture: false } })
    await takePicture(side, image())
    put(ask(2))
    await until(() => expect(asks).toHaveLength(2))
    side.say(2, wrong(true))
    expect([existsSync(folder.picture), answer()]).toMatchObject([false, { n: 2, answer: { picture: false } }])
  })
})

describe('the channels of the copy', () => {
  it('in a worfy that is no copy show nothing and take no answer', async () => {
    start()
    const handlers = checkCopyHandlers(() => { throw new Error('not asked') }, () => undefined)
    const call = (name: string, input?: unknown): unknown => handlers.find(({ channel }) => channel.name === name)!.handle(input as never, { event: {} } as never)
    expect(call('checkCopy.ask')).toBeNull()
    expect(() => call('checkCopy.say', { n: 1, answer: { kind: 'yes' } })).toThrow('no check copy')
    expect(() => call('checkCopy.look')).toThrow('no check copy')
  })
})
