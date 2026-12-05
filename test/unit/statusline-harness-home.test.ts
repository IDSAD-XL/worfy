// The status line bridge in the Harness home (worfy-harness-standalone ticket 04): the `statusLine`
// worfy writes runs <harnessHome>/statusline-bridge.sh (node '<harnessHome>/statusline-bridge.mjs'
// on Windows), copied there from the app's Resources, so removing the app leaves the status line
// working. A `statusLine` that runs the bridge inside an app is rewritten by the move form; a command
// of the user's own, without a bridge, is never touched by it. After an Update the copy the status line
// runs is brought up to the app's (refreshBridge, review round 1). Everything runs in a temporary
// folder: no real ~/.claude and no real Harness home.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildPlan, otherBuildBridge, type PlanOptions } from '../../src/main/harness/migrate/plan'
import { BRIDGE_ENTRY, BRIDGE_SCRIPT, bridgeCommand, bridgeFile, limitsBridgeState, placeBridge, refreshBridge } from '../../src/main/harness/status-line'
import { removeTestTree } from '../remove'

const REPO = join(__dirname, '..', '..')
const PLATFORM = process.platform
const WINDOWS = PLATFORM === 'win32'
const USER_COMMAND = 'bash ~/.claude/statusline.sh'

let root: string
let claudeHome: string
let harnessHome: string
let resources: string
let settingsFile: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-bridge-home-')))
  claudeHome = join(root, 'home', '.claude')
  harnessHome = join(claudeHome, 'worfy-harness')
  resources = join(root, 'worfy.app', 'Contents', 'Resources')
  mkdirSync(claudeHome, { recursive: true })
  mkdirSync(resources, { recursive: true })
  copyFileSync(join(REPO, 'scripts', BRIDGE_ENTRY), join(resources, BRIDGE_ENTRY))
  copyFileSync(join(REPO, 'scripts', BRIDGE_SCRIPT), join(resources, BRIDGE_SCRIPT))
  settingsFile = join(claudeHome, 'settings.json')
})

afterEach(() => {
  removeTestTree(root)
})

const settings = (command: string): void => writeFileSync(settingsFile, `${JSON.stringify({ theme: 'dark', statusLine: { type: 'command', command } }, null, 2)}\n`)
/** The bridge a `statusLine` of this build names: in the Harness home. */
const homeBridge = (): string => bridgeFile(PLATFORM, harnessHome)
/** The bridge inside the app, as builds before this ticket wrote it into `statusLine`. */
const appBridge = (): string => bridgeFile(PLATFORM, resources)

function planOptions(extra: Partial<PlanOptions> = {}): PlanOptions {
  return {
    claudeHome,
    harnessHome,
    claudeJson: join(claudeHome, '.claude.json'),
    userHome: join(root, 'home'),
    bridgeScript: homeBridge(),
    bridgeSource: resources,
    platform: PLATFORM,
    offered: true,
    env: { HOME: join(root, 'home') },
    ...extra,
  }
}

describe('the move form and the bridge in the Harness home', () => {
  it('a statusLine that runs the bridge inside the app becomes the bridge in the Harness home, its argument kept; the plan writes nothing', () => {
    const before = bridgeCommand(PLATFORM, appBridge(), ` '${USER_COMMAND}'`)
    settings(before)
    const { view, operations } = buildPlan(planOptions())
    const row = view.rows.find((each) => each.group === 'status-line')
    const after = bridgeCommand(PLATFORM, homeBridge(), ` '${USER_COMMAND}'`)
    expect(row).toMatchObject({ label: before, choices: ['remove', 'keep'], defaultChoice: 'remove', detail: `becomes: ${after}`, note: null })
    expect(operations.get('status-line')).toEqual({ kind: 'status-line', command: after })
    expect(existsSync(harnessHome)).toBe(false)
    expect(readFileSync(settingsFile, 'utf8')).toContain(JSON.stringify(before))
  })

  it('a statusLine that already runs the bridge in the Harness home has no row', () => {
    settings(bridgeCommand(PLATFORM, homeBridge(), ` '${USER_COMMAND}'`))
    placeBridge(resources, harnessHome)
    expect(buildPlan(planOptions()).view.rows.filter((each) => each.group === 'status-line')).toEqual([])
  })

  it("a statusLine command of the user's own, without a bridge, gets no row and is left as it is", () => {
    settings(USER_COMMAND)
    const before = readFileSync(settingsFile, 'utf8')
    const { view, operations } = buildPlan(planOptions())
    expect(view.rows.filter((each) => each.group === 'status-line')).toEqual([])
    expect(operations.has('status-line')).toBe(false)
    expect(otherBuildBridge(USER_COMMAND, { platform: PLATFORM, bridgeScript: homeBridge(), userHome: join(root, 'home') })).toBeNull()
    expect(readFileSync(settingsFile, 'utf8')).toBe(before)
  })

  it('with neither the bridge in the Harness home nor a source to copy it from, the row is kept and names the missing file', () => {
    settings(bridgeCommand(PLATFORM, appBridge(), ` '${USER_COMMAND}'`))
    const row = buildPlan(planOptions({ bridgeSource: join(root, 'gone') })).view.rows.find((each) => each.group === 'status-line')
    expect(row).toMatchObject({ choices: ['keep'], note: `this build has no ${bridgeFile(PLATFORM, join(root, 'gone'))}` })
  })
})

describe('"Limits from terminal" and the bridge in the Harness home', () => {
  const state = (source: string | null = resources) => limitsBridgeState({ platform: PLATFORM, settingsFile, bridge: homeBridge(), source, exists: existsSync })

  it('the bridge inside the app is offered the bridge in the Harness home, which is not there yet but comes from the app', () => {
    settings(bridgeCommand(PLATFORM, appBridge(), ` '${USER_COMMAND}'`))
    expect(state()).toEqual({
      kind: 'offer',
      detail: 'statusLine runs a bridge other than the one in the Harness home',
      current: bridgeCommand(PLATFORM, appBridge(), ` '${USER_COMMAND}'`),
      command: bridgeCommand(PLATFORM, homeBridge(), ` '${USER_COMMAND}'`),
    })
  })

  it('the bridge in the Harness home in place: OK; its file gone: offered again while the app can copy it, else unavailable', () => {
    settings(bridgeCommand(PLATFORM, homeBridge(), ` '${USER_COMMAND}'`))
    placeBridge(resources, harnessHome)
    expect(state().kind).toBe('bridged')
    removeTestTree(harnessHome)
    expect(state()).toMatchObject({ kind: 'offer', detail: `statusLine runs ${homeBridge()}, which is missing`, command: bridgeCommand(PLATFORM, homeBridge(), ` '${USER_COMMAND}'`) })
    expect(state(null)).toMatchObject({ kind: 'unavailable', reason: `This build has no ${homeBridge()}` })
  })
})

describe('placeBridge', () => {
  it('copies the entry and the Node script into the Harness home, executable, and nothing else', () => {
    placeBridge(resources, harnessHome)
    expect(readdirSync(harnessHome).sort()).toEqual([BRIDGE_SCRIPT, BRIDGE_ENTRY].sort())
    for (const name of [BRIDGE_ENTRY, BRIDGE_SCRIPT]) expect(readFileSync(join(harnessHome, name), 'utf8')).toBe(readFileSync(join(resources, name), 'utf8'))
    if (!WINDOWS) expect(statSync(join(harnessHome, BRIDGE_ENTRY)).mode & 0o111).toBe(0o111)
  })

  it('leaves a copy that is already the same alone, and replaces one that differs', () => {
    placeBridge(resources, harnessHome)
    const entry = join(harnessHome, BRIDGE_ENTRY)
    const past = new Date('2026-01-01T00:00:00Z')
    utimesSync(entry, past, past)
    placeBridge(resources, harnessHome)
    expect(statSync(entry).mtimeMs).toBe(past.getTime())
    writeFileSync(join(harnessHome, BRIDGE_SCRIPT), '// an older bridge\n')
    placeBridge(resources, harnessHome)
    expect(readFileSync(join(harnessHome, BRIDGE_SCRIPT), 'utf8')).toBe(readFileSync(join(resources, BRIDGE_SCRIPT), 'utf8'))
    expect(readdirSync(harnessHome).sort()).toEqual([BRIDGE_SCRIPT, BRIDGE_ENTRY].sort())
  })

  it('throws and writes nothing when the app has no bridge', () => {
    expect(() => placeBridge(join(root, 'gone'), harnessHome)).toThrow()
    expect(existsSync(harnessHome) ? readdirSync(harnessHome) : []).toEqual([])
  })
})

describe('refreshBridge: the copy in the Harness home follows the app after an Update', () => {
  const refresh = (source: string | null = resources): boolean => refreshBridge({ platform: PLATFORM, settingsFile, bridge: homeBridge(), source })
  const stale = '// the bridge of an older build\n'

  it('a statusLine that runs the copy in the Harness home: a copy that differs from the app is replaced, one that is the same is left alone', () => {
    settings(bridgeCommand(PLATFORM, homeBridge(), ` '${USER_COMMAND}'`))
    placeBridge(resources, harnessHome)
    writeFileSync(join(harnessHome, BRIDGE_SCRIPT), stale)
    expect(refresh()).toBe(true)
    for (const name of [BRIDGE_ENTRY, BRIDGE_SCRIPT]) expect(readFileSync(join(harnessHome, name), 'utf8')).toBe(readFileSync(join(resources, name), 'utf8'))

    const past = new Date('2026-01-01T00:00:00Z')
    for (const name of [BRIDGE_ENTRY, BRIDGE_SCRIPT]) utimesSync(join(harnessHome, name), past, past)
    expect(refresh()).toBe(false)
    for (const name of [BRIDGE_ENTRY, BRIDGE_SCRIPT]) expect(statSync(join(harnessHome, name)).mtimeMs).toBe(past.getTime())
    expect(readdirSync(harnessHome).sort()).toEqual([BRIDGE_SCRIPT, BRIDGE_ENTRY].sort())
  })

  it("a statusLine of the user's own, or one that runs the bridge inside the app: the stale copy is not touched", () => {
    placeBridge(resources, harnessHome)
    writeFileSync(join(harnessHome, BRIDGE_SCRIPT), stale)
    for (const command of [USER_COMMAND, bridgeCommand(PLATFORM, appBridge(), ` '${USER_COMMAND}'`)]) {
      settings(command)
      expect(refresh(), command).toBe(false)
      expect(readFileSync(join(harnessHome, BRIDGE_SCRIPT), 'utf8')).toBe(stale)
    }
  })

  it('no copy in the Harness home, no settings.json, or no app to copy from: nothing is written', () => {
    expect(refresh()).toBe(false)
    settings(bridgeCommand(PLATFORM, homeBridge(), ` '${USER_COMMAND}'`))
    expect(refresh()).toBe(false)
    expect(existsSync(harnessHome)).toBe(false)
    placeBridge(resources, harnessHome)
    writeFileSync(join(harnessHome, BRIDGE_SCRIPT), stale)
    expect(refresh(null)).toBe(false)
    expect(refreshBridge({ platform: PLATFORM, settingsFile, bridge: null, source: resources })).toBe(false)
    expect(readFileSync(join(harnessHome, BRIDGE_SCRIPT), 'utf8')).toBe(stale)
  })
})
