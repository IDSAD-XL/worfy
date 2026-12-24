// The move of the old Harness and the hooks of settings.json that do not run its files directly (worfy-polish
// ticket 381): through an interpreter the hook has its row and leaves with the file; a command that cannot
// be read refuses the move while it names a file the move takes. How a command is read is in
// test/unit/harness-migrate-hook-command.test.ts; the sandbox is in harness-migrate-harness.ts.
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { MigrationPlan, MigrationRow } from '../../src/shared/ipc/harness-migration'
import { applyMigration } from '../../src/main/harness/migrate/apply'
import { applyOptions, everything, fileId, hookCommands, plan, read, sandbox, selection, treeOf, useSandbox } from './harness-migrate-harness'

useSandbox()

const STOP = '$HOME/.claude/hooks/stop.sh'
const settings = (): string => join(sandbox.claudeHome, 'settings.json')
const stopFile = (): string => join(sandbox.claudeHome, 'hooks', 'stop.sh')

/** Writes `command` in place of the hook record that runs `replaced`. */
function hook(command: string, replaced = STOP): void {
  const before = read(settings())
  expect(before).toContain(JSON.stringify(replaced))
  writeFileSync(
    settings(),
    before.replace(JSON.stringify(replaced), () => JSON.stringify(command)),
  )
}
const rowOf = (view: MigrationPlan, command: string): MigrationRow | undefined => view.rows.find((row) => row.group === 'hooks' && row.label === command)

describe('a hook that runs a Harness file through an interpreter', () => {
  it.each([`bash ${STOP}`, `/bin/zsh -f "${STOP}" fast`, `node --no-warnings ${STOP}`, `python3 -u ${STOP} >> ~/hook.log 2>&1`, `bash ${STOP} || true`, `bash ${STOP}; exit 0`, `${STOP};exit 0`, `${STOP} >/dev/null&`, `[ -x ${STOP} ] && ${STOP}`, `${STOP};$HOME/.claude/hooks/session-start.sh`])('%s: has the row of a direct one, and goes with the file', async (command) => {
    hook(command)
    const view = plan()
    expect(rowOf(view, command)).toMatchObject({ choices: ['remove', 'keep'], defaultChoice: 'remove', note: null })
    expect((await applyMigration(selection(view), applyOptions())).outcome).toBe('done')
    expect(existsSync(stopFile())).toBe(false)
    expect(hookCommands(settings())).toEqual(['$HOME/.claude/bin/notify-mcp --hello'])
  })

  it('kept while its file goes: refused, as a direct one', async () => {
    hook(`bash ${STOP}`)
    const view = plan()
    const id = rowOf(view, `bash ${STOP}`)?.id
    const before = treeOf(sandbox.root, everything)
    const result = await applyMigration(selection(view, (each) => (each === id ? 'keep' : undefined)), applyOptions())
    expect(result).toEqual({ outcome: 'refused', reason: `the hook "bash ${STOP}" runs ${join('hooks', 'stop.sh')}, which would be removed: keep the file, remove the hook, or change its command in settings.json` })
    expect(treeOf(sandbox.root, everything)).toEqual(before)
  })

  it('a qmd script through an interpreter belongs to the qmd row', () => {
    const command = 'bash $HOME/.claude/bin/qmd-refresh --quiet'
    hook(command, '$HOME/.claude/bin/qmd-refresh --quiet')
    const view = plan()
    expect(rowOf(view, command)).toBeUndefined()
    expect(view.rows.find((row) => row.id === 'qmd')?.detail).toContain(`Stop hook: ${command}`)
  })
})

describe("a hook that runs a command of the person's own next to a Harness file", () => {
  /** What Move sends when the person changes nothing in the form, but for `pick`. */
  const untouched = (view: MigrationPlan, pick: Record<string, 'remove' | 'keep'> = {}) => selection(view, (id) => pick[id] ?? view.rows.find((row) => row.id === id)?.defaultChoice)

  it.each([`bash ${STOP} && ~/bin/mine.sh`, `${STOP};~/bin/mine.sh`, `${STOP} | ~/bin/mine.sh`, `~/bin/mine.sh; bash ${STOP}`, `${STOP} && $HOME/.claude/bin/notify-mcp`, `${STOP} "$(~/bin/mine.sh)"`, `node --import ~/bin/mine.mjs ${STOP}`, `node -r ~/bin/mine.cjs ${STOP}`, `${STOP} # don't wait\n~/bin/mine.sh`])(
    '%s: starts at Keep and says what Remove takes; Move refuses until the person chooses',
    async (command) => {
      hook(command)
      const view = plan()
      const row = rowOf(view, command)
      expect(row).toMatchObject({ choices: ['remove', 'keep'], defaultChoice: 'keep' })
      expect(row?.note).toMatch(/^does more than run \S+stop\.sh: Remove takes the whole command with it\. To keep the rest, change the command in settings\.json first$/)
      const before = treeOf(sandbox.root, everything)
      const refused = await applyMigration(untouched(view), applyOptions())
      expect(refused).toEqual({ outcome: 'refused', reason: `the hook "${command}" runs ${join('hooks', 'stop.sh')}, which would be removed: keep the file, remove the hook, or change its command in settings.json` })
      expect(treeOf(sandbox.root, everything)).toEqual(before)
      expect((await applyMigration(untouched(view, { [fileId('hooks/stop.sh')]: 'keep' }), applyOptions())).outcome).toBe('done')
      expect(hookCommands(settings())).toContain(command)
    },
  )

  it('goes when the person says Remove', async () => {
    const command = `bash ${STOP} && ~/bin/mine.sh`
    hook(command)
    const view = plan()
    expect((await applyMigration(untouched(view, { [rowOf(view, command)?.id ?? '']: 'remove' }), applyOptions())).outcome).toBe('done')
    expect(hookCommands(settings())).toEqual(['$HOME/.claude/bin/notify-mcp --hello'])
  })

  const REFRESH = '$HOME/.claude/bin/qmd-refresh --quiet'
  it('with a qmd script: a row of its own at Keep, not a silent part of the qmd row', async () => {
    const command = `${REFRESH} && ~/bin/mine.sh`
    hook(command, REFRESH)
    const view = plan()
    expect(view.rows.find((row) => row.id === 'qmd')?.detail).not.toContain('mine.sh')
    expect(rowOf(view, command)).toMatchObject({ choices: ['remove', 'keep'], defaultChoice: 'keep' })
    expect(rowOf(view, command)?.note).toMatch(/^does more than run \S+qmd-refresh: Remove takes the whole command with it/)
    const refused = await applyMigration(untouched(view), applyOptions())
    expect(refused).toEqual({ outcome: 'refused', reason: `the hook "${command}" runs ${join('bin', 'qmd-refresh')}, which would be removed: keep the qmd row, remove the hook, or change its command in settings.json` })
    expect((await applyMigration(untouched(view, { qmd: 'keep' }), applyOptions())).outcome).toBe('done')
    expect(hookCommands(settings())).toContain(command)
  })

  it.each([`${REFRESH} || true`, `${REFRESH};exit 0`, `${REFRESH} >/dev/null 2>&1 &`])('%s: nothing of the person in it, it stays a part of the qmd row', (command) => {
    hook(command, REFRESH)
    const view = plan()
    expect(rowOf(view, command)).toBeUndefined()
    expect(view.rows.find((row) => row.id === 'qmd')?.detail).toContain(`Stop hook: ${command}`)
  })

  it('a qmd script with another Harness file: a row of its own at Remove', async () => {
    const command = `${REFRESH}; ${STOP}`
    hook(command, REFRESH)
    const view = plan()
    expect(rowOf(view, command)).toMatchObject({ choices: ['remove', 'keep'], defaultChoice: 'remove', note: null })
    expect((await applyMigration(untouched(view), applyOptions())).outcome).toBe('done')
    expect(hookCommands(settings())).toEqual(['$HOME/.claude/bin/notify-mcp --hello'])
  })
})

describe('a hook command that cannot be read for certain', () => {
  it.each([`bash -c '${STOP}'`, `env bash ${STOP}`, `~/.bun/bin/bun ${STOP}`, `test -f ${STOP} && ~/bin/mine.sh`, `~/bin/mine.sh "$(${STOP})"`, `${STOP} $'don\\'t' && ~/bin/mine.sh`, `bash \\\n  ${STOP}`, 'cd ~/.claude && bash hooks/stop.sh'])('%s: the form says so, and the move is refused while the file goes', async (command) => {
    hook(command)
    const view = plan()
    expect(rowOf(view, command)).toMatchObject({ choices: ['keep'], defaultChoice: 'keep' })
    expect(rowOf(view, command)?.note).toMatch(/^names \S+stop\.sh, and worfy cannot tell what the whole command does/)
    const before = treeOf(sandbox.root, everything)
    const result = await applyMigration(selection(view), applyOptions())
    expect(result).toEqual({ outcome: 'refused', reason: `the hook "${command}" runs ${join('hooks', 'stop.sh')}, which would be removed: keep the file, remove the hook, or change its command in settings.json` })
    expect(treeOf(sandbox.root, everything)).toEqual(before)

    // With the file kept the move goes on, and the hook works as before.
    expect((await applyMigration(selection(view, (id) => (id === fileId('hooks/stop.sh') ? 'keep' : undefined)), applyOptions())).outcome).toBe('done')
    expect(existsSync(stopFile())).toBe(true)
    expect(hookCommands(settings())).toContain(command)
  })

  it('that names a qmd script: refused while the qmd row goes, done when it stays', async () => {
    const command = 'env sh $HOME/.claude/bin/qmd-refresh'
    hook(command, '$HOME/.claude/bin/qmd-refresh --quiet')
    const view = plan()
    const refused = await applyMigration(selection(view), applyOptions())
    expect(refused.outcome === 'refused' ? refused.reason : refused.outcome).toContain(`runs ${join('bin', 'qmd-refresh')}, which would be removed: keep the qmd row, remove the hook`)
    expect((await applyMigration(selection(view, (id) => (id === 'qmd' ? 'keep' : undefined)), applyOptions())).outcome).toBe('done')
    expect(hookCommands(settings())).toContain(command)
  })

  it('a kept hook that runs two Harness files: refused when only the second one goes', async () => {
    const command = `${STOP} && $HOME/.claude/hooks/session-start.sh`
    hook(command)
    const view = plan()
    const kept = [rowOf(view, command)?.id, fileId('hooks/stop.sh')]
    const result = await applyMigration(selection(view, (id) => (kept.includes(id) ? 'keep' : undefined)), applyOptions())
    expect(result.outcome === 'refused' ? result.reason : result.outcome).toContain(`runs ${join('hooks', 'session-start.sh')}, which would be removed`)
  })
})

it("the person's own script that only gets the path as an argument has no row and stays", async () => {
  const mine = [`~/bin/mine.sh ${STOP}`, `bash ~/bin/mine.sh ${STOP} || true`]
  hook(mine[0] ?? '')
  hook(mine[1] ?? '', '$HOME/.claude/bin/worktree-lock beat')
  const view = plan()
  expect(mine.map((command) => rowOf(view, command))).toEqual([undefined, undefined])
  expect((await applyMigration(selection(view), applyOptions())).outcome).toBe('done')
  expect(hookCommands(settings())).toEqual(['$HOME/.claude/bin/notify-mcp --hello', ...mine])
})
