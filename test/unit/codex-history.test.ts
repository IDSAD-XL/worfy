// The pure parts of worfy-multi-vendor ticket 22: which threads of Codex's `thread/list` are a
// Project's past Sessions (by folder, on macOS, Linux and Windows) and where each was started; a thread
// of `thread/read` as transcript entries; the rows of a Codex Session's slash menu and what a message
// that starts with one of them sends. The app-server itself is the contract test's
// (test/contract/codex-history.test.ts, test/contract/codex-session.test.ts).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { oneLineTitle } from '../../src/main/claude-home/registry'
import { codexCommandOf, codexSlashCommands, CODEX_BUILT_IN_COMMANDS, slashName } from '../../src/main/vendors/codex/commands'
import { codexHistorySessions, codexOldTurn, codexTranscript } from '../../src/main/vendors/codex/history'
import { CodexItems, CUT_OFF_TEXT } from '../../src/main/vendors/codex/items'
import type { ServerNotification } from '../../src/main/vendors/codex/protocol/ts/ServerNotification'
import type { Thread } from '../../src/main/vendors/codex/protocol/ts/v2/Thread'
import type { SkillMetadata } from '../../src/main/vendors/codex/protocol/ts/v2/SkillMetadata'
import { userInput } from '../../src/main/vendors/codex/session'
import { externalActions } from '../../src/shared/agent/continue-plan'
import { agentEvent } from '../../src/shared/agent/events'

/** A thread as `thread/list` gives it, with the fields a test names. */
function thread(fields: Partial<Thread> & Pick<Thread, 'id' | 'cwd'>): Thread {
  return {
    sessionId: `ses_${fields.id}`,
    forkedFromId: null,
    parentThreadId: null,
    preview: '',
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
    cliVersion: '0.166.0',
    originator: 'worfy',
    source: 'appServer',
    threadSource: null,
    agentNickname: null,
    agentRole: null,
    gitInfo: null,
    name: null,
    turns: [],
    ...fields,
  } as Thread
}

const skill = (name: string, fields: Partial<SkillMetadata> = {}): SkillMetadata => ({
  name,
  description: `The ${name} skill.`,
  path: `/home/someone/.codex/skills/${name}/SKILL.md`,
  scope: 'user',
  enabled: true,
  pluginId: null,
  ...fields,
})

describe('the past Sessions of a Project, from thread/list', () => {
  it('keeps the threads of the folder and of the folders inside it, and none of a folder that only starts like it', () => {
    const threads = [
      thread({ id: 'root', cwd: '/p/proj' }),
      thread({ id: 'inside', cwd: '/p/proj/src/deep' }),
      thread({ id: 'sibling', cwd: '/p/proj-other' }),
      thread({ id: 'parent', cwd: '/p' }),
    ]
    expect(codexHistorySessions(threads, '/p/proj', 'darwin').map((each) => each.id)).toEqual(['root', 'inside'])
    expect(codexHistorySessions(threads, '/p/proj/', 'linux').map((each) => each.id)).toEqual(['root', 'inside'])
  })

  it('on Windows takes either separator and ignores case, as the file system does', () => {
    const threads = [
      thread({ id: 'same', cwd: 'C:\\Users\\Someone\\Proj' }),
      thread({ id: 'case', cwd: 'c:\\users\\someone\\proj\\src' }),
      thread({ id: 'slashes', cwd: 'C:/Users/Someone/Proj/test' }),
      thread({ id: 'other', cwd: 'C:\\Users\\Someone\\Proj2' }),
      thread({ id: 'drive', cwd: 'D:\\Users\\Someone\\Proj' }),
    ]
    expect(codexHistorySessions(threads, 'C:\\Users\\Someone\\Proj', 'win32').map((each) => each.id)).toEqual(['same', 'case', 'slashes'])
    // On macOS and Linux case counts.
    expect(codexHistorySessions([thread({ id: 'case', cwd: '/P/Proj' })], '/p/proj', 'darwin')).toEqual([])
  })

  it('compares the names in NFC: a folder named in NFD is the same folder', () => {
    const nfd = '/p/Cafe\u0301'
    expect(codexHistorySessions([thread({ id: 'nfd', cwd: nfd })], '/p/Café', 'darwin').map((each) => each.id)).toEqual(['nfd'])
  })

  it('names each by its title, else its first message; the time in ms; worfy\'s own by the originator', () => {
    const threads = [
      thread({ id: 'mine', cwd: '/p', originator: 'worfy', preview: 'Fix the build', updatedAt: 1793000060 }),
      thread({ id: 'cli', cwd: '/p', originator: 'codex_cli_rs', source: 'cli', name: 'Test walkthrough', preview: 'Explain the tests' }),
      thread({ id: 'unknown', cwd: '/p', originator: null, preview: '  ' }),
    ]
    expect(codexHistorySessions(threads, '/p', 'linux')).toEqual([
      { id: 'mine', cwd: '/p', title: 'Fix the build', updatedAt: 1793000060000, origin: 'worfy' },
      { id: 'cli', cwd: '/p', title: 'Test walkthrough', updatedAt: 1793000060000, origin: 'external' },
      { id: 'unknown', cwd: '/p', title: null, updatedAt: 1793000060000, origin: null },
    ])
  })

  // The lists cut it as a Claude Session's title is cut — one line, at most 200 characters, «…» at the end (worfy-polish
  // 51) — after masking it for a Linked machine (oneLineTitle in src/main/ipc/claude-home.ts, worfy-prompt-privacy 10).
  it('gives a long first message as the title on one line and whole, for the lists to cut it as a Claude Session\'s title', () => {
    const sentence = 'Create the folder /tmp/acc if it does not exist and tell me what is there.'
    const preview = `${sentence}\n\n${sentence} ${sentence} ${sentence}`
    const [long, named] = codexHistorySessions(
      [thread({ id: 'long', cwd: '/p', preview }), thread({ id: 'named', cwd: '/p', name: ' Two\nlines ', preview })],
      '/p',
      'linux',
    )
    expect(long?.title).toBe([sentence, sentence, sentence, sentence].join(' '))
    expect(oneLineTitle(long?.title ?? '')).toBe(`${[sentence, sentence, sentence].join(' ')}`.slice(0, 199) + '…')
    expect(named?.title).toBe('Two lines')
  })
})

describe('a thread of thread/read as transcript entries', () => {
  it('gives the user\'s messages, the thinking, the commands with their output and the answers, in order, with the time of their turn', () => {
    const read = thread({
      id: 'thr_1',
      cwd: '/p',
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
          items: [
            { type: 'userMessage', id: 'u1', clientId: null, content: [{ type: 'text', text: 'Fix the build', text_elements: [] }] },
            { type: 'reasoning', id: 'r1', summary: ['Looking at the lint output'], content: [] },
            { type: 'reasoning', id: 'r2', summary: [], content: [] },
            { type: 'commandExecution', id: 'c1', command: 'pnpm lint', commandActions: [], cwd: '/p', status: 'failed', exitCode: 1, aggregatedOutput: '1 problem\n', durationMs: 900 },
            { type: 'agentMessage', id: 'm1', text: 'The build is fixed.' },
            { type: 'contextCompaction', id: 'cc1' },
          ],
        },
        {
          id: 'turn_2',
          rootTurnId: null,
          itemsView: 'full',
          status: 'completed',
          error: null,
          startedAt: null,
          completedAt: null,
          durationMs: null,
          items: [{ type: 'userMessage', id: 'u2', clientId: null, content: [{ type: 'skill', name: 'triage', path: '/s/triage/SKILL.md' }] }],
        },
      ] as unknown as Thread['turns'],
    })
    const at = '2026-10-26T07:33:20.000Z'
    expect(codexTranscript(read)).toEqual([
      { uuid: 'u1', timestamp: at, sidechain: false, event: { type: 'notice', kind: 'user', text: 'Fix the build' } },
      { uuid: 'r1', timestamp: at, sidechain: false, event: { type: 'thinking', text: 'Looking at the lint output', messageId: 'r1', parentToolUseId: null } },
      { uuid: 'c1', timestamp: at, sidechain: false, event: { type: 'tool_use', id: 'c1', name: 'commandExecution', input: { command: 'pnpm lint', cwd: '/p' }, parentToolUseId: null } },
      { uuid: 'c1', timestamp: at, sidechain: false, event: { type: 'tool_result', toolUseId: 'c1', content: '1 problem\n', isError: true, parentToolUseId: null } },
      { uuid: 'm1', timestamp: at, sidechain: false, event: { type: 'text', text: 'The build is fixed.', messageId: 'm1', parentToolUseId: null, synthetic: false } },
      { uuid: 'cc1', timestamp: at, sidechain: false, event: { type: 'notice', kind: 'notification', text: 'Context compacted' } },
      { uuid: 'u2', sidechain: false, event: { type: 'notice', kind: 'user', text: '$triage', skills: ['triage'] } },
    ])
  })
})

// After a restart the message of a turn that failed stood with nothing under it.
describe('how a turn of thread/read ended (worfy-polish ticket 529)', () => {
  const steps = (name: string) =>
    readFileSync(join(import.meta.dirname, '..', 'fixtures', 'codex-messages', `${name}.jsonl`), 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line) as { notify?: string; expect?: string; params: { turn: Thread['turns'][number] & { error: { message: string }; completedAt: number } }; result: { thread: Thread } })
  const message = { type: 'userMessage', id: 'u1', clientId: null, content: [{ type: 'text', text: 'Reply with one word.', text_elements: [] }], startedAtMs: 1793682812000, completedAtMs: 1793682812000 }
  const ended = (turn: object, items: object[] = [message]) => codexTranscript(thread({ id: 'thr_1', cwd: '/p', turns: [{ ...turn, items }] as unknown as Thread['turns'] }))

  it('the failed turn of the live recording ends with its reason, as in the live chat, at the time it failed', () => {
    const turn = steps('turn-failed').find(({ notify }) => notify === 'turn/completed')!.params.turn
    const live = steps('turn-failed').flatMap(({ notify, params }) => (notify === undefined ? [] : [{ method: notify, params } as unknown as ServerNotification]))
    const items = new CodexItems({ threadId: () => 'thr_1', cwd: () => '/p', version: () => '0.166.0', model: () => 'model-a', preset: () => 'auto' })
    const said = live.flatMap((each) => items.take(each)).find((event) => event.type === 'result')
    const last = ended(turn).at(-1)
    expect(last?.event).toMatchObject({ type: 'result', isError: true, interrupted: false, error: (said as { error: string }).error })
    expect(last?.event).toMatchObject({ error: expect.stringContaining(turn.error.message) })
    expect(last).toMatchObject({ timestamp: new Date(turn.completedAt * 1000).toISOString(), sidechain: false })
  })

  it('an interrupted turn says so at the time it ended', () => {
    const turn = steps('interrupt').find(({ notify }) => notify === 'turn/completed')!.params.turn
    const entries = ended(turn)
    expect(entries.map(({ event }) => event.type)).toEqual(['notice', 'result'])
    expect(entries.at(-1)).toMatchObject({ timestamp: new Date(turn.completedAt * 1000).toISOString(), event: { interrupted: true, error: 'The turn was interrupted.' } })
  })

  // An app-server that does not run the turn reads it so: threads.jsonl, the turn inside the /review.
  describe('a turn whose end is not recorded: interrupted, with no end time and no error', () => {
    const open = { id: 'turn_1', rootTurnId: 'turn_1', status: 'interrupted', error: null, startedAt: 1793682811, completedAt: null, durationMs: null }
    const command = { type: 'commandExecution', id: 'c1', command: 'pnpm test', commandActions: [], cwd: '/p', exitCode: null, aggregatedOutput: null, durationMs: null, status: 'inProgress', startedAtMs: 1793682813000, completedAtMs: null }
    const review = { type: 'enteredReviewMode', id: 'r1', review: 'current changes', startedAtMs: 1793682811000, completedAtMs: 1793682811000 }
    const read = (...turns: object[]) => codexTranscript(thread({ id: 'thr_1', cwd: '/p', turns: turns as unknown as Thread['turns'] })).map(({ event }) => event)

    it('the last one may run in a terminal: no result, and its command runs', () => {
      expect(read({ ...open, items: [message, command] }).map(({ type }) => type)).toEqual(['notice', 'tool_use'])
    })

    it('one with a later turn was interrupted, at the time of its last item, and its command was cut off', () => {
      const later = { ...open, id: 'turn_2', rootTurnId: 'turn_2', status: 'completed', completedAt: 1793682900, items: [] }
      expect(read({ ...open, items: [message, command] }, later)).toMatchObject([{ type: 'notice' }, { type: 'tool_use' }, { type: 'tool_result', cutOff: true }, { type: 'result', interrupted: true }])
      expect(codexTranscript(thread({ id: 'thr_1', cwd: '/p', turns: [{ ...open, items: [message] }, later] as unknown as Thread['turns'] })).at(-1)?.timestamp).toBe(new Date(message.completedAtMs).toISOString())
    })

    it('one with an error has ended', () => {
      expect(read({ ...open, error: { message: 'Stopped.', codexErrorInfo: null, additionalDetails: null }, items: [message] }).at(-1)).toMatchObject({ type: 'result', interrupted: true })
    })

    it('the turn inside a /review runs while the review does, and its command was cut off once the review is over', () => {
      const inner = { ...open, id: 'turn_in', items: [command] }
      expect(read(inner, { ...open, items: [review] }).filter(({ type }) => type === 'tool_result' || type === 'result')).toEqual([])
      const over = { ...open, status: 'completed', completedAt: 1793682900, items: [review] }
      expect(read(inner, over).filter(({ type }) => type === 'tool_result' || type === 'result')).toMatchObject([{ type: 'tool_result', cutOff: true }])
    })

    // A command killed with worfy read as one that runs, until the next turn (worfy-polish ticket 601).
    describe('in a thread of worfy, whose Codex ends with worfy', () => {
      const LAST_SIGN = command.startedAtMs
      const ours = (startedAt: number | undefined, fields: Partial<Thread> = {}, turns: object[] = [{ ...open, items: [message, command] }]) =>
        codexTranscript(thread({ id: 'thr_1', cwd: '/p', originator: 'worfy', turns: turns as unknown as Thread['turns'], ...fields }), startedAt)
      const kinds = (entries: ReturnType<typeof ours>) => entries.map(({ event }) => event.type)

      it('the last turn with no sign since worfy started is over: its command was cut off, at the time of its last sign', () => {
        const entries = ours(LAST_SIGN + 1)
        expect(entries.map(({ event }) => event)).toMatchObject([{ type: 'notice' }, { type: 'tool_use' }, { type: 'tool_result', cutOff: true }, { type: 'result', interrupted: true }])
        expect(entries.at(-1)?.timestamp).toBe(new Date(LAST_SIGN).toISOString())
      })

      it('a sign since then, an unknown start of worfy, another program\'s thread and a turn with no time may run', () => {
        const runs = ['notice', 'tool_use']
        expect(kinds(ours(LAST_SIGN))).toEqual(runs)
        expect(kinds(ours(undefined))).toEqual(runs)
        expect(kinds(ours(LAST_SIGN + 1, { originator: 'codex_cli' }))).toEqual(runs)
        expect(kinds(ours(LAST_SIGN + 1, {}, [{ ...open, startedAt: null, items: [{ ...command, startedAtMs: undefined }] }]))).toEqual(['tool_use'])
      })

      it('the time Codex last touched the thread is no sign: a resume after the restart moves it', () => {
        expect(kinds(ours(LAST_SIGN + 1, { updatedAt: LAST_SIGN }))).toEqual(['notice', 'tool_use', 'tool_result', 'result'])
      })

      it('its old turn says so too: the call has no result and the turn an end', () => {
        const read = thread({ id: 'thr_1', cwd: '/p', originator: 'worfy', turns: [{ ...open, items: [message, command] }] as unknown as Thread['turns'] })
        const sections = (startedAt?: number) => codexOldTurn(read, { uuid: message.id }, startedAt).turn?.sections[0]
        expect(sections()?.calls[0]).toMatchObject({ end: null })
        expect(sections(LAST_SIGN + 1)?.calls[0]).toMatchObject({ isError: true, end: expect.any(Number) })
      })
    })

    describe('a Subagent still open in it', () => {
      const activity = (kind: string, ms: number) => ({ type: 'subAgentActivity', model: null, reasoningEffort: null, id: `act_${kind}`, kind, agentThreadId: 'thr_a', agentPath: '/root/parser', startedAtMs: ms, completedAtMs: ms })
      const lanes = (turns: object[], startedAt?: number) =>
        codexTranscript(thread({ id: 'thr_1', cwd: '/p', originator: 'worfy', turns: turns as unknown as Thread['turns'] }), startedAt)
          .flatMap(({ event, timestamp }) => (event.type === 'subagent' ? [[event.phase, event.status, timestamp]] : event.type === 'result' ? [['result', null, timestamp]] : []))
      const started = activity('started', 1793682813000)
      const at = new Date(1793682813000).toISOString()

      it('ends with an interrupted turn, before its result, and with the last turn of a dead thread', () => {
        const stopped = [['started', null, at], ['finished', 'stopped', at], ['result', null, at]]
        const cut = { ...open, items: [message, started] }
        expect(lanes([cut, { ...open, id: 'turn_2', rootTurnId: 'turn_2', status: 'completed', completedAt: 1793682900, items: [] }])).toEqual(stopped)
        expect(lanes([cut], 1793682813001)).toEqual(stopped)
        expect(lanes([cut])).toEqual(stopped.slice(0, 1))
      })

      it('works on after a turn that completed, until a later end, or for good in a dead thread', () => {
        const done = { ...open, status: 'completed', completedAt: 1793682820, items: [message, started] }
        expect(lanes([done])).toEqual([['started', null, at]])
        expect(lanes([done, { ...done, id: 'turn_2', rootTurnId: 'turn_2', items: [activity('completed', 1793682900000)] }], 1793682999000)).toEqual([
          ['started', null, at],
          ['finished', 'completed', new Date(1793682900000).toISOString()],
        ])
        expect(lanes([done], 1793682999000)).toEqual([['started', null, at], ['finished', 'stopped', new Date(1793682820000).toISOString()]])
      })

      // A message after the restart made the whole thread alive again, and with it a Subagent of the app-server that died.
      it('ends with the last turn before worfy started, though the thread went on since; one started since works on', () => {
        const done = { ...open, status: 'completed', completedAt: 1793682820, items: [message, started] }
        const quiet = { ...done, id: 'turn_2', rootTurnId: 'turn_2', startedAt: 1793682830, completedAt: 1793682840, items: [] }
        const since = { ...done, id: 'turn_3', rootTurnId: 'turn_3', startedAt: 1793683000, completedAt: 1793683010, items: [] }
        const RESTART = 1793682999000
        const stopped = [['started', null, at], ['finished', 'stopped', new Date(1793682840000).toISOString()]]
        expect(lanes([done, quiet, since], RESTART)).toEqual(stopped)
        expect(lanes([done, quiet, since, { ...since, id: 'turn_4', rootTurnId: 'turn_4' }], RESTART)).toEqual(stopped)
        // The same Subagent set working again since, and what it ends with then.
        const again = 1793683005000
        expect(lanes([done, quiet, { ...since, items: [activity('started', again)] }], RESTART)).toEqual([...stopped, ['started', null, new Date(again).toISOString()]])
        // Without the start of worfy nothing says that it died.
        expect(lanes([done, quiet, since])).toEqual(stopped.slice(0, 1))
      })
    })
  })

  it('the live recording of a whole thread: turns that completed, and the turn inside a /review, end with nothing', () => {
    const recorded = steps('threads').find((step) => step.expect === 'thread/read')!.result.thread
    expect(recorded.turns.some(({ status }) => status === 'interrupted')).toBe(true)
    expect(codexTranscript(recorded).filter(({ event }) => event.type === 'result')).toEqual([])
    // The same inner turn whose root is no review: a turn the person cut off.
    const inner = recorded.turns.find(({ status }) => status === 'interrupted') as Thread['turns'][number]
    expect(codexTranscript({ ...recorded, turns: [inner, recorded.turns[0]!] }).find(({ event }) => event.type === 'result')?.event).toMatchObject({ type: 'result', interrupted: true })
  })
})

// A command worfy was killed in the middle of read as one that ended, so a restart went on without a word of it.
describe('a call Codex never ended (worfy-polish ticket 504)', () => {
  const kinds = {
    commandExecution: { type: 'commandExecution', command: 'git push origin main', commandActions: [], cwd: '/p', exitCode: null, aggregatedOutput: null, durationMs: null },
    fileChange: { type: 'fileChange', changes: [{ path: 'a.md', kind: { type: 'add' }, diff: '' }] },
    mcpToolCall: { type: 'mcpToolCall', server: 'tracker', tool: 'close', arguments: { id: 1 }, result: null, error: null, durationMs: null },
  }
  const read = (item: object, status: string, over: { turn?: string; later?: boolean } = {}) =>
    codexTranscript(
      thread({
        id: 'thr_1',
        cwd: '/p',
        turns: [
          { id: 'turn_1', items: [{ ...item, id: 'c1', status, startedAtMs: 1793000001000, completedAtMs: null }], status: over.turn ?? 'interrupted', error: null, startedAt: 1793000000, completedAt: over.turn === undefined ? 1793000050 : null, durationMs: null },
          ...(over.later === true ? [{ id: 'turn_2', items: [], status: 'inProgress', error: null, startedAt: 1793000100, completedAt: null, durationMs: null }] : []),
        ] as unknown as Thread['turns'],
      }),
    )
      .map((entry) => entry.event)
      // How the turn ended is of the tests above.
      .filter((event) => event.type !== 'result')

  for (const [kind, item] of Object.entries(kinds)) {
    it(`${kind}: its end says it was cut off, and it counts as a call without a result`, () => {
      const events = read(item, 'inProgress')
      expect(events).toMatchObject([
        { type: 'tool_use', id: 'c1' },
        { type: 'tool_result', toolUseId: 'c1', isError: true, cutOff: true },
      ])
      expect(events[1]).toMatchObject({ content: expect.stringContaining(CUT_OFF_TEXT) })
      expect(agentEvent.parse(events[1])).toEqual(events[1])
      // A change of files is local, as every edit of a file is.
      if (kind !== 'fileChange') expect(externalActions(events)).toMatchObject([{ toolUseId: 'c1', done: false }])
    })

    for (const status of ['completed', 'failed', 'declined']) {
      it(`${kind}, ${status}: a result as before`, () => {
        const events = read(item, status)
        expect(events).toMatchObject([{ type: 'tool_use' }, { type: 'tool_result', isError: status !== 'completed' }])
        expect(events[1]).not.toHaveProperty('cutOff')
        expect(externalActions(events).filter((action) => !action.done)).toEqual([])
      })
    }
  }

  it('in the turn that runs now the call runs: no end at all; in an older turn Codex left open it was cut off', () => {
    const running = read(kinds.commandExecution, 'inProgress', { turn: 'inProgress' })
    expect(running).toMatchObject([{ type: 'tool_use', id: 'c1' }])
    expect(externalActions(running)).toMatchObject([{ done: false }])
    expect(read(kinds.commandExecution, 'inProgress', { turn: 'inProgress', later: true })).toMatchObject([{ type: 'tool_use' }, { cutOff: true }])
  })

  it('what it had put out so far stays, before the words', () => {
    expect(read({ ...kinds.commandExecution, aggregatedOutput: 'Writing objects\n' }, 'inProgress')[1]).toMatchObject({ content: `Writing objects\n${CUT_OFF_TEXT}` })
  })
})

describe('the slash menu of a Codex Session', () => {
  it('lists /compact and /review, then the enabled skills by name, each once, with their short description', () => {
    const rows = codexSlashCommands([
      skill('triage'),
      skill('release-notes', { interface: { shortDescription: 'Draft release notes', iconSmallUrl: null, iconLargeUrl: null } }),
      skill('off', { enabled: false }),
      skill('triage', { path: '/repo/.codex/skills/triage/SKILL.md' }),
      skill('compact'),
      skill('two words'),
      skill('team/triage'),
    ])
    expect(rows).toEqual([
      ...CODEX_BUILT_IN_COMMANDS,
      { name: 'release-notes', description: 'Draft release notes', argumentHint: '', kind: 'skill' },
      { name: 'triage', description: 'The triage skill.', argumentHint: '', kind: 'skill' },
    ])
    expect(CODEX_BUILT_IN_COMMANDS.map((row) => `${row.kind}:${row.name}`)).toEqual(['command:compact', 'command:review'])
  })

  it('reads the /name a message starts with', () => {
    expect(['/compact', '  /review focus', '/a:b x', 'no', '/', '//x', 'a /review'].map(slashName)).toEqual(['compact', 'review', 'a:b', null, null, null, null])
  })

  it('turns /compact, /review and a skill into what Codex runs; anything else is a plain message', () => {
    const skills = [skill('triage'), skill('off', { enabled: false })]
    const message = (text: string) => ({ text, attachments: [] })
    expect(codexCommandOf(message('/compact'), skills)).toEqual({ kind: 'compact' })
    expect(codexCommandOf(message('/compact now please'), skills)).toBeNull()
    expect(codexCommandOf(message('/review'), skills)).toEqual({ kind: 'review', target: { type: 'uncommittedChanges' } })
    expect(codexCommandOf(message('/review  the tests only '), skills)).toEqual({ kind: 'review', target: { type: 'custom', instructions: 'the tests only' } })
    expect(codexCommandOf(message('/triage the new ones'), skills)).toEqual({ kind: 'skill', name: 'triage', path: '/home/someone/.codex/skills/triage/SKILL.md', text: '$triage the new ones' })
    expect(codexCommandOf(message('/triage'), skills)).toMatchObject({ kind: 'skill', text: '$triage' })
    expect(codexCommandOf(message('/off'), skills)).toBeNull()
    expect(codexCommandOf(message('/model gpt-5'), skills)).toBeNull()
    expect(codexCommandOf(message('just text'), skills)).toBeNull()
  })

  it('sends a built-in command with attachments as a plain message, so nothing attached is dropped', () => {
    const attachments = [{ kind: 'file' as const, name: 'notes.md', path: '/p/notes.md', size: 10, copied: false }]
    expect(codexCommandOf({ text: '/review', attachments }, [])).toBeNull()
    expect(codexCommandOf({ text: '/triage', attachments }, [skill('triage')])).toMatchObject({ kind: 'skill' })
  })

  it('a skill goes as its $name in the text and a skill item after it', () => {
    const call = { kind: 'skill' as const, name: 'triage', path: '/s/triage/SKILL.md', text: '$triage the new ones' }
    expect(userInput({ text: '/triage the new ones', attachments: [] }, call)).toEqual([
      { type: 'text', text: '$triage the new ones', text_elements: [] },
      { type: 'skill', name: 'triage', path: '/s/triage/SKILL.md' },
    ])
    expect(userInput({ text: '/triage the new ones', attachments: [] })).toEqual([{ type: 'text', text: '/triage the new ones', text_elements: [] }])
  })

  it('a skill call keeps its attachments: each image before the text, the paths of the files in it', () => {
    const call = { kind: 'skill' as const, name: 'triage', path: '/s/triage/SKILL.md', text: '$triage the new ones' }
    const image = { kind: 'image' as const, name: 'shot.png', mediaType: 'image/png' as const, size: 3, data: 'AAAA' }
    const file = { kind: 'file' as const, name: 'notes.md', path: '/p/notes.md', size: 10, copied: false }
    const input = userInput({ text: '/triage the new ones', attachments: [image, file] }, call)
    expect(input.map((each) => each.type)).toEqual(['image', 'text', 'skill'])
    expect(input[0]).toEqual({ type: 'image', url: 'data:image/png;base64,AAAA' })
    const text = (input[1] as { text: string }).text
    expect(text.startsWith('$triage the new ones')).toBe(true)
    expect(text).toContain('/p/notes.md')
    expect(text).not.toContain('/triage')
    expect(input[2]).toEqual({ type: 'skill', name: 'triage', path: '/s/triage/SKILL.md' })
  })
})

// worfy-multi-vendor ticket 40: the items about Subagents become the `subagent` events a Claude
// transcript gives for its agents, each at its own time, so the Flight Recorder reads a Codex Run's agents.
describe('the Subagents of a thread of thread/read as transcript entries', () => {
  const ms = (seconds: number): number => (1793000000 + seconds) * 1000
  const iso = (seconds: number): string => new Date(ms(seconds)).toISOString()
  const timed = (seconds: number, end = seconds) => ({ startedAtMs: ms(seconds), completedAtMs: ms(end) })
  const collab = (id: string, tool: string, receivers: string[], seconds: number, end: number, fields: Record<string, unknown> = {}) => ({
    type: 'collabAgentToolCall',
    id,
    tool,
    status: 'completed',
    senderThreadId: 'thr_o',
    receiverThreadIds: receivers,
    prompt: null,
    model: null,
    reasoningEffort: null,
    agentsStates: {},
    ...timed(seconds, end),
    ...fields,
  })
  const event = (phase: 'started' | 'finished', taskId: string, toolUseId: string, fields: Record<string, unknown> = {}) => ({
    type: 'subagent',
    phase,
    taskId,
    toolUseId,
    description: null,
    subagentType: null,
    status: null,
    summary: null,
    ...fields,
  })

  it('gives spawn_agent, send_message, followup_task and subAgentActivity as started, a wait\'s ended states as finished, with their answers, each at its own time', () => {
    const read = thread({
      id: 'thr_o',
      cwd: '/p',
      turns: [
        {
          id: 'turn_1',
          rootTurnId: null,
          itemsView: 'full',
          status: 'completed',
          error: null,
          startedAt: 1793000000,
          completedAt: 1793000100,
          durationMs: 100000,
          items: [
            { type: 'userMessage', id: 'u1', clientId: null, content: [{ type: 'text', text: 'Run the wave', text_elements: [] }], ...timed(1) },
            collab('spawn_1', 'spawnAgent', ['thr_a'], 2, 3, { prompt: 'Implement 40', agentsStates: { thr_a: { status: 'pendingInit', message: null } } }),
            { type: 'subAgentActivity', model: 'gpt-5.5-codex', reasoningEffort: 'low', id: 'act_1', kind: 'started', agentThreadId: 'thr_a', agentPath: '/root/impl_40', ...timed(3) },
            collab('spawn_2', 'spawnAgent', ['thr_x'], 4, 5, { status: 'failed', agentsStates: { thr_x: { status: 'errored', message: 'model not found' } } }),
            collab('spawn_3', 'spawnAgent', [], 5, 6, { status: 'failed' }),
            collab('msg_x', 'sendMessage', ['thr_a'], 6, 6, { status: 'failed' }),
            collab('wait_1', 'wait', [], 6, 20, { agentsStates: { thr_a: { status: 'completed', message: 'PR 140' }, thr_b: { status: 'running', message: null } } }),
            collab('msg_1', 'sendMessage', ['thr_a'], 21, 22),
            collab('fol_1', 'followupTask', ['thr_a'], 23, 24),
            { type: 'subAgentActivity', model: null, reasoningEffort: null, id: 'act_2', kind: 'interrupted', agentThreadId: 'thr_a', agentPath: '/root/impl_40', ...timed(30) },
            collab('int_1', 'interruptAgent', ['thr_b'], 31, 32),
            collab('close_1', 'closeAgent', ['thr_b'], 33, 34, { agentsStates: { thr_b: { status: 'errored', message: 'boom' } } }),
            collab('list_1', 'listAgents', [], 35, 36),
            { type: 'agentMessage', id: 'm1', text: 'Done.', ...timed(40, 41) },
          ],
        },
      ] as unknown as Thread['turns'],
    })
    expect(codexTranscript(read)).toEqual([
      { uuid: 'u1', timestamp: iso(1), sidechain: false, event: { type: 'notice', kind: 'user', text: 'Run the wave' } },
      { uuid: 'spawn_1', timestamp: iso(2), sidechain: false, event: event('started', 'thr_a', 'spawn_1') },
      { uuid: 'act_1', timestamp: iso(3), sidechain: false, event: event('started', 'thr_a', 'act_1', { description: 'impl_40' }) },
      // A failed spawn: a start and a failed end, the error as its reason; one with no thread stands by the call's id.
      { uuid: 'spawn_2', timestamp: iso(4), sidechain: false, event: event('started', 'thr_x', 'spawn_2') },
      { uuid: 'spawn_2', timestamp: iso(5), sidechain: false, event: event('finished', 'thr_x', 'spawn_2', { status: 'failed', summary: 'model not found' }) },
      { uuid: 'spawn_3', timestamp: iso(5), sidechain: false, event: event('started', 'spawn_3', 'spawn_3') },
      { uuid: 'spawn_3', timestamp: iso(6), sidechain: false, event: event('finished', 'spawn_3', 'spawn_3', { status: 'failed' }) },
      { uuid: 'wait_1', timestamp: iso(20), sidechain: false, event: event('finished', 'thr_a', 'wait_1', { status: 'completed', result: 'PR 140' }) },
      { uuid: 'msg_1', timestamp: iso(21), sidechain: false, event: event('started', 'thr_a', 'msg_1') },
      { uuid: 'fol_1', timestamp: iso(23), sidechain: false, event: event('started', 'thr_a', 'fol_1') },
      { uuid: 'act_2', timestamp: iso(30), sidechain: false, event: event('finished', 'thr_a', 'act_2', { description: 'impl_40', status: 'stopped' }) },
      { uuid: 'int_1', timestamp: iso(32), sidechain: false, event: event('finished', 'thr_b', 'int_1', { status: 'stopped' }) },
      { uuid: 'close_1', timestamp: iso(34), sidechain: false, event: event('finished', 'thr_b', 'close_1', { status: 'failed', result: 'boom' }) },
      { uuid: 'm1', timestamp: iso(41), sidechain: false, event: { type: 'text', text: 'Done.', messageId: 'm1', parentToolUseId: null, synthetic: false } },
    ])
  })
})

describe('an old turn of a thread of thread/read (worfy-agent-turn ticket 04)', () => {
  const ms = (seconds: number): number => (1793000000 + seconds) * 1000
  const message = (id: string, text: string, seconds: number) => ({ type: 'userMessage', id, clientId: null, content: [{ type: 'text', text, text_elements: [] }], startedAtMs: ms(seconds), completedAtMs: ms(seconds) })
  const answer = (id: string, text: string, seconds: number) => ({ type: 'agentMessage', id, text, startedAtMs: ms(seconds), completedAtMs: ms(seconds) })
  const turn = (id: string, items: unknown[], status: string, startedAt: number, completedAt: number | null, durationMs: number | null) => ({
    id,
    rootTurnId: null,
    itemsView: 'full',
    error: null,
    items,
    status,
    startedAt: 1793000000 + startedAt,
    completedAt: completedAt === null ? null : 1793000000 + completedAt,
    durationMs,
  })

  it('a message steered into a Codex turn makes a turn of its own: the first takes the start, the last the end and the result', () => {
    const read = thread({ id: 'thr_s', cwd: '/p', turns: [turn('turn_1', [message('u1', 'Fix it.', 1), answer('m1', 'Looking.', 2), message('u2', 'Only the parser.', 3), answer('m2', 'Done.', 9)], 'completed', 0, 10, 10_000)] as unknown as Thread['turns'] })
    const first = codexOldTurn(read, { at: ms(1) })
    expect(first.turn).toMatchObject({ prompt: 'Fix it.', start: ms(0), end: ms(2) })
    expect(first.turn?.sections.at(-1)?.result).toBeNull()
    expect(first.next).toBe(ms(3))
    const second = codexOldTurn(read, { at: ms(3) })
    expect(second.turn).toMatchObject({ prompt: 'Only the parser.', start: ms(3), end: ms(10) })
    expect(second.turn?.sections.at(-1)?.result).toEqual({ subtype: 'completed', isError: false, durationMs: 10_000, interrupted: false })
  })

  it('a Subagent of Codex is one lane with no steps, its end from the wait that saw it end', () => {
    const collab = (id: string, tool: string, receivers: string[], seconds: number, end: number, agentsStates: Record<string, unknown>) => ({
      type: 'collabAgentToolCall',
      id,
      tool,
      status: 'completed',
      senderThreadId: 'thr_o',
      receiverThreadIds: receivers,
      prompt: null,
      model: null,
      reasoningEffort: null,
      agentsStates,
      startedAtMs: ms(seconds),
      completedAtMs: ms(end),
    })
    const read = thread({
      id: 'thr_o',
      cwd: '/p',
      turns: [
        turn(
          'turn_1',
          [
            message('u1', 'Review the branch.', 1),
            collab('spawn_1', 'spawnAgent', ['thr_sub_1'], 3, 3, { thr_sub_1: { status: 'pendingInit', message: null } }),
            collab('wait_1', 'wait', [], 4, 80, { thr_sub_1: { status: 'completed', message: 'Looks fine.' } }),
            answer('m1', 'Fine.', 85),
          ],
          'completed',
          0,
          90,
          90_000,
        ),
      ] as unknown as Thread['turns'],
    })
    const read1 = codexOldTurn(read, { at: ms(1) })
    expect(read1.turn?.subagents.map(({ taskId, start, end, afterTurnEnd }) => ({ taskId, start, end, afterTurnEnd }))).toEqual([{ taskId: 'thr_sub_1', start: ms(3), end: ms(80), afterTurnEnd: false }])
    // Codex keeps no transcript of a Subagent: no file, no steps.
    expect(read1.subagents).toEqual([{ taskId: 'thr_sub_1', agentId: null, turns: null }])
    // Codex's turn waits for its Subagent: the end is no report, and the turn stays one section.
    expect(read1.turn?.sections).toHaveLength(1)
  })

  it('a turn that still runs has no end of Codex and no result; a failed one is an error; a time past every turn finds none', () => {
    const read = thread({
      id: 'thr_r',
      cwd: '/p',
      turns: [turn('turn_1', [message('u1', 'Build.', 1), answer('m1', 'No.', 2)], 'failed', 0, 5, null), turn('turn_2', [message('u2', 'Again.', 10)], 'inProgress', 10, null, null)] as unknown as Thread['turns'],
    })
    expect(codexOldTurn(read, { at: ms(1) }).turn?.sections.at(-1)?.result).toEqual({ subtype: 'failed', isError: true, durationMs: 5000, interrupted: false })
    const running = codexOldTurn(read, { uuid: 'u2' })
    expect(running.turn).toMatchObject({ prompt: 'Again.', start: ms(10), end: ms(10) })
    expect(running.turn?.sections.at(-1)?.result).toBeNull()
    expect(codexOldTurn(read, { at: ms(11) })).toEqual({ found: false, vendor: 'codex', turn: null, next: null, subagents: [] })
  })
})
