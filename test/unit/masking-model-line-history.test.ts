// worfy-habits ticket 04: MODEL_LINE, the line Masking adds for the model at the end of the first masked message of a
// Session (src/main/agent/session/masking.ts), is cut where the agent's record of the user's message becomes a `notice`
// of kind `user` — a Claude Code transcript, a Codex thread, the Flight Recorder's prompts — so the person sees their own
// text when the history is opened again. Only from the end of a message Masking gave the line: the same sentence
// anywhere else is the person's. The live echo in the chat's store: test/unit/masking-model-line-echo.test.tsx.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MODEL_LINE } from '../../src/main/agent/session/masking'
import { copyTranscript } from '../../src/main/vendors/claude/fork-copy'
import { codexHistorySessions, codexTranscript } from '../../src/main/vendors/codex/history'
import type { Thread } from '../../src/main/vendors/codex/protocol/ts/v2/Thread'
import { wavePromptTimes } from '../../src/shared/flight-recorder/from-transcript'
import { mainThreadEvents, parseTranscriptLines } from '../../src/shared/transcript/parse'
import { removeTestTree } from '../remove'

const OWN = 'deploy with ‹API_KEY_1›'
const WITH_LINE = `${OWN}\n\n${MODEL_LINE}`
/** The owner's words that happen to hold the sentence, not at the end. */
const IN_THE_MIDDLE = `${OWN}\n\n${MODEL_LINE}\n\nwhat does this line mean?`
/** A slash command as Claude Code records it, its arguments with the line Masking added. */
const COMMAND_RECORD = `<command-message>ship</command-message>\n<command-name>/ship</command-name>\n<command-args>${WITH_LINE}</command-args>`

const SESSION = 'f0000000-0000-4000-8000-0000000000a1'
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`

type Json = Record<string, unknown>
const userRecord = (n: number, content: unknown): Json => ({
  type: 'user',
  uuid: uuid(n),
  parentUuid: n === 1 ? null : uuid(n - 1),
  sessionId: SESSION,
  timestamp: `2026-12-21T10:00:0${n}.000Z`,
  cwd: '/p',
  isSidechain: false,
  message: { role: 'user', content },
})
const assistantRecord = (n: number, text: string): Json => ({
  type: 'assistant',
  uuid: uuid(n),
  parentUuid: uuid(n - 1),
  sessionId: SESSION,
  timestamp: `2026-12-21T10:00:0${n}.000Z`,
  cwd: '/p',
  isSidechain: false,
  message: { id: `msg_${n}`, model: 'claude-opus-5', role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } },
})

/** What a chat shows of the user's messages read from Claude Code's transcript lines. */
const claudeSaid = (lines: readonly string[]): string[] =>
  mainThreadEvents(parseTranscriptLines(lines)).flatMap((event) => (event.type === 'notice' && event.kind === 'user' ? [event.text] : []))
const claudeUser = (content: unknown): string[] => claudeSaid([JSON.stringify(userRecord(1, content))])

describe('a Claude Code transcript', () => {
  it('shows the owner text of a message the model got with MODEL_LINE at its end', () => {
    expect(claudeUser(WITH_LINE)).toEqual([OWN])
    expect(claudeUser([{ type: 'text', text: WITH_LINE }])).toEqual([OWN])
  })

  it('cuts the line before the attachment lines worfy writes after it, and a message of the line alone to nothing', () => {
    const events = mainThreadEvents(parseTranscriptLines([JSON.stringify(userRecord(1, `${WITH_LINE}\n\nAttached files: /tmp/a.txt`))]))
    expect(events).toMatchObject([{ type: 'notice', kind: 'user', text: OWN, attachments: [{ name: 'a.txt' }] }])
    expect(claudeUser(`${MODEL_LINE}\n\nAttached files: /tmp/a.txt`)).toEqual([''])
  })

  it('leaves a message without the line, and the line anywhere but at the end, as they are', () => {
    expect(claudeUser(OWN)).toEqual([OWN])
    expect(claudeUser(IN_THE_MIDDLE)).toEqual([IN_THE_MIDDLE])
    expect(claudeUser(`${OWN} ${MODEL_LINE}`)).toEqual([`${OWN} ${MODEL_LINE}`])
  })

  it('leaves the sentence as the last paragraph of a message Masking gave no line: no placeholder, no attached file', () => {
    expect(claudeUser(`what does this mean?\n\n${MODEL_LINE}`)).toEqual([`what does this mean?\n\n${MODEL_LINE}`])
  })

  it('shows a slash command whose arguments the model got with the line without it', () => {
    const events = mainThreadEvents(parseTranscriptLines([JSON.stringify(userRecord(1, COMMAND_RECORD))]))
    expect(events).toMatchObject([{ type: 'command', name: '/ship', args: OWN }])
    // The placeholder may be in the command's name alone: the line was then all its arguments.
    const named = `<command-name>/x:‹API_KEY_1›</command-name>\n<command-args>${MODEL_LINE}</command-args>`
    expect(mainThreadEvents(parseTranscriptLines([JSON.stringify(userRecord(1, named))]))).toMatchObject([{ type: 'command', name: '/x:‹API_KEY_1›', args: '' }])
    // Without a placeholder anywhere Masking gave no line: the arguments are the person's.
    const plain = `<command-name>/ask</command-name>\n<command-args>why?\n\n${MODEL_LINE}</command-args>`
    expect(mainThreadEvents(parseTranscriptLines([JSON.stringify(userRecord(1, plain))]))).toMatchObject([{ type: 'command', args: `why?\n\n${MODEL_LINE}` }])
  })
})

describe('the Flight Recorder', () => {
  it('finds the masked prompt of a Wave, typed or a slash command, by the text the person sent', () => {
    const lines = [JSON.stringify(userRecord(1, WITH_LINE)), JSON.stringify(assistantRecord(2, 'done')), JSON.stringify(userRecord(3, COMMAND_RECORD))]
    expect(wavePromptTimes(lines, OWN)).toEqual(['2026-12-21T10:00:01.000Z'])
    expect(wavePromptTimes(lines, `/ship ${OWN}`)).toEqual(['2026-12-21T10:00:03.000Z'])
  })
})

/** A thread of `thread/read` with one user message whose text inputs are `texts`. */
function codexThread(texts: readonly string[], preview = ''): Thread {
  return {
    id: 'thr_1',
    sessionId: 'ses_thr_1',
    forkedFromId: null,
    parentThreadId: null,
    preview,
    ephemeral: false,
    section: null,
    sectionEnteredAt: null,
    projectId: null,
    historyMode: 'legacy',
    modelProvider: 'openai',
    model: 'gpt-5.5-codex',
    reasoningEffort: null,
    createdAt: 1793000000,
    updatedAt: 1793000060,
    recencyAt: null,
    status: { type: 'notLoaded' },
    path: null,
    cwd: '/p',
    cliVersion: '0.166.0',
    originator: 'worfy',
    source: 'appServer',
    threadSource: null,
    agentNickname: null,
    agentRole: null,
    gitInfo: null,
    name: null,
    turns: [
      {
        id: 'turn_1',
        rootTurnId: null,
        itemsView: 'full',
        status: 'completed',
        error: null,
        startedAt: 1793000000,
        completedAt: 1793000060,
        durationMs: 60000,
        items: [{ type: 'userMessage', id: 'u1', clientId: null, content: texts.map((text) => ({ type: 'text', text, text_elements: [] })) }],
      },
    ],
  } as unknown as Thread
}
const codexSaid = (texts: readonly string[]): string[] =>
  codexTranscript(codexThread(texts)).flatMap(({ event }) => (event.type === 'notice' && event.kind === 'user' ? [event.text] : []))

describe('a Codex thread', () => {
  it('shows the owner text of a message the model got with MODEL_LINE at its end, the attachment lines kept', () => {
    expect(codexSaid([WITH_LINE])).toEqual([OWN])
    expect(codexSaid([`${WITH_LINE}\n\nAttached files: /tmp/a.txt`])).toEqual([`${OWN}\n\nAttached files: /tmp/a.txt`])
  })

  it('leaves a message without the line, and the line anywhere but at the end, as they are', () => {
    expect(codexSaid([OWN])).toEqual([OWN])
    expect(codexSaid([IN_THE_MIDDLE])).toEqual([IN_THE_MIDDLE])
  })

  it('names a thread by its first message without the line', () => {
    const [session] = codexHistorySessions([codexThread([WITH_LINE], WITH_LINE)], '/p', 'darwin')
    expect(session?.title).toBe(OWN)
  })
})

describe('a Session made by Fork from here', () => {
  let scratch: string
  beforeEach(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-model-line-fork-')))
    // Where the SDK would look by itself: an empty folder of the test, never the real Claude home.
    mkdirSync(join(scratch, 'elsewhere'))
    vi.stubEnv('CLAUDE_CONFIG_DIR', join(scratch, 'elsewhere'))
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    removeTestTree(scratch)
  })

  it('shows the owner text of the masked message it copied, under its new id', async () => {
    const source = join(scratch, `${SESSION}.jsonl`)
    const records = [userRecord(1, WITH_LINE), assistantRecord(2, 'done'), userRecord(3, 'and now?'), assistantRecord(4, 'now this')]
    writeFileSync(source, records.map((each) => `${JSON.stringify(each)}\n`).join(''))
    const forked = await copyTranscript(source, SESSION, uuid(2), () => undefined)
    expect(forked).not.toBe(SESSION)
    const lines = readFileSync(join(scratch, `${forked}.jsonl`), 'utf8')
      .split('\n')
      .filter((line) => line !== '')
    expect(lines.join('\n')).toContain(MODEL_LINE)
    expect(claudeSaid(lines)).toEqual([OWN])
  })
})
