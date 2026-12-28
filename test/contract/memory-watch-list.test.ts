// The list of processes as this very system gives it (src/main/diagnostics/memory-watch-app.ts,
// worfy-polish ticket 550): `ps` on macOS and Linux, Windows PowerShell on Windows. The rules over them are in
// test/unit/memory-watch.test.ts.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { expect, it } from 'vitest'
import { programOf, usageUnder } from '../../src/main/diagnostics/memory-watch'
import { listProcesses } from '../../src/main/diagnostics/memory-watch-app'
import { ms } from '../time-scale'

it(
  'the real list has this process and its child under it, with their memory and their program',
  async () => {
    const child = spawn(process.execPath, ['-e', 'process.stdout.write("up"); setInterval(() => {}, 1000)'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'ignore'] })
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
