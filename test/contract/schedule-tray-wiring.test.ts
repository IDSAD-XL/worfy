// How src/main/index.ts wires the Windows background of the Schedules (worfy-schedules ticket 11, src/main/schedules/
// tray.ts), read from its source: the last window closed goes to WindowsBackground.allClosed() and nowhere else; the
// first window is skipped only for a start the background says opens none; the background starts after the first
// window, and stops on will-quit. What the background does is checked in test/unit/schedule-windows-background.test.ts.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const INDEX = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'main', 'index.ts'), 'utf8')

/** The code of the file without its comments, one statement per line as written. */
const code = INDEX.split('\n')
  .filter((line) => !/^\s*(\/\/|\*|\/\*)/u.test(line))
  .join('\n')

describe('the Windows background in src/main/index.ts', () => {
  it('hands the last window closed to the background, and quits nowhere else on it', () => {
    expect(code.match(/'window-all-closed'/gu)).toHaveLength(1)
    expect(code).toMatch(/app\.on\(\s*'window-all-closed',\s*\(\)\s*=>\s*background\.allClosed\(\)\s*\)/u)
  })

  it('makes the background before the app is ready, and stops it on will-quit', () => {
    expect(code).toMatch(/const \{ background, stop: stopBackground \} = unlessCheckCopy\('startWindowsBackground', \(\) => startWindowsBackground\(bringWindow\)\) \?\?/u)
    // onQuit gives it to will-quit; in a Check copy there is none.
    expect(code).toMatch(/onQuit\(stopBackground\)/u)
    expect(code).toMatch(/app\.on\('will-quit', stop\)/u)
    expect(code.indexOf('startWindowsBackground(')).toBeLessThan(code.indexOf('.whenReady()'))
  })

  it('skips the first window only for a start the background says opens none, and starts the background after it', () => {
    const firstWindow = code.indexOf("inStep('createMainWindow'")
    expect(code).toMatch(/if \(!background\.startsHidden\(process\.argv\)\) inStep\('createMainWindow', \(\) => createMainWindow\(\{ firstOfStart: true \}\)\)/u)
    const start = code.indexOf('background.start()')
    expect(start).toBeGreaterThan(firstWindow)
    expect(code.indexOf('started = true')).toBeGreaterThan(firstWindow)
    expect(code.indexOf('started = true')).toBeLessThan(start)
  })
})
