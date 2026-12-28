// The merged lines of the running app (worfy-insights ticket 03): ./merged.ts over the Projects, the PR tracker and the
// Sessions of worfy. Everything it needs is loaded at its first count, so nothing of it runs while nothing is collected.
//
// The history of the Sessions is read as the Canvas reads it for its Bindings: a Claude Code transcript in the worker
// thread of the transcript index, a Codex Session from its thread, among those the windows listed.
import { spawn } from 'node:child_process'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { ChangesGit } from '../../changes/git'
import { gitProbe, localName } from '../../changes/base'
import { mainBranch, runGit } from '../../workflow/main-ref'
import type { MergedLines } from '../collect'
import { Merged, type MergedRepository } from './merged'
import { branchesOfSessions, gatheringBranches, type SessionSources } from './sessions'

/** The Sessions with a journal in `folder`, the one written last first. */
export async function journalledSessions(folder: string): Promise<string[]> {
  const names = await readdir(folder).catch((): string[] => [])
  const found = await Promise.all(
    names.flatMap((name) =>
      name.endsWith('.jsonl') ? [stat(join(folder, name)).then(({ mtimeMs }) => [{ id: name.slice(0, -'.jsonl'.length), at: mtimeMs }], () => [])] : [],
    ),
  )
  return found.flat().sort((a, b) => b.at - a.at).map(({ id }) => id)
}

async function load() {
  const [{ sharedPrTracker }, { projectLayouts }, { ClaudeHomeRegistry }, { BindingSignalReader }, { appAgentIndex }, { appCodexBindingSignals }, { appCodexSessions }, { claudeHomes }, { bindingStore }, { workflowHub }, { bindingWorkflowOf }, { sessionStatesFolder }] =
    await Promise.all([
      import('../../ipc/checks'),
      import('../../workflow/folder'),
      import('../../claude-home/registry'),
      import('../../claude-home/binding-signals'),
      import('../../claude-home/subagents'),
      import('../../vendors/codex/binding'),
      import('../../vendors/codex/sessions-on-canvas'),
      import('../../storage/vendor-homes'),
      import('../../layout/bindings'),
      import('../../ipc/workflow'),
      import('../../../shared/binding/resolve'),
      import('../../agent/session-states'),
    ])
  // This Machine's own call (RegistryRoot), as the archiver's Bindings (src/main/index.ts, installAutoArchive).
  const local = (path: string) => ({ path, local: true })
  const registry = new ClaudeHomeRegistry({ homes: claudeHomes })
  const reader = new BindingSignalReader({ index: appAgentIndex })
  const codex = appCodexSessions((root) => registry.roots(local(root)))
  const codexBinding = appCodexBindingSignals(codex)
  const sessions: SessionSources = {
    stored: (projectId) => bindingStore().get(projectId).bindings,
    workflow: async (root) => bindingWorkflowOf((await workflowHub.model(root)) ?? undefined),
    own: async (root) => {
      const { history } = await registry.sessions(local(root))
      const here = new Set([...history.map(({ sessionId }) => sessionId), ...codex.cached(root).map(({ id }) => id)])
      return (await journalledSessions(sessionStatesFolder())).filter((id) => here.has(id))
    },
    signals: async (root, id) => {
      const session = await codexBinding.session(root, id)
      // Codex records no branch: the one its folder is on now is all there is.
      if (session !== null) return { session, subagents: [], branches: session.gitBranch === null ? [] : [session.gitBranch] }
      const transcript = await registry.transcriptPath(local(root), id)
      return transcript === null ? null : { ...(await reader.session(transcript)), branches: await reader.branches(transcript) }
    },
  }
  const repositories = async (root: string): Promise<MergedRepository[]> => {
    const { repos, mainBranch: base } = await projectLayouts().get(root)
    const known = (...folders: string[]): MergedRepository['pulls'] => {
      const answers = [...new Set(folders)].flatMap((folder) => sharedPrTracker().known(folder) ?? [])
      if (answers.length === 0 && folders.every((folder) => sharedPrTracker().known(folder) === null)) return null
      // One repository under two names is read twice.
      return [...new Map(answers.map((pull) => [pull.number, pull])).values()]
    }
    const main = (folder: string) => () => mainBranchOf(folder, base)
    if (repos.length > 1) return repos.map(({ path }) => ({ folder: path, pulls: known(path), main: main(path) }))
    const folder = repos[0]?.path ?? root
    return [{ folder, pulls: known(folder, root), main: main(folder) }]
  }
  return { sessions, repositories }
}

/** The reading git of the Changes screen, which here may not load even the objects a partial clone left out. */
export const localGit: ChangesGit = async (cwd, args, options) => {
  const [{ changesGitRunner }, { harnessScriptEnv }] = await Promise.all([import('../../changes/git'), import('../../harness/script-env')])
  return changesGitRunner('git', spawn, { ...(await harnessScriptEnv()), GIT_NO_LAZY_FETCH: '1' })(cwd, args, options)
}

/**
 * The main branch of the repository in `folder`: the one `base`, the `worktree.base` of the Profile, names, else the one the clone
 * has as `origin/HEAD`. Null when neither says; rejects when git gave no answer.
 */
export async function mainBranchOf(folder: string, base: string | undefined): Promise<string | null> {
  if (base !== undefined && !/(?:^|\/)HEAD$/u.test(base.trim())) {
    const { name, commit } = await mainBranch((args) => runGit(folder, args), base, 'remotes')
    if (commit !== null) return name
  }
  const head = await gitProbe(folder, localGit).originHead()
  return head === null ? null : localName(head)
}

export function appMergedLines(folder: string, projects: () => readonly { id: string; path: string }[]): MergedLines {
  let app: ReturnType<typeof load> | undefined
  const loaded = (): ReturnType<typeof load> => {
    if (app === undefined) {
      app = load()
      // A failed start is not kept: the next count tries again.
      app.catch(() => (app = undefined))
    }
    return app
  }
  return new Merged({
    folder,
    projects,
    repositories: async (root) => (await loaded()).repositories(root),
    gathering: async (project, bases) => gatheringBranches(project, bases, (await loaded()).sessions),
    branches: async (project, branches) => branchesOfSessions(project, branches, (await loaded()).sessions),
    git: localGit,
    // Without the message: it may name a folder.
    failed: (error) => console.warn(`[insights] the merged lines of a Project were not counted: ${error instanceof Error ? error.name : 'an error'}`),
  })
}
