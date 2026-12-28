// Which names git takes for a branch (src/main/git/branch-name.ts, worfy-polish ticket 522): the rule every place that
// hands a branch name to git or gh asks. Checked against git itself, `git check-ref-format --branch`.
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { validBranchName } from '../../src/main/git/branch-name'
import { ms } from '../time-scale'

// The two escaped names are a Russian and a Chinese word.
const TAKEN = ['main', '\u0440\u0435\u043b\u0438\u0437', '\u5206\u652f', 'main+next', '+main', 'release#2', 'release/1.0', 'a@b', 'feature/x-1', 'a{b}', 'x.y']
const REFUSED = ['', '-x', '--upload-pack=x', 'a..b', 'a//b', '/a', 'a/', 'a.', '.a', 'a/.b', 'a.lock', 'a.lock/b', 'a b', 'a~1', 'a^', 'a:b', 'a?', 'a*', 'a[b', 'a\\b', 'a@{1}', 'a\tb', 'a\u007fb']

it('takes a name in any alphabet, with + and #, and refuses what git refuses', () => {
  expect(TAKEN.filter((name) => !validBranchName(name))).toEqual([])
  expect(REFUSED.filter(validBranchName)).toEqual([])
  // git reads it as HEAD, which is no name of a branch.
  expect(validBranchName('@')).toBe(false)
})

it('answers as git does', () => {
  const git = (name: string): boolean => spawnSync('git', ['check-ref-format', '--branch', name], { cwd: tmpdir(), windowsHide: true }).status === 0
  expect([...TAKEN, ...REFUSED].filter((name) => git(name) !== validBranchName(name))).toEqual([])
  // A git process for each name.
}, ms(60_000))
