// The rule of a cancelled CI run that a newer one replaced exists twice: in worfy (withoutReplacedRuns of
// src/main/github/prs.ts, the CI chip and the PR inbox) and in the Harness (harness/bin/wave-brief, which worfy sends an
// Orchestrator with "continue <epic>"). Both read one answer of `gh pr list` here and must say the same of each PR, so an
// Orchestrator is never sent to repair a PR worfy shows as green (worfy-polish ticket 477).
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ciOf } from '../../src/main/github/prs'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

/** A time of the morning both runs were made, `10:<minute>:<second>`. */
const at = (time: string): string => `2026-12-26T10:${time}Z`
/** What gh prints for a time there is none of. */
const NEVER = '0001-01-01T00:00:00Z'

interface Extra {
  workflowName?: string
  detailsUrl?: string
}
const check = (run: number, name: string, conclusion: string, startedAt: string, completedAt: string, extra: Extra = {}) => ({
  __typename: 'CheckRun',
  name,
  workflowName: 'CI',
  status: conclusion === '' ? 'IN_PROGRESS' : 'COMPLETED',
  conclusion,
  startedAt,
  completedAt,
  detailsUrl: `https://ci.example.com/acme/app/actions/runs/${run}/job/${run}${name.length}`,
  ...extra,
})

/** Run 100, cancelled at 10:01:00: its job, and the one that sums the others up, red because of it. */
const cancelled = [check(100, 'linux-tests', 'CANCELLED', at('00:00'), at('01:00')), check(100, 'ci-ok', 'FAILURE', at('01:05'), at('01:10'))]
/** Run 200 of the same workflow, green, begun after that. */
const green = [check(200, 'linux-tests', 'SUCCESS', at('01:30'), at('09:00')), check(200, 'ci-ok', 'SUCCESS', at('09:05'), at('09:10'))]

interface Case {
  name: string
  rollup: NonNullable<Parameters<typeof ciOf>[0]>
  /** What the brief counts. */
  ci: string
  chip: 'passing' | 'running' | 'failing'
}
const CASES: Case[] = [
  { name: 'a cancelled run a newer green one replaced', rollup: [...cancelled, ...green], ci: 'CI: 2 done, 0 pending, 0 failed', chip: 'passing' },
  { name: 'the same beside the verdict of a reviewer', rollup: [{ __typename: 'StatusContext', context: 'review', state: 'FAILURE' }, ...green, ...cancelled], ci: 'CI: 2 done, 0 pending, 0 failed', chip: 'passing' },
  {
    name: 'a matrix cancelled before it unfolded',
    rollup: [check(100, 'linux (${{ matrix.shard }})', 'CANCELLED', at('00:00'), at('01:00')), ...green],
    ci: 'CI: 2 done, 0 pending, 0 failed',
    chip: 'passing',
  },
  { name: 'replaced by a run that goes on', rollup: [...cancelled, check(200, 'linux-tests', '', at('01:30'), NEVER)], ci: 'CI: 0 done, 1 pending, 0 failed', chip: 'running' },
  { name: 'a cancelled run nothing replaced', rollup: cancelled, ci: 'CI: 0 done, 0 pending, 2 failed (linux-tests, ci-ok)', chip: 'failing' },
  { name: 'a newer run that began before the cancel ended', rollup: [...cancelled, check(200, 'linux-tests', 'SUCCESS', at('00:59'), at('09:00'))], ci: 'CI: 1 done, 0 pending, 2 failed (linux-tests, ci-ok)', chip: 'failing' },
  { name: 'a newer run of another workflow', rollup: [...cancelled, check(200, 'docs', 'SUCCESS', at('01:30'), at('02:00'), { workflowName: 'Docs' })], ci: 'CI: 1 done, 0 pending, 2 failed (linux-tests, ci-ok)', chip: 'failing' },
  {
    name: 'a run with a failure of its own beside the cancelled job',
    rollup: [check(100, 'lint', 'FAILURE', at('00:00'), at('00:30')), check(100, 'linux-tests', 'CANCELLED', at('00:00'), at('01:00')), ...green],
    ci: 'CI: 2 done, 0 pending, 2 failed (lint, linux-tests)',
    chip: 'failing',
  },
  {
    name: 'two failures beside the cancelled job',
    rollup: [...cancelled, check(100, 'report', 'TIMED_OUT', at('01:05'), at('01:20')), ...green],
    ci: 'CI: 2 done, 0 pending, 3 failed (linux-tests, ci-ok, report)',
    chip: 'failing',
  },
  {
    name: 'a failure of its own listed after the job that sums up',
    rollup: [...cancelled, check(100, 'lint', 'FAILURE', at('00:00'), at('00:30')), ...green],
    ci: 'CI: 2 done, 0 pending, 3 failed (linux-tests, ci-ok, lint)',
    chip: 'failing',
  },
  { name: 'a failed run', rollup: [check(100, 'linux-tests', 'FAILURE', at('00:00'), at('01:00')), ...green], ci: 'CI: 2 done, 0 pending, 1 failed (linux-tests)', chip: 'failing' },
  { name: 'a cancelled check without an end', rollup: [check(100, 'linux-tests', 'CANCELLED', at('00:00'), NEVER), ...green], ci: 'CI: 2 done, 0 pending, 1 failed (linux-tests)', chip: 'failing' },
  { name: 'a cancelled check without a start', rollup: [check(100, 'linux-tests', 'CANCELLED', NEVER, at('01:00')), ...green], ci: 'CI: 2 done, 0 pending, 1 failed (linux-tests)', chip: 'failing' },
  {
    name: 'a cancelled check of another App, with no run in its link',
    rollup: [check(100, 'coverage', 'CANCELLED', at('00:00'), at('01:00'), { detailsUrl: 'https://coverage.example.com/7' }), ...green],
    ci: 'CI: 2 done, 0 pending, 1 failed (coverage)',
    chip: 'failing',
  },
  { name: 'a cancelled check of no workflow', rollup: [check(100, 'linux-tests', 'CANCELLED', at('00:00'), at('01:00'), { workflowName: '' }), ...green], ci: 'CI: 2 done, 0 pending, 1 failed (linux-tests)', chip: 'failing' },
  {
    name: 'two runs of no workflow',
    rollup: [...cancelled, ...green].map((each) => ({ ...each, workflowName: '' })),
    ci: 'CI: 2 done, 0 pending, 2 failed (linux-tests, ci-ok)',
    chip: 'failing',
  },
  // GitHub gives whole seconds: of two runs begun in one, the one made later has the larger id.
  { name: 'two runs of one second, the later one green', rollup: [check(100, 'linux-tests', 'CANCELLED', at('01:30'), at('01:30')), ...green], ci: 'CI: 2 done, 0 pending, 0 failed', chip: 'passing' },
  { name: 'two runs of one second, the later one cancelled', rollup: [check(300, 'linux-tests', 'CANCELLED', at('01:30'), at('01:30')), ...green], ci: 'CI: 2 done, 0 pending, 1 failed (linux-tests)', chip: 'failing' },
]

let root: string
let brief: string

/** One run of the script for every case: PR #1 is the first one. */
beforeAll(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-replaced-runs-')))
  const repo = join(root, 'repo')
  const home = join(root, 'home')
  const harnessHome = join(root, 'harness')
  mkdirSync(join(repo, '.scratch', 'e', 'issues'), { recursive: true })
  mkdirSync(join(harnessHome, 'projects', 't'), { recursive: true })
  mkdirSync(home)
  writeFileSync(join(repo, '.scratch', 'e', 'issues', '01-a.md'), '# 01 — first\n\nStatus: claimed 2026-12-26T09:00Z\nBlocked by: —\n')
  writeFileSync(join(root, 'config.json'), JSON.stringify({ repos: [{ key: 't', match: repo.replaceAll('\\', '/'), profile: 't', pm: 'npm' }] }))
  writeFileSync(join(harnessHome, 'projects', 't', 'profile.json'), JSON.stringify({ schema: 1, name: 't', workflow: { finish: 'pr-green-ci' } }))
  writeFileSync(join(harnessHome, 'projects', 't', 'rules.md'), '')
  const pulls = CASES.map(({ rollup }, index) => ({ number: index + 1, title: 't', headRefName: `e/${index + 1}`, headRefOid: '3'.repeat(40), labels: [], statusCheckRollup: rollup }))
  writeFileSync(join(root, 'gh.mjs'), `process.stdout.write(${JSON.stringify(JSON.stringify(pulls))})\n`)
  const git = (...args: string[]): void => {
    const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: repo, encoding: 'utf8' })
    if (run.status !== 0) throw new Error(run.stderr)
  }
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'tickets')

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    HARNESS_HOME: harnessHome,
    EVAL_HARNESS_HOME: '',
    CLAUDE_GATE_CONFIG: join(root, 'config.json'),
    CLAUDE_PROFILES_DIR: join(harnessHome, 'projects'),
    WAVE_BRIEF_GH: join(root, 'gh.mjs'),
  }
  for (const name of ['CLAUDE_GATE_RESOLVE', 'CLAUDE_PROFILE_BIN', 'CLAUDE_TICKET_BIN', 'CLAUDE_PLUGIN_ROOT']) delete env[name]
  const run = spawnSync(scriptNode(), [resolve('harness/bin/wave-brief'), 'e'], { cwd: repo, encoding: 'utf8', env })
  expect(run.status, run.stderr).toBe(0)
  brief = run.stdout
}, ms(60_000))

afterAll(() => {
  removeTestTree(root)
})

describe('the CI of a PR in worfy and in the brief of a Wave', () => {
  it.each(CASES.map((each, index) => ({ ...each, number: index + 1 })))('$name: $chip', ({ rollup, ci, chip, number }) => {
    expect(ciOf(rollup)).toBe(chip)
    const line = brief.split('\n').find((each) => each.startsWith(`#${number} `))
    expect(line?.split(' · ').at(-1)).toBe(ci)
    // The one word of the chip follows from the brief's counts.
    const [, pending, failed] = /CI: \d+ done, (\d+) pending, (\d+) failed/u.exec(ci) ?? []
    expect(Number(failed) > 0 ? 'failing' : Number(pending) > 0 ? 'running' : 'passing').toBe(chip)
  })
})
