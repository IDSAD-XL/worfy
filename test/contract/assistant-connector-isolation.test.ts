// The checks of Slack and Jira for a user with several claude.ai connectors (worfy-polish ticket 189): each check reaches
// its model call with the other connectors off, and its context holds only the read tools of its own connector.
//
// The fake Claude Code starts by the options the check really sends (connectorCheckOptions) and follows what the SDK
// documents of them (sdk.d.ts 0.3.332): `managedSettings` is dropped when an admin's managed settings exist on the machine
// (`parentSettingsBehavior`, 'first-wins'), `deniedMcpServers` merges from every settings source, the denylist wins over
// the allowlist, and a server the policy forbids is not listed. No Claude Code runs and no model is called.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Options, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { SourceCheckKind } from '../../src/shared/assistant/schedule/settings'
import { isJiraConnector, JIRA_SEARCH_TOOL, jiraRecipe } from '../../src/main/assistant/sources/jira'
import { jiraCheckRun } from '../../src/main/assistant/sources/jira-check'
import { JiraSites } from '../../src/main/assistant/sources/jira-sites'
import { slackRecipe } from '../../src/main/assistant/sources/slack'
import { sourceCheckRun, type ConnectorRecipe, type SourceCheckDeps } from '../../src/main/assistant/sources/connector-check'
import { askConnector, connectorCheckOptions, connectorsOf, mcpToolName, type ConnectorQuery, type ConnectorQueryStarter } from '../../src/main/vendors/claude/connector-check'

interface Server {
  name: string
  status: string
  scope: string
  source: string
  config: { type: string; url: string; id: string }
  tools?: { name: string }[]
}

const SERVERS = JSON.parse(readFileSync(join(__dirname, '..', 'fixtures', 'assistant-sources', 'many-connectors.json'), 'utf8')) as Server[]
const NOW = Date.parse('2026-12-01T10:00:00Z')
const RESULT = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: '',
  total_cost_usd: 0.001,
  usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  structured_output: { items: [] },
}

interface Fake {
  start: ConnectorQueryStarter
  prompts: string[]
  /** The names worfy denied, the names Claude Code listed, and the tools its context held. */
  denied: string[]
  listed: string[]
  context: string[]
}

/** The entries of a settings layer's `deniedMcpServers`, by name. */
const deniedBy = (settings: Options['settings'] | Options['managedSettings']): string[] =>
  typeof settings === 'object' ? (settings.deniedMcpServers ?? []).flatMap((entry) => (entry.serverName === undefined ? [] : [entry.serverName])) : []

/** Claude Code of a user with `servers`; `adminTier`: an admin's managed settings exist, so worfy's are dropped. */
function fakeClaude(servers: readonly Server[], adminTier: boolean): Fake {
  const fake: Fake = { prompts: [], denied: [], listed: [], context: [], start: () => Promise.reject(new Error('unset')) }
  fake.start = (spec, prompt) => {
    const options = connectorCheckOptions({ env: {}, runtime: { packaged: false, resourcesPath: '/nowhere', platform: 'darwin', arch: 'arm64' }, cwd: '/nowhere', spec })
    const managed = adminTier ? undefined : options.managedSettings
    const denied = [...deniedBy(managed), ...deniedBy(options.settings)]
    const allowed = managed?.allowManagedMcpServersOnly === true ? managed.allowedMcpServers?.map((entry) => entry.serverUrl) : undefined
    const started = servers.filter((server) => !denied.includes(server.name) && (allowed?.includes(server.config.url) ?? true))
    const tools = started.flatMap((server) => (server.tools ?? []).map((tool) => mcpToolName(server.name, tool.name))).filter((tool) => options.disallowedTools?.includes(tool) !== true)
    fake.denied = denied
    fake.listed = started.map((server) => server.name)
    fake.context = tools
    const sent = (async () => {
      for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
        fake.prompts.push(String(message.message.content))
        return true
      }
      return false
    })()
    const query: ConnectorQuery = {
      close: () => undefined,
      mcpServerStatus: () => Promise.resolve(started),
      getContextUsage: () => Promise.resolve({ mcpTools: tools.map((name) => ({ name, serverName: 'made_up', tokens: 100 })), systemTools: [{ name: 'StructuredOutput', tokens: 300 }] }),
      async *[Symbol.asyncIterator]() {
        if (await sent) yield RESULT
      },
    }
    return Promise.resolve(query)
  }
  return fake
}

const depsOf = (ask: SourceCheckDeps['ask'], log: string[], listed: readonly Server[]): SourceCheckDeps => ({
  listConnectors: () => Promise.resolve(connectorsOf(listed)),
  ask,
  core: { ingest: () => null, rewrite: () => undefined },
  ledger: { noteCall: () => undefined },
  projects: () => [],
  log: (line) => log.push(line),
})

const run = (recipe: ConnectorRecipe, kind: SourceCheckKind, fake: Fake, log: string[] = [], listed: readonly Server[] = SERVERS): Promise<unknown> =>
  sourceCheckRun(recipe, depsOf((spec, text) => askConnector(fake.start, spec, text, { settleMs: 0, pollMs: 0 }), log, listed))({ kind, since: null, now: NOW })

const CHECKS = [
  { kind: 'slack', recipe: slackRecipe, name: 'claude.ai Slack', tools: ['slack_search_public_and_private', 'slack_read_thread', 'slack_read_user_profile'] },
  { kind: 'jira', recipe: jiraRecipe({ id: 'cloud-made-up', url: 'https://example.atlassian.net' }), name: 'claude.ai Atlassian', tools: ['atlassianUserInfo', 'getAccessibleAtlassianResources', 'searchJiraIssuesUsingJql', 'getJiraIssue'] },
] as const

describe.each(CHECKS)('the $kind check of a user with several claude.ai connectors', ({ kind, recipe, name, tools }) => {
  it.each([
    { title: 'an admin’s managed settings drop worfy’s', adminTier: true },
    { title: 'worfy’s managed settings are the only ones', adminTier: false },
  ])('reaches the model call with the other connectors off and only its own read tools in the context: $title', async ({ adminTier }) => {
    const fake = fakeClaude(SERVERS, adminTier)
    await run(recipe, kind, fake)
    expect(fake.prompts).toHaveLength(1)
    expect(fake.listed).toEqual([name])
    expect(fake.context).toEqual(tools.map((tool) => mcpToolName(name, tool)))
  })

  it('refuses before the model when a connector it did not know of started, and names no other connector', async () => {
    // Added in claude.ai between the list and the call.
    const late: Server = { name: 'claude.ai Acme Late', status: 'connected', scope: 'claudeai', source: 'claudeai', config: { type: 'claudeai-proxy', url: 'https://mcp.late.example/mcp', id: 'mcpsrv_01latemadeup' }, tools: [{ name: 'read_late' }] }
    const fake = fakeClaude([...SERVERS, late], true)
    const log: string[] = []
    await expect(run(recipe, kind, fake, log)).rejects.toThrow(/another server|other server/u)
    expect(fake.prompts).toEqual([])
    expect(log).toHaveLength(1)
    expect(log[0]).not.toContain('Acme')
  })
})

describe('two connectors of Jira', () => {
  it('each is read by a call of its own, with the other one off like every other connector', async () => {
    const second: Server = { name: 'claude.ai Jira', status: 'connected', scope: 'claudeai', source: 'claudeai', config: { type: 'claudeai-proxy', url: 'https://mcp.jira.example/mcp', id: 'mcpsrv_01jiramadeup' }, tools: [{ name: 'getJiraIssue' }] }
    expect(isJiraConnector(second.name)).toBe(true)
    const servers = [...SERVERS, second]
    const fakes = [fakeClaude(servers, true), fakeClaude(servers, true)]
    const sites = new JiraSites({ read: () => undefined, write: () => undefined }, () => NOW)
    sites.found('claude.ai Atlassian', [{ id: 'c1', url: 'https://example.atlassian.net' }])
    sites.found('claude.ai Jira', [{ id: 'c2', url: 'https://second.atlassian.net' }])
    let call = 0
    // The fake answers without a tool: that each search was made is said to the check beside it.
    await jiraCheckRun({ ...depsOf((spec, text) => (spec.heard?.(JIRA_SEARCH_TOOL, '{}', { jql: 'assignee = currentUser()' }), askConnector(fakes[call++]!.start, spec, text, { settleMs: 0, pollMs: 0 })), [], servers), sites, tellSites: () => undefined })({ kind: 'jira', since: null, now: NOW })
    const others = ['claude.ai Slack', 'claude.ai Acme Metrics', 'claude.ai Acme Flags']
    expect(fakes.map((fake) => fake.denied)).toEqual([
      [...others, 'claude.ai Jira'],
      ['claude.ai Atlassian', ...others],
    ].map((names) => expect.arrayContaining(names) as string[]))
    expect(fakes.map((fake) => fake.listed)).toEqual([['claude.ai Atlassian'], ['claude.ai Jira']])
    expect(fakes.map((fake) => fake.prompts.map((text) => /whose cloud id is (\w+)/u.exec(text)?.[1]))).toEqual([['c1'], ['c2']])
  })
})
