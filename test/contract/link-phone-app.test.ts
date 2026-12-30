// The app's own wiring over a link with a phone and a computer (worfy-mobile ticket 02; ADR-0133): the Assistant is not
// offered the phone as a home, reads nothing that waits there and calls no function on it; the computer next to it is
// treated as before. The link and the calls over it stand in; no Claude Code starts, and no source is read.
import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { afterAll, expect, it, vi } from 'vitest'
import { isPhone, type LinkPlatform } from '../../src/shared/ipc/link'
import { removeTestTree } from '../remove'

const app = vi.hoisted(() => ({ link: undefined as unknown, calls: undefined as unknown, asked: [] as string[] }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined, getPreferredSystemLanguages: () => ['en'] },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null, fromWebContents: () => null },
  webContents: { fromId: () => undefined },
  Notification: class {
    static isSupported = () => false
  },
}))
vi.mock('../../src/main/link/service', async (original) => ({ ...(await original<object>()), appLinkService: () => app.link }))
vi.mock('../../src/main/link/remote-calls', async (original) => ({
  ...(await original<object>()),
  appRemoteCalls: () => app.calls,
  callOn: (machine: string, channel: string) => {
    app.asked.push(`${machine} ${channel}`)
    return Promise.resolve({ ok: true, value: { projects: [], items: [] } })
  },
}))

const [PHONE, PC] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
const machines: { id: string; name: string; platform?: LinkPlatform }[] = [
  { id: PHONE, name: 'Phone', platform: 'ios' },
  { id: PC, name: 'Desk' },
]
app.link = Object.assign(new EventEmitter(), {
  machine: { id: '33333333-3333-4333-8333-333333333333', name: 'Attic' },
  localMachine: () => ({ id: '33333333-3333-4333-8333-333333333333', name: 'Attic', protocol: 3, build: '1.0.0+bench' }),
  settings: { levelOf: () => 'all' },
  linkedMachines: () => machines,
  linkedComputers: () => machines.filter(({ platform }) => !isPhone(platform)),
  accepts: () => true,
})
app.calls = Object.assign(new EventEmitter(), { machines: () => machines.map(({ id }) => ({ id, online: true, sharing: 'yes', readOnly: false, epoch: 1 })) })

const data = mkdtempSync(join(tmpdir(), 'worfy-link-phone-app-'))
vi.stubEnv('WORFY_DATA_DIR', data)
afterAll(() => {
  vi.unstubAllEnvs()
  removeTestTree(data)
})

it('the Assistant is offered the computer alone as its second home', async () => {
  const { appHomeMove } = await import('../../src/main/assistant/home/move-app')
  expect(appHomeMove().view().machines).toEqual([expect.objectContaining({ id: PC, name: 'Desk' })])
  await expect(appHomeMove().change({ op: 'join', machineId: PHONE })).rejects.toThrow('It is not linked with this machine')
})

it('the computer alone is asked what waits there', async () => {
  app.asked.length = 0
  const { appLinkedWaits } = await import('../../src/main/assistant/window/app')
  expect((await appLinkedWaits().refresh()).map(({ name, problem }) => ({ name, problem }))).toEqual([{ name: 'Desk', problem: null }])
  expect(app.asked).toEqual([`${PC} assistant.waiting`])
})

it('the chat calls a function on the computer, and knows no phone', async () => {
  const { functionsForChat } = await import('../../src/main/assistant/calls/app')
  const server = (await functionsForChat('turn-1')) as unknown as { instance: McpServer }
  const [ours, theirs] = InMemoryTransport.createLinkedPair()
  await server.instance.connect(theirs)
  const client = new Client({ name: 'chat-stand-in', version: '1.0.0' })
  await client.connect(ours)
  app.asked.length = 0
  const call = async (machine: string): Promise<string> => JSON.stringify((await client.callTool({ name: 'worfy_call', arguments: { channel: 'projects.list', input: {}, machine } })).content)
  expect(await call('Phone')).toContain('No Linked machine «Phone». Linked: Desk.')
  expect(app.asked).toEqual([])
  await call('Desk')
  expect(app.asked).toEqual([`${PC} projects.list`])
  await client.close()
})
