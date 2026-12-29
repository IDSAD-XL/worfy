// The list of processes as this very system gives it (src/main/diagnostics/memory-watch-app.ts,
// worfy-polish ticket 550): `ps` on macOS and Linux, Windows PowerShell on Windows. The rules over them are in
// test/unit/memory-watch.test.ts.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { programOf, usageUnder } from '../../src/main/diagnostics/memory-watch'
import { listProcesses } from '../../src/main/diagnostics/memory-watch-app'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'
import { needsZsh, zshPath } from '../zsh'

describe('the name of a program that real shells started (worfy-polish ticket 587)', () => {
  beforeEach(needsZsh)

  /** The name of the program that `file` with `args` becomes in the real list; it prints a line and then waits. */
  async function named(file: string, args: readonly string[]): Promise<string> {
    const child = spawn(file, args, { stdio: ['pipe', 'pipe', 'inherit'] })
    try {
      await once(child.stdout, 'data')
      return programOf((await listProcesses()).find((row) => row.pid === child.pid)?.command ?? '')
    } finally {
      child.kill('SIGKILL')
    }
  }

  it('a script with a path to claude among its arguments is not the agent', async (context) => {
    context.skip(!existsSync('/bin/bash'), 'this machine has no /bin/bash')
    const folder = await mkdtemp(join(tmpdir(), 'worfy-memory-'))
    try {
      const script = join(folder, 'git')
      await writeFile(script, 'echo up\nread -r x\n')
      expect(await named('/bin/bash', [script, 'clone', 'https://example.com/demo/claude'])).toBe('bash')
      expect(await named(zshPath(), [script, 'clone', '/srv/demo/codex'])).toBe('zsh')
    } finally {
      await removeTestTree(folder)
    }
  }, ms(60_000))

  it('a path in the code of `node -e` names nothing', async (context) => {
    context.skip(!existsSync('/bin/bash'), 'this machine has no /bin/bash')
    // The shells start node as an agent's command does; `exec` puts it in the place of the shell.
    const line = `exec "$0" -e 'const from = "/repo/node_modules/demo/index.js"; console.log("up"); setInterval(() => from, 1000)'`
    const node = scriptNode()
    const own = await named(node, ['-e', 'console.log("up"); setInterval(() => {}, 1000)'])
    for (const shell of ['/bin/bash', zshPath()]) expect(await named(shell, ['-c', line, node])).toBe(own)
  }, ms(60_000))
})

it(
  'the real list has this process and its child under it, with their memory and their program',
  async () => {
    const child = spawn(scriptNode(), ['-e', 'process.stdout.write("up"); setInterval(() => {}, 1000)'], { stdio: ['ignore', 'pipe', 'ignore'] })
    try {
      await once(child.stdout, 'data')
      const rows = await listProcesses()
      const own = rows.find((row) => row.pid === process.pid)
      const under = rows.find((row) => row.pid === child.pid)
      expect(under).toMatchObject({ ppid: process.pid })
      // More than a megabyte and less than what a wrong unit would say.
      for (const row of [own, under]) {
        expect(row?.rssKb).toBeGreaterThan(1024)
        expect(row?.rssKb).toBeLessThan(64 * 1024 * 1024)
      }
      expect(programOf(under?.command ?? '')).not.toBe('another program')
      expect(usageUnder(rows, [process.pid]).usedKb).toBeGreaterThanOrEqual((own?.rssKb ?? 0) + (under?.rssKb ?? 0))
    } finally {
      child.kill('SIGKILL')
    }
  },
  ms(60_000),
)
