// The two Machines of test/contract/lost-message-answer.test.tsx (worfy-polish ticket 319): A shows the Projects of B over
// a real link connection (test/contract/link-bench.ts), and B's Session is a stand-in that counts the messages it takes
// and holds its answer. Apart from the test, because this file is typechecked with main's test project and the test, which
// draws the input field, with the renderer's.
import { expect, vi } from 'vitest'
import { ClientRegistry } from '../../src/main/clients'
import { defineHandler, type HandlerModule } from '../../src/main/ipc/index'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import { agentSend } from '../../src/shared/ipc/agent'
import { ms } from '../time-scale'
import { LinkBench } from './link-bench'

const until = (check: () => boolean): Promise<void> => vi.waitFor(() => expect(check()).toBe(true), { timeout: ms(5_000), interval: 5 })

export async function lostAnswerMachines() {
  /** The messages B's Session took. */
  const taken: string[] = []
  let answer: () => void = () => undefined
  const onB: HandlerModule = [
    defineHandler(agentSend, ({ text }) => {
      taken.push(text)
      return new Promise<undefined>((resolve) => (answer = () => resolve(undefined)))
    }),
  ]
  // Only B shares its Projects: A's side of a connection makes no client.
  const clients = new ClientRegistry(() => [])
  const bench = new LinkBench({ ipcModules: { './agent.ts': () => Promise.resolve(onB) }, addClient: (client) => clients.add(client) })
  const a = await bench.machine('alpha')
  const b = await bench.machine('beta')
  await bench.link(a, b)
  const aId = a.service.machine.id
  const bId = b.service.machine.id
  b.service.settings.set({ projectsAccess: true, machines: { [aId]: 'all' } })
  const calls = new RemoteCalls(a.service)
  new RemoteCalls(b.service)
  const connect = async (): Promise<void> => {
    if (!a.service.isConnected(bId)) await a.service.connect(bId)
    await until(() => calls.machines().find((machine) => machine.id === bId)?.sharing === 'yes')
  }
  await connect()

  return {
    taken,
    /** What a window of A gets for a call to B. */
    call: (channel: string, input: unknown): Promise<unknown> => calls.call(bId, channel, input),
    /** Breaks the connection off, and waits until B knows. */
    cut: async (): Promise<void> => {
      a.service.connectionTo(bId)?.terminate()
      await until(() => !b.service.isConnected(aId))
    },
    connect,
    /** B's Session answers the send it holds. */
    answer: (): void => answer(),
    close: async (): Promise<void> => {
      const leaked = bench.leakedSecrets()
      await bench.close()
      expect(leaked).toEqual([])
    },
  }
}
