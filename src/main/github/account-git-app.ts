// The app's one access of its own git to GitHub (./account-git.ts; worfy-polish ticket 578), for the scheduled
// runs, the fetch of the main branch and the look for a release tag. The account is read from the Profile, and its token
// from gh, for each command: a changed Profile counts at once, and no token is kept.
import { agentEnv } from '../agent/env'
import { harnessScriptEnv } from '../harness/script-env'
import { claudeHome } from '../storage/paths'
import { accountForGh, readGithubAccount } from '../workflow/profile'
import { accountGit } from './account-git'
import type { GitAccountAccess } from './git-access'
import { appGhOverride, ghRunner } from './prs'

/** gh as the PR badges run it: WORFY_GH (a stand-in in tests) with the app's own environment, else `gh` with the login shell's. */
export const projectGitAccess: GitAccountAccess = (root, url, env) =>
  accountGit({
    account: async (folder) => accountForGh(await readGithubAccount({ root: folder, claudeHome: claudeHome(), env: await harnessScriptEnv(), log: () => undefined })),
    gh: ghRunner({ env: async () => (appGhOverride() === undefined ? (await agentEnv()).env : process.env) }),
  })(root, url, env)
