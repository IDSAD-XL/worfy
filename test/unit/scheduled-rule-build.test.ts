// The rule of a scheduled run in the Harness is built from the app's own (worfy-polish ticket 373):
// harness/lib/scheduled-run-command.mjs is what scripts/build-scheduled-rule.mjs makes of scheduledRunCommand
// (src/main/agent/product-guard.ts). Red here means that the rule changed and the file did not: run
// `node scripts/build-scheduled-rule.mjs` and commit it.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { scheduledCodexCommand as builtCodex, scheduledRunCommand as built } from '../../harness/lib/scheduled-run-command.mjs'
import { builtScheduledRule, SCHEDULED_RULE_FILE } from '../../scripts/build-scheduled-rule.mjs'
import { scheduledCodexCommand, scheduledRunCommand } from '../../src/main/agent/product-guard'
import { behindEnv, ENV_RUNS, ENV_RUNS_ON_MAC, ENV_RUNS_PAST_UNKNOWN, ENV_UNREADABLE, ENV_USUAL, ENV_USUAL_CHECKS, SUDO_RUNS } from '../env-commands'
import { SCHEDULED_BASH_READS, SCHEDULED_READS, SCHEDULED_WRITES } from '../scheduled-run-commands'

describe('the rule of a scheduled run in the Harness', () => {
  it('is the one built from the app: run node scripts/build-scheduled-rule.mjs after a change', async () => {
    expect(readFileSync(SCHEDULED_RULE_FILE, 'utf8')).toBe(await builtScheduledRule())
  })

  it('gives the answer of the app for every command of the shared list, in both shells and on every system', () => {
    const env = [...ENV_RUNS, ...ENV_RUNS_PAST_UNKNOWN, ...ENV_RUNS_ON_MAC, ...SUDO_RUNS, ...ENV_UNREADABLE].map((line) => behindEnv(line, 'git push'))
    for (const command of [...SCHEDULED_WRITES.map(([each]) => each), ...SCHEDULED_READS, ...SCHEDULED_BASH_READS, ...env, ...ENV_USUAL, ...ENV_USUAL_CHECKS]) {
      for (const shell of ['bash', 'powershell'] as const) expect(built(command, shell), command).toBe(scheduledRunCommand(command, shell))
      for (const platform of ['win32', 'darwin', 'linux']) expect(builtCodex(command, platform), command).toBe(scheduledCodexCommand(command, platform))
    }
  })
})
