// Reaching the Check copy of a worfy under test (worfy-guided-acceptance ticket 06): the second worfy is started by the first
// one, not by Playwright, and worfy gives nobody a way into it. So the test changes the `spawn` of the first worfy's main
// process: the copy gets Chromium's own switch for a debugging port on this computer, and the address it then writes to
// stderr is what Playwright connects to. Nothing of this is in worfy itself.
import { join } from 'node:path'
import { chromium, expect, type ElectronApplication, type Page } from '@playwright/test'
import { ms } from '../time-scale'
import { processesWith } from './helpers'

/** What begins the argument that names a copy (copyArgument of src/main/acceptance/check-copy.ts). */
const MARK = '--worfy-check-copy='

export interface StartedCopy {
  /** The argument with its mark: no other process on this computer has it. */
  mark: string
  /** The address of its debugging port; null until it has said it. */
  endpoint: string | null
  /** The last it wrote to stderr. */
  stderr: string
}

/** Opens a debugging port in every Check copy `app` starts from now on, and keeps its address. */
export async function followCheckCopies(app: ElectronApplication): Promise<void> {
  await app.evaluate((_electron, begin) => {
    const holder = globalThis as unknown as { __worfyCheckCopies?: StartedCopy[] }
    const started: StartedCopy[] = (holder.__worfyCheckCopies = [])
    const childProcess = process.getBuiltinModule('node:child_process')
    const spawn = childProcess.spawn as unknown as (...given: unknown[]) => ReturnType<typeof childProcess.spawn>
    const changed = (...given: unknown[]) => {
      const [file, args, options] = given
      const mark = Array.isArray(args) ? args.map(String).find((arg) => arg.startsWith(begin)) : undefined
      if (mark === undefined) return spawn(...given)
      const child = spawn(file, [...(args as string[]), '--remote-debugging-port=0'], options)
      const copy: StartedCopy = { mark, endpoint: null, stderr: '' }
      started.push(copy)
      child.stderr?.on('data', (text: unknown) => {
        copy.stderr = (copy.stderr + String(text)).slice(-20_000)
        copy.endpoint ??= /DevTools listening on (ws:\S+)/.exec(copy.stderr)?.[1] ?? null
      })
      return child
    }
    childProcess.spawn = changed as unknown as typeof childProcess.spawn
    process.getBuiltinModule('node:module').syncBuiltinESMExports()
  }, MARK)
}

/** The copies `app` has started, the first one first. */
export const startedCopies = (app: ElectronApplication): Promise<StartedCopy[]> => app.evaluate(() => (globalThis as unknown as { __worfyCheckCopies?: StartedCopy[] }).__worfyCheckCopies ?? [])

/** The window of the copy that was started as number `n` (from 0), with its strip on the screen. */
export async function copyWindow(app: ElectronApplication, n: number): Promise<Page> {
  let copy: StartedCopy | undefined
  await expect
    .poll(async () => (copy = (await startedCopies(app))[n])?.endpoint ?? `no address yet; its stderr: ${copy?.stderr ?? 'it was not started'}`, { timeout: ms(45_000), message: `check copy ${n} runs` })
    .toMatch(/^ws:/)
  // noDefaults: Electron knows nothing of the settings for downloads that Playwright changes otherwise.
  const browser = await chromium.connectOverCDP(copy!.endpoint!, { noDefaults: true })
  const pages = (): Page[] => browser.contexts().flatMap((context) => context.pages()).filter((page) => page.url().includes('index.html'))
  await expect.poll(() => pages().length, { timeout: ms(30_000), message: 'the copy has its window' }).toBe(1)
  const window = pages()[0]!
  await expect(window.getByTestId('check-strip')).toBeVisible({ timeout: ms(30_000) })
  return window
}

/**
 * The running processes of these copies: each main process by its mark, and Chromium's helpers by the data folder of a copy, which
 * lies below the data folder of the Project.
 */
export function copyProcesses(copies: readonly StartedCopy[], projectDataDir: string): string[] {
  const below = join(projectDataDir, 'check-copy')
  const found = [...copies.map(({ mark }) => mark), below].flatMap((text) => processesWith(text))
  return [...new Set(found.map(({ pid, commandLine }) => `${pid} ${commandLine.slice(0, 300)}`))]
}
