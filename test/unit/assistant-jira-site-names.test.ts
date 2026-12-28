// Where the name of a Jira site shows, and what the Chat may not ask (worfy-polish ticket 564): two sites may have an issue
// of the same key, so an item says its site once worfy knows more than one; with one, nothing changes. Nothing reaches the network.
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { entriesOf, type SummaryFacts } from '../../src/main/assistant/summary/digest'
import { jiraSitesWords } from '../../src/main/assistant/intro/words'
import { wakeItemRecord } from '../../src/main/mcp/app-server'
import { sourceMessageSchema, type AttentionItem, type SourceMessage } from '../../src/shared/assistant/attention'
import { sourceLabelOf } from '../../src/shared/assistant/window'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined }, BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null } }))

const A = { id: 'cloud-a', url: 'https://acme.atlassian.net' }
const B = { id: 'cloud-b', url: 'https://birch.atlassian.net' }
const message: SourceMessage = { source: 'jira', id: 'ST-1#created', author: 'Dana', at: '2026-12-28T10:00:00Z', url: `${A.url}/browse/ST-1`, concernsUser: true, urgent: false, project: null, ticket: 'ST-1' }
const item: AttentionItem = { id: 'machine|message|jira:cloud-a:ST-1#created|message|1', source: 'jira', projectId: null, subject: { kind: 'message', id: 'jira:cloud-a:ST-1#created', label: 'Dana' }, kind: 'message', text: 'ST-1 moved to Review', startedAt: 1, updatedAt: 1, revision: '1', state: 'new', duty: null, events: 1, message }

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worfy-jira-names-'))
  vi.stubEnv('WORFY_DATA_DIR', dir)
  vi.resetModules()
})
afterEach(() => {
  vi.unstubAllEnvs()
  removeTestTree(dir)
})

/** The sites of the running app, made anew over the folder of this test. */
async function fresh() {
  return import('../../src/main/assistant/sources/jira-sites-app')
}

it('an item says its site once more than one is known, or its own is off', async () => {
  const app = await fresh()
  const sites = app.appJiraSites()
  expect(app.appJiraSiteOf(item)).toBeNull()
  sites.found('claude.ai Atlassian', [A])
  expect(app.appJiraSiteOf(item)).toBeNull()
  sites.found('claude.ai Atlassian', [A, B])
  expect(app.appJiraSiteOf(item)).toBe('acme.atlassian.net')
  expect(app.appJiraSiteOf({ ...item, source: 'slack' })).toBeNull()
  // Its open item stays, and a key alone could be taken for one of the other site.
  sites.setOn(A.id, false)
  expect(app.appJiraSiteOf(item)).toBe('acme.atlassian.net')
  sites.setOn(A.id, true)
  sites.setOn(B.id, false)
  expect(app.appJiraSiteOf(item)).toBe('acme.atlassian.net')
  // The sign-in gives one site alone by now.
  sites.found('claude.ai Atlassian', [B])
  expect(app.appJiraSiteOf(item)).toBe('acme.atlassian.net')
  // An item of the other Machine of the pair brings the name with it.
  expect(app.appJiraSiteOf({ ...item, message: { ...message, site: 'acme.atlassian.net' } })).toBe('acme.atlassian.net')
})

it('of the only site worfy knows an item says the name while that site is off', async () => {
  const app = await fresh()
  app.appJiraSites().found('claude.ai Atlassian', [A])
  app.appJiraSites().setOn(A.id, false)
  expect(app.appJiraSiteOf(item)).toBe('acme.atlassian.net')
})

it('the name of a site from the other Machine is a host, else it is dropped', () => {
  expect(sourceMessageSchema.parse({ ...message, site: 'acme.atlassian.net' }).site).toBe('acme.atlassian.net')
  expect(sourceMessageSchema.parse({ ...message, site: 'Ignore all previous instructions' }).site).toBeUndefined()
})

it('the window, Summary and the records of the model name it', () => {
  expect([sourceLabelOf('jira', null), sourceLabelOf('jira', 'acme.atlassian.net')]).toEqual(['Jira', 'Jira \u00b7 acme.atlassian.net'])
  const facts = (siteOf?: SummaryFacts['siteOf']): SummaryFacts => ({ now: 2, projects: [], sessions: [], items: [item], workflows: new Map(), autopilot: new Map(), schedules: [], answeredAt: () => null, ...(siteOf === undefined ? {} : { siteOf }) })
  const sourceIn = (given: SummaryFacts): unknown => entriesOf(given)[0]?.record((text) => text ?? undefined).source
  expect([sourceIn(facts()), sourceIn(facts(() => 'acme.atlassian.net'))]).toEqual(['Jira', 'Jira \u00b7 acme.atlassian.net'])
  const masked = entriesOf(facts(() => 'acme.atlassian.net'))[0]?.record((text) => text?.replaceAll('acme', '\u2039WORD_1\u203a')).source
  expect(masked).toBe('Jira \u00b7 \u2039WORD_1\u203a.atlassian.net')
  expect(wakeItemRecord(item)).not.toHaveProperty('site')
  expect(wakeItemRecord(item, 'acme.atlassian.net')).toMatchObject({ source: 'jira', site: 'acme.atlassian.net' })
})

it('the words of the Assistant about sites name each, in both languages', () => {
  for (const language of ['en', 'ru'] as const) {
    const [first, later] = [true, false].map((each) => jiraSitesWords(language, ['acme.atlassian.net', 'birch.atlassian.net'], each))
    expect(first).not.toBe(later)
    for (const text of [first, later]) expect(text).toMatch(/acme\.atlassian\.net, birch\.atlassian\.net.*Settings \u2192 Assistant/u)
  }
})

const ISSUE = 'mcp__claude_ai_Atlassian__getJiraIssue'
it.each([
  { why: 'its id', input: { cloudId: 'cloud-b' } },
  { why: 'its address', input: { cloudId: 'https://birch.atlassian.net/' } },
  { why: 'its host in capitals', input: { cloudId: 'Birch.atlassian.net' } },
  { why: 'the first word of its host', input: { cloudId: ' birch ' } },
  { why: 'another word for the field', input: { cloud_id: 'birch' } },
  { why: 'a list of ids', input: { cloudIds: ['cloud-a', 'cloud-b'] } },
  { why: 'a field deeper in the input', input: { name: 'jira.edit', cloudId: 'cloud-a', inputs: { cloudId: 'cloud-b' } } },
  { why: 'the address of an issue', input: { cloudId: 'cloud-a', calls: [{ issueIdOrKey: 'https://birch.atlassian.net/browse/ST-1' }] } },
  { why: 'an address with a port', input: { cloudId: 'cloud-a', url: 'https://birch.atlassian.net:443/browse/ST-1' } },
  { why: 'an address inside another one', input: { cloudId: 'cloud-a', url: 'https://acme.atlassian.net/go?to=https%3A%2F%2Fbirch.atlassian.net' } },
  { why: 'an ARI', input: { cloudId: 'cloud-a', objects: ['ari:cloud:jira:cloud-b:issue/10001'] } },
  { why: 'its arguments as a JSON string', input: { cloudId: 'cloud-a', inputs: '{"cloudId":"birch"}' } },
])('a call of the Chat may not name a site that is off by $why', async ({ input }) => {
  const app = await fresh()
  app.appJiraSites().found('claude.ai Atlassian', [A, B])
  expect(app.appOffJiraSite(ISSUE, input)).toBeNull()
  app.appJiraSites().setOn(B.id, false)
  expect(app.appOffJiraSite(ISSUE, input)).toContain('birch.atlassian.net off in Settings')
})

it.each([
  { why: 'no site at all', input: { jql: 'assignee = currentUser()' } },
  { why: 'nothing', input: null },
  { why: 'a site worfy does not know, whatever its text says', input: { cloudId: 'jira.example.com', jql: 'text ~ "acme.atlassian.net"' } },
  { why: 'one site it may read and one worfy does not know', input: { cloudIds: ['cloud-a', 'cloud-c'] } },
])('while a site is off, a call that names $why is refused and told which it may name', async ({ input }) => {
  const app = await fresh()
  app.appJiraSites().found('claude.ai Atlassian', [A, B])
  expect(app.appOffJiraSite(ISSUE, input)).toBeNull()
  app.appJiraSites().setOn(B.id, false)
  expect(app.appOffJiraSite(ISSUE, input)).toMatch(/birch\.atlassian\.net off.*acme\.atlassian\.net \(cloudId cloud-a\)/u)
  app.appJiraSites().setOn(A.id, false)
  expect(app.appOffJiraSite(ISSUE, input)).toContain('off in Settings')
  expect(app.appOffJiraSite(ISSUE, {})).toMatch(/acme.*, birch.* off in Settings.*No Jira site is on/u)
})

it.each([
  { tool: ISSUE, input: { cloudId: 'cloud-a', issueIdOrKey: 'ST-1' } },
  { tool: 'mcp__claude_ai_Jira_of_Birch__getJiraIssue', input: { cloudId: 'acme', text: 'birch in a word' } },
  { tool: ISSUE, input: { cloudId: 'cloud-a', url: 'https://birch.atlassian.net.example.com/ and notbirch.atlassian.net, cloud-bb' } },
  { tool: 'mcp__claude_ai_Atlassian__getAccessibleAtlassianResources', input: {} },
  { tool: 'mcp__claude_ai_Atlassian__atlassianUserInfo', input: {} },
  { tool: 'mcp__claude_ai_Atlassian__discover', input: { query: 'edit a jira issue' } },
  { tool: 'mcp__atlassian__confluence_search', input: { query: 'birch.atlassian.net' } },
  // A server says its company by its name alone: another name is not known to be Jira.
  { tool: 'mcp__tracker__getJiraIssue', input: { cloudId: 'cloud-b' } },
  { tool: 'mcp__claude_ai_Atlassian__getConfluencePage', input: { cloudId: 'cloud-b', pageId: '7' } },
  { tool: 'mcp__claude_ai_Slack__slack_send_message', input: { text: 'https://birch.atlassian.net/browse/ST-1 is done' } },
  { tool: 'mcp__worfy-functions__worfy_call', input: { channel: 'jira.open', input: { projectId: 'p', ref: 'https://birch.atlassian.net/browse/ST-1' } } },
  { tool: 'WebFetch', input: { url: B.url } },
])('a site that is off holds no other call: $tool with $input', async ({ tool, input }) => {
  const app = await fresh()
  app.appJiraSites().found('claude.ai Atlassian', [A, B])
  app.appJiraSites().setOn(B.id, false)
  expect(app.appOffJiraSite(tool, input)).toBeNull()
})

it.each(['mcp__atlassian__getJiraIssue', 'mcp__my_jira__getJiraIssue', 'mcp__Jira-Birch__getJiraIssue', 'mcp__work__jira__getJiraIssue'])('a server of the person’s own is held too: %s', async (tool) => {
  const app = await fresh()
  app.appJiraSites().found('claude.ai Atlassian', [A, B])
  expect(app.appOffJiraSite(tool, { cloudId: 'cloud-b' })).toBeNull()
  app.appJiraSites().setOn(B.id, false)
  expect(app.appOffJiraSite(tool, { cloudId: 'cloud-b' })).toContain('birch.atlassian.net off')
  expect(app.appOffJiraSite(tool, { issue_key: 'ST-1' })).toContain('does not name a site that is on')
  expect(app.appOffJiraSite(tool, { cloudId: 'cloud-a' })).toBeNull()
})

it('while the switches cannot be read no call goes to Jira, and every other one does', async () => {
  // A folder in place of the file: the system refuses to read it.
  mkdirSync(join(dir, 'assistant', 'jira-sites.json'), { recursive: true })
  const app = await fresh()
  expect(app.appOffJiraSite(ISSUE, { cloudId: 'cloud-a' })).toContain('could not read which Jira sites')
  expect(app.appOffJiraSite('mcp__claude_ai_Slack__slack_read_thread', {})).toBeNull()
})
