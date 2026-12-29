// "Run wave" clicked again while the Wave it sent is under way (worfy-polish ticket 452): ActionLauncher over a real
// Session of the fake agent, whose turns, queue and background tasks say what the Orchestrator does. The second click is
// refused with the reason while the text waits in the queue or its turn or background tasks go on; a Wave that ended or
// was taken out of the queue holds nothing, and neither does a background task that lived before the Wave. "Process gate
// queue" is held the same way (ticket 523): a Linked machine that lost the answer of the first click clicks again.
// At the end, the launch Binding of a Wave that waited in the queue: it names the conversation the Wave runs in, also
// when a `/clear` went before it (worfy-polish ticket 539).
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ActionLauncher, gateQueueUnderWayHint, waveUnderWayHint, type LaunchDeps } from '../../src/main/actions/launch'
import { errorTextForLinked } from '../../src/main/agent/client-events'
import { queueEntries } from '../../src/main/agent/continuity'
import { FakeReleases, fakeQueryFactory } from '../../src/main/agent/fake-query'
import { errorForLinked, setErrorMasking } from '../../src/main/link/caller'
import { SessionRegistry, type Session } from '../../src/main/agent/session'
import { liveQueuedMessageSchema } from '../../src/shared/agent/live-sessions'
import type { OrchestratorView } from '../../src/shared/ipc/orchestrator'
import { MaskingStore } from '../../src/main/masking/store'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import type { Ticket } from '../../src/shared/workflow/types'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined }, BrowserWindow: { getAllWindows: () => [] } }))

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'agent-scripts')
const PROJECT = 'demo-00000452'
const ticket = (epic: string): Ticket => ({ epic, num: 1, slug: 's', title: 'T', statusRaw: 'open', state: 'open', blockedRaw: '—', blockedNums: [], blockedParsed: true, files: [], filesListed: true, fromBranch: null })
const ALPHA = '/epic-wave Ticket-ы 01 эпика alpha'
const GATE = '/worfy:gate-queue'
const BETA = '/epic-wave Ticket-ы 01 эпика beta'

/** The refusal while tasks of alpha's Wave live and no turn runs. */
const tasksHold = (named: string): string => `The last Wave of alpha still has background tasks at work: ${named}. Wait for them to end, or ask the Orchestrator to stop them`

let scratch: string
let registry: SessionRegistry | undefined

/** The script `name` of the fake agent, from its lines. */
function script(name: string, lines: readonly object[]): string {
  const file = join(scratch, 'scripts', `${name}.jsonl`)
  writeFileSync(file, lines.map((line) => JSON.stringify(line)).join('\n'))
  return file
}

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'worfy-run-wave-'))
  mkdirSync(join(scratch, 'scripts'))
  // A turn that ends when the test says so.
  script('turns', turn())
})

/**
 * One turn: it waits for its message, says `tasks` are the live background tasks when given, and ends at the release
 * `turn`. `conversation` — the id it reports, when it is not the one the Session began with.
 */
function turn(tasks?: Record<string, string>, conversation = '{{session}}'): object[] {
  const init = { type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: conversation, tools: [], mcp_servers: [], model: 'm', permissionMode: 'default', slash_commands: [], apiKeySource: 'none', claude_code_version: '2.1.289' }
  const result = { type: 'result', subtype: 'success', is_error: false, result: 'ok', total_cost_usd: 0.01, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 }, session_id: conversation }
  return [{ fake: 'wait_message' }, init, ...(tasks === undefined ? [] : [live(tasks)]), { fake: 'wait_release', name: 'turn' }, result]
}

/** The live background tasks, by id, with what each says it does. */
const live = (tasks: Record<string, string>): object => ({
  type: 'system',
  subtype: 'background_tasks_changed',
  tasks: Object.entries(tasks).map(([id, description]) => ({ task_id: id, task_type: 'local_bash', description })),
  session_id: '{{session}}',
})

afterEach(() => {
  setErrorMasking((_input, error) => error)
  registry?.closeAll()
  registry = undefined
  removeTestTree(scratch)
})

/**
 * The launcher over the Orchestrator's Session, which plays `played`; `replace` starts another Session in its place.
 * `ownWord` — the Project's Masking replaces that word, and both templates have it.
 */
async function world(played = join(scratch, 'scripts', 'turns.jsonl'), ownWord?: string) {
  const releases = new FakeReleases()
  const masking = ownWord === undefined ? null : { settings: () => ({ level: 'secrets' as const, ownWords: [ownWord] }), store: new MaskingStore(join(scratch, 'masking', 'store.json')), copiesDir: join(scratch, 'masked') }
  const sessions = new SessionRegistry(fakeQueryFactory({ scriptsDir: dirname(played), script: basename(played, '.jsonl'), releases }), undefined, undefined, {}, null, masking)
  registry = sessions
  const prompts: string[] = []
  const bound: [string, string][] = []
  sessions.observe((_id, event) => {
    if (event.type === 'prompt') prompts.push(event.text)
  })
  const start = async (): Promise<Session> => {
    const started = sessions.start(scratch, undefined, () => undefined)
    await vi.waitFor(() => expect(started.state).toBe('idle'), { timeout: ms(5000) })
    return started
  }
  let session = await start()
  const view = (): OrchestratorView => ({ projectId: PROJECT, nodeId: 'o', sessionId: session.id, state: session.state, error: null, model: null, costUsd: 0, statusBlock: null, version: 1 })
  const deps: LaunchDeps = {
    projectRoot: () => scratch,
    settings: () => ({ actionTemplates: { ...DEFAULT_ACTION_TEMPLATES, gateQueue: GATE, ...(ownWord === undefined ? {} : { runWave: `/epic-wave {tickets} {epic} for ${ownWord}`, gateQueue: `${GATE} for ${ownWord}` }) } }),
    branch: () => Promise.resolve('main'),
    workflow: (root) => Promise.resolve({ root, epics: [], tickets: [ticket('alpha'), ticket('beta')], error: null, branchErrors: [] }),
    sessions: { create: () => { throw new Error('no Session Node here') } },
    orchestrators: { open: () => Promise.resolve(view()) },
    registry: { get: (id) => sessions.get(id) },
    bindings: { setLaunch: (_projectId, agent, target) => void bound.push([agent.sessionId, target.kind === 'epic' ? target.epic : target.kind]) },
    gateRole: () => Promise.resolve('serve'),
    waves: { session: () => session, projectOf: (id) => (id === session.id ? PROJECT : undefined), observe: (listener) => sessions.observe(listener) },
    pollMs: 1,
    waitMs: 1000,
  }
  const launcher = new ActionLauncher(deps)
  return {
    launcher,
    deps,
    sessions,
    another: start,
    run: (epic = 'alpha') => launcher.runWave(PROJECT, epic),
    gate: () => launcher.gateQueue(PROJECT),
    session: () => session,
    replace: async () => {
      const old = session
      session = await start()
      session.adoptQueue(old.handOverQueue())
      old.close()
    },
    prompts,
    bound,
    queue: () => session.queued().items.map((item) => item.text),
    endTurn: () => releases.release('turn'),
    endTask: () => releases.release('tasks'),
    idle: () => vi.waitFor(() => expect(session.state).toBe('idle'), { timeout: ms(5000) }),
    prompted: (text: string, times = 1) => vi.waitFor(() => expect(prompts.filter((each) => each === text)).toHaveLength(times), { timeout: ms(5000) }),
  }
}

describe('Run wave again while its Wave is under way', () => {
  it('two clicks at once: one text goes, the second click is refused', async () => {
    const w = await world()
    const [first, second] = await Promise.allSettled([w.run(), w.run()])
    expect(first).toMatchObject({ status: 'fulfilled', value: { delivery: 'sent', text: ALPHA } })
    expect(second).toMatchObject({ status: 'rejected', reason: { message: waveUnderWayHint('alpha', 'sending') } })
    expect([w.prompts, w.queue()]).toEqual([[ALPHA], []])
  })

  it('refused while the turn of the Wave runs; the Wave ended — the next click sends', async () => {
    const w = await world()
    await w.run()
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'running'))
    expect([w.prompts, w.queue()]).toEqual([[ALPHA], []])
    w.endTurn()
    await w.idle()
    expect(await w.run()).toMatchObject({ delivery: 'sent' })
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'running'))
  })

  it('refused while the text waits in the queue, then while its turn runs; one Epic does not hold another', async () => {
    const w = await world()
    await w.run('beta')
    expect(await w.run()).toMatchObject({ delivery: 'queued' })
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'queued'))
    await expect(w.run('beta')).rejects.toThrow(waveUnderWayHint('beta', 'running'))
    expect([w.prompts, w.queue()]).toEqual([[BETA], [ALPHA]])
    // The queue goes on by itself: beta's Wave is over, alpha's runs.
    w.endTurn()
    await w.prompted(ALPHA)
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'running'))
    expect(await w.run('beta')).toMatchObject({ delivery: 'queued' })
  })

  it('taken out of the queue while the Orchestrator does something else: the next click sends', async () => {
    const w = await world()
    w.session().send('Look at the flaky test')
    await w.run()
    w.session().removeQueued(w.session().queued().items[0]!.id)
    expect(await w.run()).toMatchObject({ delivery: 'queued' })
    expect(w.queue()).toEqual([ALPHA])
  })

  it('the Wave ended and the Orchestrator answers a message of the person: the next click goes into the queue', async () => {
    const w = await world()
    await w.run()
    w.endTurn()
    await w.idle()
    w.session().send('What did you do?')
    expect(await w.run()).toMatchObject({ delivery: 'queued' })
    expect(w.queue()).toEqual([ALPHA])
  })

  it('refused between the turns of a Wave whose background tasks live, a message of the person answered meanwhile too; sends once they have ended', async () => {
    const w = await world(join(FIXTURES, 'autopilot-wait-tasks.jsonl'))
    await w.run()
    w.endTurn()
    await w.idle()
    expect(w.session().backgroundTasks()).toHaveLength(2)
    await expect(w.run()).rejects.toThrow(tasksHold('"Look into the flaky test" and 1 more'))
    // The script's three turns on messages, the tasks living on through them.
    for (const text of ['How is it going?', 'And now?', 'Thanks']) {
      w.session().send(text)
      await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'running'))
      w.endTurn()
      await w.idle()
    }
    w.endTask()
    await vi.waitFor(() => expect([w.session().backgroundTasks().length, w.session().state]).toEqual([1, 'idle']), { timeout: ms(5000) })
    await expect(w.run()).rejects.toThrow(tasksHold('"Draft the release notes"'))
    w.endTask()
    await vi.waitFor(() => expect([w.session().backgroundTasks(), w.session().state]).toEqual([[], 'idle']), { timeout: ms(5000) })
    expect(await w.run()).toMatchObject({ delivery: 'sent' })
  })

  // Review round 1: a dev server the person had asked for held every later "Run wave".
  it('a background task from before the Wave does not hold it, whether the Wave went at once or from the queue', async () => {
    const w = await world(script('server', [...turn({ server: 'pnpm dev' }), ...turn(), ...turn(), ...turn(), ...turn()]))
    w.session().send('Start the dev server')
    await vi.waitFor(() => expect(w.session().backgroundTasks()).toHaveLength(1), { timeout: ms(5000) })
    // From the queue: the task began while the Wave waited there.
    expect(await w.run()).toMatchObject({ delivery: 'queued' })
    w.endTurn()
    await w.prompted(ALPHA)
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'running'))
    w.endTurn()
    await w.idle()
    // At once.
    expect(await w.run()).toMatchObject({ delivery: 'sent' })
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'running'))
    w.endTurn()
    await w.idle()
    // Nor does it make the turn on a message of the person the Wave's.
    w.session().send('What did you do?')
    expect(await w.run()).toMatchObject({ delivery: 'queued' })
    expect(w.session().backgroundTasks()).toHaveLength(1)
  })

  it('a task of the Wave beside one from before it: the refusal names that one alone, in a short line; it ended — the next click sends', async () => {
    const watch = `Watch the CI of\n  the pull request ${'x'.repeat(80)}`
    const w = await world(
      script('both', [...turn({ server: 'pnpm dev' }), ...turn({ server: 'pnpm dev', watch }), { fake: 'wait_release', name: 'tasks' }, live({ server: 'pnpm dev' }), ...turn()]),
    )
    w.session().send('Start the dev server')
    await vi.waitFor(() => expect(w.session().backgroundTasks()).toHaveLength(1), { timeout: ms(5000) })
    w.endTurn()
    await w.idle()
    await w.run()
    await vi.waitFor(() => expect(w.session().backgroundTasks()).toHaveLength(2), { timeout: ms(5000) })
    w.endTurn()
    await w.idle()
    await expect(w.run()).rejects.toThrow(tasksHold(`"Watch the CI of the pull request ${'x'.repeat(26)}…"`))
    w.endTask()
    await vi.waitFor(() => expect(w.session().backgroundTasks()).toHaveLength(1), { timeout: ms(5000) })
    expect(await w.run()).toMatchObject({ delivery: 'sent' })
  })

  it('a task from before the Wave that ended and works again under its id holds the Wave', async () => {
    const [wait, init, ...end] = turn()
    const w = await world(script('again', [...turn({ helper: 'Look into the flaky test' }), wait!, init!, live({}), live({ helper: 'Fix the flaky test' }), ...end, ...turn()]))
    w.session().send('Look into the flaky test')
    await vi.waitFor(() => expect(w.session().backgroundTasks()).toHaveLength(1), { timeout: ms(5000) })
    w.endTurn()
    await w.idle()
    await w.run()
    await vi.waitFor(() => expect(w.session().backgroundTasks()).toMatchObject([{ description: 'Fix the flaky test' }]), { timeout: ms(5000) })
    w.endTurn()
    await w.idle()
    await expect(w.run()).rejects.toThrow(tasksHold('"Fix the flaky test"'))
  })

  it('the text of the Wave typed by hand while its tasks live: they still hold it', async () => {
    const w = await world(script('typed', [...turn({ watch: 'Watch the CI' }), ...turn(), ...turn()]))
    await w.run()
    w.endTurn()
    await w.idle()
    w.session().send(ALPHA)
    w.endTurn()
    await w.idle()
    await expect(w.run()).rejects.toThrow(tasksHold('"Watch the CI"'))
  })

  // An invented token of the right shape: cut in two, it is one no longer, and what masks a Linked machine's error misses it.
  it.each([
    ['across the 60th character of a name', 'Push the release branch with the token ', ''],
    ['after a hidden character of a short name', '\u001b', ''],
    ['beside characters that reorder or ring', 'Use ', ' \u202e\u0007'],
  ])('a token %s: a Linked machine gets none of it, and no hidden character is left', async (_where, before, after) => {
    const token = `gh${'p'}_${'a1B2c3D4'.repeat(5).slice(0, 36)}`
    const w = await world(script('token', turn({ push: `${before}${token}${after}` })), 'Zorblax')
    setErrorMasking((input, error) => errorTextForLinked(w.sessions, [{ id: PROJECT, path: scratch }], input, error))
    await w.run()
    w.endTurn()
    await w.idle()
    const refused = await w.run().then(
      () => '',
      (error: unknown) => (error as Error).message,
    )
    expect(refused).toMatch(/still has background tasks at work: ".+"\. Wait/)
    // The adapter masks it once more, by the input of the call.
    const there = errorForLinked({ projectId: PROJECT, epic: 'alpha' }, refused)
    expect(there).toContain('‹API_KEY_1›')
    expect(there).not.toContain(token.slice(0, 8))
    expect(there).not.toMatch(/[\p{Cc}\p{Cf}]/u)
  })

  it('clicks on two Epics at once: both go', async () => {
    const w = await world()
    expect(await Promise.all([w.run(), w.run('beta')])).toMatchObject([{ delivery: 'sent' }, { delivery: 'queued' }])
  })

  it('a message another Session takes does not end the Wave', async () => {
    const w = await world()
    await w.run()
    const other = await w.another()
    other.send('Something else')
    await w.prompted('Something else')
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'running'))
  })

  it('a Wave whose text Masking changed is known in the queue and at its turn', async () => {
    const w = await world(undefined, 'Zorblax')
    w.session().send('Look at the flaky test')
    const { text, delivery } = await w.run()
    expect([delivery, text.includes('Zorblax'), w.queue()]).toEqual(['queued', false, [text]])
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'queued'))
    w.endTurn()
    await w.prompted(text)
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'running'))
  })

  it('another Session of the Orchestrator that took over the queue: refused by its queue, then by its turn', async () => {
    const w = await world()
    w.session().send('Look at the flaky test')
    await w.run()
    await w.session().interrupt()
    await w.replace()
    expect(w.queue()).toEqual([ALPHA])
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'queued'))
    w.session().sendQueued()
    await w.prompted(ALPHA)
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'running'))
  })

  it('the Orchestrator closed with the Wave: the next click sends', async () => {
    const w = await world()
    await w.run()
    w.session().close()
    await w.replace()
    expect(await w.run()).toMatchObject({ delivery: 'sent' })
  })

  it('a refused or failed click holds nothing', async () => {
    const w = await world()
    await expect(w.run('nope')).rejects.toThrow('The Project has no Epic nope')
    await expect(w.run('nope')).rejects.toThrow('The Project has no Epic nope')
  })

  it("Autopilot's Wave is neither refused nor counted", async () => {
    const w = await world()
    await w.launcher.autopilotWave(PROJECT, 'alpha')
    expect(await w.launcher.autopilotWave(PROJECT, 'alpha')).toMatchObject({ delivery: 'queued' })
    expect(await w.run()).toMatchObject({ delivery: 'queued' })
    expect(await w.launcher.autopilotWave(PROJECT, 'alpha')).toMatchObject({ delivery: 'queued' })
  })
})

describe('Process gate queue again while the last one is under way (worfy-polish ticket 523)', () => {
  it('two clicks at once: one text goes, the second click is refused, and so is the next while its turn runs; it ended — it sends', async () => {
    const w = await world()
    const [first, second] = await Promise.allSettled([w.gate(), w.gate()])
    expect(first).toMatchObject({ status: 'fulfilled', value: { delivery: 'sent', text: GATE } })
    expect(second).toMatchObject({ status: 'rejected', reason: { message: gateQueueUnderWayHint('sending') } })
    await expect(w.gate()).rejects.toThrow(gateQueueUnderWayHint('running'))
    expect([w.prompts, w.queue()]).toEqual([[GATE], []])
    w.endTurn()
    await w.idle()
    expect(await w.gate()).toMatchObject({ delivery: 'sent' })
  })

  it('refused while the text waits in the queue, and a Wave beside it is not held; taken out — it sends', async () => {
    const w = await world()
    w.session().send('Look at the flaky test')
    expect(await w.gate()).toMatchObject({ delivery: 'queued' })
    await expect(w.gate()).rejects.toThrow(gateQueueUnderWayHint('queued'))
    expect(await w.run()).toMatchObject({ delivery: 'queued' })
    expect(w.queue()).toEqual([GATE, ALPHA])
    w.session().removeQueued(w.session().queued().items[0]!.id)
    expect(await w.gate()).toMatchObject({ delivery: 'queued' })
  })

  it('refused while background tasks of the last one live, and the refusal names them', async () => {
    const w = await world(join(FIXTURES, 'autopilot-wait-tasks.jsonl'))
    await w.gate()
    w.endTurn()
    await w.idle()
    await expect(w.gate()).rejects.toThrow('The last gate queue still has background tasks at work: "Look into the flaky test" and 1 more. Wait for them to end, or ask the Orchestrator to stop them')
  })

  // Review of the PR: the refusal named an agent of the Wave and advised to stop it.
  it('a background task the Wave starts after the gate queue ended is not its: the next click sends, also while the Orchestrator answers that task', async () => {
    const tasks = turn({ impl1: 'Implement ticket 01' })
    // Claude Code's own turn on the end of a task: no message begins it.
    const answers = turn().slice(1)
    const w = await world(script('wave-goes-on', [...tasks, ...tasks, { fake: 'wait_release', name: 'tasks' }, live({ impl2: 'Implement ticket 02' }), ...answers, ...turn()]))
    await w.run()
    w.endTurn()
    await w.idle()
    expect(await w.gate()).toMatchObject({ delivery: 'sent' })
    await expect(w.gate()).rejects.toThrow(gateQueueUnderWayHint('running'))
    w.endTurn()
    await w.idle()
    w.endTask()
    await vi.waitFor(() => expect(w.session().backgroundTasks()).toMatchObject([{ description: 'Implement ticket 02' }]), { timeout: ms(5000) })
    await vi.waitFor(() => expect(w.session().state).toBe('busy'), { timeout: ms(5000) })
    expect(await w.gate()).toMatchObject({ delivery: 'queued' })
  })

  it('a task begun in its own turn holds it, from the queue too, and the refusal names that one alone', async () => {
    const w = await world(script('own-task', [...turn({ impl1: 'Implement ticket 01' }), ...turn({ impl1: 'Implement ticket 01', gate: 'Watch the gate' }), { fake: 'wait_release', name: 'tasks' }, live({ impl2: 'Implement ticket 02', gate: 'Watch the gate' }), { fake: 'wait_release', name: 'tasks' }, live({ impl2: 'Implement ticket 02' }), ...turn()]))
    await w.run()
    expect(await w.gate()).toMatchObject({ delivery: 'queued' })
    w.endTurn()
    await w.prompted(GATE)
    await vi.waitFor(() => expect(w.session().backgroundTasks()).toHaveLength(2), { timeout: ms(5000) })
    w.endTurn()
    await w.idle()
    const named = 'The last gate queue still has background tasks at work: "Watch the gate". Wait for them to end, or ask the Orchestrator to stop them'
    await expect(w.gate()).rejects.toThrow(named)
    w.endTask()
    await vi.waitFor(() => expect(w.session().backgroundTasks()).toMatchObject([{ taskId: 'impl2' }, { taskId: 'gate' }]), { timeout: ms(5000) })
    await expect(w.gate()).rejects.toThrow(named)
    w.endTask()
    await vi.waitFor(() => expect(w.session().backgroundTasks()).toHaveLength(1), { timeout: ms(5000) })
    expect(await w.gate()).toMatchObject({ delivery: 'sent' })
  })

  it('a text Masking changed is known in the queue', async () => {
    const w = await world(undefined, 'Zorblax')
    w.session().send('Look at the flaky test')
    expect(await w.gate()).toMatchObject({ delivery: 'queued' })
    expect(w.queue()[0]).not.toContain('Zorblax')
    await expect(w.gate()).rejects.toThrow(gateQueueUnderWayHint('queued'))
  })

  it('a refusal by the role holds nothing: the next click asks again', async () => {
    const w = await world()
    let role: 'request' | 'serve' = 'request'
    w.deps.gateRole = () => Promise.resolve(role)
    await expect(w.gate()).rejects.toThrow('request')
    role = 'serve'
    expect(await w.gate()).toMatchObject({ delivery: 'sent' })
  })
})

describe('The launch Binding of a Wave that waited in the queue', () => {
  it('names the conversation after a /clear that went before it, never the one it was queued in', async () => {
    const w = await world(script('clear-first', [...turn(), ...turn(undefined, 'cleared-1'), ...turn(undefined, 'cleared-1')]))
    w.session().send('Look at the flaky test')
    await vi.waitFor(() => expect(w.session().sdkId).not.toBeNull(), { timeout: ms(5000) })
    w.session().send('/clear')
    expect(await w.run()).toMatchObject({ delivery: 'queued' })
    w.endTurn()
    await w.prompted('/clear')
    // The conversation is another one, and the Wave still waits: nothing is bound yet.
    await vi.waitFor(() => expect(w.session().sdkId).toBe('cleared-1'), { timeout: ms(5000) })
    expect([w.queue(), w.bound]).toEqual([[ALPHA], []])
    w.endTurn()
    await w.prompted(ALPHA)
    await vi.waitFor(() => expect(w.bound).toEqual([['cleared-1', 'alpha']]), { timeout: ms(5000) })
    w.endTurn()
    await w.idle()
    expect(w.bound).toEqual([['cleared-1', 'alpha']])
  })

  it('of two Waves, each is bound at its own turn; one taken out of the queue is never bound', async () => {
    const w = await world()
    w.session().send('Look at the flaky test')
    await vi.waitFor(() => expect(w.session().sdkId).not.toBeNull(), { timeout: ms(5000) })
    await w.run()
    await w.run('beta')
    w.session().removeQueued(w.session().queued().items[0]!.id)
    w.endTurn()
    await w.prompted(BETA)
    await vi.waitFor(() => expect(w.bound).toEqual([[w.session().sdkId, 'beta']]), { timeout: ms(5000) })
  })

  it('a Wave sent at once is bound to the conversation it goes to', async () => {
    const w = await world()
    await w.run()
    await vi.waitFor(() => expect(w.bound).toEqual([[w.session().sdkId, 'alpha']]), { timeout: ms(5000) })
  })
})

describe('A Wave that comes back with the queue of before a restart (worfy-polish ticket 568)', () => {
  /** The queue a restart gives back: the launcher of this run of worfy never saw the click. */
  const givenBack = async (w: Awaited<ReturnType<typeof world>>): Promise<void> => {
    w.session().send('worfy: continue', [], { own: true })
    await vi.waitFor(() => expect(w.session().sdkId).not.toBeNull(), { timeout: ms(5000) })
    w.session().adoptQueue({ items: [{ id: 'kept', text: ALPHA, attachments: [], beside: true, wave: 'alpha' }], paused: false })
  }

  it('a second click is refused while it waits and while its turn runs, and its conversation gets the Binding', async () => {
    const w = await world()
    await givenBack(w)
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'queued'))
    expect(await w.run('beta')).toMatchObject({ delivery: 'queued' })
    expect(w.bound).toEqual([])
    w.endTurn()
    await w.prompted(ALPHA)
    await vi.waitFor(() => expect(w.bound).toEqual([[w.session().sdkId, 'alpha']]), { timeout: ms(5000) })
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'running'))
    w.endTurn()
    await w.prompted(BETA)
    expect(await w.run()).toMatchObject({ delivery: 'queued' })
    expect(w.bound.filter(([, epic]) => epic === 'alpha')).toHaveLength(1)
  })

  it('a click that starts the Orchestrator, whose new Session gets the queue with the same Wave, is refused: it goes once', async () => {
    const w = await world()
    // As after «New Orchestrator Session» that did not start: the queue waits aside until the next open().
    const { open } = w.deps.orchestrators
    w.deps.orchestrators.open = async (projectId) => {
      await givenBack(w)
      return open(projectId)
    }
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'queued'))
    expect(w.queue()).toEqual([ALPHA])
  })

  it('the click puts the mark on the message that waits, so the next run of worfy knows it', async () => {
    const w = await world()
    await w.run()
    await w.run('beta')
    expect(w.session().queued().items).toMatchObject([{ text: BETA, wave: 'beta' }])
  })

  it('taken out of the queue it is never bound, and the next click sends', async () => {
    const w = await world()
    await givenBack(w)
    w.session().removeQueued('kept')
    expect(await w.run()).toMatchObject({ delivery: 'queued' })
    expect(w.queue()).toEqual([ALPHA])
  })

  it('a Wave another Session than the Orchestrator takes is none of its', async () => {
    const w = await world()
    const other = await w.another()
    other.send(ALPHA, [], { wave: 'alpha' })
    await vi.waitFor(() => expect(other.sdkId).not.toBeNull(), { timeout: ms(5000) })
    expect(w.bound).toEqual([])
    expect(await w.run()).toMatchObject({ delivery: 'sent' })
  })
})

describe('"Process gate queue" that comes back with the queue of before a restart (worfy-polish ticket 581)', () => {
  /** Through the record of live Sessions, as a restart gives the queue back. */
  const givenBack = async (w: Awaited<ReturnType<typeof world>>): Promise<void> => {
    w.session().send('worfy: continue', [], { own: true })
    await vi.waitFor(() => expect(w.session().sdkId).not.toBeNull(), { timeout: ms(5000) })
    const record = liveQueuedMessageSchema.parse(JSON.parse(JSON.stringify({ text: GATE, files: [], images: [], gateQueue: true })))
    w.session().adoptQueue(queueEntries({ items: [record], held: false }))
  }

  it('the click puts the mark on the message that waits, and no Wave has it', async () => {
    const w = await world()
    await w.run()
    await w.gate()
    await w.run('beta')
    expect(w.session().queued().items.map(({ text, wave, gateQueue }) => ({ text, wave, gateQueue }))).toEqual([{ text: GATE, wave: undefined, gateQueue: true }, { text: BETA, wave: 'beta', gateQueue: undefined }])
  })

  it('a second click is refused while it waits and while its turn runs; it binds nothing, and a Wave beside it goes', async () => {
    const w = await world()
    await givenBack(w)
    await expect(w.gate()).rejects.toThrow(gateQueueUnderWayHint('queued'))
    w.endTurn()
    await w.prompted(GATE)
    await expect(w.gate()).rejects.toThrow(gateQueueUnderWayHint('running'))
    expect(await w.run()).toMatchObject({ delivery: 'queued' })
    expect(w.bound).toEqual([])
    w.endTurn()
    await w.prompted(ALPHA)
    expect(await w.gate()).toMatchObject({ delivery: 'queued' })
  })

  it('a click that starts the Orchestrator, whose new Session gets the queue with the same text, is refused: it goes once', async () => {
    const w = await world()
    const { open } = w.deps.orchestrators
    w.deps.orchestrators.open = async (projectId) => {
      await givenBack(w)
      return open(projectId)
    }
    await expect(w.gate()).rejects.toThrow(gateQueueUnderWayHint('queued'))
    expect(w.queue()).toEqual([GATE])
  })

  it('taken out of the queue, the next click sends', async () => {
    const w = await world()
    await givenBack(w)
    w.session().removeQueued(w.session().queued().items[0]!.id)
    expect(await w.gate()).toMatchObject({ delivery: 'queued' })
    expect(w.queue()).toEqual([GATE])
  })
})
