// `claudeHome.close` of a Project with many transcript folders (worfy-polish ticket 250): closeForGood closes the fs.watch
// handles a slice at a time (src/main/chokidar-close.ts), and the close still leaves none of them open and nothing
// reported; the same window opens the Project again, after the close and while it is still under way. The Claude home
// is generated in the test's own temporary folder.
import { appendFile, mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ClaudeHomeRegistry } from '../../src/main/claude-home/registry'
import { ClaudeHomeSubscriptions, claudeHomeHandlers, type Subscriber } from '../../src/main/ipc/claude-home'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { projectDir } from './claude-home-fixture'

const WORKTREES = 40

/** The fs.watch handles of this process now. */
const watchHandles = (): number => process.getActiveResourcesInfo().filter((kind) => kind === 'FSEventWrap').length

let base: string
let home: string
let root: string
/** The transcripts of the home, one per folder: the Project's own first. */
const transcripts: { path: string; sessionId: string }[] = []

beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-claude-home-close-')))
  home = join(base, 'home')
  root = join(base, 'project')
  await mkdir(join(home, 'sessions'), { recursive: true })
  const cwds = [root, ...Array.from({ length: WORKTREES }, (_, n) => join(root, '.claude', 'worktrees', `agent-${n}`))]
  for (const [n, cwd] of cwds.entries()) {
    const dir = join(home, 'projects', projectDir(cwd))
    await mkdir(dir, { recursive: true })
    const sessionId = `session-${n}`
    const path = join(dir, `${sessionId}.jsonl`)
    await writeFile(path, `${JSON.stringify({ type: 'user', cwd, sessionId, message: { role: 'user', content: 'hello' } })}\n`)
    transcripts.push({ path, sessionId })
  }
})
afterAll(() => removeTestTree(base))

const opened: ClaudeHomeSubscriptions[] = []
afterEach(async () => {
  await Promise.all(opened.splice(0).map((subscriptions) => subscriptions.closeAll()))
})

function setup() {
  const registry = new ClaudeHomeRegistry({ home, listWorktrees: async (at) => [at], isAlive: async () => true })
  const subscriptions = new ClaudeHomeSubscriptions(registry, new Set())
  opened.push(subscriptions)
  const close = claudeHomeHandlers(registry, subscriptions, undefined, () => [{ path: root }]).find((handler) => handler.channel.name === 'claudeHome.close')!
  const changed: string[][] = []
  const window: Subscriber = {
    id: 1,
    send: (channel, payload) => {
      if (channel.endsWith('claudeHome.changed')) changed.push((payload as { transcripts: string[] }).transcripts)
    },
    isDestroyed: () => false,
    once: () => undefined,
  }
  const closeOnce = async (): Promise<boolean> => ((await close.handle({ projectRoot: root }, { event: { sender: window } as never })) as { closed: boolean }).closed
  return { subscriptions, window, changed, closeOnce }
}

/** Appends a line to the transcript, as a running Session does. */
const append = (path: string): Promise<void> => appendFile(path, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: 'more' } })}\n`)

describe('claudeHome.close of a Project with many transcript folders', () => {
  it('leaves no watch handle open and reports nothing; the Project opens again and reports a change', async () => {
    const { subscriptions, window, changed, closeOnce } = setup()
    const before = watchHandles()
    await subscriptions.subscribe(window, root)
    // A folder and its transcript each: every one of them watched.
    expect(watchHandles() - before).toBeGreaterThanOrEqual(2 * (WORKTREES + 1))

    expect(await closeOnce()).toBe(true)
    // Node gives a closed handle back on a later turn of the event loop.
    await vi.waitFor(() => expect(watchHandles()).toBe(before), { timeout: ms(2000), interval: 10 })
    for (const { path } of transcripts) await append(path)
    // Longer than the debounce of a watch (150 ms) and chokidar's settle, times the run's multiplier.
    await delay(ms(500))
    expect(changed).toEqual([])
    expect(watchHandles()).toBe(before)

    await subscriptions.subscribe(window, root)
    const last = transcripts.at(-1)!
    await append(last.path)
    await vi.waitFor(() => expect(changed.flat()).toContain(last.sessionId), { timeout: ms(5000), interval: 20 })
    expect(await closeOnce()).toBe(true)
    await vi.waitFor(() => expect(watchHandles()).toBe(before), { timeout: ms(2000), interval: 10 })
  })

  it('opened again while the close is under way, the Project keeps its watch and reports a change', async () => {
    const { subscriptions, window, changed, closeOnce } = setup()
    const before = watchHandles()
    await subscriptions.subscribe(window, root)
    const open = watchHandles() - before

    const closing = closeOnce()
    await subscriptions.subscribe(window, root)
    expect(await closing).toBe(true)
    await vi.waitFor(() => expect(watchHandles() - before).toBe(open), { timeout: ms(2000), interval: 10 })

    const last = transcripts.at(-1)!
    await append(last.path)
    await vi.waitFor(() => expect(changed.flat()).toContain(last.sessionId), { timeout: ms(5000), interval: 20 })
    expect(await closeOnce()).toBe(true)
    await vi.waitFor(() => expect(watchHandles()).toBe(before), { timeout: ms(2000), interval: 10 })
  })
})
