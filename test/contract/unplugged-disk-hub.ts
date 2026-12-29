// The process test/contract/unplugged-disk.test.ts pulls a disk out from under: worfy's own WorkflowHub over the Project
// folders named on the command line, in a process of its own because the defect it guards against ends the process. It
// writes a line of JSON for each model of each Project, and closes the hub when its stdin ends.
import { fullLayout } from '../../src/main/workflow/folder'
import { epicStatusRunner } from '../../src/main/workflow/reader'
import { WorkflowHub } from '../../src/main/workflow/watch'

const [claudeHome = '', ...roots] = process.argv.slice(2)
const env = (): Promise<NodeJS.ProcessEnv> => Promise.resolve(process.env)
const hub = new WorkflowHub({
  claudeHome,
  env,
  run: epicStatusRunner(claudeHome, env),
  layout: (root) => Promise.resolve(fullLayout(root)),
  folderLookMs: 300,
  ticketsRootRetryMs: 100,
  debounceMs: 50,
})

async function say(root: string): Promise<void> {
  const model = await hub.model(root)
  if (model === null) return
  process.stdout.write(`${JSON.stringify({ root, error: model.error?.message ?? null, states: model.tickets.map((ticket) => `${ticket.num} ${ticket.state}`) })}\n`)
}

async function main(): Promise<void> {
  for (const root of roots) {
    await hub.open(root, { id: 1, send: () => void say(root) })
    await say(root)
  }
  process.stdin.resume()
  process.stdin.once('end', () => void hub.closeAll().then(() => process.exit(0)))
}
void main()
