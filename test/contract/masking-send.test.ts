// Masking in Session.send (worfy-prompt-privacy ticket 03), Seam 2 of the epic's spec: Session.send → driver, over the
// real Session registry with Claude Code on the fake agent and Codex on the fake app-server (WORFY_CODEX=fake, which
// test/setup-contract.ts sets), each over its real driver, and the tables in a Masking store of the test:
// - a key from the input field, a Card and an attached text file reaches each driver only as placeholders; a text
//   already masked goes as it is; the attached file is given as a masked copy in worfy's data folder, the file itself
//   unchanged;
// - every event of the Session (`prompt` and the agent's answers) carries only placeholders;
// - the line for the model about placeholders goes with the first masked message of the Session, and only with it; also
//   when worfy restarted between a paste and its message (worfy-polish ticket 306);
// - another conversation of the Session, begun by /clear, has that line too, after a restart as well (ticket 427);
// - what is typed into "Other" of a question is masked as a message is, a picked label is not;
// - Masking off: the text reaches the driver as before, and nothing is written to the store;
// - Autopilot (faultRun, autopilot-faults-setup.ts): the Epic's, a Ticket's and a branch's name and the Project's path
//   in the Wave's message stay as they are although each holds a word of the own list, the key and the own word
//   elsewhere are masked, and the run journal keeps only the masked text; with settings that cannot be read no Wave goes.
// The keys are put together from pieces when the test runs: scripts/check-personal.mjs and GitHub push protection
// would see a whole one in the file.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { Session, SessionRegistry } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import { everyClientSink, textForLinked } from '../../src/main/agent/client-events'
import { MODEL_LINE, NOT_SHOWN } from '../../src/main/agent/session/masking'
import { CardAsk } from '../../src/main/cards/ask'
import { MaskingStore } from '../../src/main/masking/store'
import { projectMaskingSettings, settingsPath } from '../../src/main/projects/settings'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { codexSessions } from '../../src/main/vendors/codex/session'
import { typedText } from '../../src/shared/agent/attachments'
import type { AgentEvent } from '../../src/shared/agent/events'
import { CARD_KIND } from '../../src/shared/canvas/tools'
import type { LayoutNode } from '../../src/shared/layout/types'
import type { MaskingSettings } from '../../src/shared/masking/engine'
import type { VendorId } from '../../src/shared/vendors/vendor'
import { DOTTED_PASSWORDS, HIDDEN_LINES, HIDDEN_PAIRS, MARKED_PASSWORDS, VISIBLE_PAIRS, withPassword } from '../masking-pairs'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'
import { EPIC, faultRun, PROJECT, until } from './autopilot-faults-setup'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const AGENT_SCRIPTS = join(REPO_ROOT, 'test', 'fixtures', 'agent-scripts')
/** Three turns, on either fake; the first answer repeats the key's placeholder, as a model told to keep it does. */
const SCRIPT = 'masking-three-turns'
/** Two turns of a resumed thread, on the fake app-server. */
const CODEX_RESUMED = 'masking-resume'
/** The process takes the first message and dies before a turn begins, on either fake. */
const UNBEGUN = 'masking-unbegun'
/** The process begins the turn of the first message and dies in it, on either fake. */
const DIED_IN_TURN = 'masking-died-in-turn'
/** The fake app-server refuses the first turn/start and lives on. */
const REFUSED = 'masking-refused'
const ANSWER_MS = ms(10_000)

/** A GitHub token of the right shape, made up and put together here. */
const KEY = `gh${'p'}_${'a1B2c3D4'.repeat(5).slice(0, 36)}`
const MASKED_KEY = '‹API_KEY_1›'
/** An npm token, made up the same way: only the first message has it. */
const NPM_KEY = `np${'m'}_${'k3j4h5g6f7'.repeat(4).slice(0, 36)}`
/** A client's name on the Project's own word list. */
const CLIENT = `Zorb${'lax'}`
const SECRETS: MaskingSettings = { level: 'secrets', ownWords: [CLIENT] }

let scratch: string
let repo: string
let registries: SessionRegistry[] = []
let children: ChildProcess[] = []

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-masking-send-')))
  repo = join(scratch, 'repo')
  mkdirSync(repo, { recursive: true })
  mkdirSync(join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
})

afterEach(async () => {
  for (const registry of registries) registry.closeAll()
  registries = []
  for (const child of children) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((done) => child.once('exit', () => done()))
    child.kill('SIGKILL')
    await exited
  }
  children = []
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** The texts of the fake app-server's turn/start requests, in order: what Codex was given. */
function codexTurnTexts(log: string): string[] {
  let text: string
  try {
    text = readFileSync(log, 'utf8')
  } catch {
    return []
  }
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as { method?: string; params?: { input?: { type?: string; text?: string }[] } })
    .filter((each) => each.method === 'turn/start')
    .map((each) => (each.params?.input ?? []).flatMap((item) => (item.type === 'text' && item.text !== undefined ? [item.text] : [])).join('\n'))
}

/**
 * One Session of `vendor` in the Project, on its real driver over its fake; `masking` read at each message. A second one
 * with `resume` stands for a restart of worfy: a new registry and a new store over the same file. UNBEGUN and
 * DIED_IN_TURN are the script of its first process alone: the next one plays SCRIPT, or the resumed thread on Codex.
 */
function harness(vendor: VendorId, masking: MaskingSettings | null, script = SCRIPT, resume?: string) {
  const store = new MaskingStore(join(scratch, 'data', 'masking', 'store.json'))
  const copiesDir = join(scratch, 'data', 'attachments', 'masked')
  const claudeTexts: string[] = []
  let claudeStarts = 0
  const dies = script === UNBEGUN || script === DIED_IN_TURN
  /** The script of the next app-server: until it got a message, a dying one's is its first. */
  const codexScript = (): string => {
    if (dies && codexTurnTexts(log).length === codexBefore) return script
    if (resume !== undefined || script === DIED_IN_TURN) return CODEX_RESUMED
    return script === REFUSED ? REFUSED : SCRIPT
  }
  const permissions: unknown[] = []
  const claude = claudeSessions(
    fakeQueryFactory({
      scriptsDir: AGENT_SCRIPTS,
      script: () => (dies && claudeStarts++ > 0 ? SCRIPT : script),
      record: (call) => {
        if (call.kind === 'message') claudeTexts.push(call.text)
        if (call.kind === 'permission') permissions.push(call.result)
      },
    }),
  )
  const log = join(scratch, 'codex.log')
  const codexBefore = codexTurnTexts(log).length
  const codex = codexSessions(() =>
    Promise.resolve({
      runtime: { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch },
      appPath: REPO_ROOT,
      clientVersion: '9.9.9',
      env: { ...process.env, WORFY_CODEX_SCRIPT: codexScript(), WORFY_CODEX_LOG: log },
      spawnProcess: (_file: string, args: readonly string[], spawnOptions: SpawnOptions): ChildProcess => {
        const child = spawn(scriptNode(), args, spawnOptions)
        children.push(child)
        return child
      },
      log: () => undefined,
    }),
  )
  const registry = new SessionRegistry({ sessionsOf: (each) => (each === 'claude' ? claude : codex) }, undefined, undefined, {}, null, {
    settings: (cwd) => (cwd === repo ? masking : null),
    store,
    copiesDir,
  })
  registries.push(registry)
  const events: AgentEvent[] = []
  const session = registry.start(repo, resume, (_id, event) => events.push(event), undefined, undefined, undefined, vendor)
  /** What the driver gave its agent, message by message. */
  const sent = (): string[] => (vendor === 'claude' ? [...claudeTexts] : codexTurnTexts(log).slice(codexBefore))
  const results = (): number => events.filter((event) => event.type === 'result').length
  /** Sends and waits for the turn's end. */
  const turn = async (send: () => void): Promise<void> => {
    const before = results()
    send()
    await vi.waitFor(() => expect(results()).toBe(before + 1), { timeout: ANSWER_MS })
  }
  /** The Session's table as the store keeps it, under the Vendor's id of the Session. */
  const table = () => store.table({ vendor, id: session.sdkId ?? session.id })
  return { registry, session, store, copiesDir, events, sent, turn, table, answered: () => permissions }
}

type Harness = ReturnType<typeof harness>

/** A Card the Session last edited: its `session.ask` goes to that Session, through Session.send. */
function cardOf(h: Harness): CardAsk {
  const node: LayoutNode = { id: 'card-1', kind: CARD_KIND, x: 0, y: 0, w: 300, h: 200, hidden: false, locked: false, pinned: false, tags: [], data: { lastEditor: h.session.id } }
  return new CardAsk({
    nodes: () => [node],
    sessions: () => [h.session.info()],
    orchestrator: () => Promise.reject(new Error('the Card goes to its last editor in this test')),
    cardTitle: () => Promise.resolve('Deploy notes'),
    refuseUnattended: () => undefined,
    send: (sessionId, text) => void h.registry.get(sessionId).send(text),
  })
}

/** A text file outside the Project with the key in it: an attachment worfy copied, as attach() makes it. */
function attachedFile(name: string, text: string): { kind: 'file'; name: string; path: string; size: number; copied: boolean } {
  const dir = join(scratch, 'outside')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, name)
  writeFileSync(path, text)
  return { kind: 'file', name, path, size: statSync(path).size, copied: true }
}

/** The input field, a Card and an attachment: three turns, each with the key. */
async function threeInputs(h: Harness) {
  await h.turn(() => h.session.send(`deploy with ${KEY} and ${NPM_KEY} for ${CLIENT}`))
  const card = cardOf(h)
  const asked = await card.prepare(PROJECT, 'card-1', `rotate ${KEY} today`)
  await h.turn(() => card.finish(PROJECT, asked.askId, true))
  const file = attachedFile('notes.txt', `token=${KEY}\nclient: ${CLIENT}\n`)
  await h.turn(() => h.session.send(`already masked: ${MASKED_KEY}`, [file]))
  return { file }
}

describe.each(['claude', 'codex'] as const)('Session.send masks every text for the agent on %s', (vendor) => {
  it('a key from the input field, a Card and an attachment reaches the driver only as placeholders; masked text passes as it is', async () => {
    const h = harness(vendor, SECRETS)
    const { file } = await threeInputs(h)
    const sent = h.sent()
    expect(sent).toHaveLength(3)
    for (const text of sent) for (const value of [KEY, NPM_KEY, CLIENT]) expect(text).not.toContain(value)
    expect(sent[0]).toContain(`deploy with ${MASKED_KEY} and ‹API_KEY_2› for ‹WORD_1›`)
    // One value keeps one placeholder for the whole Session, whichever input brought it.
    expect(sent[1]).toContain(`Message from Card "Deploy notes" (card-1):\n\nrotate ${MASKED_KEY} today`)
    expect(sent[2]).toContain(`already masked: ${MASKED_KEY}`)
    // The attachment: a masked copy in worfy's data folder, the file the person attached as it was.
    const copy = /Attached files: (\S+)/u.exec(sent[2]!)?.[1]
    expect(copy).toBeDefined()
    expect(copy!.startsWith(h.copiesDir)).toBe(true)
    expect(readFileSync(copy!, 'utf8')).toBe(`token=${MASKED_KEY}\nclient: ‹WORD_1›\n`)
    expect(readFileSync(file.path, 'utf8')).toBe(`token=${KEY}\nclient: ${CLIENT}\n`)
    // The real values stay in the Session's table, under the Vendor's id of the Session: the first message's too,
    // masked before Codex named its thread.
    expect(h.table().valueOf(MASKED_KEY)).toBe(KEY)
    expect(h.table().valueOf('‹API_KEY_2›')).toBe(NPM_KEY)
    expect(h.table().valueOf('‹WORD_1›')).toBe(CLIENT)
  })

  it('every event of the Session carries only placeholders: prompts and answers', async () => {
    const h = harness(vendor, SECRETS)
    await threeInputs(h)
    const all = JSON.stringify(h.events)
    for (const value of [KEY, NPM_KEY, CLIENT]) expect(all).not.toContain(value)
    const prompts = h.events.flatMap((event) => (event.type === 'prompt' ? [event.text] : []))
    expect(prompts).toEqual([`deploy with ${MASKED_KEY} and ‹API_KEY_2› for ‹WORD_1›`, `Message from Card "Deploy notes" (card-1):\n\nrotate ${MASKED_KEY} today`, `already masked: ${MASKED_KEY}`])
    // The agent's answer names the placeholder it was given, and the event passes it on as it is.
    expect(all).toContain(`First answer: kept ${MASKED_KEY} as it is.`)
  })

  it('the line about placeholders goes with the first masked message of the Session, and only with it', async () => {
    const h = harness(vendor, SECRETS)
    await h.turn(() => h.session.send('hello, nothing hidden here'))
    await h.turn(() => h.session.send(`deploy with ${KEY}`))
    await h.turn(() => h.session.send(`and again ${KEY}`))
    const sent = h.sent()
    expect(sent.map((text) => text.includes(MODEL_LINE))).toEqual([false, true, false])
    expect(sent[1]).toBe(`deploy with ${MASKED_KEY}\n\n${MODEL_LINE}`)
    expect(sent[2]).toBe(`and again ${MASKED_KEY}`)
    // The line is for the model: the Session's view shows the message as it was masked.
    expect(JSON.stringify(h.events)).not.toContain(MODEL_LINE)
  })

  it("the Project's path and a leading slash command stay as they are in any message, a word of the own list in them", async () => {
    const h = harness(vendor, { level: 'secrets', ownWords: [CLIENT, 'repo', 'notes'] })
    await h.turn(() => h.session.send(`/notes-check ${repo}/src/app.ts for the repo of ${CLIENT}`))
    expect(h.sent()[0]).toContain(`${repo}/src/app.ts for the ‹WORD_1› of ‹WORD_2›`)
    expect(h.events.flatMap((event) => (event.type === 'prompt' ? [event.text] : []))).toEqual([`/notes-check ${repo}/src/app.ts for the ‹WORD_1› of ‹WORD_2›`])
  })

  it('with Masking off the text reaches the driver as before and nothing is written to the store', async () => {
    const h = harness(vendor, { level: 'off', ownWords: [CLIENT] })
    const file = attachedFile('notes.txt', `token=${KEY}\n`)
    // A text that looks masked already is not noted either.
    await h.turn(() => h.session.send(`deploy with ${KEY} for ${CLIENT} as ‹API_KEY_7›`, [file]))
    expect(h.sent()).toEqual([`deploy with ${KEY} for ${CLIENT} as ‹API_KEY_7›\n\nAttached files: ${file.path}`])
    expect(h.table().snapshot()).toEqual({ values: {}, foreign: [], byHand: [] })
    expect(() => statSync(join(scratch, 'data', 'masking', 'store.json'))).toThrow()
  })
})

describe.each(['claude', 'codex'] as const)('a password of YAML, JSON and code (worfy-polish ticket 475) on %s', (vendor) => {
  const value = DOTTED_PASSWORDS[0]

  it('reaches the driver only as a placeholder, in every row of the table of hidden ones', async () => {
    const h = harness(vendor, SECRETS)
    const rows = [...HIDDEN_PAIRS.map((row) => [...row, value] as const), ...HIDDEN_LINES.map((row, i) => [...row, MARKED_PASSWORDS[i % MARKED_PASSWORDS.length]!] as const)]
    // Three turns are all the script has: a third of the rows in each, an empty line and a word between two of them.
    const text = (part: number): string => rows.filter((_, i) => i % 3 === part).map(([name, row, password]) => `${name}:\n\n${withPassword(row, password)}\n\nend`).join('\n')
    for (const part of [0, 1, 2]) await h.turn(() => h.session.send(text(part)))
    const got = h.sent().join('\n')
    expect(got).toContain('password: ‹PASSWORD_1›')
    expect([...DOTTED_PASSWORDS, ...MARKED_PASSWORDS].filter((each) => got.includes(each) || JSON.stringify(h.events).includes(each))).toEqual([])
    expect(h.table().valueOf('‹PASSWORD_1›')).toBe(value)
  })

  it('reaches the driver as a placeholder that stands for the password alone, and one with a `*` too (worfy-polish ticket 487)', async () => {
    const h = harness(vendor, SECRETS)
    await h.turn(() => h.session.send(`**\`password\`: ${value}**\n\npassword: |\n  Summer*\n\npassword: |\n  Kq9x.Wm4z"]`))
    expect(h.sent().map((text) => text.replace(`\n\n${MODEL_LINE}`, ''))).toEqual(['**`password`: ‹PASSWORD_1›**\n\npassword: |\n  ‹PASSWORD_2›\n\npassword: |\n  ‹PASSWORD_3›"]'])
    expect(h.table().snapshot().values).toEqual({ '‹PASSWORD_1›': value, '‹PASSWORD_2›': 'Summer*', '‹PASSWORD_3›': 'Kq9x.Wm4z' })
  })

  it('leaves code and ordinary text as they are, in every row of the table of visible ones', async () => {
    const h = harness(vendor, SECRETS)
    const text = VISIBLE_PAIRS.map(([name, row]) => `${name}:\n\n${row}\n\nend`).join('\n')
    await h.turn(() => h.session.send(text))
    expect(h.sent()).toEqual([text])
  })
})

it.each(['claude', 'codex'] as const)('a new Session on %s whose table the disk refuses goes on, and a placeholder keeps its value (worfy-polish ticket 475)', async (vendor) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const h = harness(vendor, SECRETS)
  // Codex names its thread only with the first turn: the table moves to that id then. Claude Code goes by the id it is given.
  const own = h.session.id
  const saveTable = h.store.saveTable.bind(h.store)
  const save = vi.spyOn(h.store, 'saveTable').mockImplementation((of, table, lineGiven) => {
    if (of.id !== own) throw new Error('ENOSPC')
    saveTable(of, table, lineGiven)
  })
  await h.turn(() => h.session.send(`deploy with ${KEY}`))
  save.mockRestore()
  await h.turn(() => h.session.send(`and ${NPM_KEY}, then ${KEY}`))
  expect(h.sent().map((text) => text.replace(`\n\n${MODEL_LINE}`, ''))).toEqual([`deploy with ${MASKED_KEY}`, `and ‹API_KEY_2›, then ${MASKED_KEY}`])
  expect(new MaskingStore(join(scratch, 'data', 'masking', 'store.json')).table({ vendor, id: h.session.sdkId! }).snapshot().values).toEqual({ [MASKED_KEY]: KEY, '‹API_KEY_2›': NPM_KEY })
  expect(warn.mock.calls.some(([text]) => String(text).includes('could not save the table'))).toBe(vendor === 'codex')
  expect(JSON.stringify(warn.mock.calls.map((call) => call.map(String)))).not.toContain(KEY)
})

describe('an answer typed into "Other" of a question (worfy-polish ticket 290)', () => {
  /** A Session that has asked its question; answers what the agent was given for it. */
  async function asked(masking: MaskingSettings) {
    const h = harness('claude', masking, 'question')
    h.session.send('which one')
    await vi.waitFor(() => expect(h.events.some((event) => event.type === 'question_request')).toBe(true), { timeout: ANSWER_MS })
    const request = h.events.find((event) => event.type === 'question_request')!
    const answer = async (selected: string[], other: string | null): Promise<unknown> => {
      expect(h.session.answerQuestion(request.requestId, [{ selected, other }])).toBe(true)
      await vi.waitFor(() => expect(h.events.some((event) => event.type === 'result')).toBe(true), { timeout: ANSWER_MS })
      return h.answered().map((given) => Object.values((given as { updatedInput: { answers: Record<string, string> } }).updatedInput.answers))
    }
    return { h, answer }
  }

  it('reaches the agent masked by the rules of the Session, in every event too, and its values stay in the Session’s table', async () => {
    const { h, answer } = await asked(SECRETS)
    expect(await answer([], `/${CLIENT}: ${KEY} of ${CLIENT}`)).toEqual([[`/‹WORD_1›: ${MASKED_KEY} of ‹WORD_1›`]])
    const all = JSON.stringify(h.events)
    for (const value of [KEY, CLIENT, MODEL_LINE]) expect(all).not.toContain(value)
    expect(all).toContain(MASKED_KEY)
    expect(h.table().valueOf(MASKED_KEY)).toBe(KEY)
  })

  it('a picked label reaches the agent as it wrote it, and an answer goes as typed with Masking off', async () => {
    const picked = await asked({ level: 'secrets', ownWords: ['sqlite'] })
    expect(await picked.answer(['SQLite'], null)).toEqual([['SQLite']])
    const off = await asked({ level: 'off' })
    expect(await off.answer([], `use ${KEY}`)).toEqual([[`use ${KEY}`]])
  })
})

describe.each(['claude', 'codex'] as const)('what Session.send keeps as it is on %s', (vendor) => {
  it('a kept name inside a key does not keep the key: the key is masked whole', async () => {
    // An Epic named `api`, kept by Ship ticket or Run wave for the whole Session, and a key with `api` inside it.
    const h = harness(vendor, SECRETS)
    h.session.keepUnmasked(['api'])
    const key = `gh${'p'}_X${'api'}${'7Rv2Lm9Q'.repeat(4)}`
    await h.turn(() => h.session.send(`use ${key} for the api`))
    expect(h.sent()[0]).toContain(`use ${MASKED_KEY} for the api`)
    expect(h.sent()[0]).not.toContain(key)
  })

  it('a message or an attachment that starts with a path keeps no value in it: only a slash command name stays', async () => {
    const h = harness(vendor, { level: 'secrets', ownWords: [CLIENT, 'worfy'] })
    const file = attachedFile('grep.txt', `/var/log/app.log:3:token=${KEY}\n`)
    await h.turn(() => h.session.send(`/var/log/app.log:3:token=${KEY}`, [file]))
    await h.turn(() => h.session.send(`/tmp/x?k=${KEY}`))
    await h.turn(() => h.session.send(`/worfy:epic-wave tickets 03 of epic ${CLIENT}`))
    const sent = h.sent()
    for (const text of sent) expect(text).not.toContain(KEY)
    expect(sent[0]).toContain(`/var/log/app.log:3:token=${MASKED_KEY}`)
    const copy = /Attached files: (\S+)/u.exec(sent[0]!)?.[1]
    expect(readFileSync(copy!, 'utf8')).toBe(`/var/log/app.log:3:token=${MASKED_KEY}\n`)
    expect(sent[1]).toContain(`/tmp/x?k=${MASKED_KEY}`)
    expect(sent[2]).toBe('/worfy:epic-wave tickets 03 of epic ‹WORD_1›')
  })

  it('a message sent while a turn runs waits in the queue masked and reaches the driver masked', async () => {
    const h = harness(vendor, SECRETS)
    h.session.send('first, nothing hidden here')
    expect(h.session.send(`then rotate ${KEY}`)).toBe('queued')
    const queued = JSON.stringify(h.session.queued())
    expect(queued).toContain(`then rotate ${MASKED_KEY}`)
    expect(queued).not.toContain(KEY)
    await vi.waitFor(() => expect(h.events.filter((event) => event.type === 'result')).toHaveLength(2), { timeout: ANSWER_MS })
    const queueEvents = JSON.stringify(h.events.filter((event) => event.type === 'queue'))
    expect(queueEvents).toContain(`then rotate ${MASKED_KEY}`)
    expect(queueEvents).not.toContain(KEY)
    expect(h.sent()[1]).toContain(`then rotate ${MASKED_KEY}`)
    expect(h.sent()[1]).not.toContain(KEY)
  })

  // worfy-polish ticket 359: what a sender of comments knows its message by.
  it('says the text of a message as the queue and the prompt event have it, the lines of its attachments aside', async () => {
    const h = harness(vendor, SECRETS)
    const said: string[] = []
    const onText = (text: string) => void said.push(text)
    const file = attachedFile('notes.txt', 'plain')
    const before = h.events.filter((event) => event.type === 'result').length
    h.session.send(`deploy with ${KEY}`, [file], { onText })
    h.session.send(`for ${CLIENT}`, [], { onText })
    await vi.waitFor(() => expect(h.events.filter((event) => event.type === 'result').length).toBe(before + 2), { timeout: ANSWER_MS })
    expect(said).toEqual([`deploy with ${MASKED_KEY}`, 'for ‹WORD_1›'])
    const prompts = h.events.flatMap((event) => (event.type === 'prompt' ? [typedText(event.text)] : []))
    expect(prompts).toEqual(said)
    // A new Session's first turn is no other conversation: Codex names its thread, Claude Code keeps the id it was given.
    expect(h.events.flatMap((event) => (event.type === 'renamed' ? [event.newConversation] : []))).toEqual(vendor === 'codex' ? [false] : [])
    const queued = h.events.flatMap((event) => (event.type === 'queue' ? event.items.map((item) => item.text) : []))
    expect(queued).toContain(said[1])
  })

  it('a key glued to a slash command name is masked; the name of a real command stays', async () => {
    const h = harness(vendor, { level: 'secrets', ownWords: ['worfy'] })
    await h.turn(() => h.session.send(`/x:${KEY} what is it`))
    await h.turn(() => h.session.send(`/${KEY} what is it`))
    await h.turn(() => h.session.send('/worfy:epic-wave tickets 03 of epic x'))
    const sent = h.sent()
    for (const text of sent) expect(text).not.toContain(KEY)
    expect(sent[0]).toContain(`/x:${MASKED_KEY} what is it`)
    expect(sent[1]).toBe(`/${MASKED_KEY} what is it`)
    expect(sent[2]).toBe('/worfy:epic-wave tickets 03 of epic x')
  })

  it('a text file that is not UTF-8 (Latin-1, no NUL byte) is masked into a copy too', async () => {
    const h = harness(vendor, SECRETS)
    const dir = join(scratch, 'outside')
    mkdirSync(dir, { recursive: true })
    const path = join(dir, 'prices.csv')
    // `é` is one byte in Latin-1, which is not UTF-8.
    writeFileSync(path, Buffer.from(`café;${KEY}\n`, 'latin1'))
    const file = { kind: 'file' as const, name: 'prices.csv', path, size: statSync(path).size, copied: true }
    await h.turn(() => h.session.send('the prices', [file]))
    const sent = h.sent()[0]!
    expect(sent).not.toContain(path)
    const copy = /Attached files: (\S+)/u.exec(sent)?.[1]
    expect(copy!.startsWith(h.copiesDir)).toBe(true)
    expect(readFileSync(copy!, 'utf8')).toBe(`café;${MASKED_KEY}\n`)
  })

  it('the name of the copy is masked as its text is, the extension kept; the message shows the person the real name (worfy-polish ticket 311)', async () => {
    const h = harness(vendor, { level: 'secretsContacts', ownWords: [CLIENT] })
    const email = 'anna.made-up@example.com'
    const files = [
      attachedFile(`${CLIENT} report.txt`, `client: ${CLIENT}\n`),
      attachedFile(`${email}.csv`, `key;${KEY}\n`),
      // A value that takes the end of the name in is masked whole.
      attachedFile(`notes for ${CLIENT.toLowerCase()} bob@example.com`, `key;${KEY}\n`),
      attachedFile('plain.txt', `key;${KEY}\n`),
    ]
    await h.turn(() => h.session.send('four files', files))
    const sent = h.sent()[0]!
    const names = /Attached files: (.*)/u.exec(sent)![1]!.split(', ').map((path) => [dirname(dirname(path)) === h.copiesDir, basename(path)])
    expect(names).toEqual([
      [true, '‹WORD_1› report.txt'],
      [true, '‹EMAIL_1›.csv'],
      [true, 'notes for ‹WORD_1› ‹EMAIL_2›'],
      [true, 'plain.txt'],
    ])
    const copy = /Attached files: (.*?), /u.exec(sent)![1]!
    expect(readFileSync(copy, 'utf8')).toBe('client: ‹WORD_1›\n')
    const shown = h.events.flatMap((event) => (event.type === 'prompt' ? (event.attachments ?? []) : []))
    expect(shown.map((each) => each.name)).toEqual(files.map((file) => file.name))
    expect(h.table().valueOf('‹EMAIL_2›')).toBe('bob@example.com')
  })

  it("worfy's own copy of a file with a value in its name alone gets a copy with the name masked, byte for byte; a file of the Project keeps its path", async () => {
    const h = harness(vendor, SECRETS)
    const text = attachedFile(`${CLIENT} plan.txt`, 'nothing hidden here\n')
    const pdf = attachedFile(`${CLIENT} contract.pdf`, '')
    const bytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x0a])
    writeFileSync(pdf.path, bytes)
    const own = { ...attachedFile(`${CLIENT} notes.md`, 'nothing hidden here\n'), copied: false }
    await h.turn(() => h.session.send('three files', [text, pdf, own]))
    const sent = h.sent()[0]!
    const paths = /Attached files: (.*)/u.exec(sent)![1]!.split(', ')
    expect(paths.map((path) => basename(path))).toEqual(['‹WORD_1› plan.txt', '‹WORD_1› contract.pdf', `${CLIENT} notes.md`])
    expect(readFileSync(paths[0]!, 'utf8')).toBe('nothing hidden here\n')
    expect(readFileSync(paths[1]!).equals(bytes)).toBe(true)
    expect(paths[2]).toBe(own.path)
    // Its only placeholder stands in a path: the model is told what it means all the same.
    expect(sent).toContain(MODEL_LINE)
  })

  it('a name the placeholders make too long for the disk is cut before its extension, never inside a placeholder', async () => {
    const h = harness(vendor, { level: 'secrets', ownWords: ['ab'] })
    const file = attachedFile(`${'ab '.repeat(60)}end.txt`, `key;${KEY}\n`)
    await h.turn(() => h.session.send('one file', [file]))
    const name = basename(/Attached files: (.*)/u.exec(h.sent()[0]!)![1]!)
    expect(name).toMatch(/^(?:‹WORD_1› ?)+\.txt$/u)
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255)
    expect(Buffer.byteLength(name)).toBeGreaterThan(230)
  })

  it('a UTF-16 text file with a BOM is masked into a copy; a file with NUL bytes and no BOM goes as it is', async () => {
    const h = harness(vendor, SECRETS)
    const dir = join(scratch, 'outside')
    mkdirSync(dir, { recursive: true })
    const text = `token=${KEY}\n`
    // What Windows PowerShell 5 `>` writes: UTF-16LE with the BOM FF FE; and the big-endian form, FE FF.
    const le = join(dir, 'le.txt')
    writeFileSync(le, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]))
    const be = join(dir, 'be.txt')
    writeFileSync(be, Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le').swap16()]))
    const binary = join(dir, 'data.bin')
    writeFileSync(binary, Buffer.from(text, 'utf16le'))
    const files = [le, be, binary].map((path) => ({ kind: 'file' as const, name: basename(path), path, size: statSync(path).size, copied: true }))
    await h.turn(() => h.session.send('three files', files))
    const sent = h.sent()[0]!
    expect(sent).not.toContain(le)
    expect(sent).not.toContain(be)
    expect(sent).toContain(binary)
    const copies = [...sent.matchAll(/(\S+[\\/](?:le|be)\.txt)/gu)].map((match) => match[1]!)
    expect(copies).toHaveLength(2)
    for (const copy of copies) {
      expect(copy.startsWith(h.copiesDir)).toBe(true)
      expect(readFileSync(copy, 'utf8')).toBe(`token=${MASKED_KEY}\n`)
    }
  })

  it('a binary file with a NUL byte goes as it is, though its ASCII part holds a key: no copy is written', async () => {
    const h = harness(vendor, SECRETS)
    const dir = join(scratch, 'outside')
    mkdirSync(dir, { recursive: true })
    // A PDF or a zip with a key in plain ASCII inside it: read as text and masked, it would reach the agent broken.
    // One file has its NUL byte first, the other only between ASCII parts: any NUL byte makes a file binary.
    const first = join(dir, 'first.bin')
    const firstBytes = Buffer.concat([Buffer.from([0x00]), Buffer.from(`token=${KEY}\n`)])
    writeFileSync(first, firstBytes)
    const middle = join(dir, 'middle.bin')
    const middleBytes = Buffer.concat([Buffer.from(`token=${KEY}\n`), Buffer.from([0x00]), Buffer.from('trailer\n')])
    writeFileSync(middle, middleBytes)
    const files = [first, middle].map((path) => ({ kind: 'file' as const, name: basename(path), path, size: statSync(path).size, copied: true }))
    await h.turn(() => h.session.send('two files', files))
    const sent = h.sent()[0]!
    expect(sent).toContain(first)
    expect(sent).toContain(middle)
    expect(sent).not.toContain(h.copiesDir)
    expect(readFileSync(first).equals(firstBytes)).toBe(true)
    expect(readFileSync(middle).equals(middleBytes)).toBe(true)
  })

  it('a text attachment up to 4 MB is masked; a larger one is left out with a notice, and the message goes', async () => {
    const h = harness(vendor, SECRETS)
    const line = `${'x'.repeat(63)}\n`
    // Just under and just over 4 MB: the limit Session.send masks at once in main (the worfy-perf budget).
    const big = attachedFile('big.log', `token=${KEY}\n${line.repeat(64 * 1024 - 2)}`)
    const huge = attachedFile('huge.log', `token=${KEY}\n${line.repeat(64 * 1024 + 2)}`)
    expect(big.size).toBeLessThan(4 * 2 ** 20)
    expect(huge.size).toBeGreaterThan(4 * 2 ** 20)
    await h.turn(() => h.session.send('two logs', [big, huge]))
    const sent = h.sent()[0]!
    expect(sent).not.toContain(big.path)
    expect(sent).not.toContain(huge.path)
    const copy = /Attached files: (\S+)/u.exec(sent)?.[1]
    expect(copy!.startsWith(h.copiesDir)).toBe(true)
    expect(readFileSync(copy!, 'utf8').startsWith(`token=${MASKED_KEY}\n`)).toBe(true)
    expect(JSON.stringify(h.events.filter((event) => event.type === 'notice'))).toContain('huge.log was left out of the message')
    // Nothing left to send: the message is refused with the notice, and the driver gets nothing.
    expect(() => h.session.send('', [huge])).toThrow('huge.log was left out of the message')
    expect(h.sent()).toHaveLength(1)
  })

  it('a masked copy that cannot be written leaves the file out with a notice: the message goes, the original never', async () => {
    const h = harness(vendor, SECRETS)
    // The copies' folder cannot be made: a file stands where its parent should be.
    mkdirSync(join(scratch, 'data'), { recursive: true })
    writeFileSync(join(scratch, 'data', 'attachments'), '')
    const file = attachedFile('notes.txt', `token=${KEY}\n`)
    await h.turn(() => h.session.send(`see the notes, ${CLIENT}`, [file]))
    expect(h.sent()[0]).toContain('see the notes, ‹WORD_1›')
    expect(h.sent()[0]).not.toContain(file.path)
    expect(JSON.stringify(h.events.filter((event) => event.type === 'notice'))).toContain('notes.txt was left out of the message')
  })
})

describe.each(['claude', 'codex'] as const)('Send as is of the input field (worfy-prompt-privacy ticket 06) on %s', (vendor) => {
  /** The key pasted into the input field of the Session: its placeholder, the value in the Session's table. */
  function pasted(h: Harness, text: string): string {
    const masking = h.session.inputMasking()
    if (masking === null) throw new Error('the Session masks nothing')
    return masking.masker.paste(text, masking.id)
  }

  it('opens the value only in what the driver gets: the prompt event keeps the placeholder', async () => {
    const h = harness(vendor, SECRETS)
    const text = pasted(h, `rotate ${KEY} and ${NPM_KEY}`)
    expect(text).not.toContain(KEY)
    await h.turn(() => h.session.send(text, [], { reveal: [MASKED_KEY] }))
    expect(h.sent()[0]).toContain(`rotate ${KEY} and ‹API_KEY_2›`)
    const prompts = JSON.stringify(h.events.filter((event) => event.type === 'prompt'))
    expect(prompts).toContain(`rotate ${MASKED_KEY} and ‹API_KEY_2›`)
    expect(prompts).not.toContain(KEY)
  })

  it('the agent gets each spelling of an own word as it was pasted, and one placeholder for all when they stay masked (worfy-polish ticket 427)', async () => {
    const h = harness(vendor, SECRETS)
    const spellings = `ask ${CLIENT}, ${CLIENT.toLowerCase()} and ${CLIENT.toUpperCase()}`
    const text = pasted(h, spellings)
    expect(text).toBe('ask ‹WORD_1›, ‹WORD_2› and ‹WORD_3›')
    await h.turn(() => h.session.send(text, [], { reveal: ['‹WORD_1›', '‹WORD_2›', '‹WORD_3›'] }))
    expect(h.sent()[0]).toBe(spellings)
    expect(JSON.stringify(h.events).toLowerCase()).not.toContain(CLIENT.toLowerCase())
    await h.turn(() => h.session.send(text))
    expect(h.sent()[1]).toBe(`ask ‹WORD_1›, ‹WORD_1› and ‹WORD_1›\n\n${MODEL_LINE}`)
  })

  it('a queued message keeps the placeholder in the queue and its events; the driver gets the value when it goes', async () => {
    const h = harness(vendor, SECRETS)
    const text = pasted(h, `then rotate ${KEY}`)
    h.session.send('first, nothing hidden here')
    expect(h.session.send(text, [], { reveal: [MASKED_KEY] })).toBe('queued')
    expect(JSON.stringify(h.session.queued())).not.toContain(KEY)
    await vi.waitFor(() => expect(h.events.filter((event) => event.type === 'result')).toHaveLength(2), { timeout: ANSWER_MS })
    expect(JSON.stringify(h.events.filter((event) => event.type === 'queue' || event.type === 'prompt'))).not.toContain(KEY)
    expect(h.sent()[1]).toContain(`then rotate ${KEY}`)
  })

  it("a queued message handed to the Session that replaces its own (a fresh relaunch) opens nothing by the new Session's table", async () => {
    const h = harness(vendor, SECRETS)
    const text = pasted(h, `then rotate ${KEY}`)
    h.session.send('first, nothing hidden here')
    expect(h.session.send(text, [], { reveal: [MASKED_KEY] })).toBe('queued')
    const taken = h.session.handOverQueue()
    const next = h.registry.start(repo, undefined, () => undefined, undefined, undefined, undefined, vendor)
    await vi.waitFor(() => expect(next.state).toBe('idle'), { timeout: ANSWER_MS })
    // The new Session's own table gives the same placeholder to another value.
    const masking = next.inputMasking()
    if (masking === null) throw new Error('the Session masks nothing')
    expect(masking.masker.paste(`old ${NPM_KEY}`, masking.id)).toBe(`old ${MASKED_KEY}`)
    next.adoptQueue(taken)
    await vi.waitFor(() => expect(h.sent().some((each) => each.includes('then rotate'))).toBe(true), { timeout: ANSWER_MS })
    const handed = h.sent().find((each) => each.includes('then rotate'))
    expect(handed).toContain(`then rotate ${MASKED_KEY}`)
    expect(handed).not.toContain(NPM_KEY)
    expect(handed).not.toContain(KEY)
  })

  it('the shield at Secrets in a Project with Masking off masks the message and gives the line about placeholders', async () => {
    const h = harness(vendor, { level: 'off', ownWords: [] })
    await h.turn(() => h.session.send(`rotate ${KEY}`, [], { override: { level: 'secrets', mode: 'mask' } }))
    expect(h.sent()[0]).toContain(`rotate ${MASKED_KEY}`)
    expect(h.sent()[0]).toContain(MODEL_LINE)
  })
})

describe.each(['claude', 'codex'] as const)('the line for the model after a restart (worfy-polish ticket 306) on %s', (vendor) => {
  /** The Vendor's id of the Session, once it has closed: what a Resume names. */
  function closed(h: Harness): string {
    const id = h.session.sdkId
    if (id === null) throw new Error('the Session has no id yet')
    h.registry.closeAll()
    return id
  }
  const again = (id: string): Harness => harness(vendor, SECRETS, SCRIPT, id)
  const field = (h: Harness): NonNullable<ReturnType<Harness['session']['inputMasking']>> => {
    const masking = h.session.inputMasking()
    if (masking === null) throw new Error('the Session masks nothing')
    return masking
  }

  it.each([
    ['a paste', (h: Harness) => field(h).masker.paste(`rotate ${KEY}`, field(h).id), `rotate ${MASKED_KEY}`],
    ['Mask on a selection', (h: Harness) => `ask ${field(h).masker.maskPiece('Nightjar', field(h).id)}`, 'ask ‹SECRET_1›'],
  ])('%s of before the restart: the first message with a placeholder has the line, the preview too, and no later one', async (_what, mask, draft) => {
    const before = harness(vendor, SECRETS)
    await before.turn(() => before.session.send('hello, nothing hidden here'))
    expect(mask(before)).toBe(draft)

    const h = again(closed(before))
    expect(field(h).masker.preview(draft, field(h).id)).toBe(`${draft}\n\n${MODEL_LINE}`)
    await h.turn(() => h.session.send(draft))
    await h.turn(() => h.session.send(`and ${draft}`))
    expect(h.sent()).toEqual([`${draft}\n\n${MODEL_LINE}`, `and ${draft}`])

    const last = again(closed(h))
    expect(field(last).masker.preview(draft, field(last).id)).toBe(draft)
    await last.turn(() => last.session.send(draft))
    expect(last.sent()).toEqual([draft])
  })

  it('a new Session, whose table goes under the id of its Vendor after the first message had the line, gets it once', async () => {
    const before = harness(vendor, SECRETS)
    await before.turn(() => before.session.send(`deploy with ${KEY}`))
    expect(before.sent()).toEqual([`deploy with ${MASKED_KEY}\n\n${MODEL_LINE}`])
    // A value found later is saved with the rest.
    field(before).masker.paste(NPM_KEY, field(before).id)
    expect(before.table().valueOf('‹API_KEY_2›')).toBe(NPM_KEY)

    const h = again(closed(before))
    await h.turn(() => h.session.send(`and again ${KEY}`))
    expect(h.sent()).toEqual([`and again ${MASKED_KEY}`])
  })

  it('the agent dies before it begins the turn of the message with the line: the message has the line when it goes again, and the next one not', async () => {
    const h = harness(vendor, SECRETS, UNBEGUN)
    const { masker, id } = field(h)
    h.session.send(`deploy with ${KEY}`)
    await vi.waitFor(() => expect(h.session.state).toBe('error'), { timeout: ANSWER_MS })
    expect(h.session.queued()).toMatchObject({ items: [{ text: `deploy with ${MASKED_KEY}` }], paused: true })
    // Due in the store too: worfy may close before the message goes again.
    expect(h.store.lineDue({ vendor, id: id! })).toBe(true)
    expect(masker.preview(`and ${KEY}`, id)).toContain(MODEL_LINE)

    await h.turn(() => h.session.sendQueued())
    await h.turn(() => h.session.send(`and again ${KEY}`))
    const withLine = `deploy with ${MASKED_KEY}\n\n${MODEL_LINE}`
    expect(h.sent()).toEqual([withLine, withLine, `and again ${MASKED_KEY}`])
    expect(h.store.lineDue({ vendor, id: h.session.sdkId! })).toBe(false)
  })

  it('the agent dies in the turn of the message with the line: the next message has no second one', async () => {
    const h = harness(vendor, SECRETS, DIED_IN_TURN)
    h.session.send(`deploy with ${KEY}`)
    await vi.waitFor(() => expect(h.session.state).toBe('error'), { timeout: ANSWER_MS })
    expect(h.session.queued().items).toEqual([])
    expect(h.store.lineDue({ vendor, id: h.session.sdkId! })).toBe(false)
    await h.turn(() => h.session.send(`and again ${KEY}`))
    expect(h.sent()).toEqual([`deploy with ${MASKED_KEY}\n\n${MODEL_LINE}`, `and again ${MASKED_KEY}`])
  })

  it('a paste between the message with the line and the start of its turn, then a restart: the line is still due', async () => {
    const before = harness(vendor, SECRETS)
    await before.turn(() => before.session.send('hello, nothing hidden here'))
    before.session.send(`deploy with ${KEY}`)
    // The line went with the message, and no event of the agent was read since.
    expect(field(before).masker.preview(MASKED_KEY, field(before).id)).toBe(MASKED_KEY)
    expect(field(before).masker.paste(NPM_KEY, field(before).id)).toBe('‹API_KEY_2›')

    const h = again(closed(before))
    expect(field(h).masker.preview('ask ‹API_KEY_2›', field(h).id)).toBe(`ask ‹API_KEY_2›\n\n${MODEL_LINE}`)
  })
})

describe('another conversation of the Session has the line too (worfy-polish ticket 427)', () => {
  const lines = (h: Harness): boolean[] => h.sent().map((text) => text.includes(MODEL_LINE))
  /** The Vendor's id of the Session, which it closes: what a Resume names. */
  const quit = (h: Harness): string => {
    const id = h.session.sdkId!
    h.registry.closeAll()
    return id
  }
  /** A turn of the message with KEY, /clear, which begins conversation `cleared-1`. */
  async function cleared(): Promise<Harness> {
    const h = harness('claude', SECRETS, 'masking-clear')
    await h.turn(() => h.session.send(`deploy with ${KEY}`))
    expect(h.store.lineDue({ vendor: 'claude', id: h.session.sdkId! })).toBe(false)
    await h.turn(() => h.session.send('/clear'))
    expect(h.session.sdkId).toBe('cleared-1')
    return h
  }

  it('after /clear the next message with a placeholder has the line, the value its placeholder, and no later message the line', async () => {
    const h = await cleared()
    await h.turn(() => h.session.send(`and again ${KEY}`))
    await h.turn(() => h.session.send(`once more ${KEY}`))
    expect(lines(h)).toEqual([true, false, true, false])
    expect(h.sent()[2]).toBe(`and again ${MASKED_KEY}\n\n${MODEL_LINE}`)
    // Given in the new conversation, and so after a restart.
    const again = harness('claude', SECRETS, SCRIPT, quit(h))
    await again.turn(() => again.session.send(`still ${KEY}`))
    expect(again.sent()).toEqual([`still ${MASKED_KEY}`])
  })

  it('worfy restarts right after /clear: the first message with a placeholder has the line, once', async () => {
    const h = await cleared()
    expect(h.store.lineDue({ vendor: 'claude', id: 'cleared-1' })).toBe(true)
    const again = harness('claude', SECRETS, SCRIPT, quit(h))
    await again.turn(() => again.session.send(`and again ${KEY}`))
    await again.turn(() => again.session.send(`once more ${KEY}`))
    expect(again.sent()).toEqual([`and again ${MASKED_KEY}\n\n${MODEL_LINE}`, `once more ${MASKED_KEY}`])
  })

  it('a message with a placeholder that begins the new conversation itself: its line counts there, and no second one goes', async () => {
    const h = harness('claude', SECRETS, 'masking-clear')
    await h.turn(() => h.session.send('hello, nothing hidden here'))
    const first = h.session.sdkId!
    await h.turn(() => h.session.send(`deploy with ${KEY}`))
    expect(h.session.sdkId).toBe('cleared-1')
    // The conversation before never got it: resumed one day, it has the line due.
    expect(h.store.lineDue({ vendor: 'claude', id: first })).toBe(true)
    await h.turn(() => h.session.send(`and again ${KEY}`))
    expect(lines(h)).toEqual([false, true, false])
    expect(h.store.lineDue({ vendor: 'claude', id: 'cleared-1' })).toBe(false)
    const again = harness('claude', SECRETS, SCRIPT, quit(h))
    await again.turn(() => again.session.send(`still ${KEY}`))
    expect(again.sent()).toEqual([`still ${MASKED_KEY}`])
  })
})

it('what a Subagent writes for a Linked machine over a /clear is masked by the values that machine\u2019s events were (worfy-polish ticket 482)', async () => {
  const PASSWORD = ['Tr0uKq', 'N9wXe2'].join('')
  const h = harness('claude', SECRETS, 'masking-clear')
  const heard: { sessionId: string; event: AgentEvent }[] = []
  const linked = { id: 'link:alpha/1', send: (_channel: string, payload: unknown) => void heard.push(payload as (typeof heard)[number]) }
  const sink = everyClientSink((send) => send(linked), () => h.registry)
  const writes = (text: string): AgentEvent => ({ type: 'delta', kind: 'text', text, parentToolUseId: 'agent-1' })

  // The Session itself has masked nothing: the output of a tool alone brought the password.
  await h.turn(() => h.session.send('hello, nothing hidden here'))
  const before = h.session.id
  sink(before, { type: 'tool_result', toolUseId: 't1', content: `DB_PASSWORD=${PASSWORD}`, isError: false, parentToolUseId: null })
  sink(before, writes(`first\nlog in with ${PASSWORD.slice(0, 5)}`))
  await h.turn(() => h.session.send('/clear'))
  expect(h.session.id).toBe('cleared-1')
  sink('cleared-1', { type: 'renamed', from: before, newConversation: true })
  sink('cleared-1', writes(`${PASSWORD.slice(5)} now\nlast\n`))
  sink('cleared-1', { type: 'text', text: `log in with ${PASSWORD} now`, messageId: 'm1', parentToolUseId: 'agent-1', synthetic: false })
  expect(heard.map(({ event }) => event).flatMap((event) => (event.type === 'tool_result' ? [event.content] : event.type === 'delta' || event.type === 'text' ? [event.text] : []))).toEqual([
    'DB_PASSWORD=\u2039PASSWORD_1\u203a',
    'first\nlog in with \u2039PASSWORD_1\u203a now\n',
    'log in with \u2039PASSWORD_1\u203a now',
  ])
})

describe.each(['claude', 'codex'] as const)('an ordinary word a detector could take for a secret (worfy-polish ticket 512) on %s', (vendor) => {
  const CODE = "export type IntegrationSecretPart = 'access' | 'refresh' | 'client'"

  /** What a Linked machine hears of the events of `h`, and a text of the agent's. */
  function linkedTo(h: Harness) {
    const heard: AgentEvent[] = []
    const linked = { id: 'link:alpha/1', send: (_channel: string, payload: unknown) => void heard.push((payload as { event: AgentEvent }).event) }
    const sink = everyClientSink((send) => send(linked), () => h.registry)
    const hears = (event: AgentEvent): string => {
      sink(h.session.id, event)
      const last = heard.at(-1)
      return last?.type === 'text' || last?.type === 'prompt' ? last.text : last?.type === 'tool_result' ? String(last.content) : ''
    }
    return {
      result: (content: string): string => hears({ type: 'tool_result', toolUseId: 't1', content, isError: false, parentToolUseId: null }),
      says: (text: string): string => hears({ type: 'text', text, messageId: 'm1', parentToolUseId: null, synthetic: false }),
      asks: (text: string): string => hears({ type: 'prompt', text }),
    }
  }

  it('the agent read the code: its next answer and the message of the person have "Full access" as it is, on both Machines', async () => {
    const h = harness(vendor, SECRETS)
    const to = linkedTo(h)
    await h.turn(() => h.session.send('hello, nothing hidden here'))
    expect(to.result(CODE)).toBe(CODE)
    expect(to.says('Full access is the default')).toBe('Full access is the default')
    await h.turn(() => h.session.send('Full access please'))
    expect(h.sent()[1]).toBe('Full access please')
    const prompts = h.events.flatMap((event) => (event.type === 'prompt' ? [event.text] : []))
    expect(prompts.at(-1)).toBe('Full access please')
    expect(to.asks('Full access please')).toBe('Full access please')
    expect(h.table().snapshot().values).toEqual({})
  })

  it('a plain word is hidden beside its name and stays in every other text; one a person hid is hidden in all of them', async () => {
    const h = harness(vendor, SECRETS)
    const to = linkedTo(h)
    const masking = () => h.session.inputMasking()!
    // Before the first turn already.
    expect(masking().masker.paste("API_KEY='meadow'", masking().id)).toBe("API_KEY='‹SECRET_1›'")
    expect(to.says('over the meadow')).toBe('over the meadow')
    expect(masking().masker.maskPiece('sunshine', masking().id)).toBe('‹SECRET_2›')
    expect(to.says('sunshine over the meadow')).toBe('‹SECRET_2› over the meadow')
    await h.turn(() => h.session.send("API_KEY='meadow' for the meadow"))
    expect(h.sent()[0]).toContain("API_KEY='‹SECRET_1›' for the meadow")
    expect(to.result("API_KEY='meadow'")).toBe("API_KEY='‹SECRET_1›'")
    expect(to.says('sunshine over the meadow')).toBe('‹SECRET_2› over the meadow')
    // After a restart too.
    const id = h.session.sdkId!
    h.registry.closeAll()
    registries = registries.filter((each) => each !== h.registry)
    expect(linkedTo(harness(vendor, SECRETS, SCRIPT, id)).says('sunshine over the meadow')).toBe('‹SECRET_2› over the meadow')
  })
})

describe.each(['claude', 'codex'] as const)('a new id before the first turn (worfy-polish ticket 482) on %s', (vendor) => {
  const FIRST = ['Tr0uKq', 'N9wXe2'].join('')
  const SECOND = ['Wm4zLp', 'B7cRt5'].join('')
  const linkedTo = (h: Harness) => (text: string): string => textForLinked(h.registry, { id: h.session.id, cwd: repo }, (mask) => mask(text))

  it('the process dies, and the next one gets a new id: a Linked machine that reads before its init sees no value open after it', async () => {
    const h = harness(vendor, SECRETS, UNBEGUN)
    const read = linkedTo(h)
    const first = h.session.id
    h.session.send('hello, nothing hidden here')
    await vi.waitFor(() => expect(h.session.state).toBe('error'), { timeout: ANSWER_MS })
    expect(read(`DB_PASSWORD=${FIRST}`)).toBe('DB_PASSWORD=\u2039PASSWORD_1\u203a')

    const before: string[] = []
    const stop = h.registry.observe((id, event) => {
      if (event.type !== 'renamed' || event.from !== first) return
      expect(h.session.id).toBe(id)
      before.push(read(`DB_PASSWORD=${SECOND}`), read(`log in with ${FIRST} or ${SECOND}`))
    })
    await h.turn(() => h.session.sendQueued())
    stop()
    expect(before).toEqual(['DB_PASSWORD=\u2039PASSWORD_2\u203a', 'log in with \u2039PASSWORD_1\u203a or \u2039PASSWORD_2\u203a'])
    expect(h.session.id).not.toBe(first)
    expect(read(`now ${SECOND}`)).toBe('now \u2039PASSWORD_2\u203a')
    expect(read(`and ${FIRST}`)).toBe('and \u2039PASSWORD_1\u203a')
    // A message of the person's has the same names, and the agent gets no value.
    await h.turn(() => h.session.send(`DB_PASSWORD=${SECOND}`))
    expect(h.sent().at(-1)).toContain('DB_PASSWORD=\u2039PASSWORD_2\u203a')
  })

  it('what a Linked machine read before the first init keeps its placeholder, when no message was masked', async () => {
    const h = harness(vendor, SECRETS)
    const read = linkedTo(h)
    expect(read(`DB_PASSWORD=${FIRST}`)).toBe('DB_PASSWORD=\u2039PASSWORD_1\u203a')
    await h.turn(() => h.session.send('hello, nothing hidden here', [], { override: { level: 'off', mode: 'mask' } }))
    expect(read(`DB_PASSWORD=${SECOND}`)).toBe('DB_PASSWORD=\u2039PASSWORD_2\u203a')
    expect(read(`log in with ${FIRST}`)).toBe('log in with \u2039PASSWORD_1\u203a')
  })
})

it('Codex refuses the turn of the message with the line and lives on: the same message sent again has the line, the next one not (worfy-polish ticket 306)', async () => {
  const h = harness('codex', SECRETS, REFUSED)
  const due = (): boolean => h.store.lineDue({ vendor: 'codex', id: h.session.sdkId ?? h.session.id })
  await h.turn(() => h.session.send(`deploy with ${KEY}`))
  expect(h.events.filter((event) => event.type === 'result')).toMatchObject([{ isError: true, error: expect.stringContaining('Input exceeds the maximum length') }])
  expect(h.events.some((event) => event.type === 'init')).toBe(false)
  expect(due()).toBe(true)

  await h.turn(() => h.session.send(`deploy with ${KEY}`))
  expect(due()).toBe(false)
  await h.turn(() => h.session.send(`and again ${KEY}`))
  const withLine = `deploy with ${MASKED_KEY}\n\n${MODEL_LINE}`
  expect(h.sent()).toEqual([withLine, withLine, `and again ${MASKED_KEY}`])
})

describe.each(['claude', 'codex'] as const)('Autopilot with Masking on %s', (vendor) => {
  it("the Epic's, a Ticket's and a branch's name and the Project's path stay as they are; the journal keeps only placeholders", async () => {
    // Every identifier holds a word of the own list: the Epic `demo`, Ticket 01-ticket-1, branch demo/01, the
    // Project's folder `repo`. The client's name elsewhere in the text is masked, and so is the key.
    const h = faultRun({
      vendor,
      ...(vendor === 'codex' ? { codexScripts: ['turn', 'autopilot-wave', 'resume'] } : {}),
      masking: { level: 'secrets', ownWords: [CLIENT, EPIC, 'ticket', 'repo'] },
      runWave: (root) => `/epic-wave tickets {tickets} of epic {epic}\n${CLIENT} asks: read ${root}/.scratch/{epic}/issues/01-ticket-1.md on branch {epic}/01 with ${KEY}`,
    })
    // After the Wave, no Wave is ready: the run asks the Orchestrator to process the gate queue (as the machine that
    // serves it), with a text of its template that holds the key and the client's name too. On Claude Code only: the
    // fake app-server's Wave script has one turn, and the journal line is written before any driver sees the text.
    const gate = vendor === 'claude'
    if (gate) h.launcher.autopilotGateQueue = () => Promise.resolve(`/worfy:gate-queue for ${CLIENT} with ${KEY}`)
    expect(await h.start()).toEqual({ refusal: null })
    // The Wave's turn is found by its masked prompt: the run sees it finish.
    await until(() => h.kinds(1).includes('wave-finished'), 'Wave 1 to finish', ms(10_000))
    if (gate) await until(() => h.kinds(1).includes('gate-queue'), 'the gate queue to be sent', ms(10_000))
    await h.autopilot.forceStop(PROJECT)
    if (gate) expect(h.journal(1).find((event) => event.kind === 'gate-queue')).toMatchObject({ text: `/worfy:gate-queue for ‹WORD_1› with ${MASKED_KEY}` })

    const wave = h.messages().find((text) => text.includes('/epic-wave'))
    expect(wave).toBeDefined()
    expect(wave).toContain(`/epic-wave tickets 01, 02 of epic ${EPIC}\n‹WORD_1› asks: read ${h.repo}/.scratch/${EPIC}/issues/01-ticket-1.md on branch ${EPIC}/01 with ${MASKED_KEY}`)
    for (const text of h.messages()) {
      expect(text).not.toContain(KEY)
      expect(text).not.toContain(CLIENT)
    }
    const journal = h.journals().join('\n')
    expect(journal).not.toContain(KEY)
    expect(journal).not.toContain(CLIENT)
    expect(h.journal(1).find((event) => event.kind === 'wave-started')).toMatchObject({ text: expect.stringContaining(`with ${MASKED_KEY}`) as unknown })
  })
})

it('Autopilot: with a damaged settings.json of the Project the Wave does not go, and the run stops with the reason (worfy-polish ticket 427)', async () => {
  const settingsDir = join(scratch, 'project-data')
  const file = settingsPath(settingsDir)
  mkdirSync(settingsDir, { recursive: true })
  writeFileSync(file, '{"masking": {"level": "allPers')
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const words = new MaskingStore(join(scratch, 'words.json'))
  const h = faultRun({ masking: () => projectMaskingSettings(settingsDir, PROJECT, words) })
  expect(await h.start()).toEqual({ refusal: null })
  await until(() => h.state().status === 'stopped', 'the run to stop', ms(10_000))
  expect(h.messages()).toEqual([])
  const why = /Not sent: worfy could not read the Masking settings of the Project: settings\.json was damaged and is kept as settings\.json\.unreadable-/u
  expect(h.state()).toMatchObject({ reason: 'send-failed', message: expect.stringMatching(why) as unknown })
})

describe('Autopilot when one read of the Masking settings fails (worfy-polish ticket 427)', () => {
  /** The error of a file another program holds for a moment. */
  const busy = (): Error => Object.assign(new Error('EBUSY: resource busy or locked, open'), { code: 'EBUSY' })

  it.each([1, 2])('read %i alone refused by the system: the Wave goes masked, and the run sees its turn end', async (refused) => {
    let reads = 0
    const h = faultRun({
      masking: () => {
        reads += 1
        if (reads === refused) throw busy()
        return SECRETS
      },
    })
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => h.kinds(1).includes('wave-finished'), 'Wave 1 to finish', ms(10_000))
    expect(reads).toBeGreaterThan(refused)
    await h.autopilot.forceStop(PROJECT)
  })

  it('the run knows its turns by the text that went, not by a second masking of it, which may come out otherwise', async () => {
    vi.spyOn(Session.prototype, 'agentText').mockReturnValue(NOT_SHOWN)
    const h = faultRun({ masking: SECRETS })
    h.launcher.autopilotGateQueue = () => Promise.resolve(`/worfy:gate-queue with ${KEY}`)
    expect(await h.start()).toEqual({ refusal: null })
    await until(() => h.state().status === 'stopped', 'the run to end after the turn of the gate queue', ms(20_000))
    expect(h.kinds(1)).toEqual(expect.arrayContaining(['wave-finished', 'gate-queue', 'run-stopped']))
    expect(h.journal(1).find((event) => event.kind === 'wave-started')).toMatchObject({ text: expect.stringContaining('/epic-wave') as unknown })
    expect(h.messages().some((text) => text.includes(`/worfy:gate-queue with ${MASKED_KEY}`))).toBe(true)
  })
})
