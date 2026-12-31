// The chats on the phone (src/data/chats.ts, drafts.ts) against a real link service of worfy with the real handlers of a chat
// (chat-desk.ts): a chat opened in the middle of a turn, a connection that goes and comes back, `/clear`, a chat worfy does not
// run, and what becomes of a message in each way it can fail. No line may be missing, and none may stand twice.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenRequestEvent } from '../../src/shared/agent/events'
import { removeTestTree } from '../../test/remove'
import { ms } from '../../test/time-scale'
import type { ChatLine } from '../src/data/chat-lines'
import { type Chats, type ChatPlace, createChats, READ } from '../src/data/chats'
import { createDrafts, type Drafts, MAYBE_SENT, NOT_SENT } from '../src/data/drafts'
import { createEarlier } from '../src/data/earlier'
import { createFolders, type Folders } from '../src/data/folders'
import { createHome } from '../src/data/home'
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

function app(over: NodeWire, waits: Partial<Waits> = {}): Phone {
  const computers = createComputers(over, { build: '1.0.0', waits: { ...WAITS, retry: 20, longest: 50, ...waits } })
  const transport = createTransport(computers)
  const home = createHome({ computers, transport, wire: over, waits: { retry: 50, save: 20 } })
  const folders = createFolders(transport)
  const drafts = createDrafts({ computers, transport, wire: over, wait: 5 })
  const chats = createChats({ computers, transport, home, folders, drafts, pace: 5, retry: 50 })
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
async function linked(waits: Partial<Waits> = {}, level: 'read' | 'all' = 'all'): Promise<Phone> {
  const phone = app(wire, waits)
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

  it('that went on longer than one read holds begins anew with its end, and never has a hole', async () => {
    desk.run(ONE)
    desk.show([live(ONE)])
    desk.write(ONE, asks('Sort the list'), says('The first answer.'))
    const phone = await linked({ short: 0 })
    phone.chats.open(place())
    await settled(phone)
    goOffline()
    await until(() => expect(phone.chats.get(place()).fresh).toBe(false))
    const long = 'word '.repeat(4_000)
    const many = Array.from({ length: Math.ceil((READ.on * 1.5) / long.length) }, (_, n) => says(`${n} ${long}`))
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
    desk.show([{ nodeId: 'node-new', sessionId: TWO, sdkSessionId: TWO }])
    desk.both(TWO, says('And more.'))
    await until(() => expect(shown(phone, at)).toEqual(['me: Something else', 'Yes.', 'And more.']))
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
    const phone = await linked()
    phone.chats.open(place(ONE))
    const leave = phone.chats.open(place(TWO))
    await settled(phone, place(ONE))
    await settled(phone, place(TWO))
    desk.both(ONE, says('In one.'))
    desk.both(TWO, says('In two.'))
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
    const phone = await linked({}, 'read')
    phone.chats.open(place())
    await settled(phone)
    desk.both(ONE, says('Read only.'))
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
    expect(drafts.get(place())).toEqual({ text: '', sent: null, problem: '', told: '' })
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
