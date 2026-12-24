// What a Product Session may do with its tools (worfy-product-session ticket 02,
// src/main/agent/product-guard.ts): file tools write only below the Product Session folder, the shell
// is refused the known commands that write to the repository or to Tickets, every other tool is
// allowed, and whatever the guard cannot judge is refused. The paths of this machine run against the
// real file system (links included); the Windows paths run on every machine against a file system of
// the test that ignores case, as an NTFS disk does.
import { existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FileSystem } from '../../src/main/agent/auto-approve/roots'
import { oneMacSpelling, productToolDecision, refusedCommand, scheduledRunCommand, type ProductGuardPlace } from '../../src/main/agent/product-guard'
import { removeTestTree } from '../remove'

const allowed = { allow: true }
const refused = expect.objectContaining({ allow: false, reason: expect.any(String) as unknown })

describe('file tools of a Product Session on the file system of this machine', () => {
  let top: string
  let root: string
  let product: string
  let place: ProductGuardPlace
  const host = process.platform
  const write = (file_path: unknown, tool = 'Write', at: ProductGuardPlace = place) => productToolDecision(tool, { file_path, content: 'x' }, at, host)

  // A folder per test: its tests make links and folders in it, and CI repeats each test (`--repeats`).
  beforeEach(() => {
    // The system's own spelling (Windows: `runneradmin`, not `RUNNER~1`), as the guard's real form is.
    top = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-product-guard-')))
    root = join(top, 'project')
    product = join(root, 'docs', 'product')
    mkdirSync(join(product, 'x'), { recursive: true })
    mkdirSync(join(root, 'src'), { recursive: true })
    mkdirSync(join(root, 'docs', 'adr'), { recursive: true })
    mkdirSync(join(top, 'outside'), { recursive: true })
    writeFileSync(join(product, 'x', 'map.md'), '# map\n')
    // A link from docs/product out of it (a junction on Windows: no rights needed).
    symlinkSync(join(top, 'outside'), join(product, 'out'), host === 'win32' ? 'junction' : 'dir')
    symlinkSync(join(product, 'x'), join(product, 'same'), host === 'win32' ? 'junction' : 'dir')
    place = { productDir: product, cwd: root }
  })

  afterEach(() => removeTestTree(top))

  it('allows a file below docs/product/, written absolute or relative to the cwd, existing or new', () => {
    expect(write(join(product, 'x', 'map.md'))).toEqual(allowed)
    expect(write('docs/product/x/map.md')).toEqual(allowed)
    expect(write(join(product, 'new-topic', 'drafts', 'epic.md'))).toEqual(allowed)
    expect(productToolDecision('Edit', { file_path: join(product, 'x', 'map.md'), old_string: 'a', new_string: 'b' }, place, host)).toEqual(allowed)
    expect(productToolDecision('MultiEdit', { file_path: join(product, 'x', 'map.md'), edits: [] }, place, host)).toEqual(allowed)
    expect(productToolDecision('NotebookEdit', { notebook_path: join(product, 'x', 'n.ipynb'), new_source: '' }, place, host)).toEqual(allowed)
    // A link that stays inside the folder leads inside.
    expect(write(join(product, 'same', 'map.md'))).toEqual(allowed)
  })

  it('reads a relative path against the folder of the call, not the Session cwd', () => {
    expect(write('map.md', 'Write', { productDir: product, cwd: join(product, 'x') })).toEqual(allowed)
    expect(write('map.md', 'Write', { productDir: product, cwd: join(root, 'src') })).toEqual(refused)
  })

  it('refuses src/a.ts, docs/adr/0001.md and the Project root files, with a reason that names the folder', () => {
    const decision = write(join(root, 'src', 'a.ts'))
    expect(decision).toEqual(refused)
    expect(decision.allow ? '' : decision.reason).toContain(product)
    expect(write(join(root, 'docs', 'adr', '0001.md'))).toEqual(refused)
    expect(write('src/a.ts')).toEqual(refused)
    expect(write(join(root, 'HANDOFF.md'))).toEqual(refused)
    expect(productToolDecision('Edit', { file_path: join(root, 'src', 'a.ts') }, place, host)).toEqual(refused)
    expect(productToolDecision('MultiEdit', { file_path: join(root, 'src', 'a.ts') }, place, host)).toEqual(refused)
    expect(productToolDecision('NotebookEdit', { notebook_path: join(root, 'n.ipynb') }, place, host)).toEqual(refused)
  })

  it('refuses docs/product/../src/a.ts and a folder whose name only starts like docs/product', () => {
    expect(write(join(product, '..', '..', 'src', 'a.ts'))).toEqual(refused)
    expect(write(`${product}/../../src/a.ts`)).toEqual(refused)
    expect(write('docs/product/../src/a.ts')).toEqual(refused)
    expect(write(`${product}-old/x.md`)).toEqual(refused)
    // The folder itself is no file to write.
    expect(write(product)).toEqual(refused)
  })

  it('refuses a path through a link from docs/product/ out of it', () => {
    const decision = write(join(product, 'out', 'a.md'))
    expect(decision).toEqual(refused)
    expect(decision.allow ? '' : decision.reason).toContain(join(top, 'outside'))
    expect(write(join(product, 'out'))).toEqual(refused)
  })

  it.skipIf(host === 'win32')('refuses a `..` after a missing folder: where it leads cannot be told', () => {
    // Lexically below the folder; a POSIX system cannot walk `missing/..`.
    expect(write(`${product}/missing/../x.md`)).toEqual(refused)
  })

  it.runIf(host === 'win32')('on Windows takes `missing\\..` as the system does: folded before the walk, so it stays inside', () => {
    expect(write(`${product}\\missing\\..\\x.md`)).toEqual(allowed)
    expect(write(`${product}\\missing\\..\\..\\x.md`)).toEqual(refused)
  })

  it.skipIf(host === 'win32')('refuses a link that leads nowhere: the write would follow it out', () => {
    symlinkSync(join(top, 'outside', 'not-yet.md'), join(product, 'x', 'dangling.md'))
    expect(write(join(product, 'x', 'dangling.md'))).toEqual(refused)
  })

  it('refuses docs/product/ written in another case (a disk that does not ignore case has another folder there)', () => {
    expect(write(join(root, 'DOCS', 'PRODUCT', 'x.md'))).toEqual(refused)
    expect(write(join(root, 'docs', 'Product', 'x.md'))).toEqual(refused)
  })

  it('allows a file of a folder not made yet (a first topic), judged by the nearest existing folder', () => {
    const fresh = join(top, 'fresh')
    mkdirSync(fresh)
    const at = { productDir: join(fresh, 'docs', 'product'), cwd: fresh }
    expect(write(join(fresh, 'docs', 'product', 'topic', 'map.md'), 'Write', at)).toEqual(allowed)
    expect(write(join(fresh, 'docs', 'a.md'), 'Write', at)).toEqual(refused)
  })

  it('in Silent mode allows <Workflow folder>/product/ only, not the repository', () => {
    const workflow = join(top, 'workflow')
    const at = { productDir: join(workflow, 'product'), cwd: root }
    expect(write(join(workflow, 'product', 'topic', 'map.md'), 'Write', at)).toEqual(allowed)
    expect(write(join(product, 'x', 'map.md'), 'Write', at)).toEqual(refused)
  })

  it('fails closed: no folder, no path, a path of another type, input that is no object', () => {
    expect(write(join(product, 'x', 'map.md'), 'Write', { productDir: null, cwd: root })).toEqual(refused)
    expect(write(undefined)).toEqual(refused)
    expect(write('')).toEqual(refused)
    expect(write(42)).toEqual(refused)
    expect(productToolDecision('Write', null, place, host)).toEqual(refused)
    expect(productToolDecision('Write', 'docs/product/x.md', place, host)).toEqual(refused)
    // A relative path with no folder to read it against.
    expect(write('docs/product/x.md', 'Write', { productDir: product, cwd: null })).toEqual(refused)
  })

  it('fails closed when the file system cannot answer or the guard itself throws', () => {
    const failing: FileSystem = { lstat: () => 'error', realpath: () => null, readdir: () => null, readFile: () => null }
    expect(productToolDecision('Write', { file_path: join(product, 'x', 'map.md') }, place, host, failing)).toEqual(refused)
    const throwing: FileSystem = { ...failing, lstat: () => { throw new Error('disk gone') } }
    const decision = productToolDecision('Write', { file_path: join(product, 'x', 'map.md') }, place, host, throwing)
    expect(decision).toEqual(refused)
    expect(decision.allow ? '' : decision.reason).toContain('disk gone')
    const unreal: FileSystem = { ...failing, lstat: () => 'dir', realpath: () => null }
    expect(productToolDecision('Write', { file_path: join(product, 'x', 'map.md') }, place, host, unreal)).toEqual(refused)
  })
})

/**
 * A Windows disk of the test: the folders and links of `entries` by their own spelling, found in any case
 * and answered in that spelling, as realpath.native answers on NTFS. Windows folds `..` before it walks a
 * path, so the disk does too.
 */
function windowsDisk(entries: Record<string, 'dir' | { link: string }>): FileSystem {
  const byKey = new Map(Object.entries(entries).map(([path, entry]) => [path.toLowerCase(), { path, entry }]))
  const parts = (path: string): string[] => {
    const out: string[] = []
    for (const part of path.split('\\')) {
      if (part === '..') out.pop()
      else if (part !== '.' && part !== '') out.push(part)
    }
    return out
  }
  const at = (folder: string, name: string): string => (folder.endsWith('\\') ? `${folder}${name}` : `${folder}\\${name}`)
  /** The real spelling of the folder `names` lead to, links followed; null when one is missing. */
  const walk = (names: readonly string[]): string | null => {
    let real: string | null = null
    for (const name of names) {
      const found = byKey.get((real === null ? `${name}\\` : at(real, name)).toLowerCase())
      if (found === undefined) return null
      real = typeof found.entry === 'object' ? found.entry.link : found.path
    }
    return real
  }
  return {
    lstat: (path) => {
      const names = parts(path)
      if (names.length <= 1) return walk(names) === null ? null : 'dir'
      const folder = walk(names.slice(0, -1))
      const found = folder === null ? undefined : byKey.get(at(folder, names.at(-1) ?? '').toLowerCase())
      if (found === undefined) return null
      return typeof found.entry === 'object' ? 'link' : 'dir'
    },
    realpath: (path) => walk(parts(path)),
    readdir: () => null,
    readFile: () => null,
  }
}

describe('file tools of a Product Session on Windows (win32: `\\` and `/`, drive letters, case, junctions)', () => {
  const disk = windowsDisk({
    'C:\\': 'dir',
    'C:\\Work': 'dir',
    'C:\\Work\\proj': 'dir',
    'C:\\Work\\proj\\src': 'dir',
    'C:\\Work\\proj\\docs': 'dir',
    'C:\\Work\\proj\\docs\\product': 'dir',
    'C:\\Work\\proj\\docs\\product\\x': 'dir',
    'C:\\Work\\proj\\docs\\product\\out': { link: 'C:\\Elsewhere' },
    'C:\\Elsewhere': 'dir',
    'C:\\Users': 'dir',
    'C:\\Users\\RUNNER~1': 'dir',
    'C:\\Users\\RUNNER~1\\proj': 'dir',
  })
  const place: ProductGuardPlace = { productDir: 'C:\\Work\\proj\\docs\\product', cwd: 'C:\\Work\\proj' }
  const write = (file_path: string, at: ProductGuardPlace = place) => productToolDecision('Write', { file_path, content: 'x' }, at, 'win32', disk)

  it('allows docs\\product\\ written with `\\`, with `/`, with a lower-case drive letter, in Git Bash form and relative', () => {
    expect(write('C:\\Work\\proj\\docs\\product\\x\\map.md')).toEqual(allowed)
    expect(write('C:/Work/proj/docs/product/x/map.md')).toEqual(allowed)
    expect(write('c:\\Work\\proj\\docs\\product\\x\\map.md')).toEqual(allowed)
    expect(write('/c/Work/proj/docs/product/x/map.md')).toEqual(allowed)
    expect(write('docs\\product\\new\\map.md')).toEqual(allowed)
    expect(write('docs/product/new/map.md')).toEqual(allowed)
  })

  it('refuses DOCS\\PRODUCT\\x.md and C:/… in another case', () => {
    expect(write('DOCS\\PRODUCT\\x.md')).toEqual(refused)
    expect(write('C:\\Work\\proj\\DOCS\\PRODUCT\\x.md')).toEqual(refused)
    expect(write('C:/work/PROJ/docs/product/x.md')).toEqual(refused)
    expect(write('C:\\Work\\proj\\docs\\Product\\x\\map.md')).toEqual(refused)
  })

  it('refuses src, `..` out of the folder, a junction out of it, another drive and a UNC path', () => {
    expect(write('C:\\Work\\proj\\src\\a.ts')).toEqual(refused)
    expect(write('C:\\Work\\proj\\docs\\product\\..\\..\\src\\a.ts')).toEqual(refused)
    expect(write('docs\\product\\..\\src\\a.ts')).toEqual(refused)
    expect(write('C:\\Work\\proj\\docs\\product\\out\\a.md')).toEqual(refused)
    expect(write('D:\\Work\\proj\\docs\\product\\x.md')).toEqual(refused)
    expect(write('\\\\server\\share\\docs\\product\\x.md')).toEqual(refused)
  })

  it('refuses a name Windows rewrites: a stream, a trailing dot or space, an 8.3 short name', () => {
    expect(write('C:\\Work\\proj\\docs\\product\\x\\map.md:hidden')).toEqual(refused)
    expect(write('C:\\Work\\proj\\docs\\product\\x.')).toEqual(refused)
    expect(write('C:\\Work\\proj\\docs\\product\\x \\map.md')).toEqual(refused)
    expect(write('C:\\Work\\proj\\docs\\product\\TOPIC~1\\map.md')).toEqual(refused)
  })

  it('keeps an 8.3 name above the folder (a runner temporary folder) as it is', () => {
    const at = { productDir: 'C:\\Users\\RUNNER~1\\proj\\docs\\product', cwd: 'C:\\Users\\RUNNER~1\\proj' }
    expect(write('C:\\Users\\RUNNER~1\\proj\\docs\\product\\t\\map.md', at)).toEqual(allowed)
    expect(write('docs\\product\\t\\map.md', at)).toEqual(allowed)
    expect(write('C:\\Users\\RUNNER~1\\proj\\src\\a.ts', at)).toEqual(refused)
  })
})

describe('the shell of a Product Session', () => {
  const bash = (command: unknown) => productToolDecision('Bash', { command }, { productDir: '/p/docs/product', cwd: '/p' }, 'darwin')

  it.each([
    ['bin/ticket done', 'bin/ticket'],
    ['/Users/someone/.claude/worfy-harness/plugin/bin/ticket done .scratch/e/issues/01-x.md', 'bin/ticket'],
    ["node 'C:\\h\\bin\\ticket.mjs' claim x", 'bin/ticket'],
    ['node /h/bin/ticket.mjs claim x', 'bin/ticket'],
    ['ticket claim x', 'bin/ticket'],
    ['git commit -m x', 'git commit'],
    ['git push', 'git push'],
    ['git merge main', 'git merge'],
    ['git rebase origin/main', 'git rebase'],
    ['git reset --hard', 'git reset'],
    ['git add docs/product', 'git add'],
    ['git -C /p -c user.name=x commit -m y', 'git commit'],
    ['cd /p && git commit -am x', 'git commit'],
    ['git status; git push origin HEAD', 'git push'],
    ['bash -c "git push"', 'git push'],
    ['echo $(git commit -m x)', 'git commit'],
    ['GIT_EDITOR=true git merge x', 'git merge'],
    ['timeout 10 git push', 'git push'],
    ['sudo -E pnpm install', 'pnpm'],
    ['gh pr merge 1', 'gh pr merge'],
    ['gh pr create --fill', 'gh pr create'],
    ['gh -R owner/repo pr merge 1 --squash', 'gh pr merge'],
    ['pnpm test', 'pnpm'],
    ['FOO=1 npm run build', 'npm'],
    ['/usr/local/bin/pnpm i', 'pnpm'],
    ["'C:\\tools\\PNPM.CMD' test", 'pnpm'],
    ['npx pnpm test', 'pnpm'],
    ['if true; then git push; fi', 'git push'],
    // Quoted values before the subcommand, a quoted subcommand, a backslash-newline (review of PR #1626).
    ['git -C "/p a/repo" commit -m x', 'git commit'],
    ["git -c 'user.name=a' commit", 'git commit'],
    ['git --git-dir="x" reset --hard', 'git reset'],
    ['git "commit" -m x', 'git commit'],
    ['"git" push', 'git push'],
    ['git \\\ncommit -m x', 'git commit'],
    ['git \\\r\n  push', 'git push'],
    ['g\\it push', 'git push'],
    ["sh -c 'git push'", 'git push'],
    ['zsh -c "bash -c \'npm i\'"', 'npm'],
    ['eval "git commit -m x"', 'git commit'],
    ['echo `pnpm i`', 'pnpm'],
    ['echo "$(gh pr merge 1)"', 'gh pr merge'],
    ['x=$(cd /p && git push)', 'git push'],
    ['pwsh -Command "git push"', 'git push'],
    [`${'eval '.repeat(12)}git log`, 'a command nested too deep to read'],
    // An unquoted $(…) is part of its word; $'…' quoting; what follows a here-document (review round 2 of PR #1626).
    ['git -C $(git rev-parse --show-toplevel) commit -m x', 'git commit'],
    ['git -c user.name=$(whoami) commit', 'git commit'],
    ['git -C $(echo $(pwd)) push', 'git push'],
    ['git -C `pwd` commit', 'git commit'],
    ['echo $(pnpm i)', 'pnpm'],
    ["git $'commit' -m x", 'git commit'],
    ["git $'\\x63ommit'", 'git commit'],
    ["git $'\\143ommit'", 'git commit'],
    ["git $'\\u0070ush'", 'git push'],
    ["echo $'\\''; git commit -m x", 'git commit'],
    ["$'git' push", 'git push'],
    ["cat > docs/product/x.md <<'EOF'\ndon't\nEOF\ngit commit -am x", 'git commit'],
    ['cat > docs/product/x.md <<EOF\ndon\'t\nEOF\npnpm test', 'pnpm'],
    ["cat <<-'EOF' > a.md\n\tbody\n\tEOF\ngit push", 'git push'],
    ['cat <<EOF\n$(git push)\nEOF', 'git push'],
    ['cat <<EOF\n`npm i`\nEOF', 'npm'],
    ["cat <<'A' <<\"B\"\na\nA\nb\nB\ngit push", 'git push'],
    ['grep -c x <<< "a"\ngit push', 'git push'],
    // The value of a wrapper's option is not the program (audit-2026-12-21 ticket 02).
    ['env -u X git push', 'git push'],
    ['env -C d git commit -m x', 'git commit'],
    ['env -i --unset X FOO=1 git push', 'git push'],
    ['env -S "git push origin"', 'git push'],
    ['env -S git push', 'git push'],
    ['timeout -s KILL 5 git push', 'git push'],
    ['timeout -k 5 --signal TERM 0.5m git push', 'git push'],
    ['xargs -I {} git push', 'git push'],
    ['ls | xargs -0I {} git add {}', 'git add'],
    ["cat list | xargs -d '\\n' -a list -E end -n 1 -L 1 git add", 'git add'],
    ['nice -n -5 git push', 'git push'],
    ['exec -a name git push', 'git push'],
    ["time -f '%e' git push", 'git push'],
    ['npx -p pnpm@9 pnpm test', 'pnpm'],
    ['nohup env -u A timeout -s INT 5 git push', 'git push'],
    // More commands that change the repository (the same ticket).
    ['git checkout main', 'git checkout'],
    ['git checkout -- a.ts', 'git checkout'],
    ['git pull', 'git pull'],
    ['git switch -c x', 'git switch'],
    ['git restore a.ts', 'git restore'],
    ['git cherry-pick abc', 'git cherry-pick'],
    ['git revert abc', 'git revert'],
    ['git rm a.ts', 'git rm'],
    ['git mv a.ts b.ts', 'git mv'],
    ['git am x.patch', 'git am'],
    ['git stash', 'git stash'],
    ['git stash -u', 'git stash'],
    ['git stash pop', 'git stash'],
    ['git -C stash stash drop', 'git stash'],
    ['git worktree add ../x', 'git worktree'],
    ['git worktree remove ../x', 'git worktree'],
    ['git clean -fd', 'git clean'],
    ['git clean -fd -enode_modules', 'git clean'],
    ['git apply x.patch', 'git apply'],
    ['git apply --stat --apply x.patch', 'git apply'],
    ['git branch new', 'git branch'],
    ['git branch -v new', 'git branch'],
    ['git branch -D old', 'git branch'],
    ['git branch -r -d origin/x', 'git branch'],
    ['git branch --set-upstream-to=origin/x', 'git branch'],
    ['git branch --merged main | xargs git branch -d', 'git branch'],
    ['git tag v1', 'git tag'],
    ['git tag -a v1 -m "x"', 'git tag'],
    ['git tag -d v1', 'git tag'],
    ['git tag v1 2>/dev/null', 'git tag'],
    ['git tag -i v1', 'git tag'],
    // The file of a redirection is one word: what follows it, and what `>( )` runs, are read.
    ['git log | tee >(git push)', 'git push'],
    ['git branch > x new', 'git branch'],
    ['> out git push', 'git push'],
    // So is the file of an input redirection, and the word of a here-string (audit-2026-12-21 ticket 25).
    ['< list xargs git add', 'git add'],
    ['0<list xargs git add', 'git add'],
    ['<list git push', 'git push'],
    ['<<< x git push', 'git push'],
    ['git branch < x new', 'git branch'],
    ['diff <(git log) <(git push)', 'git push'],
    ['gh pr checkout 1', 'gh pr checkout'],
    ['gh pr co 1', 'gh pr checkout'],
    ['gh pr close 1', 'gh pr close'],
    ['gh pr reopen 1', 'gh pr reopen'],
    ['gh pr edit 1 --title x', 'gh pr edit'],
    ['gh pr comment 1 -b x', 'gh pr comment'],
    ['gh pr review 1 --approve', 'gh pr review'],
    ['gh pr ready 1', 'gh pr ready'],
    ['gh api -X POST repos/o/r/issues', 'gh api'],
    ['gh api -XDELETE repos/o/r/git/refs/heads/x', 'gh api'],
    ['gh api repos/o/r/pulls/1/merge --method PUT', 'gh api'],
    ['gh api --method=patch repos/o/r/issues/1', 'gh api'],
    ['gh api repos/o/r/issues -f title=x', 'gh api'],
    ['gh api -iX POST repos/o/r/issues', 'gh api'],
    ['gh api -iXPOST repos/o/r/issues', 'gh api'],
    ['gh api repos/o/r/issues -if title=x', 'gh api'],
    ['gh api repos/o/r/issues -Ftitle=x', 'gh api'],
    ['gh api repos/o/r/issues --raw-field title=x', 'gh api'],
    ['gh api repos/o/r/issues --input body.json', 'gh api'],
    ["gh api graphql -f query='mutation { x }'", 'gh api'],
    ['gh api graphql -F query=@q.graphql', 'gh api'],
  ])('refuses %s', (command, name) => {
    expect(refusedCommand(command)).toBe(name)
    const decision = bash(command)
    expect(decision).toEqual(refused)
    expect(decision.allow ? '' : decision.reason).toContain(name)
  })

  it.each([
    'git log --oneline -5',
    'git log --grep=commit',
    'git status',
    'git diff main...HEAD',
    'gh pr view 1',
    'gh pr checks 1',
    'gh run view 2 --log-failed',
    'epic-status worfy-product-session',
    '/Users/someone/.claude/worfy-harness/plugin/bin/epic-status x',
    'grep -n pnpm package.json',
    'cat README.md | head',
    'ls docs/product',
    // A word in quotes is an argument, not a command (review of PR #1626).
    'grep -rn "pnpm" docs/',
    'rg "git commit" docs/',
    "grep -n 'gh pr merge' notes.md",
    'echo "npm and pnpm are package managers"',
    'git log --grep "git push"',
    'grep -rn bin/ticket docs/',
    'git log # then git push',
    'ls # ; git push',
    "bash -c 'git log'",
    'eval eval git status',
    'git -C $(git rev-parse --show-toplevel) log -1',
    "echo $'it\\'s'; git status",
    // A here-document body is no command (review round 2 of PR #1626).
    "cat > docs/product/x.md <<'EOF'\nRun git commit and pnpm test after\ndon't forget\nEOF\ngit status",
    'cat > docs/product/x.md <<EOF\ngit push\nnpm i\nEOF',
    "cat <<'EOF'\n$(git push)\nEOF",
    'grep -c x <<< "git push"',
    // The reading forms of commands that also write (audit-2026-12-21 ticket 02).
    'env -u X git status',
    'timeout -s KILL 5 git log',
    'xargs -I {} git show {}',
    'env -S "git log -1"',
    'git fetch origin',
    'git show HEAD:a.ts',
    'git blame a.ts',
    'git rev-parse HEAD',
    'git remote -v',
    'git branch',
    'git branch -a',
    'git branch -avv 2>/dev/null',
    'git branch -r > docs/product/x.md',
    'git branch --show-current',
    "git branch --list 'worfy-*'",
    'git branch -r --contains abc',
    'git branch --merged main',
    'git branch --sort=-committerdate --format="%(refname)"',
    'git branch --sort -committerdate',
    'git tag',
    'git tag -l "v1.*"',
    "git tag -il 'V*'",
    "git tag -i -l 'V*'",
    'git tag -n3 --sort=-creatordate',
    'git tag --points-at HEAD',
    'git tag 2>&1 | tail -5',
    'git stash list',
    'git stash show -p stash@{0}',
    'git worktree list --porcelain',
    'git clean -nd',
    'git clean --dry-run',
    'git apply --check x.patch',
    'git apply --stat x.patch',
    'sort < list.txt',
    'sort <list.txt | uniq',
    '< list.txt sort',
    'git branch < list.txt',
    'diff <(git log -1) <(git status)',
    'gh pr list',
    'gh pr diff 1',
    'gh pr status',
    'gh issue view 1',
    'gh api repos/o/r',
    "gh api repos/o/r/pulls/1/comments --paginate --jq '.[].body'",
    'gh api -X GET search/issues -f q=x',
    'gh api -iX GET search/issues -f q=x',
    'gh api -i repos/o/r',
    'gh api --method get search/issues -f q=x',
    "gh api graphql -f query='query($n: Int!) { x }' -F n=1",
    "gh api graphql -f query='\n  { viewer { login } }'",
  ])('allows %s', (command) => {
    expect(refusedCommand(command)).toBeNull()
    expect(bash(command)).toEqual(allowed)
  })

  it('judges PowerShell by its own quoting: `\\` is a path separator, the backtick escapes', () => {
    const ps = (command: string) => productToolDecision('PowerShell', { command }, { productDir: null, cwd: null }, 'win32')
    expect(ps('git push')).toEqual(refused)
    expect(ps('C:\\tools\\PNPM.CMD test')).toEqual(refused)
    expect(ps('node C:\\h\\bin\\ticket.mjs claim x')).toEqual(refused)
    expect(ps('git `\ncommit -m x')).toEqual(refused)
    expect(ps('Select-String -Pattern "git push" notes.md')).toEqual(allowed)
    expect(ps('git log')).toEqual(allowed)
  })

  // Monitor runs a shell command too (audit-2026-12-21 ticket 25).
  it('judges the command of Monitor as Bash', () => {
    const monitor = (input: Record<string, unknown>) => productToolDecision('Monitor', { description: 'x', timeout_ms: 1000, ...input }, { productDir: null, cwd: null }, 'darwin')
    for (const command of ['git commit -m x', 'tail -f a.log | xargs git add', 'pnpm test', 'gh pr checkout 1']) {
      expect(monitor({ command })).toEqual(bash(command))
      expect(monitor({ command })).toEqual(refused)
    }
    for (const command of ['tail -f a.log', 'gh pr view 1', 'sort < list.txt']) expect(monitor({ command })).toEqual(allowed)
    // A Monitor of a WebSocket runs no command; a command that is not text is refused, as Bash's is.
    expect(monitor({ ws: { url: 'wss://example.com/feed' } })).toEqual(allowed)
    expect(monitor({ command: ['git', 'log'] })).toEqual(refused)
  })

  it('fails closed on a command that is not text', () => {
    expect(bash(undefined)).toEqual(refused)
    expect(bash(['git', 'log'])).toEqual(refused)
    expect(productToolDecision('Bash', null, { productDir: null, cwd: null }, 'darwin')).toEqual(refused)
  })
})

// Tools of Claude Code that write git themselves, with no command to read (audit-2026-12-21 ticket 25).
describe('the worktree tools of a Product Session', () => {
  const decide = (tool: string, input: unknown) => productToolDecision(tool, input, { productDir: '/p/docs/product', cwd: '/p' }, 'darwin')
  const named = (tool: string) => ({ allow: false, reason: expect.stringContaining(tool) as unknown })

  it.each([
    ['EnterWorktree', {}],
    ['EnterWorktree', { name: 'x' }],
    ['EnterWorktree', { path: '/p/.claude/worktrees/x' }],
    ['ExitWorktree', { action: 'keep' }],
    ['ExitWorktree', { action: 'remove', discard_changes: true }],
  ])('refuses %s with %j, and names it', (tool, input) => {
    expect(decide(tool, input)).toEqual(named(tool))
  })

  it.each(['Agent', 'Task'])('refuses %s with an isolation, and lets one without it through', (tool) => {
    const call = { description: 'x', prompt: 'Read the docs.' }
    expect(decide(tool, { ...call, isolation: 'worktree' })).toEqual(named('isolation'))
    // A remote agent works where this guard judges none of its calls.
    expect(decide(tool, { ...call, isolation: 'remote' })).toEqual(named('isolation'))
    expect(decide(tool, call)).toEqual(allowed)
    expect(decide(tool, { ...call, isolation: '' })).toEqual(allowed)
  })
})

describe('the other tools of a Product Session', () => {
  it.each(['Read', 'Glob', 'Grep', 'WebFetch', 'Task', 'TodoWrite', 'mcp__worfy-canvas__create_note'])('allows %s', (tool) => {
    expect(productToolDecision(tool, { file_path: '/p/src/a.ts' }, { productDir: null, cwd: null }, 'darwin')).toEqual(allowed)
  })
})

// A write outside the Product Session folder (worfy-polish ticket 82): not a plain refusal but one a person
// may lift — the refusal carries `ask`, the file's real path and its folder. A folder of the Project's list
// lets a write below it through, judged by the real path, so neither `..` nor a link leaves the folder by
// it; `.git` of any repository and the closed folders (worfy's data folder, the Claude home) are refused
// without `ask`, listed or not.
describe('a Product Session write outside its folder on the file system of this machine', () => {
  let top: string
  let root: string
  let product: string
  let strong: string
  let data: string
  let claude: string
  const host = process.platform
  const sep = host === 'win32' ? '\\' : '/'
  const place = (more: Partial<ProductGuardPlace> = {}): ProductGuardPlace => ({ productDir: product, cwd: root, closed: [data, claude], ...more })
  const write = (file_path: string, at: ProductGuardPlace = place()) => productToolDecision('Write', { file_path, content: 'x' }, at, host)
  const asked = (path: string, folder: string) => ({ allow: false, reason: expect.any(String) as unknown, ask: { path, folder } })
  const plainRefusal = (decision: ReturnType<typeof write>): boolean => !decision.allow && decision.ask === undefined

  // A folder per test: its tests make links and folders in it, and CI repeats each test (`--repeats`).
  beforeEach(() => {
    top = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-product-outside-')))
    root = join(top, 'project')
    product = join(root, 'docs', 'product')
    strong = join(root, 'context', 'strong')
    data = join(top, 'worfy-data')
    claude = join(top, 'claude-home')
    for (const dir of [product, strong, join(root, 'context', 'weak'), join(root, '.git'), data, join(claude, 'worfy-harness'), join(top, 'elsewhere')]) mkdirSync(dir, { recursive: true })
    // A link from the listed folder out of it, and one from outside into the closed data folder.
    symlinkSync(join(top, 'elsewhere'), join(strong, 'out'), host === 'win32' ? 'junction' : 'dir')
    symlinkSync(data, join(root, 'context', 'to-data'), host === 'win32' ? 'junction' : 'dir')
  })

  afterEach(() => removeTestTree(top))

  it('asks about a file outside the folder: the refusal names the file and its folder', () => {
    expect(write(join(strong, 'brief.md'))).toEqual(asked(join(strong, 'brief.md'), strong))
    expect(write('context/strong/brief.md')).toEqual(asked(join(strong, 'brief.md'), strong))
    // A folder not made yet is the folder asked about.
    expect(write(join(root, 'context', 'new', 'a.md'))).toEqual(asked(join(root, 'context', 'new', 'a.md'), join(root, 'context', 'new')))
    expect(productToolDecision('Edit', { file_path: join(strong, 'brief.md') }, place(), host)).toEqual(asked(join(strong, 'brief.md'), strong))
  })

  it('names the real file when the written path goes through a link: the link that leaves the folder is asked about where it leads', () => {
    expect(write(join(strong, 'out', 'a.md'))).toEqual(asked(join(top, 'elsewhere', 'a.md'), join(top, 'elsewhere')))
  })

  it('lets a write below a listed folder through without asking, and asks about the folder next to it', () => {
    const listed = place({ alsoWritable: [strong] })
    expect(write(join(strong, 'brief.md'), listed)).toEqual(allowed)
    expect(write(join(strong, 'deeper', 'new', 'b.md'), listed)).toEqual(allowed)
    expect(write(join(root, 'context', 'weak', 'c.md'), listed)).toEqual(asked(join(root, 'context', 'weak', 'c.md'), join(root, 'context', 'weak')))
    // A folder whose name only starts like the listed one is another folder.
    expect(write(`${strong}-old${sep}d.md`, listed)).toEqual(asked(`${strong}-old${sep}d.md`, `${strong}-old`))
    // The listed folder itself is no file to write.
    expect(write(strong, listed)).toEqual(asked(strong, join(root, 'context')))
  })

  it('does not let `..` or a link leave a listed folder: the real path decides', () => {
    const listed = place({ alsoWritable: [strong] })
    expect(write(`${strong}${sep}..${sep}weak${sep}e.md`, listed)).toEqual(asked(join(root, 'context', 'weak', 'e.md'), join(root, 'context', 'weak')))
    expect(write(join(strong, 'out', 'f.md'), listed)).toEqual(asked(join(top, 'elsewhere', 'f.md'), join(top, 'elsewhere')))
  })

  it.runIf(host === 'darwin')('on a macOS disk takes a listed folder written in another case as the same folder, and no other', () => {
    const listed = place({ alsoWritable: [strong] })
    // The disk ignores case: CONTEXT/STRONG is the listed folder itself, by its real path.
    expect(write(join(root, 'CONTEXT', 'STRONG', 'g.md'), listed)).toEqual(allowed)
    // A missing folder written in another case is not below the listed one: asked.
    expect(write(join(root, 'context', 'Strong-two', 'g.md'), listed).allow).toBe(false)
  })

  it('refuses .git of any repository without asking, listed or not', () => {
    for (const path of [join(root, '.git', 'config'), join(root, '.git', 'hooks', 'pre-commit'), join(top, 'other', '.git', 'HEAD'), join(root, '.GIT', 'config'), join(root, 'sub', '.git')]) {
      const decision = write(path, place({ alsoWritable: [root, top] }))
      expect(decision).toEqual(refused)
      expect(plainRefusal(decision)).toBe(true)
      expect(decision.allow ? '' : decision.reason).toContain('.git')
    }
  })

  it("refuses worfy's data folder and the Claude home (the Harness in it) without asking, listed or not, and through a link too", () => {
    const listed = place({ alsoWritable: [data, claude, top] })
    for (const path of [join(data, 'settings.json'), join(data, 'p', 'layout.json'), join(claude, 'settings.json'), join(claude, 'worfy-harness', 'projects', 'x', 'profile.json'), join(root, 'context', 'to-data', 'y.json'), data]) {
      const decision = write(path, listed)
      expect(decision).toEqual(refused)
      expect(plainRefusal(decision)).toBe(true)
    }
    expect(write(join(claude, 'CLAUDE.md'), listed).allow ? '' : (write(join(claude, 'CLAUDE.md'), listed) as { reason: string }).reason).toContain(claude)
  })

  it('still allows the Product Session folder inside a closed folder (a Silent-mode Workflow folder in the Harness)', () => {
    const workflow = join(claude, 'worfy-harness', 'workflow')
    expect(write(join(workflow, 'product', 'topic', 'map.md'), place({ productDir: join(workflow, 'product') }))).toEqual(allowed)
    expect(plainRefusal(write(join(workflow, 'notes.md'), place({ productDir: join(workflow, 'product') })))).toBe(true)
  })

  it('refuses .git reached through a link, by where the link leads', () => {
    symlinkSync(join(root, '.git'), join(root, 'context', 'to-git'), host === 'win32' ? 'junction' : 'dir')
    const decision = write(join(root, 'context', 'to-git', 'config'), place({ alsoWritable: [root] }))
    expect(plainRefusal(decision)).toBe(true)
    expect(decision.allow ? '' : decision.reason).toContain('.git')
  })

  it('refuses .GIT in another case where no .git exists yet: the name is compared without case', () => {
    for (const path of [join(top, 'fresh', '.GIT', 'config'), join(top, 'fresh', '.Git')]) {
      const decision = write(path, place({ alsoWritable: [top] }))
      expect(plainRefusal(decision)).toBe(true)
      expect(decision.allow ? '' : decision.reason).toContain('.git')
    }
  })

  it('refuses a closed folder given as a link, by where the link leads', () => {
    const link = join(top, 'data-link')
    symlinkSync(data, link, host === 'win32' ? 'junction' : 'dir')
    const decision = write(join(data, 'settings.json'), place({ closed: [link], alsoWritable: [top] }))
    expect(plainRefusal(decision)).toBe(true)
    expect(decision.allow ? '' : decision.reason).toContain(link)
  })

  it.runIf(host === 'darwin')("refuses worfy's data folder written the second macOS way, /System/Volumes/Data/…, and asks in the first spelling", () => {
    const second = (path: string): string => `/System/Volumes/Data${path}`
    expect(existsSync(second(data))).toBe(true)
    for (const path of [second(join(data, 'p', 'settings.json')), second(data)]) expect(plainRefusal(write(path, place({ alsoWritable: [top] })))).toBe(true)
    // The closed folder given in the second spelling closes the first one too.
    expect(plainRefusal(write(join(claude, 'x.md'), place({ closed: [second(claude)] })))).toBe(true)
    expect(write(second(join(strong, 'brief.md')))).toEqual(asked(join(strong, 'brief.md'), strong))
    expect(write(second(join(product, 'a.md')))).toEqual(allowed)
  })

  it('asks about nothing it cannot place: no folder, a relative path with no cwd, a link that leads nowhere', () => {
    expect(plainRefusal(write(join(strong, 'a.md'), place({ productDir: null })))).toBe(true)
    expect(plainRefusal(productToolDecision('Write', { file_path: 'context/strong/a.md' }, place({ cwd: null }), host))).toBe(true)
    if (host !== 'win32') {
      symlinkSync(join(top, 'elsewhere', 'missing', 'x.md'), join(strong, 'dangling.md'))
      expect(plainRefusal(write(join(strong, 'dangling.md')))).toBe(true)
    }
  })
})

describe('a Product Session write on macOS, where /System/Volumes/Data/… is a second spelling of the same file', () => {
  // A macOS disk of the test: every path exists and the system's realpath keeps the spelling it was given.
  const mac: FileSystem = { lstat: () => 'dir', realpath: (path) => path, readdir: () => null, readFile: () => null }
  const data = '/Users/owner/Library/Application Support/worfy'
  const place: ProductGuardPlace = { productDir: '/Users/owner/proj/docs/product', cwd: '/Users/owner/proj', closed: [data, '/System/Volumes/Data/Users/owner/.claude'], alsoWritable: ['/System/Volumes/Data/Users/owner/proj/context/strong', '/Users/owner'] }
  const write = (file_path: string, platform: NodeJS.Platform = 'darwin') => productToolDecision('Write', { file_path, content: 'x' }, place, platform, mac)
  const plainRefusal = (decision: ReturnType<typeof write>): boolean => !decision.allow && decision.ask === undefined

  it('takes a path without a leading /System/Volumes/Data, in any case, and nothing else', () => {
    expect(oneMacSpelling('/System/Volumes/Data/Users/owner/a.md')).toBe('/Users/owner/a.md')
    expect(oneMacSpelling('/system/VOLUMES/data/Users/owner')).toBe('/Users/owner')
    expect(oneMacSpelling('/System/Volumes/Data')).toBe('/')
    expect(oneMacSpelling('/System/Volumes/DataX/a')).toBe('/System/Volumes/DataX/a')
    expect(oneMacSpelling('/Users/owner/System/Volumes/Data/a')).toBe('/Users/owner/System/Volumes/Data/a')
  })

  it('refuses a closed folder written either way, and closes both spellings of a closed folder given either way', () => {
    for (const path of [`/System/Volumes/Data${data}/p/settings.json`, `/SYSTEM/Volumes/data${data}/settings.json`, '/Users/owner/.claude/settings.json', '/System/Volumes/Data/Users/owner/.claude/CLAUDE.md']) {
      expect(plainRefusal(write(path))).toBe(true)
    }
  })

  it('allows the Product Session folder and a listed folder written either way, and asks in the first spelling', () => {
    expect(write('/System/Volumes/Data/Users/owner/proj/docs/product/a.md')).toEqual(allowed)
    expect(write('/Users/owner/proj/context/strong/b.md', 'darwin')).toEqual(allowed)
    expect(write('/System/Volumes/Data/Users/owner/proj/context/strong/b.md')).toEqual(allowed)
    const narrow: ProductGuardPlace = { ...place, alsoWritable: [] }
    expect(productToolDecision('Write', { file_path: '/System/Volumes/Data/Users/owner/proj/notes/c.md' }, narrow, 'darwin', mac)).toEqual({ allow: false, reason: expect.any(String) as unknown, ask: { path: '/Users/owner/proj/notes/c.md', folder: '/Users/owner/proj/notes' } })
  })

  it('keeps the second spelling as it is on Linux, where it is just another folder', () => {
    expect(plainRefusal(write(`/System/Volumes/Data${data}/settings.json`, 'linux'))).toBe(false)
  })
})

// The guard of a scheduled run on Claude Code reads commands with the same walker (worfy-schedules ticket 06, worfy-polish
// ticket 369): what writes to GitHub waits for the owner, what reads does not.
describe('scheduledRunCommand: what a scheduled run may not write to GitHub by itself', () => {
  it.each<[string, string]>([
    // The review skill of the Project posts with the first of these.
    ['gh api --method POST "repos/acme/shop/pulls/7/reviews" --input /tmp/review-7.json --jq .html_url', 'gh api'],
    ['gh pr comment 7 --body "Looks good"', 'gh pr comment'],
    ['gh pr review 7 --approve', 'gh pr review'],
    ['gh pr merge 7 --squash', 'gh pr merge'],
    ['gh pr close 7', 'gh pr close'],
    ['gh pr edit 7 --add-label bug', 'gh pr edit'],
    ['gh pr ready 7', 'gh pr ready'],
    ['gh pr create --fill', 'gh pr create'],
    ['gh pr new --fill', 'gh pr new'],
    ['gh issue create -t x -b y', 'gh issue create'],
    ['gh issue comment 3 -b y', 'gh issue comment'],
    ['gh release create v1', 'gh release create'],
    ['gh label clone acme/other', 'gh label clone'],
    ['gh workflow run ci.yml', 'gh workflow run'],
    ['gh gist create a.txt', 'gh gist create'],
    // An alias or a command of an extension: nobody knows what it does.
    ['gh ship 7', 'gh ship 7'],
    // Options before the command and between its words.
    ['gh -R acme/shop pr comment 7 -b y', 'gh pr comment'],
    ['gh pr -R acme/shop comment 7 -b y', 'gh pr comment'],
    ['/opt/homebrew/bin/gh pr comment 7 -b y', 'gh pr comment'],
    ['GH_TOKEN=x gh pr comment 7 -b y', 'gh pr comment'],
    // `--help` as the text of a comment is no help.
    ['gh pr comment 7 --body --help', 'gh pr comment'],
    // gh api: a body posts, whatever the method option says and wherever it stands.
    ['gh api repos/acme/shop/issues/7/comments -f body=hi', 'gh api'],
    ['gh api repos/acme/shop/issues/7/comments -F body=@note.md', 'gh api'],
    ['gh api repos/acme/shop/issues/7/comments --raw-field=body=hi', 'gh api'],
    ['gh api -XPATCH repos/acme/shop/pulls/7', 'gh api'],
    ['gh api -X DELETE repos/acme/shop/issues/comments/9', 'gh api'],
    ['gh api --method=PUT repos/acme/shop/pulls/7/merge', 'gh api'],
    ['gh api repos/acme/shop/issues/7/comments -f body=hi -H -XGET', 'gh api'],
    ['gh api graphql -f query="mutation { addComment(input: {}) { clientMutationId } }"', 'gh api'],
    ['gh api graphql -F query=@post.graphql', 'gh api'],
    // One document of two operations, the second one run.
    ['gh api graphql -f query="query A { viewer { login } } mutation B { x }" -f operationName=B', 'gh api'],
    // An option worfy does not know: what comes after it cannot be read.
    ['gh api --as-of-later-gh repos/acme/shop/issues/7/comments', 'gh api'],
    ['gh api graphql --input post.json', 'gh api'],
    ['gh api graphql -f query="query { viewer { login } }" -f query="mutation { x }"', 'gh api'],
    ['git push', 'git push'],
    ['git -C ../api push origin HEAD', 'git push'],
    ['git send-pack origin HEAD', 'git send-pack'],
    ['git subtree push --prefix=docs origin docs', 'git subtree push'],
    ['git lfs push origin HEAD', 'git lfs push'],
    // Inside another command.
    ['npm test && gh pr comment 7 -b ok', 'gh pr comment'],
    ['bash -c "gh pr review 7 --approve"', 'gh pr review'],
    ['echo "$(gh pr comment 7 -b ok)"', 'gh pr comment'],
    ['timeout 60 gh pr comment 7 -b ok', 'gh pr comment'],
    // An HTTP client to GitHub.
    ['curl -X POST https://api.github.com/repos/acme/shop/issues/7/comments -d @body.json', 'curl to github.com'],
    ['curl https://api.github.com/graphql --json @q.json', 'curl to github.com'],
    ['curl --config post.cfg https://api.github.com/x', 'curl to github.com'],
    ['wget --post-file=b.json https://api.github.com/repos/acme/shop/issues', 'wget to github.com'],
  ])('%s waits: %s', (command, name) => {
    expect(scheduledRunCommand(command)).toBe(name)
  })

  it.each([
    'gh pr view 7 --comments',
    'gh pr list --search "review-requested:@me" --json number,title',
    'gh pr diff 7',
    'gh pr checks 7',
    'gh pr checkout 7',
    'gh -R acme/shop pr view 7',
    'gh issue list && gh issue view 3',
    'gh run view 12 --log-failed',
    'gh repo clone acme/shop',
    'gh repo view',
    'gh auth status',
    'gh auth token',
    'gh search prs --review-requested=@me',
    'gh pr comment --help',
    'gh pr --help',
    'gh --version',
    'gh api repos/acme/shop/pulls/7',
    'gh api repos/acme/shop/pulls/7/comments --paginate --jq .[].body',
    'gh api -X GET search/issues -f q="repo:acme/shop is:pr"',
    'gh api graphql -f query="query { viewer { login } }"',
    'gh api graphql -f query="{ viewer { login } }" -F n=3',
    'curl -fsSL https://api.github.com/repos/acme/shop/releases/latest',
    'curl -X POST http://localhost:3000/hook -d x',
    'git fetch origin && git worktree add ../w origin/main && git commit -m "gh pr comment"',
    'grep -rn "gh pr comment" docs',
    'git lfs pull',
  ])('%s goes without a question', (command) => {
    expect(scheduledRunCommand(command)).toBeNull()
  })

  it('PowerShell commands are read as PowerShell', () => {
    expect(scheduledRunCommand('Get-Date; gh pr comment 7 -b y', 'powershell')).toBe('gh pr comment')
    expect(scheduledRunCommand('Invoke-RestMethod -Method Post -Uri https://api.github.com/repos/acme/shop/issues/7/comments -Body $b', 'powershell')).toBe('invoke-restmethod to github.com')
    expect(scheduledRunCommand('Invoke-RestMethod https://api.github.com/repos/acme/shop/pulls', 'powershell')).toBeNull()
  })

  // Round 1 of the review: text that hid the command after it. `don't` is an odd apostrophe.
  const BODY = "I don't think so (really"
  it.each<[string, string]>([
    [`BODY="$(cat <<'EOF'\n${BODY}\nEOF\n)"\ngh pr comment 5 --body "$BODY"`, 'gh pr comment'],
    [`git commit -m "$(cat <<'EOF'\n${BODY}\nEOF\n)" && git push`, 'git push'],
    [`git commit -m "$(cat <<EOF\n${BODY}\nEOF\n)" && git push`, 'git push'],
    [`git commit -m "$(cat <<"EOF"\n${BODY}\nEOF\n)" && git push`, 'git push'],
    [`git commit -m "$(cat <<-EOF\n\t${BODY}\n\tEOF\n)" && git push`, 'git push'],
    [`git commit -m "$(cat <<\\EOF\n${BODY}\nEOF\n)" && git push`, 'git push'],
    [`X=$(cat <<'A' <<'B'\n${BODY}\nA\nit's )\nB\n)\ngit push`, 'git push'],
    // The `)` right after the terminator, as Bash takes it.
    [`X=$(cat <<EOF\n${BODY}\nEOF)\ngit push`, 'git push'],
    [`X=$(cat <<EOF\r\n${BODY}\r\nEOF\r\n)\r\ngit push`, 'git push'],
    ["X=$(tr a b <<< \"don't\")\ngit push", 'git push'],
    ["X=$(ls # don't\n)\ngit push", 'git push'],
    ["X=\"$(case $1 in a) echo \"don't\";; esac; gh pr comment 5 -b y)\"", 'gh pr comment'],
    ["X=$(printf '%s' $'don\\'t') && git push", 'git push'],
    ['X=$(echo "a \\" )") && git push', 'git push'],
    // A shift is no here-document.
    ['X=$(( (1 << 4) +\n 2 ))\ngit push', 'git push'],
    ['(( X = 1 << 4 ))\ngit push', 'git push'],
    ['X=$((git push); echo ok)', 'git push'],
    // What a body itself runs, over several lines too.
    ['cat <<EOF\n$(\ngh pr comment 5 -b y\n)\nEOF', 'gh pr comment'],
    ["cat <<'EOF'\n$(git push)\nEOF\ngh pr comment 5 -b y", 'gh pr comment'],
    ['echo `echo \\`git push\\``', 'git push'],
    // A shell with its options in one word, or with the script on its input.
    ['bash -lc "gh pr comment 5 -b y"', 'gh pr comment'],
    ['zsh -lc "git push"', 'git push'],
    ['bash -ec "git push"', 'git push'],
    ['bash -euo pipefail -c "git push"', 'git push'],
    ['bash -c -o pipefail "git push"', 'git push'],
    ["bash <<'EOF'\necho \"don't\"\ngh pr comment 5 -b y\nEOF", 'gh pr comment'],
    ['bash -s -- x <<EOF 2>&1\ngit push\nEOF', 'git push'],
    ["cat <<'EOF' 2>&1 | bash\ngit push\nEOF", 'git push'],
    ['sh <<< "git push"', 'git push'],
    ["bash -c \"$(cat <<'EOF'\ngit push\nEOF\n)\"", 'git push'],
    ['find . -name "*.md" -exec gh pr comment 5 -F {} \\;', 'gh pr comment'],
    ["find . -type f -exec true {} + -execdir sh -c 'git push' ';'", 'git push'],
    ['gtimeout -k 5 60 gh pr comment 5 -b y', 'gh pr comment'],
    ['cmd //c gh pr comment 5 -b y', 'gh pr comment'],
    ['pwsh -NoProfile -Command gh pr comment 5', 'gh pr comment'],
  ])('found behind it: %j', (command, name) => {
    expect(scheduledRunCommand(command)).toBe(name)
  })

  it.each<[string, string]>([
    ['$r = gh pr comment 5 -b y', 'gh pr comment'],
    ['$r=gh pr comment 5 -b y', 'gh pr comment'],
    ['[string] $r = gh pr comment 5 -b y', 'gh pr comment'],
    ['$a, $b = gh pr comment 5 -b y', 'gh pr comment'],
    ['$r += gh pr comment 5 -b y', 'gh pr comment'],
    ['$out = git push', 'git push'],
    ['${out} = git push', 'git push'],
    ['$t = @{ n = 1; out = git push }', 'git push'],
    ['$t = @{out=git push}', 'git push'],
    ['$a = $b = git push', 'git push'],
    ['$r = Invoke-RestMethod -Method Post -Uri https://api.github.com/repos/acme/shop/issues/5/comments -Body $b', 'invoke-restmethod to github.com'],
    ['try { gh pr comment 5 -b y } catch {}', 'gh pr comment'],
    ['try{gh pr comment 5 -b y}catch{}', 'gh pr comment'],
    ['if ($ok) { "x" } else { git push }', 'git push'],
    ['5, 6 | ForEach-Object { gh pr comment $_ -b y }', 'gh pr comment'],
    ['5, 6 | % {gh pr comment $_ -b y}', 'gh pr comment'],
    ['function Post { return gh pr comment 5 -b y }', 'gh pr comment'],
    ['cmd /c gh pr comment 5 -b y', 'gh pr comment'],
    ['cmd.exe /d /s /c "C:\\tools\\gh.exe pr comment 5 & echo don\'t"', 'gh pr comment'],
    ['powershell -NoProfile -ExecutionPolicy Bypass "gh pr comment 5 -b y"', 'gh pr comment'],
    ['Start-Process git -ArgumentList push', 'git push'],
    ["$b = @'\nI don't\n'@\ngh pr comment 5 -b $b", 'gh pr comment'],
    ["$b = @'\r\nI don't \"\r\n'@\r\ngh pr comment 5 -b $b", 'gh pr comment'],
    ['@"\nit\'s $(gh pr comment 5 -b y)\n"@', 'gh pr comment'],
    ["<# a\n   don't\n#>\ngit push", 'git push'],
    ['cmd /c "echo don\'t & gh pr comment 5 -b y"', 'gh pr comment'],
    ['$x = "$(Get-Item "C:\\tmp\\") don\'t"\ngit push', 'git push'],
    ["$x = $(\"don't\"; 'a`')\ngit push", 'git push'],
  ])('found in PowerShell: %j', (command, name) => {
    expect(scheduledRunCommand(command, 'powershell')).toBe(name)
  })

  it.each([
    'gh api graphql -f query="fragment F on User { login } query { viewer { ...F } }"',
    'gh api graphql -f query="# the mutation comes later\nquery { viewer { login } }"',
    'gh api graphql -f query="#\n{ viewer { login } }"',
    "gh api graphql -f query='fragment F on User { login } query Q($n: Int = 3) { search(query: \"mutation }\", first: $n) { nodes { ...F } } }' -F n=3",
    "gh api graphql -f query=\"$(cat <<'EOF'\n# who am I\nquery { viewer { login } }\nEOF\n)\"",
  ])('a GraphQL query that only reads goes without a question: %j', (command) => {
    expect(scheduledRunCommand(command)).toBeNull()
  })

  it.each([
    "gh api graphql -f query=\"$(cat <<'EOF'\nmutation { x }\nEOF\n)\"",
    'gh api graphql -f query="$(cat post.graphql)"',
    "gh api graphql -f query=\"$(cat <<'EOF'\nquery A { viewer { login } } # }\nmutation B { x }\nEOF\n)\"",
    "gh api graphql -f query='fragment F on User { login } mutation { x }'",
    "gh api graphql -f query='fragment F on User { login }'",
    "gh api graphql -f query='fragment F on User { login } subscription { x }'",
    "gh api graphql -f query='# query\nmutation { x }'",
    "gh api graphql -f query='query { viewer { login } } } mutation { x }'",
    "gh api graphql -f query='fragment F on User ) { a } query { b }'",
    "gh api graphql -f query='fragment F on User { a(b: \"#\") } mutation { x } query { y }'",
  ])('a GraphQL document that writes, or cannot be read, waits: %j', (command) => {
    expect(scheduledRunCommand(command)).toBe('gh api')
  })

  // The reader is the Product Session's too: what it let through stays through.
  it.each<[string, 'bash' | 'powershell']>([
    ["cat <<'EOF'\ngit push\ndon't\nEOF", 'bash'],
    ["python3 - <<'EOF'\nprint('git push')\nEOF", 'bash'],
    ["bash check.sh <<'EOF'\ngit push\nEOF", 'bash'],
    ["bash <<'EOF'\ngit log --oneline\nEOF", 'bash'],
    ['bash -lc "git status && gh pr view 5"', 'bash'],
    ['bash -c \'echo "$1"\' _ "git push"', 'bash'],
    ['gh issue create -t x -b "$(cat <<\'EOF\'\nI don\'t: git push\nEOF\n)"', 'bash'],
    ['echo $((1 << 2)) 2>&1 | tee log', 'bash'],
    ['find . -name git -exec cat {} \\;', 'bash'],
    ['git show HEAD@{1} 2>&1', 'bash'],
    ['$r = git status', 'powershell'],
    ['$tools = @{ pnpm = 1; npm = 2 }', 'powershell'],
    ["$t = @'\ngit push\n'@", 'powershell'],
    ['$cli = "$harness/bin/ticket"; $x = $env:ROOT/npm; $n = \'npm\'', 'powershell'],
    ['Get-ChildItem | Where-Object { $_.Name -eq "git" }', 'powershell'],
    ['cmd /c git log', 'powershell'],
    ['git show "HEAD@{1}"; git log --format=%h', 'powershell'],
  ])('a Product Session still reads: %j (%s)', (command, shell) => {
    expect(refusedCommand(command, shell)).toBeNull()
  })

  it('a command nested too deep to read waits', () => {
    expect(scheduledRunCommand('$('.repeat(40) + 'ls' + ')'.repeat(40))).toBe('a command nested too deep to read')
  })

  it('a Product Session keeps its own list: an issue is no write of it, the Ticket CLI is', () => {
    expect(refusedCommand('gh issue create -t x -b y')).toBeNull()
    expect(refusedCommand('gh pr review 7 --approve')).toBe('gh pr review')
    expect(refusedCommand('bin/ticket done demo 01')).toBe('bin/ticket')
    expect(scheduledRunCommand('bin/ticket done demo 01')).toBeNull()
  })
})
