// "Add project" says what git says (worfy-polish ticket 525): only git's own "not a git repository" makes a folder one
// outside git. A repository of another user, a worktree whose repository is gone, a computer without git — each is a
// refusal with git's words, in the dialog (inspectFolder) and in the list (ProjectStore.add). And git is looked for
// where First run looks for it, so git installed while worfy runs works without a restart. The git here is the real one.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { inspectFolder } from '../../src/main/projects/connect'
import { gitWith, ProjectStore, runGit, type GitRunner } from '../../src/main/projects/store'
import { removeTestTree } from '../remove'

let scratch: string
beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-add-git-')))
})
afterEach(() => {
  removeTestTree(scratch)
})

const repository = (name: string): string => {
  const dir = join(scratch, name)
  execFileSync('git', ['init', '-q', dir])
  return dir
}

/**
 * The real git, but for the folders `of`, which belong to somebody else: for them it says what git 2.50 says. The variable
 * git's own tests use for it (GIT_TEST_ASSUME_DIFFERENT_OWNER) does nothing in the git of CI's Linux.
 */
const foreignOwner =
  (of: (folder: string) => boolean): GitRunner =>
  (args) => {
    const folder = String(args[1])
    if (!of(folder)) return runGit(args)
    return Promise.reject(new Error(`fatal: detected dubious ownership in repository at '${folder}'\nTo add an exception for this directory, call:\n\n\tgit config --global --add safe.directory ${folder}`))
  }

/** An environment whose PATH holds no git. */
const noGit = { ...process.env, PATH: '', Path: '' }

/** What the dialog and the list answer for `folder`: the reason, or null when it is taken. */
async function reasons(folder: string, git: GitRunner): Promise<(string | null)[]> {
  const inspected = await inspectFolder(folder, git)
  const added = await new ProjectStore(join(scratch, 'data'), git, async () => null).add(folder)
  return [inspected.ok ? null : inspected.reason, added.status === 'rejected' ? added.reason : null]
}

describe('a git repository git does not read', () => {
  it('of another owner: git`s words, with the command that lets it in whole at the end', async () => {
    const shop = repository('shop')
    for (const reason of await reasons(shop, foreignOwner(() => true))) {
      expect(reason).toContain(`git could not read ${shop}: detected dubious ownership in repository at`)
      expect(reason).toMatch(/git config --global --add safe\.directory \S*shop'?$/u)
      expect(reason).not.toContain('is not a git repository')
    }
  })

  it('without git on the computer: git was not found, and where worfy says how to install it', async () => {
    const shop = repository('shop')
    const said = 'git was not found on this computer. Settings → Health says how to install it.'
    expect(await reasons(shop, gitWith(async () => noGit))).toEqual([said, said])
  })

  it('a worktree whose repository is gone', async () => {
    const lost = join(scratch, 'lost')
    mkdirSync(lost)
    writeFileSync(join(lost, '.git'), `gitdir: ${join(scratch, 'gone', '.git', 'worktrees', 'lost')}\n`)
    for (const reason of await reasons(lost, runGit)) {
      // Its words are its own: an older git names the repository that is gone, a newer one the `.git` file that names it, and
      // 2.54 neither.
      expect(reason).toMatch(/^git could not read .*lost: .*(?:gone|lost.\.git|\(null\))/u)
      expect(reason).not.toContain('is not a git repository')
    }
  })

  it.each(['fatal: not a git repository: /srv/gone/.git/worktrees/lost', 'fatal: gitfile does not point to a valid repository: /srv/lost/.git', 'fatal: not a git repository: (null)'])('nor is it a plain folder by the words of any git: %s', async (words) => {
    const shop = repository('shop')
    for (const reason of await reasons(shop, () => Promise.reject(new Error(words)))) expect(reason).toBe(`git could not read ${shop}: ${words.replace('fatal: ', '')}`)
  })

  it('a git that does not answer in time is no answer about the folder', async () => {
    const shop = repository('shop')
    const silent: GitRunner = () => Promise.reject(new Error('git did not answer within 5 s'))
    for (const reason of await reasons(shop, silent)) expect(reason).toBe(`git could not read ${shop}: git did not answer within 5 s`)
  })
})

describe('what git does answer', () => {
  it('a repository without a commit is one', async () => {
    expect(await reasons(repository('fresh'), runGit)).toEqual([null, null])
  })

  it('a plain folder is outside git, and "git init" is named', async () => {
    const plain = join(scratch, 'plain')
    mkdirSync(plain)
    for (const reason of await reasons(plain, runGit)) {
      expect(reason).toContain(`${plain} is not a git repository`)
      expect(reason).toContain('"git init"')
    }
  })

  it('a bare repository has no working tree', async () => {
    const bare = join(scratch, 'bare')
    execFileSync('git', ['init', '-q', '--bare', bare])
    const [dialog, list] = await reasons(bare, runGit)
    expect(dialog).toBe(`${bare} is inside a git repository but not in its working tree.`)
    expect(list).toBe(`${bare} is not inside a working tree of a git repository.`)
  })
})

describe('a folder above several repositories', () => {
  it('names the one git did not read, with the reason, and connects the others', async () => {
    const [a, b] = [repository('atalaya/a'), repository('atalaya/b')]
    repository('atalaya/theirs')
    mkdirSync(join(scratch, 'atalaya', 'notes'))
    const inspected = await inspectFolder(join(scratch, 'atalaya'), foreignOwner((folder) => folder.endsWith('theirs')))
    if (!inspected.ok) throw new Error(inspected.reason)
    expect(inspected.folder.repos.map((repo) => repo.path)).toEqual([a, b])
    expect(inspected.folder.refused).toEqual([{ name: 'theirs', why: expect.stringMatching(/^detected dubious ownership .*safe\.directory/u) }])
  })

  it('with fewer than two read, the reason names what was not read instead of «holds only one»', async () => {
    repository('atalaya/a')
    repository('atalaya/theirs')
    const [dialog] = await reasons(join(scratch, 'atalaya'), foreignOwner((folder) => folder.endsWith('theirs')))
    expect(dialog).toContain('git could not read theirs in it: detected dubious ownership')
    expect(dialog).not.toContain('holds only one')
  })

  it('a subfolder git may not enter, with no .git seen in it, is no repository', async () => {
    repository('atalaya/a')
    mkdirSync(join(scratch, 'atalaya', 'locked'))
    const git: GitRunner = (args) => (String(args[1]).endsWith('locked') ? Promise.reject(new Error("fatal: cannot change to 'locked': Permission denied")) : runGit(args))
    const [dialog] = await reasons(join(scratch, 'atalaya'), git)
    expect(dialog).toContain('holds only one')
  })
})

describe('where git is looked for', () => {
  it('git installed since the environment was read is found: the environment is read again', async () => {
    const shop = repository('shop')
    const asked: (string | undefined)[] = []
    const git = gitWith(async ({ fresh } = {}) => {
      asked.push(fresh)
      return fresh === undefined ? noGit : process.env
    })
    expect((await inspectFolder(shop, git)).ok).toBe(true)
    expect(asked.slice(0, 2)).toEqual([undefined, 'always'])
  })

  it('a git that is there and refuses is not asked twice', async () => {
    let reads = 0
    const git = gitWith(async () => (reads++, process.env))
    await expect(git(['-C', scratch, 'rev-parse', '--show-toplevel'])).rejects.toThrow('not a git repository')
    expect(reads).toBe(1)
  })

  it('no GIT_* variable of worfy reaches it, and it answers in English', async () => {
    const git = gitWith(async () => ({ ...process.env, GIT_DIR: join(scratch, 'elsewhere'), LC_ALL: 'ru_RU.UTF-8' }))
    expect(await git(['-c', 'alias.said=!echo "$LC_ALL $GIT_DIR"', '-C', repository('shop'), 'said'])).toMatch(/^C(?: |$)(?!.*elsewhere)/u)
  })

  it('the list adds with the git it is given for adding, and reads branches with its own', async () => {
    const shop = repository('shop')
    const store = new ProjectStore(join(scratch, 'data'), gitWith(async () => noGit), async () => null, runGit)
    expect((await store.add(shop)).status).toBe('added')
    expect((await store.state()).projects[0]?.branch).toBeNull()
  })
})
