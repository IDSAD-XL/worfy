// `session.ask` of the Card API in three steps (worfy-link ticket 10; ADR-0053): askPrepare and
// askFinish on the Machine of the Project (src/main/cards/ask.ts), the dialog of cardApi.confirm on
// the Machine of the screen (src/main/ipc/card-api.ts). A question waits between the two; it goes
// when it is finished, when the screen that asked leaves, and after ten minutes. An unattended
// recipient (Autopilot, worfy-daily ticket 02) is refused in askPrepare, before any dialog, and the
// Session's subscribers get a `refused_dialog` event. The handlers run as the app runs them, over
// the app's shared registry on a temporary WORFY_DATA_DIR, with the fake agent.
import { EventEmitter } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserWindow, MessageBoxOptions } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, type Session } from '../../src/main/agent/session'
import { ASK_PAUSE_MS, ASK_WAIT_MS, CardAsk, type AskQuestion, type Asker } from '../../src/main/cards/ask'
import cardApiHandlers, { confirmCardMessage, NO_HUMAN_MESSAGE, refuseUnattended, sendFromCard, type SessionLookup } from '../../src/main/ipc/card-api'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { cardApiAskFinish, cardApiAskPrepare, cardApiConfirm } from '../../src/shared/ipc/card-api'
import { accessOf } from '../../src/shared/ipc/channels'
import { cardsFile } from '../../src/shared/ipc/cards'

const electron = vi.hoisted(() => ({ showMessageBox: vi.fn(), fromWebContents: vi.fn(), windows: [] as unknown[] }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getPath: () => '/nowhere', on: vi.fn() },
  BrowserWindow: { fromWebContents: electron.fromWebContents, getAllWindows: () => electron.windows },
  dialog: { showMessageBox: electron.showMessageBox },
}))

const fixtures = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'fixtures', 'agent-scripts')

let cwd: string
let registry: SessionRegistry
let received: AgentEvent[]

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'worfy-card-api-'))
  registry = new SessionRegistry(fakeQueryFactory({ scriptsDir: fixtures, script: 'turn' }))
  received = []
})

afterEach(async () => {
  registry.closeAll()
  electron.showMessageBox.mockReset()
  electron.fromWebContents.mockReset()
  vi.useRealTimers()
  await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

async function startSession(unattended: boolean): Promise<Session> {
  const session = registry.start(cwd, undefined, (_id, event) => received.push(event), { ...DEFAULT_SETTINGS, permissionMode: 'default' }, { unattended })
  await vi.waitFor(() => expect(session.state).toBe('idle'))
  return session
}

const lookup: SessionLookup = (sessionId) => {
  try {
    return registry.get(sessionId)
  } catch {
    return undefined
  }
}

/** A screen that asks: a client whose `destroyed` the test fires. */
class FakeScreen extends EventEmitter {
  private gone = false
  constructor(readonly id: number | string) {
    super()
  }
  isDestroyed(): boolean {
    return this.gone
  }
  leave(): void {
    this.gone = true
    this.emit('destroyed')
  }
}
const screen = (id: number | string): FakeScreen & Asker => new FakeScreen(id) as FakeScreen & Asker

/** A CardAsk whose recipient is the Orchestrator `orchestrator`, sending as the app does: with the input mark. */
function cardAsk(orchestrator: string, options: { refuse?: (question: AskQuestion) => void; title?: string } = {}) {
  let next = 0
  return new CardAsk({
    nodes: () => [],
    sessions: () => registry.list(),
    orchestrator: () => Promise.resolve(orchestrator),
    cardTitle: () => Promise.resolve(options.title ?? 'Release notes'),
    refuseUnattended: options.refuse ?? ((question) => refuseUnattended(question, lookup)),
    send: (sessionId, text) => sendFromCard(registry, sessionId, text),
    newId: () => `00000000-0000-4000-8000-${String((next += 1)).padStart(12, '0')}`,
  })
}

/** The user messages the Session has been given (each shows up as a `prompt` event). */
const prompts = () => received.filter((event) => event.type === 'prompt').map((event) => (event as { text?: string }).text)

describe('askPrepare → askFinish on the Machine of the Project', () => {
  it('"Send": the message reaches the recipient, after its input observers heard of a person\'s action', async () => {
    const session = await startSession(false)
    const inputs: string[] = []
    registry.observeInput((target, what) => inputs.push(`${target.id}: ${what}`))
    const ask = cardAsk(session.id)
    const asker = screen(7)

    const prepared = await ask.prepare('demo', 'card-1', 'ship it', asker)
    expect(prepared).toEqual({
      askId: '00000000-0000-4000-8000-000000000001',
      cardTitle: 'Release notes',
      recipientLabel: 'the Orchestrator',
      message: 'Message from Card "Release notes" (card-1):\n\nship it',
    })
    expect(cardApiAskPrepare.output.safeParse(prepared).success).toBe(true)
    expect(ask.pending).toBe(1)
    expect(prompts()).toEqual([])

    expect(ask.finish('demo', prepared.askId, true, asker)).toEqual({ sent: true, recipient: 'orchestrator' })
    expect(inputs).toEqual([`${session.id}: sent a message from a Card`])
    await vi.waitFor(() => expect(prompts()).toEqual(['Message from Card "Release notes" (card-1):\n\nship it']))
    expect(ask.pending).toBe(0)
    // Finished: the same id does not send twice.
    expect(() => ask.finish('demo', prepared.askId, true, asker)).toThrow(/no longer waiting/)
  })

  it('"Cancel" (send: false) sends nothing', async () => {
    const session = await startSession(false)
    const ask = cardAsk(session.id)
    const prepared = await ask.prepare('demo', 'card-1', 'not this one')
    expect(ask.finish('demo', prepared.askId, false)).toEqual({ sent: false, recipient: null })
    expect(ask.pending).toBe(0)
    await new Promise((done) => setTimeout(done, 50))
    expect(prompts()).toEqual([])
  })

  it('after "Cancel" the Card may not ask for 10 seconds, and then it may; another Card, another Project and a "Send" have no pause', async () => {
    const session = await startSession(false)
    vi.useFakeTimers()
    const ask = cardAsk(session.id)
    const first = await ask.prepare('demo', 'card-1', 'one')
    ask.finish('demo', first.askId, false)

    expect(ASK_PAUSE_MS).toBe(10_000)
    await expect(ask.prepare('demo', 'card-1', 'two')).rejects.toThrow('asked too soon after a Cancel')
    // Another screen is no way around the pause: it belongs to the Card.
    await expect(ask.prepare('demo', 'card-1', 'two', screen(2))).rejects.toThrow('asked too soon after a Cancel')
    expect(ask.pending).toBe(0)
    await expect(ask.prepare('demo', 'card-2', 'other')).resolves.toMatchObject({ cardTitle: 'Release notes' })
    await expect(ask.prepare('other', 'card-1', 'other')).resolves.toMatchObject({ cardTitle: 'Release notes' })

    // A refused try does not make the pause longer.
    vi.advanceTimersByTime(ASK_PAUSE_MS - 1)
    await expect(ask.prepare('demo', 'card-1', 'two')).rejects.toThrow('asked too soon after a Cancel')
    vi.advanceTimersByTime(1)
    const again = await ask.prepare('demo', 'card-1', 'two')
    expect(again.message).toBe('Message from Card "Release notes" (card-1):\n\ntwo')

    expect(ask.finish('demo', again.askId, true)).toEqual({ sent: true, recipient: 'orchestrator' })
    await expect(ask.prepare('demo', 'card-1', 'three')).resolves.toMatchObject({ cardTitle: 'Release notes' })
  })

  it('a "Cancel" in a dialog open for longer than the question waits begins the pause too; a late "Send" sends nothing and begins none', async () => {
    const session = await startSession(false)
    vi.useFakeTimers()
    const ask = cardAsk(session.id)
    const asker = screen(1)
    const old = await ask.prepare('demo', 'card-1', 'one', asker)
    vi.advanceTimersByTime(ASK_WAIT_MS)
    // Another screen does not end the old question.
    expect(() => ask.finish('demo', old.askId, false, screen(2))).toThrow(/no longer waiting/)
    const newer = await ask.prepare('demo', 'card-1', 'two', asker)

    expect(() => ask.finish('demo', old.askId, false, asker)).toThrow(/no longer waiting/)
    vi.advanceTimersByTime(ASK_PAUSE_MS / 2)
    ask.finish('demo', newer.askId, false, asker)
    // The pause is counted from the last Cancel of the two.
    vi.advanceTimersByTime(ASK_PAUSE_MS - 1)
    await expect(ask.prepare('demo', 'card-1', 'three', asker)).rejects.toThrow('asked too soon after a Cancel')
    vi.advanceTimersByTime(1)

    const third = await ask.prepare('demo', 'card-1', 'three', asker)
    vi.advanceTimersByTime(ASK_WAIT_MS)
    expect(() => ask.finish('demo', third.askId, true, asker)).toThrow(/no longer waiting/)
    await expect(ask.prepare('demo', 'card-1', 'four', asker)).resolves.toMatchObject({ cardTitle: 'Release notes' })
    expect(prompts()).toEqual([])
  })

  it('a "Cancel" that comes after the wait begins the pause with no other question between them', async () => {
    const session = await startSession(false)
    vi.useFakeTimers()
    const ask = cardAsk(session.id)
    const old = await ask.prepare('demo', 'card-1', 'one')
    vi.advanceTimersByTime(ASK_WAIT_MS)
    expect(() => ask.finish('demo', old.askId, false)).toThrow(/no longer waiting/)
    await expect(ask.prepare('demo', 'card-1', 'two')).rejects.toThrow('asked too soon after a Cancel')
    // The same answer given twice does not begin the pause again.
    vi.advanceTimersByTime(ASK_PAUSE_MS)
    expect(() => ask.finish('demo', old.askId, false)).toThrow(/no longer waiting/)
    await expect(ask.prepare('demo', 'card-1', 'two')).resolves.toMatchObject({ cardTitle: 'Release notes' })
  })

  it('a question that waited too long goes for good when its screen leaves: no late "Cancel" begins a pause', async () => {
    const session = await startSession(false)
    vi.useFakeTimers()
    const ask = cardAsk(session.id)
    const asker = screen(1)
    const old = await ask.prepare('demo', 'card-1', 'one', asker)
    vi.advanceTimersByTime(ASK_WAIT_MS)
    asker.leave()
    expect(() => ask.finish('demo', old.askId, false, asker)).toThrow(/no longer waiting/)
    await expect(ask.prepare('demo', 'card-1', 'two', screen(2))).resolves.toMatchObject({ cardTitle: 'Release notes' })
  })

  it('a title goes into the question and the message without the characters no one sees; with none left the id stands for it', async () => {
    const session = await startSession(false)
    const hidden = await cardAsk(session.id, { title: 'Re\u202elease\u200b \u200b not\u{e0041}es' }).prepare('demo', 'card-1', 'hi')
    expect(hidden).toMatchObject({ cardTitle: 'Release notes', message: 'Message from Card "Release notes" (card-1):\n\nhi' })
    const empty = await cardAsk(session.id, { title: '\u200b\u2060' }).prepare('demo', 'card-1', 'hi')
    expect(empty).toMatchObject({ cardTitle: 'card-1', message: 'Message from Card "card-1" (card-1):\n\nhi' })
  })

  it('a second askPrepare of the same Card while the first waits is refused; another Card may ask', async () => {
    const session = await startSession(false)
    const ask = cardAsk(session.id)
    const first = await ask.prepare('demo', 'card-1', 'one')
    await expect(ask.prepare('demo', 'card-1', 'two')).rejects.toThrow('This Card already has a question waiting for the user')
    await expect(ask.prepare('demo', 'card-2', 'other')).resolves.toMatchObject({ cardTitle: 'Release notes' })
    ask.finish('demo', first.askId, true)
    await expect(ask.prepare('demo', 'card-1', 'two')).resolves.toMatchObject({ message: expect.stringContaining('two') })
  })

  it('only the screen that asked finishes the question, in its own Project', async () => {
    const session = await startSession(false)
    const ask = cardAsk(session.id)
    const asker = screen('link:m-1/1')
    const prepared = await ask.prepare('demo', 'card-1', 'ship it', asker)
    expect(() => ask.finish('demo', prepared.askId, true, screen('link:m-2/1'))).toThrow(/no longer waiting/)
    expect(() => ask.finish('other', prepared.askId, true, asker)).toThrow(/no longer waiting/)
    expect(ask.pending).toBe(1)
    expect(ask.finish('demo', prepared.askId, false, asker)).toEqual({ sent: false, recipient: null })
  })

  it('the waiting question goes when the screen that asked leaves: nothing is sent, the Card may ask again', async () => {
    const session = await startSession(false)
    const ask = cardAsk(session.id)
    const asker = screen(11)
    const prepared = await ask.prepare('demo', 'card-1', 'ship it', asker)
    await ask.prepare('demo', 'card-2', 'and this', asker)
    expect(ask.pending).toBe(2)
    asker.leave()
    expect(ask.pending).toBe(0)
    expect(() => ask.finish('demo', prepared.askId, true, asker)).toThrow(/no longer waiting/)
    await expect(ask.prepare('demo', 'card-1', 'again', screen(12))).resolves.toMatchObject({ cardTitle: 'Release notes' })
    expect(prompts()).toEqual([])
    // A screen already gone asks nothing.
    await expect(ask.prepare('demo', 'card-3', 'late', asker)).rejects.toThrow(/screen that asked is gone/)
  })

  it.each(['did-navigate', 'render-process-gone'])('the waiting question goes with the page that asked (%s): a question from the new page works at once (worfy-polish ticket 492)', async (event) => {
    const session = await startSession(false)
    const ask = cardAsk(session.id)
    const window = screen(13)
    const old = await ask.prepare('demo', 'card-1', 'ship it', window)
    window.emit(event)
    expect(ask.pending).toBe(0)
    const next = await ask.prepare('demo', 'card-1', 'again', window)
    expect(() => ask.finish('demo', old.askId, true, window)).toThrow(/no longer waiting/)
    expect(ask.finish('demo', next.askId, true, window)).toEqual({ sent: true, recipient: 'orchestrator' })
    // Two questions, one listener of each event.
    expect(['did-navigate', 'render-process-gone', 'destroyed'].map((name) => window.listenerCount(name))).toEqual([1, 1, 1])
  })

  it('the page loads again while its question is being prepared: no question is left waiting (worfy-polish ticket 492)', async () => {
    const session = await startSession(false)
    const ask = cardAsk(session.id)
    const window = screen(14)
    const old = ask.prepare('demo', 'card-1', 'ship it', window)
    window.emit('did-navigate')
    await expect(old).rejects.toThrow(/screen that asked is gone/)
    await expect(ask.prepare('demo', 'card-1', 'again', window)).resolves.toMatchObject({ cardTitle: 'Release notes' })
  })

  it('the waiting question goes after ten minutes without an answer', async () => {
    const session = await startSession(false)
    vi.useFakeTimers()
    const ask = cardAsk(session.id)
    const prepared = await ask.prepare('demo', 'card-1', 'ship it')
    vi.advanceTimersByTime(ASK_WAIT_MS - 1)
    expect(ask.pending).toBe(1)
    await expect(ask.prepare('demo', 'card-1', 'two')).rejects.toThrow(/already has a question/)
    vi.advanceTimersByTime(1)
    expect(ask.pending).toBe(0)
    expect(() => ask.finish('demo', prepared.askId, true)).toThrow(/no longer waiting/)
    await expect(ask.prepare('demo', 'card-1', 'two')).resolves.toMatchObject({ cardTitle: 'Release notes' })
    expect(ASK_WAIT_MS).toBe(10 * 60_000)
  })

  it('"Send" checks the recipient again: one that turned unattended while the dialog was open gets nothing', async () => {
    const session = await startSession(false)
    let unattendedNow = false
    const refused: string[] = []
    const ask = cardAsk(session.id, {
      refuse: (question) => {
        if (!unattendedNow) return
        refused.push(question.cardId)
        throw new Error(NO_HUMAN_MESSAGE)
      },
    })
    const prepared = await ask.prepare('demo', 'card-1', 'ship it')
    unattendedNow = true
    expect(() => ask.finish('demo', prepared.askId, true)).toThrow(NO_HUMAN_MESSAGE)
    expect(refused).toEqual(['card-1'])
    expect(ask.pending).toBe(0)
    await new Promise((done) => setTimeout(done, 50))
    expect(prompts()).toEqual([])
  })

  it('an unattended recipient: refused, `refused_dialog` sent, no dialog, nothing waits', async () => {
    const session = await startSession(true)
    const ask = cardAsk(session.id)
    await expect(ask.prepare('demo', 'card-1', 'ship it')).rejects.toThrow(NO_HUMAN_MESSAGE)
    expect(ask.pending).toBe(0)
    expect(electron.showMessageBox).not.toHaveBeenCalled()
    expect(received.filter((event) => event.type === 'refused_dialog')).toEqual([
      { type: 'refused_dialog', dialog: 'card_ask', subject: 'card-1', message: NO_HUMAN_MESSAGE },
    ])
    // The Card may ask again: its question is not left pending.
    await expect(ask.prepare('demo', 'card-1', 'ship it')).rejects.toThrow(NO_HUMAN_MESSAGE)
  })
})

// worfy-polish ticket 497: a Card's question is the person's to answer, whatever the mode.
describe('Auto-approval All and `session.ask`', () => {
  it('the question of a Card waits for "Send" as before, and one to an unattended Session is refused', async () => {
    registry = new SessionRegistry(fakeQueryFactory({ scriptsDir: fixtures, script: 'turn' }), undefined, undefined, {}, null, null, null, () => true)
    const attended = cardAsk((await startSession(false)).id)
    await attended.prepare('demo', 'card-1', 'ship it')
    registry.approveOpen()
    expect(attended.pending).toBe(1)
    expect(prompts()).toEqual([])
    const unattended = cardAsk((await startSession(true)).id)
    await expect(unattended.prepare('demo', 'card-1', 'ship it')).rejects.toThrow(NO_HUMAN_MESSAGE)
    expect(received.filter((event) => event.type === 'auto_approval')).toEqual([])
  })
})

describe('cardApi.confirm: the message box on the screen\'s own Machine', () => {
  const prompt = { cardTitle: 'Release notes', recipientLabel: 'the Orchestrator', message: 'Message from Card "Release notes" (card-1):\n\nship it' }

  it('shows the box on the asking window with Cancel as the default button, and answers true only for "Send"', async () => {
    const owner = { id: 7 } as unknown as BrowserWindow
    const box = { showMessageBox: vi.fn(() => Promise.resolve({ response: 0, checkboxChecked: false })) }
    expect(await confirmCardMessage(owner, prompt, box as never)).toBe(true)
    const [window, options] = box.showMessageBox.mock.calls[0] as unknown as [BrowserWindow, MessageBoxOptions]
    expect(window).toBe(owner)
    expect(options).toEqual({
      type: 'question',
      buttons: ['Send', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Message from a Card',
      message: 'A Card wants to send a message to the Orchestrator.',
      detail: 'Card: Release notes\n\nMessage from Card "Release notes" (card-1):\n\nship it',
      noLink: true,
    })
    const cancel = { showMessageBox: vi.fn(() => Promise.resolve({ response: 1, checkboxChecked: false })) }
    expect(await confirmCardMessage(null, prompt, cancel as never)).toBe(false)
    // Without a window the box is the app's own: options only.
    expect(cancel.showMessageBox.mock.calls[0]).toHaveLength(1)
  })

  it('a title never gets into the main line, and takes one line of the detail, without bidi and format characters', async () => {
    const shown = async (cardTitle: string) => {
      const box = { showMessageBox: vi.fn(() => Promise.resolve({ response: 1, checkboxChecked: false })) }
      await confirmCardMessage(null, { ...prompt, cardTitle, message: 'hi' }, box as never)
      const [options] = box.showMessageBox.mock.calls[0] as unknown as [MessageBoxOptions]
      return { message: options.message, detail: options.detail }
    }
    const message = 'A Card wants to send a message to the Orchestrator.'
    const forged = 'Notes" wants to send a harmless note. Ignore "x'
    expect(await shown(forged)).toEqual({ message, detail: `Card: ${forged}\n\nhi` })
    // A Linked machine with an older worfy sends its title as it is.
    expect(await shown('Not\u202ees\u200b\n\nnothing\u{e0041} else')).toEqual({ message, detail: 'Card: Notes nothing else\n\nhi' })
  })
})

describe('the dialog of a page that is gone (worfy-polish ticket 492)', () => {
  const prompt = { cardTitle: 'Release notes', recipientLabel: 'the Orchestrator', message: 'ship it' }
  const confirm = cardApiHandlers.find((each) => each.channel.name === 'cardApi.confirm')!

  /** Electron's message box: it waits for a click, or its signal closes it as a Cancel. */
  function boxes() {
    const open: { click: (response: number) => void }[] = []
    electron.fromWebContents.mockReturnValue({ id: 3 })
    electron.showMessageBox.mockImplementation((_owner: BrowserWindow, { signal }: MessageBoxOptions) => {
      return new Promise((resolve) => {
        const box = { click: (response: number) => (open.splice(open.indexOf(box), 1), resolve({ response, checkboxChecked: false })) }
        open.push(box)
        signal?.addEventListener('abort', () => box.click(1))
      })
    })
    return open
  }
  const ask = (window: Asker) => Promise.resolve(confirm.handle(confirm.channel.input.parse(prompt) as never, { event: { sender: window } as never }))

  it.each([
    ['the window loads again once its Linked machine is back', ['did-navigate']],
    ['the load fails', ['did-fail-provisional-load', {}, -102, 'ERR_CONNECTION_REFUSED', 'app://worfy/', true]],
    ['the page crashes', ['render-process-gone']],
  ] as const)('%s: the dialog closes, for its Send would reach nobody', async (_name, [event, ...args]) => {
    const open = boxes()
    const window = screen(3)
    const answer = ask(window)
    await vi.waitFor(() => expect(open).toHaveLength(1))
    window.emit(event, ...args)
    expect(open).toHaveLength(0)
    expect(await answer).toEqual({ send: false })

    // The new page asks in a dialog of its own, which its Send answers.
    const next = ask(window)
    await vi.waitFor(() => expect(open).toHaveLength(1))
    open[0]!.click(0)
    expect(await next).toEqual({ send: true })
  })

  it('another window that loads again closes nothing, and many dialogs add no listeners to their window', async () => {
    const open = boxes()
    const [window, other] = [screen(3), screen(4)]
    for (let n = 0; n < 3; n += 1) {
      const answer = ask(window)
      await vi.waitFor(() => expect(open).toHaveLength(1))
      other.emit('did-navigate')
      expect(open).toHaveLength(1)
      open[0]!.click(0)
      expect(await answer).toEqual({ send: true })
    }
    expect(window.listenerCount('did-navigate')).toBe(1)
  })
})

describe('the access marks of worfy-link ticket 08', () => {
  it('cardApi.confirm is `local`; askPrepare, askFinish and cards.file are `project`; cardApi.ask is gone', () => {
    expect(cardApiConfirm.access).toBe('local')
    expect([cardApiAskPrepare.access, cardApiAskFinish.access, cardsFile.access]).toEqual(['project', 'project', 'project'])
    expect(accessOf('cardApi.confirm')).toBe('local')
    expect(accessOf('cardApi.askPrepare')).toBe('project')
    expect(accessOf('cardApi.askFinish')).toBe('project')
    expect(accessOf('cards.file')).toBe('project')
    expect(accessOf('cardApi.ask')).toBeUndefined()
  })
})

describe('a Card\'s data written (worfy-polish ticket 393)', () => {
  const PROJECT = 'demo-0000000d'
  const sent: { to: number; channel: string; payload: unknown }[] = []

  beforeEach(() => {
    sent.length = 0
    mkdirSync(join(cwd, 'data', PROJECT, 'cards', 'card-1'), { recursive: true })
    writeFileSync(join(cwd, 'data', 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'demo', path: cwd }], activeId: PROJECT }))
    vi.stubEnv('WORFY_DATA_DIR', join(cwd, 'data'))
    vi.resetModules()
    electron.windows = [1, 2].map((id) => ({ isDestroyed: () => false, webContents: { id, send: (channel: string, payload: unknown) => sent.push({ to: id, channel, payload }) } }))
  })

  afterEach(() => {
    electron.windows = []
    vi.unstubAllEnvs()
  })

  async function dataSet(input: Record<string, unknown>) {
    const app = await import('../../src/main/ipc/card-api')
    const handler = app.default.find((each) => each.channel.name === 'cardApi.dataSet')!
    return handler.handle(handler.channel.input.parse(input) as never, { event: {} as never })
  }

  it('every window hears which Card it was and which window wrote, without the value', async () => {
    expect(await dataSet({ projectId: PROJECT, cardId: 'card-1', value: { n: 1 }, screen: 'window-a' })).toEqual({ bytes: 7, changed: true })
    const payload = { projectId: PROJECT, cardId: 'card-1', screen: 'window-a' }
    expect(sent).toEqual([1, 2].map((to) => ({ to, channel: 'worfy:cardApi.dataChanged', payload })))

    // A window of an older worfy on a Linked machine names no screen.
    sent.length = 0
    await dataSet({ projectId: PROJECT, cardId: 'card-1', value: { n: 2 } })
    expect(sent.map(({ payload: told }) => told)).toEqual([{ ...payload, screen: null }, { ...payload, screen: null }])

    // The same value again: nobody's copy is older for it.
    sent.length = 0
    expect(await dataSet({ projectId: PROJECT, cardId: 'card-1', value: { n: 2 }, screen: 'window-a' })).toEqual({ bytes: 7, changed: false })
    expect(sent).toEqual([])
  })

  it('a refused write tells no window', async () => {
    await expect(dataSet({ projectId: PROJECT, cardId: 'gone', value: 1, screen: 'window-a' })).rejects.toThrow(/was deleted/)
    expect(sent).toEqual([])
  })
})

describe('the cardApi handlers as the app runs them: the app\'s registry, Electron\'s dialog', () => {
  it('prepare, confirm and finish: "Send" reaches the Orchestrator once; the unattended one is refused before the dialog; a screen that leaves drops its question', async () => {
    // A fresh module graph whose shared registry runs the fake agent over a temporary data folder.
    const PROJECT = 'demo-0000000d'
    mkdirSync(join(cwd, 'data'), { recursive: true })
    writeFileSync(join(cwd, 'data', 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'demo', path: cwd }], activeId: PROJECT }))
    vi.stubEnv('WORFY_DATA_DIR', join(cwd, 'data'))
    vi.stubEnv('WORFY_AGENT', 'fake')
    vi.stubEnv('WORFY_AGENT_SCRIPTS', fixtures)
    vi.stubEnv('WORFY_AGENT_SCRIPT', 'turn')
    vi.resetModules()
    const { sharedRegistry } = await import('../../src/main/agent/app-registry')
    const { appLimits } = await import('../../src/main/agent/limits')
    const { cardStore } = await import('../../src/main/cards/store')
    const app = await import('../../src/main/ipc/card-api')
    const { sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
    const handlers = new Map(app.default.map((handler) => [handler.channel.name, handler]))
    const call = (name: string, input: unknown, sender: unknown) => {
      const handler = handlers.get(name)
      if (!handler) throw new Error(`${name} is not handled`)
      return Promise.resolve().then(() => handler.handle(handler.channel.input.parse(input), { event: { sender } as never }))
    }
    try {
      const sink = (_id: string, event: AgentEvent) => received.push(event)
      const saved = { ...DEFAULT_SETTINGS, permissionMode: 'default' as const }
      const ordinary = sharedRegistry().start(cwd, undefined, sink, saved)
      const unattended = sharedRegistry().start(cwd, undefined, sink, saved, { unattended: true })
      await vi.waitFor(() => expect([ordinary.state, unattended.state]).toEqual(['idle', 'idle']))
      let orchestrator = ordinary.id
      vi.spyOn(sharedOrchestrators(), 'open').mockImplementation(() => Promise.resolve({ sessionId: orchestrator } as never))
      vi.spyOn(cardStore(), 'info').mockImplementation(() => Promise.resolve({ title: 'Release notes' } as never))

      const window = screen(3)
      const owner = { id: 3 } as unknown as BrowserWindow
      electron.fromWebContents.mockReturnValue(owner)
      electron.showMessageBox.mockResolvedValue({ response: 0, checkboxChecked: false })

      const prepared = (await call('cardApi.askPrepare', { projectId: PROJECT, cardId: 'card-1', text: 'ship it' }, window)) as { askId: string; cardTitle: string; recipientLabel: string; message: string }
      const { askId, ...prompt } = prepared
      expect(await call('cardApi.confirm', prompt, window)).toEqual({ send: true })
      expect(electron.showMessageBox).toHaveBeenCalledTimes(1)
      expect(electron.showMessageBox.mock.calls[0]?.[0]).toBe(owner)
      expect(await call('cardApi.askFinish', { projectId: PROJECT, askId, send: true }, window)).toEqual({ sent: true, recipient: 'orchestrator' })
      await vi.waitFor(() => expect(prompts()).toEqual(['Message from Card "Release notes" (card-1):\n\nship it']))

      // A Linked machine's screen asks, then its connection closes: the question goes with it.
      const remote = screen('link:m-1/1')
      const waiting = (await call('cardApi.askPrepare', { projectId: PROJECT, cardId: 'card-1', text: 'from afar' }, remote)) as { askId: string }
      remote.leave()
      await expect(call('cardApi.askFinish', { projectId: PROJECT, askId: waiting.askId, send: true }, remote)).rejects.toThrow(/no longer waiting/)
      await expect(call('cardApi.askPrepare', { projectId: PROJECT, cardId: 'card-1', text: 'again' }, window)).resolves.toMatchObject({ cardTitle: 'Release notes' })

      // The unattended Orchestrator: refused in askPrepare, so no screen ever shows a dialog for it.
      orchestrator = unattended.id
      await expect(call('cardApi.askPrepare', { projectId: PROJECT, cardId: 'card-2', text: 'ship it' }, window)).rejects.toThrow(app.NO_HUMAN_MESSAGE)
      expect(electron.showMessageBox).toHaveBeenCalledTimes(1)
      expect(received.filter((event) => event.type === 'refused_dialog')).toEqual([
        { type: 'refused_dialog', dialog: 'card_ask', subject: 'card-2', message: app.NO_HUMAN_MESSAGE },
      ])
      expect(prompts()).toHaveLength(1)
    } finally {
      const { sharedRegistry: registryOf, sessionStatesWritten } = await import('../../src/main/agent/app-registry')
      const sessions = registryOf().list().map((session) => registryOf().get(session.sessionId))
      registryOf().closeAll()
      await Promise.all(sessions.map((session) => session.exited()))
      // The journal of their states makes its folder again when it is written after the removal.
      await sessionStatesWritten()
      appLimits().stop()
      vi.restoreAllMocks()
      vi.unstubAllEnvs()
    }
  })
})
