// The fingerprint of what a worktree holds now, as the Gate writes it into its verdict file (`tree`) and
// bin/verify counts it again: treeFingerprint of harness/hooks/gate-paths.mjs. Counted a second time here
// because that one waits for git, and main must not. test/contract/gate-verify-agreement.test.ts runs the
// Gate, bin/verify and the app over one worktree and holds the two together.
//
// git only reads: with diff.autoRefreshIndex off `git diff` does not write `.git/index` back, and the
// patch it prints is the same (ADR-0110; src/main/changes/git.ts, whose environment this uses).
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readlink } from 'node:fs/promises'
import { join } from 'node:path'
import { readEnv } from '../changes/git'

/** How long one git command may run; past it there is no fingerprint. */
const GIT_LIMIT_MS = 10_000

/** Hands the output of a git command to `take`, piece by piece; rejects when git failed, did not start or did not end in time. */
function gitOutput(worktree: string, env: NodeJS.ProcessEnv, args: readonly string[], take: (chunk: Buffer) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['-c', 'diff.autoRefreshIndex=false', '-c', 'core.fsmonitor=false', '-C', worktree, ...args], {
      env,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: GIT_LIMIT_MS,
      windowsHide: true,
    })
    child.stdout.on('data', take)
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`git ${args[0]} ended with ${code}`))))
  })
}

/**
 * The fingerprint of the worktree whose HEAD is `head`, or null when it has none: git failed, or an untracked entry
 * cannot be read as a file (a nested repository). Two git processes run at once, and main waits for neither. `env` is
 * the environment the Gate ran git in, the login shell's: `git diff` starts the clean filters of the repository (git-lfs)
 * by their name, and a PATH without them fails it.
 */
export async function treeFingerprint(worktree: string, head: string, env?: NodeJS.ProcessEnv): Promise<string | null> {
  const gitEnv = readEnv(env)
  const hash = createHash('sha1').update(`${head}\n`)
  const names: Buffer[] = []
  try {
    await Promise.all([
      gitOutput(worktree, gitEnv, ['diff', '--binary', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', 'HEAD', '--'], (chunk) => hash.update(chunk)),
      gitOutput(worktree, gitEnv, ['ls-files', '--others', '--exclude-standard', '-z'], (chunk) => names.push(chunk)),
    ])
    for (const file of Buffer.concat(names).toString('utf8').split('\0')) {
      if (file === '') continue
      const where = join(worktree, file)
      const info = await lstat(where)
      if (info.isSymbolicLink()) {
        const target = await readlink(where, { encoding: 'buffer' })
        hash.update(`\0${file}\0link\0${target.length}\0`).update(target)
        continue
      }
      hash.update(`\0${file}\0file\0${info.size}\0`)
      let read = 0
      for await (const chunk of createReadStream(where) as AsyncIterable<Buffer>) {
        hash.update(chunk)
        read += chunk.length
      }
      if (read !== info.size) return null
    }
  } catch {
    return null
  }
  return hash.digest('hex')
}
