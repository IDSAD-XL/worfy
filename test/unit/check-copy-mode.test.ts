// The mark of a Check copy (worfy-guided-acceptance ticket 06): with it worfy starts only over folders and stand-ins that its
// environment names, and it is never the Stable copy that looks for an Update.
import { describe, expect, it } from 'vitest'
import { CHECK_COPY_SERVICES, checkCopyRefusal, isCheckCopy, type RefusalSystem, unlessCheckCopy } from '../../src/main/check-copy-mode'
import { runsFromStableCopy, updateEnabled } from '../../src/main/update/stable-copy'

const mac: RefusalSystem = { platform: 'darwin', home: '/Users/user', folderThere: () => true }
const windows: RefusalSystem = { platform: 'win32', home: 'C:\\Users\\user', folderThere: () => true }

const copy = '/Users/user/Library/Application Support/worfy/shop-1/check-copy/k1'
const env = {
  WORFY_CHECK_COPY: '1',
  WORFY_DATA_DIR: `${copy}/data`,
  WORFY_CLAUDE_HOME: `${copy}/claude`,
  CODEX_HOME: `${copy}/codex`,
  WORFY_AGENT: 'fake',
  WORFY_AGENT_SCRIPTS: `${copy}/agent`,
  WORFY_CODEX: 'absent',
  WORFY_GH: `${copy}/no-gh`,
  WORFY_CLAUDE: `${copy}/no-claude`,
}

const windowsCopy = 'C:\\Users\\user\\AppData\\Roaming\\worfy\\shop-1\\check-copy\\k1'
const windowsEnv = {
  ...env,
  WORFY_DATA_DIR: `${windowsCopy}\\data`,
  WORFY_CLAUDE_HOME: `${windowsCopy}\\claude`,
  CODEX_HOME: `${windowsCopy}\\codex`,
  WORFY_AGENT_SCRIPTS: `${windowsCopy}\\agent`,
  WORFY_GH: `${windowsCopy}\\no-gh`,
  WORFY_CLAUDE: `${windowsCopy}\\no-claude`,
}

describe('the mark of a Check copy', () => {
  it('is any value but the empty one', () => {
    expect(isCheckCopy({})).toBe(false)
    expect(isCheckCopy({ WORFY_CHECK_COPY: '' })).toBe(false)
    expect(isCheckCopy({ WORFY_CHECK_COPY: '1' })).toBe(true)
    // A wrong value is still a mark, never an ordinary worfy.
    expect(isCheckCopy({ WORFY_CHECK_COPY: '0' })).toBe(true)
  })

  it('refuses nothing without the mark', () => {
    expect(checkCopyRefusal({}, mac)).toBeNull()
    expect(checkCopyRefusal({ ...env, WORFY_CHECK_COPY: '', WORFY_DATA_DIR: undefined }, mac)).toBeNull()
  })

  it('starts when every folder and stand-in is named, on both systems', () => {
    expect(checkCopyRefusal(env, mac)).toBeNull()
    expect(checkCopyRefusal(windowsEnv, windows)).toBeNull()
  })

  it.each(['WORFY_DATA_DIR', 'WORFY_CLAUDE_HOME', 'CODEX_HOME', 'WORFY_AGENT', 'WORFY_AGENT_SCRIPTS', 'WORFY_CODEX', 'WORFY_GH', 'WORFY_CLAUDE'])('refuses without %s, and names it', (name) => {
    expect(checkCopyRefusal({ ...env, [name]: undefined }, mac)).toContain(name)
    expect(checkCopyRefusal({ ...env, [name]: '' }, mac)).toContain(name)
    expect(checkCopyRefusal({ ...env, [name]: 'elsewhere' }, mac)).toContain(name)
    expect(checkCopyRefusal({ ...windowsEnv, [name]: 'elsewhere' }, windows)).toContain(name)
  })

  it.each([
    ['WORFY_DATA_DIR', '/Users/user/Library/Application Support/worfy'],
    ['WORFY_DATA_DIR', '/Users/user/Library/Application Support/worfy-dev/'],
    ['WORFY_DATA_DIR', '/Users/user/library/application support/x/../worfy'],
    ['WORFY_CLAUDE_HOME', '/Users/user/.claude'],
    ['CODEX_HOME', '/Users/user/.codex'],
  ])('refuses the real folder of the account in %s: %s', (name, folder) => {
    expect(checkCopyRefusal({ ...env, [name]: folder }, mac)).toContain(`${name} is the real folder`)
  })

  it('refuses the real folders of Windows too, in any letter case and with either slash', () => {
    expect(checkCopyRefusal({ ...windowsEnv, WORFY_DATA_DIR: 'c:/users/user/appdata/roaming/WORFY' }, windows)).toContain('WORFY_DATA_DIR is the real folder')
    expect(checkCopyRefusal({ ...windowsEnv, WORFY_CLAUDE_HOME: 'C:\\Users\\user\\.claude\\' }, windows)).toContain('WORFY_CLAUDE_HOME is the real folder')
  })

  it('refuses when the folder of the stand-in is not there: the real agent would not be asked, but nothing would answer', () => {
    expect(checkCopyRefusal(env, { ...mac, folderThere: () => false })).toContain('WORFY_AGENT_SCRIPTS')
  })
})

describe('the services of a Check copy', () => {
  it('starts none that the table has off, and every one without the mark', () => {
    const started: string[] = []
    const names = Object.entries(CHECK_COPY_SERVICES).flatMap(([name, row]) => (row.copy === 'off' ? [name as 'startLink'] : []))
    expect(names.length).toBeGreaterThan(20)
    for (const name of names) expect(unlessCheckCopy(name, () => started.push(name), env)).toBeUndefined()
    expect(started).toEqual([])
    for (const name of names) unlessCheckCopy(name, () => started.push(name), {})
    expect(started).toEqual(names)
  })
})

describe('a Check copy started from the Stable copy', () => {
  const stable = { packaged: true, execPath: '/Users/user/Applications/worfy-stable.app/Contents/MacOS/worfy', platform: 'darwin', home: '/Users/user' } as const

  it('looks for no Update and is not the Stable copy, not even with WORFY_UPDATE=1', () => {
    expect(runsFromStableCopy({ ...stable, env: {} })).toBe(true)
    expect(updateEnabled({ ...stable, env: {} })).toBe(true)
    expect(runsFromStableCopy({ ...stable, env })).toBe(false)
    expect(updateEnabled({ ...stable, env })).toBe(false)
    expect(updateEnabled({ ...stable, env: { ...env, WORFY_UPDATE: '1' } })).toBe(false)
  })

  it('on Windows neither', () => {
    const at = { packaged: true, execPath: 'C:\\Users\\user\\AppData\\Local\\worfy-stable\\worfy.exe', platform: 'win32', home: 'C:\\Users\\user' } as const
    expect(updateEnabled({ ...at, env: {} })).toBe(true)
    expect(runsFromStableCopy({ ...at, env: windowsEnv })).toBe(false)
    expect(updateEnabled({ ...at, env: { ...windowsEnv, WORFY_UPDATE: '1' } })).toBe(false)
  })
})
