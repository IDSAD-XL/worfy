// The two Machines of connect-over-link.test.tsx (worfy-polish ticket 435), linked over a real connection of the link
// bench. alpha's window connects a folder of beta. beta runs the real `projects` handlers, ProjectConnector and Project
// store over a real git repository; the claude request of the draft and bin/project-connect are stand-ins that wait for
// the test; the Harness knows the folder once a write of its Profile ended. The link waits LINK_WAIT_MS instead of its 30 seconds for the draft and the write; the limit is not touched.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { z } from 'zod'
import { ClientRegistry } from '../../src/main/clients'
import type { HandlerModule, InvokeHandler } from '../../src/main/ipc/index'
import { LinkConnection } from '../../src/main/link/connection'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import type { ConnectDeps } from '../../src/main/projects/connect'
import type { LinkedState } from '../../src/shared/ipc/linked'
import type { ProfileDraft } from '../../src/shared/ipc/projects'
import { ms } from '../time-scale'
import { LinkBench } from './link-bench'

const SLOW = ['projects.connect.draft', 'projects.connect.write']
const LINK_WAIT_MS = 150

/** The handlers as a worfy without `follow` has them: the inputs of its two channels, over the same code. */
function older(handlers: HandlerModule): HandlerModule {
  const inputs: Record<string, z.ZodType> = {
    'projects.connect.draft': z.object({ draftId: z.string(), root: z.string(), mode: z.string(), workflowFolder: z.string().nullable() }),
    'projects.connect.write': z.object({ root: z.string(), draft: z.unknown() }),
  }
  return handlers.map((handler): InvokeHandler => {
    const input = inputs[handler.channel.name]
    return input === undefined ? handler : ({ ...handler, channel: { ...handler.channel, input } } as unknown as InvokeHandler)
  })
}

export async function connectMachines(options: { older?: boolean; origin?: boolean; /** The channels the link waits for only LINK_WAIT_MS. */ slow?: string[] } = {}) {
  const slow = options.slow ?? SLOW
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-connect-link-')))
  const root = join(scratch, 'shop')
  mkdirSync(root)
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  execFileSync('git', ['init', '-q', '-b', 'main', root], { env })
  // With an origin the dialog asks gh there for its accounts, and offers "Check again".
  if (options.origin === true) execFileSync('git', ['-C', root, 'remote', 'add', 'origin', 'https://git.example.com/acme/shop.git'], { env })
  mkdirSync(join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_DATA_DIR', join(scratch, 'data'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_HARNESS_HOME', '')
  const draft: ProfileDraft = {
    profile: { name: 'shop', mode: 'silent', commands: { test: 'npm test' }, language: { reports: 'en', team: 'en', docs: 'en' }, attribution: 'off', workflow: { finish: 'local-green', folder: null } },
    rules: '# shop\n',
    gate: [{ key: 'shop', match: root, profile: 'shop', root: { fast: ['test'], full: ['test'] } }],
  }

  const call = LinkConnection.prototype.call
  vi.spyOn(LinkConnection.prototype, 'call').mockImplementation(function (this: LinkConnection, channel, input, timeoutMs) {
    return call.call(this, channel, input, slow.includes(channel) ? LINK_WAIT_MS : timeoutMs)
  })

  /** The draft Sessions beta started. */
  const sessions: { state: 'running' | 'stopped' | 'finished'; finish: () => void }[] = []
  /** The writes that wait in beta's bin/project-connect, how many there were, and the folders put into its list. */
  const waiting: (() => void)[] = []
  const beta = { harnessAsked: 0, writes: 0, added: [] as string[] }
  /** What each write was given, and whether one ended: only then does the Harness know the folder. */
  const given: ProfileDraft[] = []
  let written = false
  let releaseHarness: () => void = () => undefined
  let harnessHeld = Promise.resolve()
  const out = (value: unknown, code = 0) => ({ code, stdout: JSON.stringify(value), stderr: '' })
  /** What `--check` says of any draft of the folder once a write of it went through: its own Project is in the way. */
  const taken = () => ({
    ok: false,
    errors: [
      { path: 'profile.name', kind: 'conflict', message: `the name is taken: ${join(scratch, 'projects', 'shop')} exists` },
      { path: 'gate[0].key', kind: 'conflict', message: 'the key shop is already in the gate registry' },
      { path: 'gate[0].match', kind: 'conflict', message: `${root} is already in the gate registry` },
    ],
  })
  const standIns = (app: ConnectDeps): ConnectDeps => ({
    ...app,
    gh: () => Promise.reject(new Error('no gh')),
    profile: () => Promise.resolve({ code: written ? 0 : 3, stdout: written ? JSON.stringify(draft.profile) : '', stderr: '' }),
    gateRegistries: () => Promise.resolve([]),
    connect: async (args: readonly string[], stdin: string) => {
      if (args[0] === '--facts') return out({ repos: [] })
      if (args.length > 0) return written ? out(taken(), 1) : out({ ok: true })
      beta.writes++
      given.push(JSON.parse(stdin) as ProfileDraft)
      await new Promise<void>((resolve) => waiting.push(resolve))
      written = true
      return out({ ok: true, qmd: { status: 'ok' } })
    },
    harness: async () => {
      beta.harnessAsked++
      await harnessHeld
      return { state: { kind: 'installed', enabled: true, version: '1.0.0' } } as never
    },
    oneShot: (_prompt, { signal }) =>
      new Promise((resolve, reject) => {
        const session: (typeof sessions)[number] = {
          state: 'running',
          finish: () => {
            session.state = 'finished'
            resolve({ structured: draft } as never)
          },
        }
        sessions.push(session)
        signal?.addEventListener('abort', () => {
          session.state = 'stopped'
          reject(new Error('aborted'))
        })
      }),
    runDir: () => join(scratch, 'run'),
    draftSchema: () => ({ type: 'object', properties: {} }),
    add: (path, given) => {
      beta.added.push(path)
      return app.add(path, given)
    },
  })
  vi.doMock('../../src/main/projects/connect', async (importOriginal) => {
    const real = await importOriginal<typeof import('../../src/main/projects/connect')>()
    return {
      ...real,
      ProjectConnector: class extends real.ProjectConnector {
        constructor(app: ConnectDeps) {
          super(standIns(app))
        }
      },
    }
  })
  // The login shell and the offer of a team reviewer, which runs the Harness, are not this test's.
  vi.doMock('../../src/main/harness/script-env', () => ({ harnessScriptEnv: () => Promise.resolve(process.env) }))
  vi.doMock('../../src/main/projects/review-offer', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/main/projects/review-offer')>()), offerTeamReviewer: () => Promise.resolve(false) }))

  /** worfy starts on beta: its modules are fresh. Otherwise only its link does, whatever a window of alpha loads again. */
  let handlers: HandlerModule | undefined
  const load = async (): Promise<HandlerModule> => {
    if (handlers === undefined) {
      vi.resetModules()
      handlers = (await import('../../src/main/ipc/projects')).default
    }
    return options.older === true ? older(handlers) : handlers
  }

  const clients = new ClientRegistry(() => [])
  const bench = new LinkBench({ ipcModules: { './projects.ts': load }, addClient: (client) => clients.add(client) })
  const a = await bench.machine('alpha')
  const b = await bench.machine('beta')
  await bench.link(a, b)
  const machine = b.service.machine.id
  b.service.settings.set({ projectsAccess: true, machines: { [a.service.machine.id]: 'all' } })
  // A call waits for a lost connection only that long, so a drop is told to the dialog soon.
  const calls = new RemoteCalls(a.service, { continueWithinMs: 100 })
  let onBeta = new RemoteCalls(b.service)
  const known = () => calls.machines().find((each) => each.id === machine)
  const shared = async (): Promise<void> => {
    if (!a.service.isConnected(machine)) await a.service.connect(machine).catch(() => undefined)
    await vi.waitFor(() => expect(known()).toMatchObject({ online: true, sharing: 'yes' }), { timeout: ms(5_000), interval: 5 })
  }
  await shared()

  return {
    machine,
    root,
    sessions,
    beta,
    given,
    /** What alpha's main knows of beta, and its change. */
    linked: (): LinkedState['machines'] => calls.machines(),
    onLinked: (listener: () => void): void => void calls.on('changed', listener),
    /** beta's Harness answers only once releaseHarness is called. */
    holdHarness: (): void => {
      harnessHeld = new Promise((resolve) => (releaseHarness = resolve))
    },
    releaseHarness: (): void => releaseHarness(),
    /** bin/project-connect ends every write that waits. */
    releaseWrites: (): void => waiting.splice(0).forEach((release) => release()),
    call: (channel: string, input: unknown): Promise<unknown> => calls.call(machine, channel, input),
    dropLink: async (): Promise<void> => {
      await b.service.stop()
      await vi.waitFor(() => expect(known()?.online).toBe(false), { timeout: ms(5_000), interval: 5 })
    },
    /** The link is back: with the same worfy on beta, or one that `started` again. */
    restoreLink: async (started = false): Promise<void> => {
      if (started) handlers = undefined
      await bench.restart(b)
      onBeta = new RemoteCalls(b.service)
      await shared()
    },
    close: async (): Promise<void> => {
      releaseHarness()
      for (const session of sessions) if (session.state === 'running') session.finish()
      waiting.splice(0).forEach((release) => release())
      calls.removeAllListeners()
      onBeta.removeAllListeners()
      await bench.close()
      for (const path of ['../../src/main/projects/connect', '../../src/main/harness/script-env', '../../src/main/projects/review-offer']) vi.doUnmock(path)
      vi.unstubAllEnvs()
      await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    },
  }
}
