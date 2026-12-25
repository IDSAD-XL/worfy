// "Run wave" clicked again while the Wave it sent is under way (worfy-polish ticket 452): ActionLauncher over a real
// Session of the fake agent, whose turns, queue and background tasks say what the Orchestrator does. The second click is
// refused with the reason while the text waits in the queue or its turn or background tasks go on; a Wave that ended or
// was taken out of the queue holds nothing.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ActionLauncher, waveUnderWayHint, type LaunchDeps } from '../../src/main/actions/launch'
import { FakeReleases, fakeQueryFactory } from '../../src/main/agent/fake-query'
import { SessionRegistry, type Session } from '../../src/main/agent/session'
import type { OrchestratorView } from '../../src/shared/ipc/orchestrator'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import type { Ticket } from '../../src/shared/workflow/types'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined }, BrowserWindow: { getAllWindows: () => [] } }))

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'agent-scripts')
const PROJECT = 'demo-00000452'
const ticket = (epic: string): Ticket => ({ epic, num: 1, slug: 's', title: 'T', statusRaw: 'open', state: 'open', blockedRaw: '—', blockedNums: [], blockedParsed: true, files: [], filesListed: true, fromBranch: null })
const ALPHA = '/epic-wave Ticket-ы 01 эпика alpha'
const BETA = '/epic-wave Ticket-ы 01 эпика beta'

let scratch: string
let registry: SessionRegistry | undefined

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'worfy-run-wave-'))
  const init = { type: 'system', subtype: 'init', cwd: '{{cwd}}', session_id: '{{session}}', tools: [], mcp_servers: [], model: 'm', permissionMode: 'default', slash_commands: [], apiKeySource: 'none', claude_code_version: '2.1.289' }
  const result = { type: 'result', subtype: 'success', is_error: false, result: 'ok', total_cost_usd: 0.01, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 }, session_id: '{{session}}' }
  mkdirSync(join(scratch, 'scripts'))
  // A turn that ends when the test says so.
  writeFileSync(join(scratch, 'scripts', 'turns.jsonl'), [{ fake: 'wait_message' }, init, { fake: 'wait_release', name: 'turn' }, result].map((line) => JSON.stringify(line)).join('\n'))
})

afterEach(() => {
  registry?.closeAll()
  registry = undefined
  removeTestTree(scratch)
})

/** The launcher over the Orchestrator's Session, which plays `script`; `replace` starts another Session in its place. */
async function world(script = join(scratch, 'scripts', 'turns.jsonl')) {
  const releases = new FakeReleases()
  const sessions = new SessionRegistry(fakeQueryFactory({ scriptsDir: dirname(script), script: (script.split(/[\\/]/u).at(-1) ?? '').replace('.jsonl', ''), releases }))
  registry = sessions
  const prompts: string[] = []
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
    settings: () => ({ actionTemplates: DEFAULT_ACTION_TEMPLATES }),
    branch: () => Promise.resolve('main'),
    workflow: (root) => Promise.resolve({ root, epics: [], tickets: [ticket('alpha'), ticket('beta')], error: null, branchErrors: [] }),
    sessions: { create: () => { throw new Error('no Session Node here') } },
    orchestrators: { open: () => Promise.resolve(view()) },
    registry: { get: (id) => sessions.get(id) },
    bindings: { setLaunch: () => undefined },
    waves: { session: () => session, observe: (listener) => sessions.observe(listener) },
    pollMs: 1,
    waitMs: 1000,
  }
  const launcher = new ActionLauncher(deps)
  return {
    launcher,
    run: (epic = 'alpha') => launcher.runWave(PROJECT, epic),
    session: () => session,
    replace: async () => {
      const old = session
      session = await start()
      session.adoptQueue(old.handOverQueue())
      old.close()
    },
    prompts,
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
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'running'))
    // The script's three turns on messages, the tasks living on through them.
    for (const text of ['How is it going?', 'And now?', 'Thanks']) {
      w.session().send(text)
      await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'running'))
      w.endTurn()
      await w.idle()
    }
    await expect(w.run()).rejects.toThrow(waveUnderWayHint('alpha', 'running'))
    w.endTask()
    w.endTask()
    await vi.waitFor(() => expect([w.session().backgroundTasks(), w.session().state]).toEqual([[], 'idle']), { timeout: ms(5000) })
    expect(await w.run()).toMatchObject({ delivery: 'sent' })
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
