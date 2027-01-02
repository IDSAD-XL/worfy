// The chats on the phone (src/data/chats.ts, drafts.ts) against a real link service of worfy with the real handlers of a chat
// (chat-desk.ts): a chat opened in the middle of a turn, a connection that goes and comes back, `/clear`, a chat worfy does not
// run, and what becomes of a message in each way it can fail. No line may be missing, and none may stand twice.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// The reader of the polls as the window of worfy takes it.
import { pollReader } from '../../src/renderer/polls/read-polls'
import type { AgentEvent, OpenRequestEvent } from '../../src/shared/agent/events'
import { answersOf } from '../../src/shared/polls/draft'
import { removeTestTree } from '../../test/remove'
import { ms } from '../../test/time-scale'
import type { ChatLine } from '../src/data/chat-lines'
import { type Chats, type ChatPlace, createChats, READ } from '../src/data/chats'
import { createDrafts, type Drafts, MAYBE_SENT, NOT_SENT } from '../src/data/drafts'
import { createEarlier } from '../src/data/earlier'
import { createFolders, type Folders } from '../src/data/folders'
import { createHome } from '../src/data/home'
import { pollCard } from '../src/data/polls'
import { type Computers, createComputers } from '../src/link/computers'
import { type Waits, WAITS } from '../src/link/connection'
import { ContractError, createTransport, type Transport } from '../src/link/transport'
import { asks, calls, type ChatDesk, chatDesk, DONE, gives, piece, says } from './chat-desk'
import { type NodeWire, nodeWire } from './node-wire'

vi.mock('electron', () => ({
  app: { on: () => undefined, isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', getPath: () => '/' },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null, fromWebContents: () => null },
  Notification: class {},
  dialog: {},
  shell: {},
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(10_000), interval: 5 })
const ONE = '0d6f4c9e-1111-4222-8333-000000000001'
const TWO = '0d6f4c9e-1111-4222-8333-000000000002'

interface Phone {
  computers: Computers
  chats: Chats
  drafts: Drafts
  folders: Folders
  transport: Transport
  /** Ends the app as iOS does: nothing is said, nothing is written any more. */
  end(): void
}
let dir: string
let stops: (() => unknown)[]
let desk: ChatDesk
let wire: NodeWire
let id: string

/** `retry`: after a call that failed. `most`: how many reads go on from a place in the file. */
interface How {
  retry?: number
  most?: number
}
function app(over: NodeWire, waits: Partial<Waits> = {}, how: How = {}): Phone {
  const computers = createComputers(over, { build: '1.0.0', waits: { ...WAITS, retry: 20, longest: 50, ...waits } })
  const transport = createTransport(computers)
  const home = createHome({ computers, transport, wire: over, waits: { retry: 50, save: 20 } })
  const folders = createFolders(transport)
  const drafts = createDrafts({ computers, transport, wire: over, wait: 5 })
  const chats = createChats({ computers, transport, home, folders, drafts, pace: 5, retry: 50, ...how })
  const ends = [home.start(), drafts.start(), chats.start()]
  computers.front(true)
  void computers.start()
  const end = (): void => {
    for (const one of ends.splice(0)) one()
    computers.front(false)
    over.stop()
  }
  stops.push(end)
  return { computers, chats, drafts, folders, transport, end }
}
async function linked(waits: Partial<Waits> = {}, level: 'read' | 'all' = 'all', how: How = {}): Promise<Phone> {
  const phone = app(wire, waits, how)
  await until(() => expect(phone.computers.get().loaded).toBe(true))
  const code = await desk.bench.codeOf(desk.machine)
  expect(await phone.computers.pair(`127.0.0.1:${desk.bench.portOf(desk.machine)}`, code)).toBe('')
  await until(() => expect(phone.computers.get().computers[0]).toMatchObject({ state: 'on', access: 'off' }))
  allow(level)
  await until(() => expect(phone.computers.get().computers[0]).toMatchObject({ state: 'on', access: level }))
  id = phone.computers.get().computers[0]!.id
  return phone
}
const allow = (level: 'off' | 'read' | 'all'): void => void desk.machine.service.settings.setLevel(desk.machine.service.linkedMachines()[0]!.id, level)

const place = (session: string | null = ONE, node: string | null = `node-${session}`): ChatPlace => ({ computer: id, project: 'returns-shop', node, session })
const live = (session: string, over: object = {}) => ({ nodeId: `node-${session}`, sessionId: session, sdkSessionId: session, ...over })
/** The page as a person reads it, one line for each. */
const read = (line: ChatLine): string => {
  switch (line.kind) {
    case 'me':
      return `me${line.state === '' ? '' : ` (${line.state})`}: ${line.text}`
    case 'text':
    case 'note':
      return line.text
    case 'steps':
      return line.steps.map(({ name, state }) => (state === 'running' ? `${name}\u2026` : name)).join(' ')
    default:
      return line.kind
  }
}
const shown = ({ chats }: Phone, at = place()): string[] => chats.get(at).lines.map(read)
const settled = (phone: Phone, at = place()): Promise<void> => until(() => expect(phone.chats.get(at)).toMatchObject({ fresh: true, problem: '' }))
const field = ({ drafts }: Phone, at = place()) => drafts.get(at)
async function sends(phone: Phone, text: string, at = place()): Promise<void> {
  phone.drafts.type(at, text)
  await phone.chats.send(at)
}
/** 20 KB: some fifty of them are more than one read holds. */
const LONG = 'word '.repeat(4_000)
/** The phone has no network, and its connections broke off without a word. */
function goOffline(): void {
  wire.offline = true
  wire.cut()
}

beforeEach(async () => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-phone-chats-')))
  stops = []
  wire = await nodeWire()
  desk = await chatDesk(dir, stops)
})
afterEach(async () => {
  for (const stop of stops) stop()
  const leaked = desk.bench.leakedSecrets()
  await desk.bench.close()
  removeTestTree(dir)
  expect(leaked).toEqual([])
})

describe('a chat worfy runs', () => {
  it('opened in the middle of a turn has all of it, once, and goes on live', async () => {
    const one = desk.run(ONE)
    one.busy = true
    desk.show([live(ONE, { state: 'busy' })])
    desk.write(ONE, asks('Sort the list'), says('I read it first.'), calls('t1', 'Read', { file_path: 'list.ts' }))
    const phone = await linked()
    // The part of an answer that nobody heard on the phone.
    desk.tell(ONE, piece('The list is sorted '), piece('by the day.\n'))
    phone.chats.open(place())
    await settled(phone)
    // Told live and written a moment later, as Claude Code does it.
    // worfy holds the last line of a text back until there is one more: a value to hide may go on in it.
    desk.tell(ONE, gives('t1', 'ok'), piece('Then by '), piece('name.\n'), piece('That is all.\n'))
    await until(() => expect(shown(phone).at(-1)).toContain('Then by name.'))
    expect(shown(phone)).toEqual(['me: Sort the list', 'I read it first.', 'Read', 'The list is sorted by the day.\nThen by name.\n'])
    expect(phone.chats.get(place()).now?.text).toBe('Writing the answer')
    desk.both(ONE, says('The list is sorted by the day.\nThen by name.\nThat is all.'))
    desk.tell(ONE, DONE)
    await until(() => expect(phone.chats.get(place()).lines.at(-1)).toMatchObject({ kind: 'text', streaming: false }))
    expect(shown(phone)).toEqual(['me: Sort the list', 'I read it first.', 'Read', 'The list is sorted by the day.\nThen by name.\nThat is all.'])
  })

  it('leaves the phone free for at least half of the time while an answer grows, however long its page draws', async () => {
    desk.run(ONE).busy = true
    desk.show([live(ONE, { state: 'busy' })])
    desk.write(ONE, asks('Sort the list'))
    const phone = await linked()
    phone.chats.open(place())
    await settled(phone)
    const drawn: { from: number; to: number }[] = []
    // As React does it: after the call that told it, in the same task.
    stops.push(
      phone.chats.subscribe(() =>
        queueMicrotask(() => {
          const from = Date.now()
          while (Date.now() < from + 30);
          drawn.push({ from, to: Date.now() })
        }),
      ),
    )
    const speaks = setInterval(() => desk.tell(ONE, piece('One more line.\n')), 2)
    stops.push(() => clearInterval(speaks))
    await until(() => expect(drawn.length).toBeGreaterThan(8))
    clearInterval(speaks)
    // The first ones may be of what came before the answer.
    const free = drawn.slice(3).map(({ from }, at) => from - drawn[at + 2]!.to)
    expect(Math.min(...free)).toBeGreaterThanOrEqual(30)
    // Nothing that came while it was drawn is forgotten.
    desk.tell(ONE, piece('The last line.\n'), piece('Under it.\n'))
    await until(() => expect(shown(phone).at(-1)).toContain('The last line.'))
  })

  it.each<[string, Partial<Waits>]>([
    ['a short drop', {}],
    // The computer keeps the events of a lost connection for ten seconds. This phone does not ask for them.
    ['a long one', { short: 0 }],
  ])('misses nothing and has nothing twice after %s in the middle of a turn', async (_what, waits) => {
    const one = desk.run(ONE)
    one.busy = true
    desk.show([live(ONE, { state: 'busy' })])
    desk.write(ONE, asks('Sort the list'))
    const phone = await linked(waits)
    phone.chats.open(place())
    await settled(phone)
    desk.both(ONE, says('Heard before the drop.'))
    desk.tell(ONE, piece('Half of a sen'))
    await until(() => expect(shown(phone)).toHaveLength(2))
    const { epoch } = phone.computers.get().computers[0]!

    goOffline()
    await until(() => expect(phone.computers.get().computers[0]!.state).not.toBe('on'))
    // Meanwhile the agent goes on, with words it said before too.
    desk.both(ONE, says('Half of a sentence.'), calls('t1', 'Bash', { command: 'npm test' }), gives('t1', 'ok'), says('Heard before the drop.'))
    desk.tell(ONE, piece('And now '))
    await until(() => expect(phone.chats.get(place()).fresh).toBe(false))
    expect(shown(phone)).toHaveLength(2)

    wire.offline = false
    await until(() => expect(phone.computers.get().computers[0]!.state).toBe('on'))
    expect(phone.computers.get().computers[0]!.epoch > epoch).toBe(waits.short === 0)
    await settled(phone)
    desk.tell(ONE, piece('it goes on.\n'), piece('To the end.\n'))
    await until(() => expect(shown(phone).at(-1)).toContain('it goes on.'))
    expect(shown(phone)).toEqual(['me: Sort the list', 'Heard before the drop.', 'Half of a sentence.', 'Bash', 'Heard before the drop.', 'And now it goes on.\n'])
  })

  it('a text the agent is still writing when the connection is back stands there once', async () => {
    const one = desk.run(ONE)
    one.busy = true
    desk.show([live(ONE, { state: 'busy' })])
    desk.write(ONE, asks('Sort the list'))
    const phone = await linked()
    phone.chats.open(place())
    await settled(phone)
    desk.tell(ONE, piece('The first line.\n'), piece('The second line.\n'))
    await until(() => expect(shown(phone).at(-1)).toContain('The first line.'))
    goOffline()
    await until(() => expect(phone.chats.get(place()).fresh).toBe(false))
    desk.tell(ONE, piece('The third line.\n'))
    wire.offline = false
    await settled(phone)
    // The computer tells it from its beginning.
    desk.tell(ONE, piece('The fourth line.\n'), piece('The fifth line.\n'))
    await until(() => expect(shown(phone).at(-1)).toContain('The fourth line.'))
    expect(shown(phone)).toEqual(['me: Sort the list', 'The first line.\nThe second line.\nThe third line.\nThe fourth line.\n'])
  })

  it('a message the phone missed is read when the turn ends', async () => {
    const one = desk.run(ONE)
    one.busy = true
    desk.show([live(ONE, { state: 'busy' })])
    desk.write(ONE, asks('Sort the list'), says('I begin.', 'm-begin'))
    const phone = await linked()
    phone.chats.open(place())
    await settled(phone)
    // Written late: the live event of it went by before the phone followed.
    desk.write(ONE, asks('And the names'))
    desk.both(ONE, says('Both are sorted.', 'm-both'))
    desk.tell(ONE, DONE)
    await until(() => expect(shown(phone)).toEqual(['me: Sort the list', 'I begin.', 'me: And the names', 'Both are sorted.']))
  })

  it('that went on longer than one read holds is read on in pieces, and nothing of it is missing', async () => {
    desk.run(ONE)
    desk.show([live(ONE)])
    desk.write(ONE, asks('Sort the list'), says('The first answer.'))
    const phone = await linked({ short: 0 })
    phone.chats.open(place())
    await settled(phone)
    goOffline()
    await until(() => expect(phone.chats.get(place()).fresh).toBe(false))
    const many = Array.from({ length: Math.ceil((READ.on * 1.5) / LONG.length) }, (_, n) => `${n} ${LONG}`)
    desk.write(ONE, ...many.map((text) => says(text)), says('The last answer.'))
    wire.offline = false
    await settled(phone)
    await until(() => expect(shown(phone).at(-1)).toBe('The last answer.'))
    expect(shown(phone)).toEqual(['me: Sort the list', 'The first answer.', ...many, 'The last answer.'])
    expect(phone.chats.get(place()).above).toBe('nothing')
  })

  // 'whole': the reads that go on from where the phone was reach the end. 'anew': they do not, and the chat begins with its end.
  it.each([
    ['is read on when it ends', 4],
    ['begins anew when that is more than the phone reads on', 1],
  ])('a turn of many tools with long outputs %s: nothing stands twice, or before what it follows', async (_what, most) => {
    desk.run(ONE)
    desk.show([live(ONE)])
    desk.write(ONE, asks('Sort the list'), says('The first answer.'))
    const phone = await linked({}, 'all', { most })
    phone.chats.open(place())
    await settled(phone)
    const count = Math.ceil((READ.on * 1.5) / LONG.length)
    desk.both(ONE, asks('Go'))
    for (let n = 0; n < count; n += 1) desk.both(ONE, calls(`t${n}`, 'Bash', { command: `c${n}` }), gives(`t${n}`, LONG))
    desk.both(ONE, says('Ready.'))
    const page = (): string[] => phone.chats.get(place()).lines.map((line) => (line.kind === 'steps' ? line.steps.map(({ detail }) => detail).join(' ') : read(line)))
    const steps = Array.from({ length: count }, (_, n) => `c${n}`).join(' ')
    await until(() => expect(page()).toEqual(['me: Sort the list', 'The first answer.', 'me: Go', steps, 'Ready.']))
    // This one is in the file alone: it shows that the file was read.
    desk.write(ONE, says('Missed on the phone.'))
    desk.tell(ONE, DONE)
    await until(() => expect(page().at(-1)).toBe('Missed on the phone.'))
    if (most === 1) {
      await until(() => expect(phone.chats.get(place()).above).toBe('more'))
      const [some, ...rest] = page()
      expect(steps.endsWith(` ${some}`)).toBe(true)
      expect(rest).toEqual(['Ready.', 'Missed on the phone.'])
      while (phone.chats.get(place()).above === 'more') await phone.chats.earlier(place())
    }
    expect(page()).toEqual(['me: Sort the list', 'The first answer.', 'me: Go', steps, 'Ready.', 'Missed on the phone.'])
    // What comes from now on stands under it.
    desk.both(ONE, asks('And now?'), says('Nothing more.'))
    await until(() => expect(page().slice(-2)).toEqual(['me: And now?', 'Nothing more.']))
    expect(page()).toHaveLength(8)
  })

  it('whose file is another one begins anew, and nothing of the old one stays', async () => {
    desk.run(ONE)
    desk.show([live(ONE)])
    desk.write(ONE, asks('Sort the list'), says('The first answer.'))
    const phone = await linked()
    phone.chats.open(place())
    await settled(phone)
    desk.both(ONE, says('The second answer.'))
    await until(() => expect(shown(phone)).toHaveLength(3))
    desk.replace(ONE, asks('Sort the names'), says('They are sorted.'))
    desk.tell(ONE, DONE)
    await until(() => expect(shown(phone)).toEqual(['me: Sort the names', 'They are sorted.']))
    desk.both(ONE, says('Said since.'))
    await until(() => expect(shown(phone)).toEqual(['me: Sort the names', 'They are sorted.', 'Said since.']))
  })

  it('with more events in one turn than the phone keeps begins later, says so, and has no hole', async () => {
    desk.run(ONE)
    desk.show([live(ONE)])
    desk.write(ONE, asks('Sort the list'), says('The first answer.'))
    const phone = await linked()
    phone.chats.open(place())
    await settled(phone)
    const parts = Array.from({ length: 27 }, (_, n) => `Part ${n}`)
    for (const [n, part] of parts.entries()) {
      desk.both(ONE, says(part), ...Array.from({ length: 100 }, (_, step) => [calls(`t${n}-${step}`, 'Bash', { command: 'npm test' }), gives(`t${n}-${step}`, 'ok')]).flat())
      await until(() => expect(shown(phone).some((line) => line === part)).toBe(true))
    }
    desk.both(ONE, says('Still at it.'))
    const texts = (): string[] => phone.chats.get(place()).lines.flatMap((line) => (line.kind === 'steps' ? [] : [read(line)]))
    await until(() => expect(texts().at(-1)).toBe('Still at it.'))
    expect(phone.chats.get(place()).above).toBe('cut')
    const all = ['me: Sort the list', 'The first answer.', ...parts, 'Still at it.']
    expect(texts()).toEqual(all.slice(-texts().length))
    expect(texts().length).toBeGreaterThan(20)
    // So it stays when the turn is over and the file was read.
    desk.write(ONE, says('Missed on the phone.'))
    desk.tell(ONE, DONE)
    await until(() => expect(texts().at(-1)).toBe('Missed on the phone.'))
    expect(texts()).toEqual([...all, 'Missed on the phone.'].slice(-texts().length))
    expect(phone.chats.get(place()).above).toBe('cut')
  })

  // 2,700 calls and their answers are more events than the phone keeps, 1,000 are not. `first`: what the agent goes on with.
  it.each<[number, string, () => Parameters<ChatDesk['both']>[1][]]>([
    [1_000, 'words', () => [says('Live 1.')]],
    [2_700, 'words', () => [says('Live 1.')]],
    [2_700, 'a call', () => [calls('live', 'Bash', { command: 'npm test' }), gives('live', 'ok'), says('Live 1.')]],
  ])('after %i calls while the phone was away, one more drop and %s of the agent: nothing of it is missing in the middle', async (count, _first, goesOn) => {
    desk.run(ONE).busy = true
    desk.show([live(ONE, { state: 'busy' })])
    desk.write(ONE, asks('Sort the list'), says('The first answer.'))
    const phone = await linked({ short: 0 })
    phone.chats.open(place())
    await settled(phone)
    const away = async (act: () => void): Promise<void> => {
      goOffline()
      await until(() => expect(phone.chats.get(place()).fresh).toBe(false))
      act()
      wire.offline = false
      await settled(phone)
    }
    await away(() => desk.write(ONE, ...Array.from({ length: count }, (_, n) => [calls(`t${n}`, 'Bash', { command: 'npm test' }), gives(`t${n}`, 'ok')]).flat(), says('The night is over.')))
    await away(() => desk.write(ONE, asks('And the names?'), says('The names are done.')))
    const texts = (): string[] => phone.chats.get(place()).lines.flatMap((line) => (line.kind === 'steps' ? [] : [read(line)]))
    const begins = count < 2_000 ? ['me: Sort the list', 'The first answer.'] : []
    const all = [...begins, 'The night is over.', 'me: And the names?', 'The names are done.']
    await until(() => expect(texts()).toEqual(all))
    desk.both(ONE, ...goesOn())
    await until(() => expect(texts()).toEqual([...all, 'Live 1.']))
    desk.both(ONE, says('Live 2.'))
    await until(() => expect(texts()).toEqual([...all, 'Live 1.', 'Live 2.']))
    // The end of the turn reads the file on.
    desk.write(ONE, says('Missed on the phone.'))
    desk.tell(ONE, DONE)
    await until(() => expect(texts()).toEqual([...all, 'Live 1.', 'Live 2.', 'Missed on the phone.']))
    await away(() => desk.write(ONE, says('Written since.')))
    desk.both(ONE, says('Live 3.'))
    await until(() => expect(texts()).toEqual([...all, 'Live 1.', 'Live 2.', 'Missed on the phone.', 'Written since.', 'Live 3.']))
    expect(phone.chats.get(place()).above).toBe(count < 2_000 ? 'nothing' : 'cut')
    // Most of what the phone keeps is there.
    expect(phone.chats.get(place()).lines.flatMap((line) => (line.kind === 'steps' ? line.steps : [])).length).toBeGreaterThan(Math.min(count, 1_900) - 1)
  })

  it.each<[string, (phone: Phone, leave: () => void) => Promise<void>]>([
    ['while its page is open', async (phone) => {
      desk.show([live(ONE, { state: 'closed', sessionId: null })])
      await until(() => expect(phone.chats.get(place()).runs).toBe(false))
      desk.show([live(ONE)])
    }],
    ['while nobody looks at it', async (phone, leave) => {
      desk.show([live(ONE, { state: 'closed', sessionId: null })])
      await until(() => expect(phone.chats.get(place()).runs).toBe(false))
      leave()
      desk.show([live(ONE)])
      phone.chats.open(place())
    }],
    ['while the phone is away', async (phone) => {
      desk.show([live(ONE, { state: 'closed', sessionId: null })])
      await until(() => expect(phone.chats.get(place()).runs).toBe(false))
      goOffline()
      await until(() => expect(phone.computers.get().computers[0]!.state).not.toBe('on'))
      desk.show([live(ONE)])
      wire.offline = false
    }],
  ])('that was closed at the computer and runs again there under the same id is followed again, %s', async (_when, act) => {
    desk.run(ONE)
    desk.show([live(ONE)])
    desk.write(ONE, asks('Sort the list'), says('The first answer.'))
    const phone = await linked({ short: 0 })
    const leave = phone.chats.open(place())
    await settled(phone)
    await act(phone, leave)
    await until(() => expect(phone.chats.get(place())).toMatchObject({ runs: true, fresh: true }))
    desk.both(ONE, says('Said now.'))
    await until(() => expect(shown(phone)).toEqual(['me: Sort the list', 'The first answer.', 'Said now.']))
  })

  it('of Codex is read though the computer has to look for it first, and is not taken for read before', async () => {
    desk.threads.set(ONE, [{ type: 'notice', kind: 'user', text: 'Sort the list' }, says('Sorted by Codex.', 'cx1').event])
    desk.run(ONE)
    desk.show([live(ONE)])
    const phone = await linked()
    phone.chats.open(place())
    let early: string[] | null = null
    const stop = phone.chats.subscribe(() => {
      if (early === null && phone.chats.get(place()).fresh) early = shown(phone)
    })
    await until(() => expect(shown(phone)).toEqual(['me: Sort the list', 'Sorted by Codex.']))
    await settled(phone)
    stop()
    expect(early).toEqual(['me: Sort the list', 'Sorted by Codex.'])
    const more = says('Said live.', 'cx2').event
    desk.threads.get(ONE)!.push(more)
    desk.tell(ONE, more, DONE)
    await until(() => expect(shown(phone)).toEqual(['me: Sort the list', 'Sorted by Codex.', 'Said live.']))
  })

  it('whose file is not there yet has the first message of the person once it is', async () => {
    desk.run(ONE)
    desk.show([live(ONE, { state: 'busy' })])
    // Nothing is asked again by the clock here, and nothing waits for Codex any more.
    const phone = await linked({}, 'all', { retry: 600_000 })
    await vi.waitFor(async () => expect((await phone.folders.read(id, desk.repo)).loading).toBe(false), { timeout: ms(10_000) })
    // What the person said was told before the phone followed.
    let answered = 0
    desk.late.set('claudeHome.transcript', () => (answered += 1))
    phone.chats.open(place())
    // Before the folder was read and after it.
    await until(() => expect(answered).toBe(2))
    desk.tell(ONE, piece('I look.\n'), piece('Now.\n'))
    await until(() => expect(shown(phone)).toEqual(['I look.\n']))
    expect(phone.chats.get(place())).toMatchObject({ read: false, fresh: false, problem: '' })
    desk.write(ONE, asks('Sort the list'))
    desk.both(ONE, says('I look.\nNow.'))
    // Before the turn ends: the computer tells of the new file.
    await until(() => expect(shown(phone)).toEqual(['me: Sort the list', 'I look.\nNow.']))
    await until(() => expect(phone.chats.get(place())).toMatchObject({ read: true, fresh: true }))
  })

  it.each<[string, Partial<Waits>]>([
    ['short', {}],
    ['long', { short: 0 }],
  ])('has the end of a turn that failed while the phone was away or asked for the events: a %s drop', async (_what, waits) => {
    desk.run(ONE)
    desk.show([live(ONE)])
    desk.write(ONE, asks('Sort the list'), says('The first answer.'))
    const phone = await linked(waits)
    phone.chats.open(place())
    await settled(phone)
    const failed: AgentEvent = { ...DONE, subtype: 'error', isError: true, error: 'The limit is reached' } as AgentEvent
    goOffline()
    await until(() => expect(phone.chats.get(place()).fresh).toBe(false))
    if (waits.short === undefined) desk.tell(ONE, failed)
    // Told while the call is on its way: the computer sends the events of this Session already, and the phone waits for its answer.
    else desk.late.set('agent.follow', () => (desk.late.clear(), desk.tell(ONE, failed)))
    wire.offline = false
    await settled(phone)
    await until(() => expect(shown(phone)).toEqual(['me: Sort the list', 'The first answer.', 'The limit is reached']))
  })

  it('has what was written between the first read and the second', async () => {
    desk.run(ONE)
    desk.show([live(ONE)])
    desk.write(ONE, asks('Sort the list'))
    const phone = await linked()
    desk.late.set('claudeHome.transcript', () => (desk.late.clear(), desk.write(ONE, says('Written a moment later.'))))
    phone.chats.open(place())
    await settled(phone)
    expect(shown(phone)).toEqual(['me: Sort the list', 'Written a moment later.'])
  })

  it('does not wait for a request that was answered while the phone asked what waits', async () => {
    const one = desk.run(ONE)
    one.requests = [{ type: 'permission_request', requestId: 'r1', subject: 'Bash', toolName: 'Bash', toolUseId: 't1', input: { command: 'npm install' }, title: null, description: null, blockedPath: null, suggestions: [], options: [{ id: 'allow', label: 'Allow', kind: 'allow' }] }]
    desk.show([live(ONE, { state: 'needs_permission' })])
    desk.write(ONE, asks('Install it'), calls('t1', 'Bash', { command: 'npm install' }))
    const phone = await linked()
    desk.late.set('agent.requests', () => (desk.late.clear(), desk.tell(ONE, { type: 'permission_resolved', requestId: 'r1', decision: 'allow' })))
    phone.chats.open(place())
    await settled(phone)
    expect(desk.calls('agent.requests')).toBe(1)
    expect(phone.chats.requests(place())).toEqual([])
  })

  it('that went on longer than the phone reads on begins anew with its end, and never has a hole', async () => {
    desk.run(ONE)
    desk.show([live(ONE)])
    desk.write(ONE, asks('Sort the list'), says('The first answer.'))
    const phone = await linked({ short: 0 }, 'all', { most: 1 })
    phone.chats.open(place())
    await settled(phone)
    goOffline()
    await until(() => expect(phone.chats.get(place()).fresh).toBe(false))
    const many = Array.from({ length: Math.ceil((READ.on * 1.5) / LONG.length) }, (_, n) => says(`${n} ${LONG}`))
    desk.write(ONE, ...many, says('The last answer.'))
    wire.offline = false
    await settled(phone)
    await until(() => expect(shown(phone).at(-1)).toBe('The last answer.'))
    const numbers = shown(phone).slice(0, -1).map((text) => Number(text.split(' ')[0]))
    expect(numbers).toEqual(Array.from({ length: numbers.length }, (_, n) => many.length - numbers.length + n))
    expect(numbers.length).toBeGreaterThan(5)
    expect(phone.chats.get(place()).above).toBe('more')

    // «Load earlier», down to the first word, in order.
    while (phone.chats.get(place()).above === 'more') await phone.chats.earlier(place())
    expect(shown(phone)[0]).toBe('me: Sort the list')
    expect(shown(phone)[1]).toBe('The first answer.')
    expect(shown(phone)).toHaveLength(many.length + 3)
    expect(new Set(phone.chats.get(place()).lines.map(({ key }) => key)).size).toBe(many.length + 3)
  })

  it('goes on under another id, and begins anew after /clear', async () => {
    const one = desk.run('starting-1', null)
    desk.show([{ nodeId: 'node-new', sessionId: 'starting-1' }])
    const phone = await linked()
    const at = place(null, 'node-new')
    phone.chats.open(at)
    await settled(phone, at)
    expect(phone.chats.get(at)).toMatchObject({ lines: [], runs: true })
    desk.rename(one, ONE)
    desk.both(ONE, asks('Sort the list'), says('Sorted.'))
    await until(() => expect(shown(phone, at)).toEqual(['me: Sort the list', 'Sorted.']))
    expect(phone.chats.get(at).session).toBe(ONE)
    desk.rename(one, TWO, true)
    desk.both(TWO, asks('Something else'), says('Yes.'))
    await until(() => expect(shown(phone, at).at(-1)).toBe('Yes.'))
    desk.tell(TWO, DONE)
    await until(() => expect(shown(phone, at)).toEqual(['me: Something else', 'Yes.']))
    // The list of the Project comes later, once with the old id still.
    desk.show([{ nodeId: 'node-new', sessionId: ONE, sdkSessionId: ONE }])
    desk.both(TWO, says('Meanwhile.'))
    await until(() => expect(shown(phone, at)).toEqual(['me: Something else', 'Yes.', 'Meanwhile.']))
    expect(phone.chats.get(at).session).toBe(TWO)
    desk.show([{ nodeId: 'node-new', sessionId: TWO, sdkSessionId: TWO }])
    desk.both(TWO, says('And more.'))
    await until(() => expect(shown(phone, at)).toEqual(['me: Something else', 'Yes.', 'Meanwhile.', 'And more.']))
    // The first conversation is taken up again in the same place: now it is no old list that says so.
    desk.show([{ nodeId: 'node-new', sessionId: null, sdkSessionId: TWO, state: 'closed' }])
    await until(() => expect(phone.chats.get(at).runs).toBe(false))
    desk.run(ONE)
    desk.show([{ nodeId: 'node-new', sessionId: ONE, sdkSessionId: ONE }])
    await until(() => expect(phone.chats.get(at)).toMatchObject({ runs: true, fresh: true, session: ONE }))
    expect(shown(phone, at)).toEqual(['me: Sort the list', 'Sorted.'])
  })

  it('shows what waits for the person, and what is queued; both go when they are over', async () => {
    const one = desk.run(ONE)
    const request: OpenRequestEvent = { type: 'permission_request', requestId: 'r1', subject: 'Bash', toolName: 'Bash', toolUseId: 't1', input: { command: 'npm install' }, title: null, description: null, blockedPath: null, suggestions: [], options: [{ id: 'allow', label: 'Allow', kind: 'allow' }] }
    one.requests = [request]
    one.busy = true
    one.queue = { items: [{ id: 'q1', text: 'Then the names' }, { id: 'q2', text: 'of worfy itself', own: true }], paused: false }
    desk.show([live(ONE, { state: 'needs_permission' })])
    desk.write(ONE, asks('Install it'), calls('t1', 'Bash', { command: 'npm install' }))
    const phone = await linked()
    phone.chats.open(place())
    await settled(phone)
    expect(phone.chats.requests(place()).map(({ requestId }) => requestId)).toEqual(['r1'])
    // The step that waits is the request itself.
    expect(shown(phone)).toEqual(['me: Install it', 'me (queued): Then the names'])
    desk.tell(ONE, { type: 'permission_resolved', requestId: 'r1', decision: 'allow' }, { type: 'queue', items: [], paused: false }, asks('Then the names').event)
    await until(() => expect(shown(phone)).toEqual(['me: Install it', 'Bash\u2026', 'me: Then the names']))
    expect(phone.chats.requests(place())).toEqual([])
  })

  it('two chats at once each have their own, and a page that is left stops its events', async () => {
    desk.run(ONE)
    desk.run(TWO)
    desk.show([live(ONE), live(TWO)])
    desk.write(ONE, says('In one.'))
    desk.write(TWO, says('In two.'))
    const phone = await linked()
    phone.chats.open(place(ONE))
    const leave = phone.chats.open(place(TWO))
    await settled(phone, place(ONE))
    await settled(phone, place(TWO))
    await until(() => expect([shown(phone, place(ONE)), shown(phone, place(TWO))]).toEqual([['In one.'], ['In two.']]))
    leave()
    leave()
    desk.both(TWO, says('Nobody looks.'))
    desk.both(ONE, says('Again in one.'))
    await until(() => expect(shown(phone, place(ONE))).toEqual(['In one.', 'Again in one.']))
    // Back on it: what it had is there at once, and then what was missed.
    phone.chats.open(place(TWO))
    expect(shown(phone, place(TWO))).toEqual(['In two.'])
    await until(() => expect(shown(phone, place(TWO))).toEqual(['In two.', 'Nobody looks.']))
  })

  it('is read again when the access changes: the computer forgot what the phone follows', async () => {
    desk.run(ONE)
    desk.show([live(ONE)])
    desk.write(ONE, says('Read only.'))
    const phone = await linked({}, 'read')
    phone.chats.open(place())
    await settled(phone)
    await until(() => expect(shown(phone)).toEqual(['Read only.']))
    allow('all')
    desk.both(ONE, says('Said in between.'))
    await until(() => expect(phone.computers.get().computers[0]!.access).toBe('all'))
    await until(() => expect(shown(phone)).toEqual(['Read only.', 'Said in between.']))
    desk.both(ONE, says('With full access.'))
    await until(() => expect(shown(phone)).toEqual(['Read only.', 'Said in between.', 'With full access.']))
    // Off, and nothing of it stays in the phone.
    allow('off')
    await until(() => expect(shown(phone)).toEqual([]))
  })
})

describe('a chat worfy does not run', () => {
  it('is read from its file, and read on when that grows, also while the list of earlier chats is read', async () => {
    desk.write(ONE, asks('Sort the list'), says('Sorted.'))
    const phone = await linked()
    const at = place(ONE, null)
    phone.chats.open(at)
    await settled(phone, at)
    expect(phone.chats.get(at)).toMatchObject({ runs: false })
    expect(shown(phone, at)).toEqual(['me: Sort the list', 'Sorted.'])
    const earlier = createEarlier(phone.folders)
    earlier.read(id, desk.repo)
    await until(() => expect(earlier.get(id, desk.repo).sessions).toHaveLength(1))
    desk.write(ONE, says('Written by another program.'))
    await until(() => expect(shown(phone, at)).toEqual(['me: Sort the list', 'Sorted.', 'Written by another program.']))
    expect(desk.calls('claudeHome.close')).toBe(0)
  })

  it('is started again by Continue, and what was written to it goes there', async () => {
    desk.write(ONE, asks('Sort the list'), says('Sorted.'))
    const phone = await linked()
    const at = place(ONE, null)
    phone.chats.open(at)
    await settled(phone, at)
    phone.drafts.type(at, 'And the names')
    await phone.chats.send(at)
    expect(desk.sent).toEqual([])
    desk.resumeRefusal = 'The folder of this Session is gone'
    await expect(phone.chats.resume(at)).rejects.toThrow('The folder of this Session is gone')
    desk.resumeRefusal = ''
    const to = await phone.chats.resume(at)
    expect(to).toEqual({ ...at, node: `node-${ONE}` })
    await until(() => expect(phone.chats.get(to)).toMatchObject({ runs: true, fresh: true }))
    expect(field(phone, to).text).toBe('And the names')
    await phone.chats.send(to)
    expect(desk.sent).toEqual(['And the names'])
    // The list of the Project says a moment later that it runs, and then that it was closed there.
    desk.show([{ nodeId: `node-${ONE}`, sessionId: ONE, sdkSessionId: ONE }])
    await until(() => expect(shown(phone, to)).toEqual(['me: Sort the list', 'Sorted.']))
    desk.show([])
    await until(() => expect(phone.chats.get(to)).toMatchObject({ runs: false, fresh: true }))
    expect(shown(phone, to)).toEqual(['me: Sort the list', 'Sorted.'])
  })

  it.each<[string, (phone: Phone) => Promise<void>]>([
    ['and the phone hears it', async () => desk.end(ONE)],
    ['while the phone is away', async (phone) => {
      goOffline()
      await until(() => expect(phone.computers.get().computers[0]!.state).not.toBe('on'))
      desk.end(ONE)
      wire.offline = false
    }],
  ])('started by Continue is closed again when its Session ends before any list named it, %s', async (_when, ends) => {
    desk.write(ONE, asks('Sort the list'), says('Sorted.'))
    const phone = await linked({ short: 0 })
    const at = place(ONE, null)
    phone.chats.open(at)
    await settled(phone, at)
    const to = await phone.chats.resume(at)
    await until(() => expect(phone.chats.get(to)).toMatchObject({ runs: true, fresh: true }))
    await ends(phone)
    await until(() => expect(phone.chats.get(to)).toMatchObject({ runs: false, fresh: true, problem: '' }))
    expect(shown(phone, to)).toEqual(['me: Sort the list', 'Sorted.'])
  })

  it('gives the folder back to the computer when its page is left', async () => {
    desk.write(ONE, asks('Sort the list'), says('Sorted.'))
    const phone = await linked()
    const at = place(ONE, null)
    const leave = phone.chats.open(at)
    await settled(phone, at)
    expect(desk.calls('claudeHome.close')).toBe(0)
    leave()
    await until(() => expect(desk.calls('claudeHome.close')).toBe(1))
  })

  it('is the Orchestrator again when it was the Orchestrator, and no Session of its own', async () => {
    desk.write(ONE, asks('Start the Wave'), says('It runs.'))
    desk.show([live(ONE, { kind: 'orchestrator', state: 'closed', sessionId: null })])
    const phone = await linked()
    phone.chats.open(place())
    await settled(phone)
    expect(phone.chats.get(place()).runs).toBe(false)
    expect(await phone.chats.resume(place())).toEqual(place())
    await until(() => expect(phone.chats.get(place())).toMatchObject({ runs: true, fresh: true }))
    expect([desk.counts.get('orchestrator.open'), desk.counts.get('sessions.resume')]).toEqual([1, undefined])
    // A list made before it started still calls it closed.
    desk.show([live(ONE, { kind: 'orchestrator', state: 'closed', sessionId: null }), live(TWO)])
    phone.chats.open(place(TWO))
    await until(() => expect(phone.chats.get(place(TWO)).runs).toBe(true))
    expect(phone.chats.get(place()).runs).toBe(true)
    await sends(phone, 'Go on')
    expect(desk.sent).toEqual(['Go on'])
  })

  it('that is not there says so', async () => {
    const phone = await linked()
    phone.chats.open(place(TWO, null))
    await until(() => expect(phone.chats.get(place(TWO, null)).problem).toBe('This chat is not on the computer any more'))
  })
})

describe('a message', () => {
  async function chat(waits: Partial<Waits> = {}): Promise<Phone> {
    desk.run(ONE)
    desk.show([live(ONE)])
    desk.write(ONE, asks('Yes'), says('What next?'))
    const phone = await linked(waits)
    phone.chats.open(place())
    await settled(phone)
    return phone
  }

  it('goes once, stands in the chat while it is on its way, and leaves the field empty', async () => {
    const phone = await chat()
    let let_go = (): void => undefined
    desk.held.set('agent.send', new Promise((resolve) => (let_go = resolve)))
    const going = sends(phone, '  Sort the list \n')
    await until(() => expect(shown(phone).at(-1)).toBe('me (sending): Sort the list'))
    expect(field(phone)).toMatchObject({ text: '', sent: { state: 'sending' } })
    // A second press, and a second message: nothing goes while one is on its way.
    await sends(phone, 'The next one')
    desk.onSend = (text) => desk.both(ONE, asks(text))
    let_go()
    await going
    await until(() => expect(shown(phone).at(-1)).toBe('me: Sort the list'))
    expect(desk.sent).toEqual(['Sort the list'])
    expect(field(phone)).toMatchObject({ text: 'The next one', sent: null, problem: '' })
  })

  it('being typed does not draw the chat anew with each letter', async () => {
    const phone = await chat()
    const saved = (text: string): Promise<void> => until(() => expect(wire.files.get('drafts.json') ?? '').toContain(`"${text}"`))
    phone.drafts.type(place(), 'S')
    await saved('S')
    const before = phone.chats.get(place())
    for (const text of ['So', 'Sor', 'Sort']) {
      phone.drafts.type(place(), text)
      await saved(text)
    }
    expect(phone.chats.get(place())).toBe(before)
  })

  it('that worfy refuses is in the field again, over what was written meanwhile, with the reason', async () => {
    const phone = await chat()
    desk.onSend = () => {
      phone.drafts.type(place(), 'Written meanwhile')
      throw new Error('The queue is full')
    }
    await sends(phone, 'Sort the list')
    expect(field(phone)).toMatchObject({ text: 'Sort the list\nWritten meanwhile', sent: null, problem: 'The queue is full' })
    await until(() => expect(shown(phone)).toEqual(['me: Yes', 'What next?']))
  })

  it('without a connection stays in the field', async () => {
    const phone = await chat()
    goOffline()
    await until(() => expect(phone.computers.get().computers[0]!.state).toBe('away'))
    await sends(phone, 'Sort the list')
    expect(field(phone)).toMatchObject({ text: 'Sort the list', sent: null, problem: NOT_SENT })
    wire.offline = false
    await settled(phone)
    expect(desk.sent).toEqual([])
  })

  it('whose answer was lost is not sent again; the chat shows that it arrived', async () => {
    const phone = await chat({ short: 0 })
    let let_go = (): void => undefined
    desk.held.set('agent.send', new Promise((resolve) => (let_go = resolve)))
    desk.onSend = (text) => desk.write(ONE, asks(text))
    // The same words stand in the chat already: they are no proof.
    const going = sends(phone, 'Yes')
    await until(() => expect(desk.calls('agent.send')).toBe(1))
    goOffline()
    await going
    expect(field(phone)).toMatchObject({ text: '', sent: { text: 'Yes', state: 'unknown' } })
    await until(() => expect(shown(phone).at(-1)).toBe('me (unknown): Yes'))
    wire.offline = false
    await settled(phone)
    expect(field(phone).sent).toMatchObject({ state: 'unknown' })
    let_go()
    await until(() => expect(desk.sent).toEqual(['Yes']))
    desk.both(ONE, says('Done.'))
    desk.tell(ONE, DONE)
    await until(() => expect(shown(phone)).toEqual(['me: Yes', 'What next?', 'me: Yes', 'Done.']))
    expect(field(phone)).toMatchObject({ text: '', sent: null })
    expect(desk.calls('agent.send')).toBe(1)
  })

  it('whose answer was lost and that never arrived waits for the person, also after the app was ended', async () => {
    const phone = await chat({ short: 0 })
    desk.held.set('agent.send', new Promise(() => undefined))
    void sends(phone, 'Sort the list')
    await until(() => expect(desk.calls('agent.send')).toBe(1))
    // iOS ends the app before the answer.
    phone.end()
    wire = await nodeWire(wire)
    const later = app(wire, { short: 0 })
    await until(() => expect(field(later)).toMatchObject({ text: '', sent: { text: 'Sort the list', state: 'unknown' } }))
    later.chats.open(place())
    await settled(later)
    await until(() => expect(shown(later)).toEqual(['me: Yes', 'What next?', 'me (unknown): Sort the list']))
    expect(desk.calls('agent.send')).toBe(1)
    later.drafts.settle(place(), 'back')
    expect(field(later)).toMatchObject({ text: 'Sort the list', sent: null })
    await until(() => expect(shown(later)).toEqual(['me: Yes', 'What next?']))
  })

  it('is written down before it goes: iOS may end the app any moment', async () => {
    const phone = await chat()
    let kept = ''
    desk.onSend = () => (kept = wire.files.get('drafts.json') ?? '')
    await sends(phone, 'Sort the list')
    expect(JSON.parse(kept)).toMatchObject([{ text: '', sent: { text: 'Sort the list' } }])
  })

  it('with the words of another one that waits already is not taken for that one', async () => {
    const one = desk.run(ONE)
    one.busy = true
    one.queue = { items: [{ id: 'q1', text: 'Yes' }], paused: false }
    desk.show([live(ONE, { state: 'busy' })])
    desk.write(ONE, asks('Sort the list'), says('Shall I go on?'))
    const phone = await linked({ short: 0 })
    phone.chats.open(place())
    await settled(phone)
    desk.held.set('agent.send', new Promise(() => undefined))
    void sends(phone, 'Yes')
    await until(() => expect(desk.calls('agent.send')).toBe(1))
    goOffline()
    await until(() => expect(field(phone).sent).toMatchObject({ state: 'unknown' }))
    wire.offline = false
    await settled(phone)
    await until(() => expect(shown(phone)).toEqual(['me: Sort the list', 'Shall I go on?', 'me (queued): Yes', 'me (unknown): Yes']))
    // The second one is there: now it is.
    one.queue = { items: [{ id: 'q1', text: 'Yes' }, { id: 'q2', text: 'Yes' }], paused: false }
    desk.tell(ONE, { type: 'queue', ...one.queue })
    await until(() => expect(shown(phone)).toEqual(['me: Sort the list', 'Shall I go on?', 'me (queued): Yes', 'me (queued): Yes']))
    expect(field(phone).sent).toBeNull()
  })

  it('in the queue has arrived too', async () => {
    const phone = await chat({ short: 0 })
    desk.held.set('agent.send', new Promise(() => undefined))
    void sends(phone, 'Then the names')
    await until(() => expect(desk.calls('agent.send')).toBe(1))
    desk.tell(ONE, { type: 'queue', items: [{ id: 'q1', text: 'Then the names' }], paused: false })
    await until(() => expect(shown(phone)).toEqual(['me: Yes', 'What next?', 'me (queued): Then the names']))
    expect(field(phone).sent).toBeNull()
  })

  it('that is a command to Autopilot is answered in words; one that worfy refuses is in the field again', async () => {
    const phone = await chat()
    await sends(phone, '/worfy:epic-wave wave 1 of epic returns')
    expect(field(phone)).toMatchObject({ text: '/worfy:epic-wave wave 1 of epic returns', sent: null, problem: 'Autopilot starts only in a Session of a Project' })
    desk.answers.set('agent.send', { autopilot: { kind: 'started', epic: 'returns', message: 'Autopilot started on Epic returns' } })
    await phone.chats.send(place())
    expect(field(phone)).toMatchObject({ text: '', sent: null, problem: '', told: 'Autopilot started on Epic returns' })
    expect(desk.sent).toEqual([])
  })

  it('answered by a newer worfy in a form this app does not know was taken all the same', async () => {
    const drafts = createDrafts({ computers: { get: () => ({ loaded: false }) as never, subscribe: () => () => undefined }, wire, transport: { call: () => Promise.reject(new ContractError('of another form')) } })
    drafts.type(place(), 'Sort the list')
    await drafts.send(place(), ONE, null)
    expect(drafts.get(place())).toEqual({ text: '', sent: null, problem: '', told: '', polls: {} })
  })
})

describe('a round of questions', () => {
  const TITLES = ['Storage', 'Retries', 'Refund target', 'Old orders', 'Logo']
  const question = (title: string, n: number, more = 'do we need it?'): string => `\u2753 **Q${n}** - **${title}**: ${more}\n\n\u27a1\ufe0f Yes, and soon.`
  const roundOf = (titles: readonly string[]): string => titles.map((title, at) => question(title, at + 1, title === 'Refund target' ? '(a) to the card, (b) to the balance, or (c) the buyer chooses?' : undefined)).join('\n\n---\n\n')
  const ROUND = roundOf(TITLES)
  const WORDS = `5 questions: ${TITLES.join(', ')}`
  const FILLED = { picks: { 1: 'yes', 3: 2, 5: 'no' }, words: { 2: 'not now,\nafter the release' } } as const
  const ANSWER = 'Answers to your questions (4 of 5):\n\nQ1. Storage: yes, as you advise\nQ2. Retries: \u00abnot now,\n   after the release\u00bb\nQ3. Refund target: (c) the buyer chooses\nQ4. Old orders: no answer\nQ5. Logo: no, not as you advise'
  const pollIn = (phone: Phone, at = place()) => phone.chats.get(at).lines.findLast((line) => line.kind === 'poll')!
  const entryOf = (phone: Phone, anchor: string, at = place()) => phone.drafts.get(at).polls[anchor]
  const waits = (words: string = WORDS): void => desk.show([live(ONE)], { [ONE]: words })

  async function chat(how: Partial<Waits> = {}): Promise<{ phone: Phone; anchor: string; leave: () => void }> {
    desk.run(ONE)
    waits()
    desk.write(ONE, asks('Ask me'), says(ROUND, 'round'))
    const phone = await linked(how)
    const leave = phone.chats.open(place())
    await settled(phone)
    await until(() => expect(phone.chats.get(place())).toMatchObject({ asked: WORDS, round: 'here' }))
    const { anchor } = pollIn(phone)
    phone.drafts.fill(place(), anchor, FILLED)
    return { phone, anchor, leave }
  }

  it('is answered though its page is left while the phone looks once more, and the chat is let go then', async () => {
    const { phone, anchor, leave } = await chat()
    const follows = desk.calls('agent.follow')
    const going = phone.chats.answer(place(), anchor)
    leave()
    await going
    expect(desk.sent).toEqual([ANSWER])
    expect(entryOf(phone, anchor)).toMatchObject({ checking: false, problem: '' })
    // Nobody looks at it any more: the computer is told so, once.
    await until(() => expect(desk.calls('agent.follow')).toBe(follows + 1))
  })

  it('in a chat that was left is not fresh until the chat is read again: its page opens with what was there before', async () => {
    const { phone, leave } = await chat()
    expect(phone.chats.get(place())).toMatchObject({ read: true, fresh: true })
    leave()
    expect(phone.chats.get(place())).toMatchObject({ read: true, fresh: false })
    phone.chats.open(place())
    await until(() => expect(phone.chats.get(place()).fresh).toBe(true))
  })

  it('is answered though another chat is opened over it meanwhile, which begins its reads anew', async () => {
    const { phone, anchor } = await chat()
    desk.run(TWO)
    desk.write(TWO, says('In two.'))
    desk.show([live(ONE), live(TWO)], { [ONE]: WORDS })
    const going = phone.chats.answer(place(), anchor)
    phone.chats.open(place(TWO))
    await going
    expect(desk.sent).toEqual([ANSWER])
  })

  it('answered at the computer while its page was left gets nothing, and the chat is let go too', async () => {
    const { phone, anchor, leave } = await chat()
    const follows = desk.calls('agent.follow')
    desk.write(ONE, asks(ANSWER.replace('yes, as you advise', 'no, not as you advise')))
    const going = phone.chats.answer(place(), anchor)
    leave()
    await going
    expect(desk.sent).toEqual([])
    expect(entryOf(phone, anchor)).toMatchObject({ ...FILLED, checking: false, problem: '' })
    await until(() => expect(desk.calls('agent.follow')).toBe(follows + 1))
  })

  it('gets nothing after a look that took too long, and nothing in a chat that `/clear` began anew meanwhile', async () => {
    const { phone, anchor } = await chat()
    const now = Date.now
    desk.late.set('agent.controls', () => void vi.spyOn(Date, 'now').mockImplementation(() => now() + 60_000))
    await phone.chats.answer(place(), anchor).finally(() => vi.restoreAllMocks())
    expect(desk.sent).toEqual([])
    expect(entryOf(phone, anchor)).toMatchObject({ ...FILLED, checking: false, problem: expect.stringContaining('Not sent in time') })
    desk.late.set('agent.controls', () => (desk.late.clear(), desk.rename(desk.run(ONE), TWO, true)))
    await phone.chats.answer(place(), anchor)
    expect(desk.sent).toEqual([])
    expect(entryOf(phone, anchor)).toMatchObject({ ...FILLED, checking: false, problem: expect.stringContaining('begun anew') })
  })

  it('with the connection lost while the phone looks goes nowhere, and says so', async () => {
    const { phone, anchor, leave } = await chat({ short: 0 })
    desk.held.set('agent.controls', new Promise(() => undefined))
    const going = phone.chats.answer(place(), anchor)
    leave()
    await until(() => expect(desk.calls('agent.controls')).toBeGreaterThan(1))
    goOffline()
    await going
    expect(desk.sent).toEqual([])
    expect(entryOf(phone, anchor)).toMatchObject({ ...FILLED, checking: false, problem: NOT_SENT })
  })

  it('is answered by one message, and the poll of the window reads the same answers in it', async () => {
    const { phone, anchor } = await chat()
    desk.onSend = (text) => desk.both(ONE, asks(text))
    await phone.chats.answer(place(), anchor)
    // A second press.
    await phone.chats.answer(place(), anchor)
    expect(desk.sent).toEqual([ANSWER])
    const inWindow = [...pollReader()([says(ROUND, 'round').event, { type: 'notice', kind: 'user', text: desk.sent[0]! }]).values()][0]!
    expect(inWindow.state).toMatchObject({ kind: 'answered', answers: answersOf(inWindow.round, FILLED) })
    await until(() => expect(pollIn(phone).stands).toMatchObject({ is: 'answered', elsewhere: false, answers: answersOf(inWindow.round, FILLED) }))
    expect(field(phone)).toMatchObject({ sent: null })
    expect(field(phone).polls).toEqual({})
  })

  it('keeps what is filled in after its page was left and after the app was ended', async () => {
    const { phone, anchor } = await chat()
    await until(() => expect(wire.files.get('drafts.json') ?? '').toContain('after the release'))
    phone.end()
    wire = await nodeWire(wire)
    const later = app(wire)
    await until(() => expect(entryOf(later, anchor)).toMatchObject(FILLED))
    later.drafts.fill(place(), anchor, { picks: {}, words: { 2: ' ' } })
    await until(() => expect(wire.files.has('drafts.json')).toBe(false))
  })

  it('answered at the computer while the phone asked gets nothing from here, and what was filled in stays in sight', async () => {
    const { phone, anchor } = await chat()
    // The phone is told nothing: it finds out by reading again.
    desk.write(ONE, asks(ANSWER.replace('yes, as you advise', 'no, not as you advise')))
    await phone.chats.answer(place(), anchor)
    expect(desk.sent).toEqual([])
    const line = pollIn(phone)
    expect(line.stands).toMatchObject({ is: 'answered', elsewhere: true })
    const card = pollCard(line.stands, line.round, entryOf(phone, anchor)!, null, false)
    expect(card).toMatchObject({ shows: 'answers', title: 'Already answered', unsent: [{ title: 'Storage', given: { kind: 'yes' } }] })
  })

  it.each<[string, () => unknown, string]>([
    ['whose answer waits in the queue of the computer', () => (desk.run(ONE).queue = { items: [{ id: 'q', text: ANSWER.replace('yes, as', 'no, not as') }], paused: false }), 'Already answered'],
    ['that a newer one replaced', () => desk.write(ONE, says(roundOf(['Another']), 'next')), 'Already answered'],
    ['that got other words in the chat', () => desk.write(ONE, asks('Do as you like')), 'Already answered'],
  ])('%s gets nothing', async (_what, act, title) => {
    const { phone, anchor } = await chat()
    act()
    await phone.chats.answer(place(), anchor)
    expect(desk.sent).toEqual([])
    const line = phone.chats.get(place()).lines.find((one) => one.kind === 'poll' && one.anchor === anchor)!
    expect(line.kind === 'poll' && pollCard(line.stands, line.round, entryOf(phone, anchor)!, null, false)).toMatchObject({ shows: 'answers', title })
    expect(entryOf(phone, anchor)).toMatchObject({ ...FILLED, checking: false })
  })

  it('gets nothing while the computer does not name it as waiting, and says why', async () => {
    const { phone, anchor } = await chat()
    desk.show([live(ONE)])
    await until(() => expect(phone.chats.get(place()).asked).toBeNull())
    await phone.chats.answer(place(), anchor)
    expect(desk.sent).toEqual([])
    expect(entryOf(phone, anchor)).toMatchObject({ ...FILLED, checking: false, problem: expect.stringContaining('does not show these questions as waiting') })
    waits(`1 question: Another`)
    await until(() => expect(phone.chats.get(place()).asked).not.toBeNull())
    await phone.chats.answer(place(), anchor)
    expect(desk.sent).toEqual([])
  })

  it('whose answer worfy refused, or that had no connection, keeps what was filled in and says why', async () => {
    const { phone, anchor } = await chat()
    desk.onSend = () => {
      throw new Error('The Session is over its limit')
    }
    await phone.chats.answer(place(), anchor)
    expect(field(phone)).toMatchObject({ text: '', sent: null, polls: { [anchor]: { ...FILLED, message: null, problem: expect.stringContaining('The Session is over its limit') } } })
    goOffline()
    await until(() => expect(phone.computers.get().computers[0]!.state).not.toBe('on'))
    await phone.chats.answer(place(), anchor)
    expect(entryOf(phone, anchor)).toMatchObject({ ...FILLED, checking: false, problem: NOT_SENT })
  })

  it('whose answer was lost is not sent again: the chat shows it, or the person decides', async () => {
    const { phone, anchor } = await chat({ short: 0 })
    let let_go = (): void => undefined
    desk.held.set('agent.send', new Promise((resolve) => (let_go = resolve)))
    desk.onSend = (text) => desk.write(ONE, asks(text))
    const going = phone.chats.answer(place(), anchor)
    await until(() => expect(desk.calls('agent.send')).toBe(1))
    goOffline()
    await going
    expect(field(phone)).toMatchObject({ sent: { poll: anchor, state: 'unknown' }, polls: { [anchor]: FILLED } })
    await until(() => expect(wire.files.get('drafts.json')).toContain(anchor))
    wire.offline = false
    await settled(phone)
    // Nothing goes while nobody knows, and the round stands open with its answer not known.
    await phone.chats.answer(place(), anchor)
    expect(pollIn(phone).stands).toEqual({ is: 'open' })
    phone.drafts.settle(place(), 'back')
    expect(field(phone)).toMatchObject({ text: '', sent: null, polls: { [anchor]: { ...FILLED, message: null } } })
    let_go()
    await until(() => expect(desk.sent).toEqual([ANSWER]))
    desk.both(ONE, says('Thanks.'))
    desk.tell(ONE, DONE)
    await until(() => expect(pollIn(phone).stands).toMatchObject({ is: 'answered' }))
    expect(field(phone)).toMatchObject({ sent: null })
    expect(field(phone).polls).toEqual({})
    expect(desk.calls('agent.send')).toBe(1)
  })

  it('whose answer waits in the queue is answered from here, also when a value in it was hidden', async () => {
    const { phone, anchor } = await chat()
    const key = ['sk', 'ant', 'api03', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0'].join('-')
    phone.drafts.fill(place(), anchor, { words: { 2: `with ${key}` } })
    const one = desk.run(ONE)
    desk.onSend = (text) => (one.queue = { items: [{ id: 'q', text }], paused: false })
    await phone.chats.answer(place(), anchor)
    desk.tell(ONE, { type: 'queue', ...one.queue })
    await until(() => expect(pollIn(phone).stands).toMatchObject({ is: 'queued', text: entryOf(phone, anchor)!.message }))
    expect(entryOf(phone, anchor)!.message).not.toContain(key)
    desk.both(ONE, asks(one.queue.items[0]!.text))
    desk.tell(ONE, { type: 'queue', items: [], paused: false })
    await until(() => expect(pollIn(phone).stands).toMatchObject({ is: 'answered', elsewhere: false }))
    expect(field(phone).polls).toEqual({})
  })

  it('whose answer had a hidden value and a lost reply is answered from here once the chat shows it', async () => {
    const { phone, anchor } = await chat({ short: 0 })
    const key = ['sk', 'ant', 'api03', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0'].join('-')
    phone.drafts.fill(place(), anchor, { words: { 2: `with ${key}` } })
    let let_go = (): void => undefined
    desk.late.set('agent.send', () => new Promise<void>((resolve) => (let_go = resolve)))
    desk.onSend = (text) => desk.write(ONE, asks(text))
    const going = phone.chats.answer(place(), anchor)
    await until(() => expect(desk.sent).toHaveLength(1))
    goOffline()
    await going
    expect(field(phone).sent).toMatchObject({ poll: anchor, state: 'unknown' })
    wire.offline = false
    await settled(phone)
    let_go()
    await until(() => expect(pollIn(phone).stands).toMatchObject({ is: 'answered', elsewhere: false, text: expect.not.stringContaining(key) }))
    await until(() => expect(field(phone).sent).toBeNull())
    // Nothing is left that the card would call not sent.
    expect(field(phone).polls).toEqual({})
  })

  it('whose answer was taken out of the queue for something else shows what was filled in', async () => {
    const { phone, anchor } = await chat()
    const one = desk.run(ONE)
    desk.onSend = (text) => (one.queue = { items: [{ id: 'q', text }], paused: false })
    await phone.chats.answer(place(), anchor)
    desk.tell(ONE, { type: 'queue', ...one.queue })
    await until(() => expect(pollIn(phone).stands.is).toBe('queued'))
    one.queue = { items: [], paused: false }
    desk.tell(ONE, { type: 'queue', items: [], paused: false })
    desk.both(ONE, asks('Wait, something else'))
    await until(() => expect(pollIn(phone).stands.is).toBe('chat'))
    const line = pollIn(phone)
    const card = pollCard(line.stands, line.round, entryOf(phone, anchor)!, null, false)
    expect(card.note).toContain('The agent did not get your answers')
    expect(card.unsent).toHaveLength(4)
  })

  it('whose own answer never arrived is answered elsewhere when one of the computer waits in the queue', async () => {
    const { phone, anchor } = await chat({ short: 0 })
    desk.held.set('agent.send', new Promise(() => undefined))
    const going = phone.chats.answer(place(), anchor)
    await until(() => expect(desk.calls('agent.send')).toBe(1))
    goOffline()
    await going
    desk.run(ONE).queue = { items: [{ id: 'q', text: ANSWER.replace('yes, as you advise', 'no, not as you advise') }], paused: false }
    wire.offline = false
    await settled(phone)
    await until(() => expect(pollIn(phone).stands.is).toBe('queued'))
    const line = pollIn(phone)
    expect(pollCard(line.stands, line.round, entryOf(phone, anchor)!, field(phone).sent, false)).toMatchObject({ title: 'Already answered', unsent: [{ title: 'Storage', given: { kind: 'yes' } }] })
  })

  it('that begins above what was read is found by the chat itself', async () => {
    desk.run(ONE)
    waits()
    desk.write(ONE, asks('Ask me'), says(ROUND, 'round'), ...Array.from({ length: 80 }, (_, n) => says(`${n} ${LONG}`)))
    const phone = await linked()
    phone.chats.open(place())
    await until(() => expect(phone.chats.get(place())).toMatchObject({ round: 'here', lines: expect.arrayContaining([expect.objectContaining({ kind: 'poll' })]) }))
    const { anchor } = pollIn(phone)
    phone.drafts.fill(place(), anchor, FILLED)
    await phone.chats.answer(place(), anchor)
    expect(desk.sent).toEqual([ANSWER])
  })

  it('that is nowhere near is not looked for without an end, and the page says so', async () => {
    desk.run(ONE)
    waits()
    desk.write(ONE, asks('Ask me'), says(ROUND, 'round'), ...Array.from({ length: 300 }, (_, n) => says(`${n} ${LONG}`)))
    const phone = await linked()
    phone.chats.open(place())
    await until(() => expect(phone.chats.get(place()).round).toBe('seeking'))
    await until(() => expect(phone.chats.get(place())).toMatchObject({ round: 'missing', above: 'more' }))
    const reads = desk.calls('claudeHome.transcript')
    expect(reads).toBeLessThanOrEqual(12)
    desk.both(ONE, says('And on.'))
    await until(() => expect(shown(phone).at(-1)).toBe('And on.'))
    expect(desk.calls('claudeHome.transcript')).toBe(reads)
  })

  it('goes with the computer that is forgotten', async () => {
    const { phone, anchor } = await chat()
    await until(() => expect(wire.files.get('drafts.json') ?? '').toContain('after the release'))
    await phone.computers.forget(id)
    await until(() => expect([wire.files.has('drafts.json'), entryOf(phone, anchor)]).toEqual([false, undefined]))
  })
})

describe('a draft', () => {
  const written = (): string => wire.files.get('drafts.json') ?? ''
  it('is there after the app was ended, by either id of the chat, and never in the file of the lists', async () => {
    desk.run(ONE)
    desk.show([live(ONE)])
    const phone = await linked()
    phone.drafts.type(place(), 'Half a thou')
    await until(() => expect(written()).toContain('Half a thou'))
    phone.end()
    wire = await nodeWire(wire)
    const later = app(wire)
    await until(() => expect(field(later).text).toBe('Half a thou'))
    expect([field(later, place(ONE, null)).text, field(later, place(null, `node-${ONE}`)).text, field(later, place(TWO)).text]).toEqual(['Half a thou', 'Half a thou', ''])
    later.drafts.type(place(), '')
    await until(() => expect(wire.files.has('drafts.json')).toBe(false))
  })

  it.each<[string, boolean, (phone: Phone) => unknown]>([
    ['the computer removed this phone', false, () => desk.machine.service.revoke(desk.machine.service.linkedMachines()[0]!.id)],
    ['the person forgot the computer', false, (phone) => phone.computers.forget(id)],
    ['the access is off: it is the text of the person', true, () => allow('off')],
  ])('when %s', async (_why, stays, act) => {
    const phone = await linked()
    phone.drafts.type(place(), 'Half a thou')
    await until(() => expect(written()).toContain('Half a thou'))
    await act(phone)
    await until(() => expect(phone.computers.get().computers.map(({ access }) => access)).toEqual(stays ? ['off'] : []))
    await until(() => expect([written() !== '', field(phone).text]).toEqual([stays, stays ? 'Half a thou' : '']))
  })
})

it('no word of a chat is ever written to a file of the app', async () => {
  desk.run(ONE)
  desk.show([live(ONE)])
  desk.write(ONE, asks('A word of the person'), says('A word of the agent'))
  const phone = await linked()
  phone.chats.open(place())
  await settled(phone)
  await until(() => expect(wire.files.has('home.json')).toBe(true))
  await phone.drafts.save()
  expect([...wire.files.values()].join('\n')).not.toMatch(/A word of the/)
  expect(MAYBE_SENT).not.toBe(NOT_SENT)
})
