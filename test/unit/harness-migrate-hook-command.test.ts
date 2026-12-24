// Which file a hook command runs (worfy-polish ticket 381, src/main/harness/migrate/hook-command.ts):
// directly, through an interpreter with options, or in a way that cannot be read for certain.
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hookRun, namesFile } from '../../src/main/harness/migrate/hook-command'

const HOME = resolve('/home/someone')
const CLAUDE = join(HOME, '.claude')
const STOP = join(CLAUDE, 'hooks', 'stop.sh')

const MINE = join(HOME, 'bin', 'mine.sh')
/** A command that runs `target` and nothing else. */
const only = (target: string | null, sure = true) => ({ steps: [{ target, sure, loads: false, idle: false }], substitutes: false })

describe('hookRun', () => {
  it.each([
    '$HOME/.claude/hooks/stop.sh',
    '"$HOME/.claude/hooks/stop.sh" --quiet',
    'bash $HOME/.claude/hooks/stop.sh',
    'sh ~/.claude/hooks/stop.sh fast',
    'zsh -f "${HOME}/.claude/hooks/stop.sh"',
    '/bin/bash -eu "$HOME"/.claude/hooks/stop.sh',
    '/usr/local/bin/bash.exe --noprofile --norc -- ~/.claude/hooks/stop.sh',
    'bash -euo pipefail ~/.claude/hooks/stop.sh',
    'bash +x -O extglob ~/.claude/hooks/stop.sh',
    'node --no-warnings --max-old-space-size=200 ~/.claude/hooks/stop.sh',
    '/usr/local/bin/node -C dev ~/.claude/hooks/stop.sh',
    'python3 -u -W ignore -Xdev ~/.claude/hooks/stop.sh',
    'python3.12 ~/.claude/hooks/stop.sh',
    "bash ~/.claude/hooks/stop.sh 'a; b' \"c && d\" e\\;f",
    // A redirect ends no command, and `&` at the end starts none.
    'bash ~/.claude/hooks/stop.sh >> ~/hook.log 2>&1',
    'bash ~/.claude/hooks/stop.sh>/dev/null 2>&1&',
    '~/.claude/hooks/stop.sh &>~/hook.log',
    '~/.claude/hooks/stop.sh >| ~/hook.log < /dev/null &',
  ])('%s: runs the file, and nothing else', (command) => {
    expect(hookRun(command, HOME)).toEqual(only(STOP))
  })

  it.each(['node -r ~/preload.cjs ~/.claude/hooks/stop.sh', 'node --import=./preload.mjs ~/.claude/hooks/stop.sh'])('%s: runs the file, and loads another', (command) => {
    expect(hookRun(command, HOME)).toEqual({ steps: [{ target: STOP, sure: false, loads: true, idle: false }], substitutes: false })
  })

  const stop = { target: STOP, sure: true, loads: false, idle: false }
  const mine = { target: MINE, sure: true, loads: false, idle: false }
  const nothing = { target: null, sure: true, loads: false, idle: true }
  const check = { target: null, sure: false, loads: false, idle: true }
  const unread = { target: null, sure: false, loads: false, idle: false }
  it.each([
    ['bash ~/.claude/hooks/stop.sh && ~/bin/mine.sh', [stop, mine]],
    ['bash ~/.claude/hooks/stop.sh;~/bin/mine.sh', [stop, mine]],
    ['bash ~/.claude/hooks/stop.sh; ~/bin/mine.sh', [stop, mine]],
    ['~/.claude/hooks/stop.sh|~/bin/mine.sh', [stop, mine]],
    ['~/.claude/hooks/stop.sh&~/bin/mine.sh', [stop, mine]],
    ['~/bin/mine.sh || "$HOME/.claude/hooks/stop.sh"', [mine, stop]],
    ['~/.claude/hooks/stop.sh\n~/bin/mine.sh\n', [stop, mine]],
    ['~/.claude/hooks/stop.sh | tee ~/hook.log', [stop, unread]],
    // An apostrophe in a comment opens no quote; `#` inside a word, quotes or after a backslash starts no comment.
    ["~/.claude/hooks/stop.sh # don't wait\n~/bin/mine.sh # it's mine", [stop, mine]],
    ["# don't wait\n~/.claude/hooks/stop.sh;# it's\n~/bin/mine.sh", [stop, mine]],
    ["~/.claude/hooks/stop.sh \\\n# don't\n~/bin/mine.sh # it's", [stop, mine]],
    ['~/.claude/hooks/stop.sh a#b; ~/bin/mine.sh', [stop, mine]],
    ['~/.claude/hooks/stop.sh "# a" \\ #b; ~/bin/mine.sh', [stop, mine]],
    ['~/.claude/hooks/stop.sh # $(date) `date`', [stop]],
    ['bash ~/.claude/hooks/stop.sh || true', [stop, nothing]],
    ['bash ~/.claude/hooks/stop.sh;exit 0', [stop, nothing]],
    ['~/.claude/hooks/stop.sh; :; false;', [stop, nothing, nothing]],
    ['[ -x ~/.claude/hooks/stop.sh ] && ~/.claude/hooks/stop.sh', [check, stop]],
    ['[[ -x ~/.claude/hooks/stop.sh ]] && bash ~/.claude/hooks/stop.sh', [check, stop]],
    ['test -f ~/.claude/hooks/stop.sh && ~/bin/mine.sh', [check, mine]],
    ['cd ~/.claude && bash hooks/stop.sh', [unread, { target: null, sure: true, loads: false, idle: false }]],
  ])('%j: one step for each command', (command, steps) => {
    expect(hookRun(command, HOME)).toEqual({ steps, substitutes: false })
  })

  it.each(['bash ~/.claude/hooks/stop.sh "$(cat ~/x)"', '~/.claude/hooks/stop.sh "`cat ~/x`"', '~/.claude/hooks/stop.sh $(date)', '~/.claude/hooks/stop.sh <(date)'])('%s: runs a command inside', (command) => {
    const run = hookRun(command, HOME)
    expect(run.substitutes).toBe(true)
    expect(run.steps[0]?.target).toBe(STOP)
  })

  it("a substitution in single quotes is text", () => {
    expect(hookRun("~/.claude/hooks/stop.sh '$(date)' '`date`'", HOME)).toEqual(only(STOP))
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
    'bash 2>~/hook.log ~/.claude/hooks/stop.sh',
    'bash "$DIR"/run.sh ~/.claude/hooks/stop.sh',
    'env bash ~/.claude/hooks/stop.sh',
    'FAST=1 ~/.claude/hooks/stop.sh',
    'bash \\\n  ~/.claude/hooks/stop.sh',
    'bash -e \\\n~/.claude/hooks/stop.sh',
    "~/.claude/hooks/stop.sh $'don\\'t; ' && ~/bin/mine.sh",
  ])('%s: not read for certain', (command) => {
    expect(hookRun(command, HOME)).toEqual(only(null, false))
  })

  it.each(['/usr/bin/env bash', '/usr/local/bin/some-tool', '/usr/bin/timeout 5', '~/.bun/bin/bun', '~/.deno/bin/deno run', '~/.local/bin/uv run', '~/bin/timeout 5', '~/bin/env', '~/.volta/bin/npx.cmd tsx'])(
    "%s: is not the person's own script wherever it is, and may run its argument",
    (runner) => {
      expect(hookRun(`${runner} ~/.claude/hooks/stop.sh`, HOME).steps).toMatchObject([{ sure: false, idle: false }])
    },
  )

  it("the person's own script with the path as an argument: only that script runs", () => {
    expect(hookRun('~/bin/mine.sh ~/.claude/hooks/stop.sh', HOME)).toEqual(only(MINE))
    expect(hookRun("~/bin/mine.sh 'a; b' ~/.claude/hooks/stop.sh", HOME)).toEqual(only(MINE))
    expect(hookRun('bash ~/bin/mine.sh ~/.claude/hooks/stop.sh', HOME)).toEqual(only(MINE))
    expect(hookRun('bash ./mine.sh ~/.claude/hooks/stop.sh', HOME)).toEqual(only(null))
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
