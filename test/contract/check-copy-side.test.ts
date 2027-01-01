// The side of the Check copy itself (worfy-guided-acceptance ticket 06, src/main/acceptance/check-copy-side.ts) over real files: what
// it reads and writes in its folder, and when it ends. The worfy that started it is a real process, killed as a crash would;
// that the copy is the child of it is said by the test.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isAlive, sweepCheckCopies, TALK_POLL_MS } from '../../src/main/acceptance/check-copy'
import { copyFolder, type CopyFolder } from '../../src/main/acceptance/check-copy-folder'
import { CheckCopySide, takePicture, type SideSystem } from '../../src/main/acceptance/check-copy-side'
import { checkCopyHandlers } from '../../src/main/ipc/check-copy'
import type { CheckAsk } from '../../src/shared/ipc/check-copy'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { isPackaged: true, on: () => undefined }, BrowserWindow: { getAllWindows: () => [] } }))

let scratch: string
let folder: CopyFolder
let side: CheckCopySide
/** What the window was told: a refusal of its answer, or nothing new; and whether it was brought to the front. */
let asks: { ask: CheckAsk | null; front: boolean }[]
let exits: number
let parent: ChildProcess

const until = (check: () => void) => vi.waitFor(check, { timeout: ms(10_000), interval: 20 })
const ASK: CheckAsk = { title: 'The rows', ref: 'shop 03', at: 1, of: 2, open: { view: 'canvas', node: null }, look: [{ do: 'Look', see: 'A row' }], notReal: '', refused: null }
const put = (ask: CheckAsk | null, front = 0): void => {
  // As the other side writes it: a file half written is none, and the copy would end.
  writeFileSync(`${folder.ask}.tmp`, JSON.stringify({ version: 1, parent: parent.pid, front, ask }))
  renameSync(`${folder.ask}.tmp`, folder.ask)
}
const answer = (): unknown => JSON.parse(readFileSync(folder.answer, 'utf8'))

function start(over: Partial<SideSystem> = {}): CheckCopySide {
  side = new CheckCopySide(folder, (ask, front) => void asks.push({ ask, front }), { platform: 'win32', ppid: () => -1, alive: isAlive, exit: () => void (exits += 1), ...over })
  side.start()
  return side
}

beforeEach(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-copy-side-')))
  folder = copyFolder(join(scratch, 'copy'))
  mkdirSync(folder.root)
  asks = []
  exits = 0
  parent = spawn(scriptNode(), ['-e', 'setInterval(() => undefined, 1000)'], { stdio: 'ignore' })
  await until(() => expect(parent.pid).toBeDefined())
  put(ASK)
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
  it('knows the check before its window asks, and hears once that an answer was not taken', async () => {
    start()
    expect(side.ask()).toEqual(ASK)
    expect(asks).toEqual([{ ask: ASK, front: true }])
    const refused = { ...ASK, refused: { seq: 1, text: 'The check changed' } }
    put(refused)
    await until(() => expect(asks).toHaveLength(2))
    expect(asks[1]).toEqual({ ask: refused, front: false })
    // The window asks again when its page is loaded anew.
    expect(side.ask()).toEqual(refused)
    await new Promise((resolve) => setTimeout(resolve, 3 * TALK_POLL_MS))
    expect(asks).toHaveLength(2)
    expect(exits).toBe(0)
  })

  it('comes to the front when it is asked to, and nothing is said to its window: the words in it stay', async () => {
    start()
    put(ASK, 1)
    await until(() => expect(asks).toHaveLength(2))
    put(ASK, 2)
    await until(() => expect(asks).toHaveLength(3))
    expect(asks.slice(1)).toEqual([{ ask: null, front: true }, { ask: null, front: true }])
  })

  it('writes each answer under a number of its own', () => {
    start()
    side.say({ kind: 'shown' })
    expect(answer()).toEqual({ version: 1, seq: 1, answer: { kind: 'shown' } })
    side.say({ kind: 'yes' })
    expect(answer()).toMatchObject({ seq: 2, answer: { kind: 'yes' } })
    if (process.platform !== 'win32') expect(statSync(folder.answer).mode & 0o777).toBe(0o600)
  })

  it('does not make its folder again with the answer of a late click, before it has seen that it is gone', () => {
    start()
    removeTestTree(folder.root)
    expect(() => side.say({ kind: 'yes' })).toThrow('not open any more')
    expect(existsSync(folder.root)).toBe(false)
  })

  it.each([
    ['is asked to', () => put(null)],
    ['has no folder any more', () => removeTestTree(folder.root)],
  ])('ends when it %s', async (_what, happens) => {
    start()
    happens()
    await until(() => expect(exits).toBe(1))
    expect(side.ask()).toBeNull()
    expect(() => side.say({ kind: 'yes' })).toThrow('not open any more')
    expect(existsSync(folder.answer)).toBe(false)
  })

  it('ends when the worfy that started it was killed, and the next start of worfy removes the folder', async () => {
    const project = join(scratch, 'project')
    folder = copyFolder(join(project, 'check-copy', '0a1b2c3d4e5f'))
    mkdirSync(folder.root, { recursive: true })
    put(ASK)
    start()
    parent.kill('SIGKILL')
    await until(() => expect(exits).toBe(1))
    await sweepCheckCopies([project])
    expect(existsSync(folder.root)).toBe(false)
  })

  it('on macOS and Linux sees it by its own parent, whatever runs under the old number by then', async () => {
    let ppid = parent.pid!
    start({ platform: 'darwin', ppid: () => ppid })
    put(ASK, 1)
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
    side.say(wrong(false))
    expect([existsSync(folder.picture), answer()]).toMatchObject([false, { answer: { picture: false } }])
    side.say(wrong(true))
    expect(readFileSync(folder.picture)).toEqual(PNG)
    expect(answer()).toMatchObject({ answer: { picture: true } })
    if (process.platform !== 'win32') expect(statSync(folder.picture).mode & 0o777).toBe(0o600)
  })

  it('that the system did not give is not promised, nor the one taken before it', async () => {
    start()
    expect(await takePicture(side, image())).toBe(true)
    expect(await takePicture(side, image(true))).toBe(false)
    expect(await takePicture(side, () => Promise.reject(new Error('no window')))).toBe(false)
    // A window that is not painted may never give one: the person still gets the field for the words.
    let late: (picture: Awaited<ReturnType<ReturnType<typeof image>>>) => void = () => undefined
    expect(await takePicture(side, () => new Promise((resolve) => (late = resolve)), 20)).toBe(false)
    late(await image()())
    await new Promise((resolve) => setImmediate(resolve))
    side.say(wrong(true))
    expect([existsSync(folder.picture), answer()]).toMatchObject([false, { answer: { picture: false } }])
  })
})

describe('the channels of the copy', () => {
  it('in a worfy that is no copy show nothing and take no answer', async () => {
    start()
    const handlers = checkCopyHandlers(() => { throw new Error('not asked') }, () => undefined)
    const call = (name: string, input?: unknown): unknown => handlers.find(({ channel }) => channel.name === name)!.handle(input as never, { event: {} } as never)
    expect(call('checkCopy.ask')).toBeNull()
    expect(() => call('checkCopy.say', { answer: { kind: 'yes' } })).toThrow('no check copy')
    expect(() => call('checkCopy.look')).toThrow('no check copy')
  })
})
