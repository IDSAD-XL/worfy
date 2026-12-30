import { describe, expect, it } from 'vitest'
import { parseWorktreeList } from '../../src/main/git/worktree-list'

// What git prints: the main worktree first, an empty line after each, a reason after `locked` and `prunable`.
const LINES = [
  'worktree /p/my shop', 'HEAD 1111111', 'branch refs/heads/main', '',
  'worktree /p/wt/01', 'HEAD 2222222', 'branch refs/heads/demo/01', 'locked worktree in use', '',
  'worktree /p/wt/02', 'HEAD 3333333', 'detached', 'prunable gitdir file points to non-existent location', '',
  'worktree /p/bare.git', 'bare', '', '',
]
const LISTED = [
  { path: '/p/my shop', head: '1111111', branch: 'main' },
  { path: '/p/wt/01', head: '2222222', branch: 'demo/01' },
  { path: '/p/wt/02', head: '3333333', branch: null },
  { path: '/p/bare.git', head: null, branch: null },
]

describe('parseWorktreeList', () => {
  it.each([['\n'], ['\r\n']])('gives each worktree its own HEAD and branch, with %j at the ends of lines', (end) => {
    expect(parseWorktreeList(LINES.join(end))).toEqual(LISTED)
  })

  it('lists nothing for an empty answer', () => {
    expect(parseWorktreeList('')).toEqual([])
  })
})
