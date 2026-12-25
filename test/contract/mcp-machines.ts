// The two Machines of mcp-over-link.test.tsx (worfy-polish ticket 435), linked over a real connection of the link bench.
// alpha's window has the chip «MCP n/m»; beta runs the Session, a stand-in whose Sign in is the real one of the Claude
// driver (claudeMcp.act) over a query that answers as Claude Code does: a page, then needs-auth until the person has
// signed in. beta's handlers are the real `agent` ones. The link waits LINK_WAIT_MS instead of its 30 seconds for
// `agent.mcpAction`; the limit itself is not touched.
import { tmpdir } from 'node:os'
import { expect, vi } from 'vitest'
import { z } from 'zod'
import type { SessionRegistry } from '../../src/main/agent/session'
import { ClientRegistry } from '../../src/main/clients'
import { agentHandlers } from '../../src/main/ipc/agent'
import type { HandlerModule, InvokeHandler } from '../../src/main/ipc/index'
import { LinkConnection } from '../../src/main/link/connection'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import { claudeMcp } from '../../src/main/vendors/claude/mcp'
import type { McpServerRow } from '../../src/shared/agent/mcp-status'
import { ms } from '../time-scale'
import { LinkBench } from './link-bench'

const LINK_WAIT_MS = 150

/** The handlers as a worfy without `follow` has them: the input of agent.mcpAction, over the same code. */
const older = (handlers: HandlerModule): HandlerModule =>
  handlers.map((handler): InvokeHandler =>
    handler.channel.name === 'agent.mcpAction' ? ({ ...handler, channel: { ...handler.channel, input: z.object({ sessionId: z.string(), name: z.string(), action: z.string() }) } } as unknown as InvokeHandler) : handler,
  )

export async function mcpMachines(row: McpServerRow, options: { older?: boolean } = {}) {
  const call = LinkConnection.prototype.call
  vi.spyOn(LinkConnection.prototype, 'call').mockImplementation(function (this: LinkConnection, channel, input, timeoutMs) {
    return call.call(this, channel, input, channel === 'agent.mcpAction' ? LINK_WAIT_MS : timeoutMs)
  })
  /** The sign-in pages opened, whether the person has signed in, what Claude Code refuses with, and the Restarts that wait. */
  const beta = { pages: 0, signedIn: false, refusal: null as string | null, restarts: [] as (() => void)[] }
  const query = {
    mcpAuthenticate: () => {
      beta.pages++
      return Promise.resolve({ authUrl: 'https://auth.example/authorize', callbackExpected: true })
    },
    mcpServerStatus: () =>
      beta.refusal === null
        ? Promise.resolve([{ name: row.name, status: beta.signedIn ? 'connected' : 'needs-auth', config: { type: 'http', url: 'https://mcp.example' }, scope: 'user' }])
        : Promise.reject(new Error(beta.refusal)),
  }
  const rows = (): McpServerRow[] => [beta.signedIn ? { ...row, status: 'connected', actions: [] } : row]
  const session = {
    cwd: tmpdir(),
    mcp: () => Promise.resolve(rows()),
    mcpAction: async (name: string, action: 'sign-in' | 'restart') => {
      if (action === 'restart') {
        await new Promise<void>((resolve) => beta.restarts.push(resolve))
        return { servers: rows(), error: null }
      }
      const error = await claudeMcp.act!({ query, readMcp: () => Promise.resolve(null) } as never, name, action).then(() => null, (reason: Error) => reason.message)
      return { servers: rows(), error }
    },
  }
  const registry = { get: () => session, list: () => [], find: () => undefined, masking: null, noteInput: () => undefined } as unknown as SessionRegistry
  const load = (): Promise<HandlerModule> => {
    const handlers = agentHandlers(() => registry, undefined, () => undefined, () => [])
    return Promise.resolve(options.older === true ? older(handlers) : handlers)
  }

  const clients = new ClientRegistry(() => [])
  const bench = new LinkBench({ ipcModules: { './agent.ts': load }, addClient: (client) => clients.add(client) })
  const a = await bench.machine('alpha')
  const b = await bench.machine('beta')
  await bench.link(a, b)
  const machine = b.service.machine.id
  b.service.settings.set({ projectsAccess: true, machines: { [a.service.machine.id]: 'all' } })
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
    beta,
    call: (channel: string, input: unknown): Promise<unknown> => calls.call(machine, channel, input),
    dropLink: async (): Promise<void> => {
      await b.service.stop()
      await vi.waitFor(() => expect(known()?.online).toBe(false), { timeout: ms(5_000), interval: 5 })
    },
    /** worfy starts again on beta: its handlers know no call from before. */
    startAgain: async (): Promise<void> => {
      await bench.restart(b)
      onBeta = new RemoteCalls(b.service)
      await shared()
    },
    close: async (): Promise<void> => {
      beta.signedIn = true
      beta.restarts.splice(0).forEach((done) => done())
      onBeta.removeAllListeners()
      await bench.close()
    },
  }
}
