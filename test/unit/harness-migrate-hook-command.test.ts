// Which file a hook command runs (worfy-polish ticket 381, src/main/harness/migrate/hook-command.ts):
// directly, through an interpreter with options, or in a way that cannot be read for certain.
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hookRun, namesFile } from '../../src/main/harness/migrate/hook-command'

const HOME = resolve('/home/someone')
const CLAUDE = join(HOME, '.claude')
const STOP = join(CLAUDE, 'hooks', 'stop.sh')

describe('hookRun', () => {
  it.each([
    '$HOME/.claude/hooks/stop.sh',
    '"$HOME/.claude/hooks/stop.sh" --quiet',
    'bash $HOME/.claude/hooks/stop.sh',
    'sh ~/.claude/hooks/stop.sh fast',
    'zsh -f "${HOME}/.claude/hooks/stop.sh"',
    '/bin/bash -eu "$HOME"/.claude/hooks/stop.sh',
    '/usr/bin/env-less/bash.exe --noprofile --norc -- ~/.claude/hooks/stop.sh',
    'bash -euo pipefail ~/.claude/hooks/stop.sh',
    'bash +x -O extglob ~/.claude/hooks/stop.sh',
    'node --no-warnings --max-old-space-size=200 ~/.claude/hooks/stop.sh',
    '/usr/local/bin/node -C dev ~/.claude/hooks/stop.sh',
    'python3 -u -W ignore -Xdev ~/.claude/hooks/stop.sh',
    'python3.12 ~/.claude/hooks/stop.sh',
    'bash ~/.claude/hooks/stop.sh >> ~/hook.log 2>&1',
  ])('%s: runs the file, and nothing else', (command) => {
    expect(hookRun(command, HOME)).toEqual({ target: STOP, sure: true })
  })

  it.each([
    'bash ~/.claude/hooks/stop.sh && ~/bin/mine.sh',
    'bash ~/.claude/hooks/stop.sh || true',
    '~/.claude/hooks/stop.sh && ~/bin/mine.sh',
    '~/.claude/hooks/stop.sh | tee ~/hook.log',
    'node -r ~/preload.cjs ~/.claude/hooks/stop.sh',
    'node --import=./preload.mjs ~/.claude/hooks/stop.sh',
    'bash ~/.claude/hooks/stop.sh "$(cat ~/x)"',
  ])('%s: runs the file, and may run more', (command) => {
    expect(hookRun(command, HOME)).toEqual({ target: STOP, sure: false })
  })

  it.each([
    "bash -c '~/.claude/hooks/stop.sh'",
    "bash -lc '~/.claude/hooks/stop.sh'",
    'bash --rcfile ~/.claude/hooks/stop.sh ~/bin/mine.sh',
    'bash -s ~/.claude/hooks/stop.sh',
    'node -e 1 ~/.claude/hooks/stop.sh',
    'node --eval=1 ~/.claude/hooks/stop.sh',
    'python3 -m runpy ~/.claude/hooks/stop.sh',
    'bash - ~/.claude/hooks/stop.sh',
    'bash',
    'bash < ~/.claude/hooks/stop.sh',
    'bash "$DIR"/run.sh ~/.claude/hooks/stop.sh',
    'env bash ~/.claude/hooks/stop.sh',
    'FAST=1 ~/.claude/hooks/stop.sh',
    'cd ~/.claude && bash hooks/stop.sh',
    '[ -x ~/.claude/hooks/stop.sh ] && ~/.claude/hooks/stop.sh',
  ])('%s: not read for certain', (command) => {
    expect(hookRun(command, HOME)).toEqual({ target: null, sure: false })
  })

  it("a program outside the home folder is not the person's own script: it may run its argument", () => {
    expect(hookRun('/usr/bin/env bash ~/.claude/hooks/stop.sh', HOME)).toMatchObject({ sure: false })
    expect(hookRun('/usr/bin/timeout 5 ~/.claude/hooks/stop.sh', HOME)).toMatchObject({ sure: false })
  })

  it("the person's own script with the path as an argument: only that script runs", () => {
    const mine = join(HOME, 'bin', 'mine.sh')
    expect(hookRun('~/bin/mine.sh ~/.claude/hooks/stop.sh', HOME)).toEqual({ target: mine, sure: true })
    expect(hookRun("~/bin/mine.sh 'a; b' ~/.claude/hooks/stop.sh", HOME)).toEqual({ target: mine, sure: true })
    expect(hookRun('bash ~/bin/mine.sh ~/.claude/hooks/stop.sh', HOME)).toEqual({ target: mine, sure: true })
    expect(hookRun('bash ./mine.sh ~/.claude/hooks/stop.sh', HOME)).toEqual({ target: null, sure: true })
  })
})

describe('namesFile', () => {
  const real = resolve('/data/dot files/claude')
  const names = (command: string, rel = join('hooks', 'stop.sh')): boolean => namesFile(command, rel, [CLAUDE, real], HOME)

  it.each([
    "bash -c '$HOME/.claude/hooks/stop.sh'",
    'env bash "${HOME}"/.claude/hooks/stop.sh;',
    '[ -x ~/.claude/hooks/stop.sh ] && true',
    `env ${STOP} fast`,
    'bash "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/hooks/stop.sh"',
    '"$CLAUDE_CONFIG_DIR/hooks/stop.sh"',
    `env '${join(real, 'hooks', 'stop.sh')}'`,
    'cd ~/.claude && bash hooks/stop.sh',
    'cd ~/.claude/ && ./hooks/stop.sh',
    'cd "$HOME/.claude/hooks"; ./stop.sh',
  ])('%s: names it', (command) => {
    expect(names(command)).toBe(true)
  })

  it('a file inside a skill folder names the folder', () => {
    expect(names('env ~/.claude/skills/qmd/run.sh', join('skills', 'qmd'))).toBe(true)
  })

  it.each([
    'env ~/.claude/hooks/stop.sh.bak',
    'env ~/.claude/hooks/stop.sh-old',
    'env ~/.claude/hooks/my-stop.sh',
    'env "$CLAUDE_PROJECT_DIR"/.claude/hooks/stop.sh',
    'env ~/work/.claude/hooks/stop.sh',
    'cd ~/.claude && bash my/hooks/stop.sh',
    'env stop.sh',
  ])('%s: does not', (command) => {
    expect(names(command)).toBe(false)
  })
})
