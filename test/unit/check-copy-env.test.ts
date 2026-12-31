// The environment of a Check copy (worfy-guided-acceptance ticket 06): exactly a list. A variable of the parent that is not in
// it does not reach the copy, whatever its name.
import { posix, win32 } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkCopyEnv, type CopyEnvInput } from '../../src/main/acceptance/check-copy-env'
import { copyFolder } from '../../src/main/acceptance/check-copy-folder'
import { checkCopyRefusal } from '../../src/main/check-copy-mode'

/** What a worfy started by a person may have around it, and what must stay there. */
const OF_THE_PERSON = {
  ANTHROPIC_API_KEY: 'made-up-key',
  ANTHROPIC_AUTH_TOKEN: 'made-up-token',
  ANTHROPIC_BASE_URL: 'https://proxy.example.com',
  CLAUDE_CONFIG_DIR: '/Users/user/.claude-work',
  CLAUDE_CODE_OAUTH_TOKEN: 'made-up-token',
  OPENAI_API_KEY: 'made-up-key',
  GH_TOKEN: 'made-up-token',
  GITHUB_TOKEN: 'made-up-token',
  HTTPS_PROXY: 'http://proxy.example.com:8080',
  https_proxy: 'http://proxy.example.com:8080',
  NODE_OPTIONS: '--require /tmp/x.js',
  ELECTRON_RUN_AS_NODE: '1',
  ELECTRON_RENDERER_URL: 'http://localhost:5173',
  SSH_AUTH_SOCK: '/tmp/agent.sock',
  GIT_DIR: '/Users/user/other/.git',
  WORFY_UPDATE: '1',
  WORFY_DATA_DIR: '/Users/user/Library/Application Support/worfy',
  WORFY_HARNESS_HOME: '/Users/user/harness',
  WORFY_INSIGHTS_URL: 'https://insights.example.com',
  WORFY_REGISTRY_STAND_IN: '/tmp/registry.json',
  SOME_NEW_SECRET: 'made-up-secret',
}

const mac = copyFolder('/Users/user/Library/Application Support/worfy/shop-1/check-copy/k1', posix)
const macInput: CopyEnvInput = {
  platform: 'darwin',
  parent: { ...OF_THE_PERSON, HOME: '/Users/user', PATH: '/Users/user/bin:/opt/homebrew/bin:/usr/bin', SHELL: '/bin/zsh', LANG: 'ru_RU.UTF-8' },
  user: 'user',
  tmp: '/var/folders/ab/T',
  folder: mac,
  gitDir: '/opt/homebrew/bin',
  packaged: true,
  script: 'check-copy',
}

const windows = copyFolder('C:\\Users\\user\\AppData\\Roaming\\worfy\\shop-1\\check-copy\\k1', win32)
const windowsInput: CopyEnvInput = {
  platform: 'win32',
  parent: {
    ...OF_THE_PERSON,
    // As Windows writes some of them; the case of a name says nothing there.
    SYSTEMROOT: 'C:\\Windows',
    SystemDrive: 'C:',
    windir: 'C:\\Windows',
    ComSpec: 'C:\\Windows\\System32\\cmd.exe',
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
    OS: 'Windows_NT',
    NUMBER_OF_PROCESSORS: '8',
    PROCESSOR_ARCHITECTURE: 'AMD64',
    ProgramData: 'C:\\ProgramData',
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    ProgramW6432: 'C:\\Program Files',
    CommonProgramFiles: 'C:\\Program Files\\Common Files',
    PUBLIC: 'C:\\Users\\Shared',
    USERPROFILE: 'C:\\Users\\user',
    APPDATA: 'C:\\Users\\user\\AppData\\Roaming',
    LOCALAPPDATA: 'C:\\Users\\user\\AppData\\Local',
    HOMEDRIVE: 'C:',
    HOMEPATH: '\\Users\\user',
    Path: 'C:\\Users\\user\\bin;C:\\Windows\\System32',
    TEMP: 'C:\\Users\\user\\AppData\\Local\\Temp',
  },
  user: 'user',
  tmp: 'C:\\Users\\user\\AppData\\Local\\Temp',
  folder: windows,
  gitDir: 'C:\\Program Files\\Git\\cmd',
  packaged: true,
  script: 'check-copy',
}

const OF_WORFY = {
  WORFY_CHECK_COPY: '1',
  WORFY_AGENT: 'fake',
  WORFY_AGENT_SCRIPT: 'check-copy',
  WORFY_CODEX: 'absent',
  WORFY_LINK_HOST: '127.0.0.1',
  WORFY_LINK_BONJOUR: '0',
  WORFY_FIRST_RUN_AUTO: '0',
  WORFY_GETTING_STARTED_AUTO: '0',
  WORFY_ASSISTANT_OFFER_AUTO: '0',
  WORFY_OPEN_ON: 'canvas',
  WORFY_STARTUP_DIALOG: 'off',
}

describe('the environment of a Check copy', () => {
  it('on macOS is this list and nothing else', () => {
    expect(checkCopyEnv(macInput)).toEqual({
      ...OF_WORFY,
      HOME: `${mac.root}/home`,
      USER: 'user',
      LOGNAME: 'user',
      TMPDIR: '/var/folders/ab/T',
      LANG: 'en_US.UTF-8',
      SHELL: '/bin/zsh',
      PATH: '/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',
      WORFY_DATA_DIR: `${mac.root}/data`,
      WORFY_CLAUDE_HOME: `${mac.root}/claude`,
      CODEX_HOME: `${mac.root}/codex`,
      WORFY_AGENT_SCRIPTS: `${mac.root}/agent`,
      WORFY_CLAUDE: `${mac.root}/absent/claude`,
      WORFY_GH: `${mac.root}/absent/gh`,
      WORFY_TAILSCALE: `${mac.root}/absent/tailscale`,
    })
  })

  it('on Windows is this list and nothing else', () => {
    expect(checkCopyEnv(windowsInput)).toEqual({
      ...OF_WORFY,
      SystemRoot: 'C:\\Windows',
      SystemDrive: 'C:',
      windir: 'C:\\Windows',
      ComSpec: 'C:\\Windows\\System32\\cmd.exe',
      PATHEXT: '.COM;.EXE;.BAT;.CMD',
      OS: 'Windows_NT',
      NUMBER_OF_PROCESSORS: '8',
      PROCESSOR_ARCHITECTURE: 'AMD64',
      ProgramData: 'C:\\ProgramData',
      ProgramFiles: 'C:\\Program Files',
      'ProgramFiles(x86)': 'C:\\Program Files (x86)',
      ProgramW6432: 'C:\\Program Files',
      CommonProgramFiles: 'C:\\Program Files\\Common Files',
      PUBLIC: 'C:\\Users\\Shared',
      USERNAME: 'user',
      TEMP: 'C:\\Users\\user\\AppData\\Local\\Temp',
      TMP: 'C:\\Users\\user\\AppData\\Local\\Temp',
      USERPROFILE: `${windows.root}\\home`,
      HOMEDRIVE: 'C:',
      HOMEPATH: `${windows.root.slice(2)}\\home`,
      APPDATA: `${windows.root}\\home\\AppData\\Roaming`,
      LOCALAPPDATA: `${windows.root}\\home\\AppData\\Local`,
      Path: 'C:\\Program Files\\Git\\cmd;C:\\Windows\\System32;C:\\Windows;C:\\Windows\\System32\\Wbem;C:\\Windows\\System32\\WindowsPowerShell\\v1.0',
      WORFY_DATA_DIR: `${windows.root}\\data`,
      WORFY_CLAUDE_HOME: `${windows.root}\\claude`,
      CODEX_HOME: `${windows.root}\\codex`,
      WORFY_AGENT_SCRIPTS: `${windows.root}\\agent`,
      WORFY_CLAUDE: `${windows.root}\\absent\\claude`,
      WORFY_GH: `${windows.root}\\absent\\gh`,
      WORFY_TAILSCALE: `${windows.root}\\absent\\tailscale`,
    })
  })

  it('holds no value of the person under any name', () => {
    for (const input of [macInput, windowsInput]) {
      const values = Object.values(checkCopyEnv(input)).join('\n')
      for (const value of Object.values(OF_THE_PERSON).filter((each) => each.length > 1)) expect(values).not.toMatch(new RegExp(`^${value.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&')}$`, 'mu'))
      expect(values).not.toMatch(/made-up|proxy\.example/u)
    }
  })

  it('is one a Check copy starts with, on both systems', () => {
    expect(checkCopyRefusal(checkCopyEnv(macInput), { platform: 'darwin', home: '/Users/user', folderThere: () => true })).toBeNull()
    expect(checkCopyRefusal(checkCopyEnv(windowsInput), { platform: 'win32', home: 'C:\\Users\\user', folderThere: () => true })).toBeNull()
  })

  it('names the page of a dev run, and only one of this computer', () => {
    const url = (value: string, packaged = false): string | undefined => checkCopyEnv({ ...macInput, packaged, parent: { ...macInput.parent, ELECTRON_RENDERER_URL: value } })['ELECTRON_RENDERER_URL']
    expect(url('http://localhost:5173')).toBe('http://localhost:5173')
    expect(url('http://localhost:5173', true)).toBeUndefined()
    expect(url('https://page.example.com')).toBeUndefined()
    expect(url('http://localhost.example.com:5173')).toBeUndefined()
  })

  it('hands on the two switches that say how a window comes up, and falls back when git or a shell is not known', () => {
    const env = checkCopyEnv({ ...macInput, gitDir: null, parent: { WORFY_QUIET_WINDOWS: '1', WORFY_KEEP_PAINTING: '1', SHELL: 'zsh' } })
    expect(env).toMatchObject({ WORFY_QUIET_WINDOWS: '1', WORFY_KEEP_PAINTING: '1', SHELL: '/bin/sh', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' })
  })
})
