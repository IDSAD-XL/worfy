// The two Machines of epic-edit-over-link.test.tsx (worfy-polish ticket 435), linked over a real connection of the link
// bench. alpha's window shows an Epic of a Project of beta in Silent mode; beta has the real read and edit channels of
// the Epic overview over a real Workflow folder. A window goes on over a drop shorter than CONTINUE_MS here.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { ClientRegistry } from '../../src/main/clients'
import type { HandlerModule } from '../../src/main/ipc/index'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import type { ProjectLayout } from '../../src/main/workflow/folder'
// The marks of these channels, which alpha's side asks before it calls beta.
import '../../src/shared/ipc/epic'
import '../../src/shared/ipc/epic-edit'
import type { LinkedState } from '../../src/shared/ipc/linked'
import { epicStatusSchema, type WorkflowModel } from '../../src/shared/workflow/types'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { LinkBench } from './link-bench'

const PROJECT = 'shop-0000000a'
const EPIC = 'demo-sync'
const FIXTURE = join(import.meta.dirname, '..', 'fixtures', 'epic-overview', 'silent')
const CONTINUE_MS = ms(2_000)

export async function epicEditMachines() {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-epic-link-')))
  const root = join(scratch, 'shop')
  const workflow = join(scratch, 'workflow')
  for (const dir of [root, workflow, join(scratch, 'home'), join(scratch, 'data', PROJECT)]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(scratch, 'data', 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'shop', path: root }], activeId: PROJECT }))
  cpSync(join(FIXTURE, EPIC), join(workflow, '.scratch', EPIC), { recursive: true })
  const spec = join(workflow, '.scratch', EPIC, 'spec.md')
  vi.stubEnv('WORFY_DATA_DIR', join(scratch, 'data'))
  const status = epicStatusSchema.parse(JSON.parse(readFileSync(join(FIXTURE, 'epic-status.json'), 'utf8')))
  const layout: ProjectLayout = { root, mode: 'silent', workflowFolder: workflow, ticketsRoot: join(workflow, '.scratch'), repos: [], workspace: null, reason: null, failed: false }
  const model: WorkflowModel = {
    root,
    epics: status.epics.map((epic) => ({ ...epic, title: 'sync' })),
    tickets: status.tickets.map((ticket) => ({ ...ticket, files: [], filesListed: true, fromBranch: null, manualChecks: [], evidence: [] })),
    error: null,
    branchErrors: [],
    source: null,
  }
  const deps = { layout: () => Promise.resolve(layout), model: () => Promise.resolve(model), home: join(scratch, 'home'), harnessDir: join(import.meta.dirname, '..', '..', 'harness') }
  // Their Project store is of the data folder set above.
  vi.resetModules()
  const { epicHandlers } = await import('../../src/main/ipc/epic')
  const { epicEditHandlers } = await import('../../src/main/ipc/epic-edit')
  const onBeta: Record<string, () => Promise<HandlerModule>> = { './epic.ts': async () => epicHandlers(deps), './epic-edit.ts': async () => epicEditHandlers(deps) }

  const clients = new ClientRegistry(() => [])
  const bench = new LinkBench({ ipcModules: onBeta, continueWithinMs: CONTINUE_MS, addClient: (client) => clients.add(client) })
  const a = await bench.machine('alpha')
  const b = await bench.machine('beta')
  await bench.link(a, b)
  const machine = b.service.machine.id
  b.service.settings.set({ projectsAccess: true, machines: { [a.service.machine.id]: 'all' } })
  const calls = new RemoteCalls(a.service, { continueWithinMs: CONTINUE_MS })
  let sharing = new RemoteCalls(b.service)
  const known = () => calls.machines().find((each) => each.id === machine)
  const shared = async (): Promise<void> => {
    if (!a.service.isConnected(machine)) await a.service.connect(machine).catch(() => undefined)
    await vi.waitFor(() => expect(known()).toMatchObject({ online: true, sharing: 'yes' }), { timeout: ms(5_000), interval: 5 })
  }
  await shared()
  return {
    machine,
    projectId: PROJECT,
    epic: EPIC,
    linked: (): LinkedState['machines'] => calls.machines(),
    onLinked: (listener: () => void): void => void calls.on('changed', listener),
    call: (channel: string, input: unknown): Promise<unknown> => calls.call(machine, channel, input),
    readSpec: (): string => readFileSync(spec, 'utf8'),
    writeSpec: (text: string): void => writeFileSync(spec, text),
    /** The connection breaks off and comes back within the time a window goes on over. */
    dropShortly: async (): Promise<void> => {
      a.service.connectionTo(machine)?.terminate()
      await vi.waitFor(() => expect(a.service.isConnected(machine)).toBe(false), { timeout: ms(5_000), interval: 5 })
      await shared()
    },
    /** beta is away for longer, and comes back. */
    dropLong: async (): Promise<void> => {
      await b.service.stop()
      await vi.waitFor(() => expect(known()?.online).toBe(false), { timeout: ms(5_000), interval: 5 })
      await bench.restart(b)
      sharing.removeAllListeners()
      sharing = new RemoteCalls(b.service)
      await shared()
    },
    close: async (): Promise<void> => {
      calls.removeAllListeners()
      sharing.removeAllListeners()
      await bench.close()
      vi.unstubAllEnvs()
      removeTestTree(scratch)
    },
  }
}
