// The facts of facts.ts, read in the running app: the Projects of this Machine from worfy's own store, each one's Profile
// through bin/profile, the `origin` of its repositories through git, and the names of its Vendor accounts. The same
// readers a Session of the Project goes by, so the chat is told the account that Session runs under.
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { projectVendorAccount } from '../../../shared/projects/action-templates'
import { VENDOR_IDS, vendorLabel } from '../../../shared/vendors/vendor'
import { parseRemote } from '../../github/remote'
import { harnessScriptEnv, type HarnessScriptEnv } from '../../harness/script-env'
import { readProjectVendorAccounts } from '../../projects/settings'
import { projectStore } from '../../projects/store'
import { claudeHome } from '../../storage/paths'
import { vendorAccountStore } from '../../vendors/accounts-store'
import { privateSkillsFolder } from '../../vendors/claude/query'
import { gitEnv } from '../../workflow/main-ref'
import { accountUnreadReason, readGithubAccount, readProfileFolder, readResolvedProfile } from '../../workflow/profile'
import { appJiraSites } from '../sources/jira-sites-app'
import type { ChatFacts, JiraSiteFacts, ProjectFacts, RepositoryFacts } from './facts'

const GIT_TIMEOUT_MS = 3_000
/** Each Project starts a few short processes; this many Projects at a time. */
const PROJECTS_AT_ONCE = 4

/** `owner/name` of the `origin` of `folder`, never its address: that may hold a password. */
function originOf(folder: string, env: HarnessScriptEnv): Promise<string | null> {
  return new Promise((done) => {
    execFile('git', ['-C', folder, 'remote', 'get-url', 'origin'], { env: gitEnv(env), timeout: GIT_TIMEOUT_MS, windowsHide: true, encoding: 'utf8' }, (error, stdout) => {
      const remote = error === null ? parseRemote(stdout) : null
      done(remote === null ? null : `${remote.owner}/${remote.repo}`)
    })
  })
}

/** The names of the accounts the Project whose data lies in `dataDir` uses, by the label of the Vendor. */
function vendorAccountsOf(dataDir: string): Record<string, string> {
  const vendorAccounts = readProjectVendorAccounts(dataDir)
  const accounts = vendorAccountStore().list()
  return Object.fromEntries(
    VENDOR_IDS.map((vendor) => {
      const id = projectVendorAccount({ vendorAccounts }, vendor)
      return [vendorLabel(vendor), accounts.find((account) => account.id === id)?.label ?? 'the only account'] as const
    }),
  )
}

async function projectFacts(project: { id: string; name: string; path: string }, env: HarnessScriptEnv): Promise<ProjectFacts> {
  const options = { root: project.path, claudeHome: claudeHome(), env, log: () => undefined }
  const [profile, github, privateSkills] = await Promise.all([readResolvedProfile(options), readGithubAccount(options), privateSkillsFolder(project.path, {}, () => readProfileFolder(options))])
  const repos = profile.ok && profile.profile.repos.length > 0 ? profile.profile.repos : [{ name: project.name, path: project.path }]
  const repositories = await Promise.all(repos.map(async ({ name, path }): Promise<RepositoryFacts> => ({ name, folder: path, remote: await originOf(path, env) })))
  const note = accountUnreadReason(github) ?? 'the Project names no GitHub account: commands run under the one gh is signed in as'
  return {
    name: project.name,
    folder: project.path,
    repositories,
    githubLogin: github.account,
    ...(github.account === null ? { githubNote: note } : {}),
    vendorAccounts: vendorAccountsOf(projectStore().dataDir(project.id)),
    ...(privateSkills === null ? {} : { privateSkills: join(privateSkills, '.claude', 'skills') }),
  }
}

/** The Jira sites as the check knows them; none when their file cannot be read. */
function jiraSiteFacts(): JiraSiteFacts[] {
  try {
    return appJiraSites().list().map(({ id, name, on, connectors }) => ({ site: name, cloudId: id, connectors, on }))
  } catch (error) {
    console.warn('[assistant] the Jira sites could not be read', error)
    return []
  }
}

/** The facts of this Machine now; `language`: the name of the Guide's language. */
export async function gatherChatFacts(language: string): Promise<ChatFacts> {
  const env = await harnessScriptEnv()
  const listed = projectStore().list()
  const projects: ProjectFacts[] = []
  for (let at = 0; at < listed.length; at += PROJECTS_AT_ONCE) projects.push(...(await Promise.all(listed.slice(at, at + PROJECTS_AT_ONCE).map((project) => projectFacts(project, env)))))
  const jiraSites = jiraSiteFacts()
  return { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, language, skills: join(claudeHome(), 'skills'), projects, ...(jiraSites.length === 0 ? {} : { jiraSites }) }
}
