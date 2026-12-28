import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpServerRow } from '../../src/shared/agent/mcp-status'
import { CLAUDE_PLUGINS_CATALOGUE } from '../../src/shared/integrations/plugin-catalogue'
import type { Integration, IntegrationStatus, ProjectIntegration } from '../../src/shared/integrations/types'
import { NO_SIGN_IN, SIGN_IN_REPLACED, TOOLS_CHECK_MS, type IntegrationToolInfo } from '../../src/shared/ipc/integrations'
import type { LinkedState } from '../../src/shared/ipc/linked'
import { flush } from './kit-window'

// Project settings → Integrations (worfy-integrations ticket 08): the rows of «worfy integrations» in every status,
// the Tools filter (Read only off without readOnlyHint, with its reason), the price after the filter, the ticks, the
// menu «…» and the confirmation of Remove; «From Claude Code» with the warning of two tool sets and «Add as
// integration»; a Linked machine with read-only and with full access. main is replaced: what it answers is set by
// each test, and what it was asked is recorded.

type Answer = { ok: true; value: unknown } | { ok: false; error: string }
const main = vi.hoisted(() => ({
  answers: {} as Record<string, Answer | ((input: unknown) => Answer | Promise<Answer>)>,
  calls: [] as { machine: string | null | undefined; channel: string; input: unknown }[],
  windowMachine: null as string | null,
  readOnly: {} as Record<string, string>,
  rows: null as McpServerRow[] | null,
}))
const answer = async (machine: string | null | undefined, channel: string, input: unknown): Promise<Answer> => {
  main.calls.push({ machine, channel, input })
  const set = main.answers[channel]
  if (set === undefined) return { ok: false, error: `no answer for ${channel}` }
  return typeof set === 'function' ? set(input) : set
}
vi.mock('../../src/renderer/ipc', async (original) => ({
  readableReason: (await original<typeof import('../../src/renderer/ipc')>()).readableReason,
  invoke: (channel: string, input?: unknown) => answer(undefined, channel, input),
  invokeOn: (machine: string | null, channel: string, input?: unknown) => answer(machine, channel, input),
  subscribe: () => () => undefined,
  windowMachine: () => main.windowMachine,
  hasPreloadBridge: () => false,
}))
vi.mock('../../src/renderer/projects/useProjects', async (original) => ({
  ...(await original<object>()),
  useReadOnly: (machine: string | null) => main.readOnly[machine ?? ''] ?? null,
  useProjects: () => ({ projects: [{ id: PROJECT.id, name: PROJECT.name, path: PROJECT.path }] }),
}))
vi.mock('../../src/renderer/machines/useMachines', async (original) => ({ ...(await original<object>()), useMachineName: (id: string | null) => (id === 'mac-b' ? 'Beta' : undefined) }))
vi.mock('../../src/renderer/session/store', async (original) => ({ ...(await original<object>()), useLatestMcp: () => main.rows }))

const { IntegrationsSection } = await import('../../src/renderer/integrations/IntegrationsSection')
const { acceptLinkedState } = await import('../../src/renderer/projects/useProjects')

const PROJECT = { id: 'demo-00000001', name: 'demo', path: '/work/demo' }

const integration = (id: string, label: string, extra: Partial<Integration> = {}): Integration => ({
  id,
  service: 'custom',
  label,
  transport: { kind: 'http', url: 'http://127.0.0.1:4100/mcp' },
  auth: 'bearer',
  headerName: null,
  signIn: { account: null, site: null, at: '2026-11-21T00:00:00.000Z' },
  ...extra,
})
const entry = (id: string, extra: Partial<ProjectIntegration> = {}): ProjectIntegration => ({ id, enabled: true, tools: 'all', autopilot: false, ...extra })

// Sizes chosen so the price is easy to read: all three — (100 + 120 + 200) + 2 commas + 2 brackets = 424 → 106 tokens;
// the two read-only — 220 + 1 + 2 = 223 → 56 tokens.
const TOOLS: IntegrationToolInfo[] = [
  { name: 'whoami', readOnly: true, size: 100 },
  { name: 'list_items', readOnly: true, size: 120 },
  { name: 'create_item', readOnly: false, size: 200 },
]
const NO_HINTS: IntegrationToolInfo[] = TOOLS.map((tool) => ({ ...tool, readOnly: null }))

const A = integration('aaaa0001', 'Tracker — client A')
const B = integration('bbbb0002', 'Notes — client A')
const C = integration('cccc0003', 'Logs — client A')
const D = integration('dddd0004', 'Wiki — client A')

/** The list, the statuses and the tools of each Integration: the answers of a Project with A–D. */
function project(items: { integration: Integration; project: ProjectIntegration | null; status: IntegrationStatus; tools?: Answer | 'pending' }[]): void {
  main.answers['integrations.list'] = { ok: true, value: { items: items.map(({ integration: each, project: own }) => ({ integration: each, project: own })) } }
  main.answers['integrations.status'] = { ok: true, value: { statuses: items.filter((item) => item.project !== null).map((item) => ({ id: item.integration.id, status: item.status })) } }
  main.answers['integrations.machine'] = { ok: true, value: { items: items.map((item) => ({ integration: item.integration, status: item.status, projects: item.project === null ? [] : [{ id: PROJECT.id, name: PROJECT.name, enabled: item.project.enabled }] })), dangling: [] } }
  main.answers['integrations.tools'] = (input) => {
    const id = (input as { id: string }).id
    const found = items.find((item) => item.integration.id === id)
    if (found?.tools === 'pending') return new Promise<Answer>(() => undefined)
    return found?.tools ?? { ok: true, value: { status: found?.status ?? { state: 'signed-in' }, tools: TOOLS, hidden: [] } }
  }
}

const row = (id: string): HTMLElement => screen.getAllByTestId('integration-row').find((each) => each.dataset.id === id)!
const asked = (channel: string): unknown[] => main.calls.filter((call) => call.channel === channel).map((call) => call.input)

async function open(props: { machine?: string | null; path?: boolean } = {}): Promise<void> {
  const { path = false, ...rest } = props
  render(<IntegrationsSection project={path ? PROJECT : { id: PROJECT.id, name: PROJECT.name }} readOnly={main.readOnly[props.machine ?? ''] ?? null} {...rest} />)
  await flush()
}

beforeEach(() => {
  main.calls.length = 0
  main.answers = {}
  main.windowMachine = null
  main.readOnly = {}
  main.rows = null
})
afterEach(cleanup)

describe('the Jira site of the Project (worfy-polish ticket 564)', () => {
  const JIRA = integration('eeee0005', 'Acme', { service: 'atlassian' })
  const OTHER = integration('ffff0006', 'Birch', { service: 'atlassian' })
  const site = { integrationId: JIRA.id, id: 'c-acme', name: 'acme.atlassian.net' }
  const place = (of: Integration, id: string, name: string): object => ({ integrationId: of.id, label: of.label, sites: [{ id, name }], reason: null })
  const jira = (over: object = {}): Answer => ({ ok: true, value: { state: { kind: 'ready' }, inWork: [], newer: 0, epic: null, ...over } })
  const both = (): void => project([JIRA, OTHER].map((each) => ({ integration: each, project: entry(each.id), status: { state: 'signed-in' } })))

  it('shows the site, and changes it from here', async () => {
    both()
    main.answers['jira.list'] = jira({ site })
    main.answers['jira.sites'] = { ok: true, value: { places: [place(JIRA, 'c-acme', 'acme.atlassian.net'), place(OTHER, 'c-birch', 'birch.atlassian.net')] } }
    main.answers['jira.chooseSite'] = jira({ site: { integrationId: OTHER.id, id: 'c-birch', name: 'birch.atlassian.net' } })
    await open()
    expect(screen.getByTestId('project-jira-site').textContent).toContain('Jira site: acme.atlassian.net')
    expect(asked('jira.sites')).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Change the site' }))
    await flush()
    expect(screen.getAllByRole('radio').map((each) => each.getAttribute('aria-checked'))).toEqual(['true', 'false'])
    fireEvent.click(screen.getByRole('radio', { name: /birch/u }))
    fireEvent.click(screen.getByRole('button', { name: 'Use this site' }))
    await flush()
    expect(asked('jira.chooseSite')).toEqual([{ projectId: PROJECT.id, integrationId: OTHER.id, siteId: 'c-birch' }])
    expect(screen.getByTestId('project-jira-site').textContent).toContain('birch.atlassian.net')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Change the site' }))
  })

  it('while an epic is In work another site is refused with the reason, and Cancel leaves the one of now', async () => {
    both()
    main.answers['jira.list'] = jira({ site })
    main.answers['jira.sites'] = { ok: true, value: { places: [place(OTHER, 'c-birch', 'birch.atlassian.net')] } }
    main.answers['jira.chooseSite'] = { ok: false, error: 'Unlink them before you work with another site.' }
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Change the site' }))
    await flush()
    fireEvent.click(screen.getByRole('radio'))
    fireEvent.click(screen.getByRole('button', { name: 'Use this site' }))
    await flush()
    expect(screen.getByRole('alert').textContent).toContain('Unlink them')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByTestId('project-jira-site').textContent).toContain('acme.atlassian.net')
  })

  it('asks for a choice that is still to make; says nothing with one site, without Jira, and on a Linked machine', async () => {
    both()
    main.answers['jira.list'] = jira({ state: { kind: 'choose-site' } })
    await open()
    expect(screen.getByTestId('project-jira-site').textContent).toContain('not chosen yet')
    cleanup()
    main.answers['jira.list'] = jira()
    await open()
    expect(screen.queryByTestId('project-jira-site')).toBeNull()
    cleanup()
    main.calls.length = 0
    project([{ integration: JIRA, project: entry(JIRA.id, { enabled: false }), status: { state: 'signed-in' } }])
    await open()
    both()
    await open({ machine: 'mac-b' })
    expect(asked('jira.list')).toEqual([])
  })
})

describe('the rows of «worfy integrations»', () => {
  it('shows each status: signed in with the price, sign-in needed with Sign in and no call to the service, the service’s error, checking', async () => {
    project([
      { integration: A, project: entry(A.id), status: { state: 'signed-in' } },
      { integration: B, project: entry(B.id), status: { state: 'needs-sign-in' } },
      { integration: C, project: entry(C.id), status: { state: 'signed-in' }, tools: { ok: true, value: { status: { state: 'error', message: 'Bad credentials (401)' }, tools: null, hidden: [] } } },
      { integration: D, project: entry(D.id), status: { state: 'signed-in' }, tools: 'pending' },
    ])
    await open()
    expect(row(A.id).dataset.status).toBe('signed-in')
    expect(within(row(A.id)).getByTestId('integration-cost').textContent).toBe('3 tools · ~106 tokens')
    expect(row(B.id).dataset.status).toBe('needs-sign-in')
    expect(within(row(B.id)).getByTestId('integration-sub').textContent).toContain('Sign-in needed')
    expect(within(row(B.id)).getByTestId('integration-sign-in')).toBeTruthy()
    expect(row(C.id).dataset.status).toBe('error')
    expect(within(row(C.id)).getByTestId('integration-sub').textContent).toContain('127.0.0.1:4100 answered: Bad credentials (401)')
    expect(row(D.id).dataset.status).toBe('checking')
    expect(within(row(D.id)).getByTestId('integration-cost').textContent).toBe('counting…')
    // The service of an Integration without its secret is never asked.
    expect(asked('integrations.tools')).toEqual([
      { projectId: PROJECT.id, id: A.id },
      { projectId: PROJECT.id, id: C.id },
      { projectId: PROJECT.id, id: D.id },
    ])
  })

  it('asks no service after the list failed to read', async () => {
    main.answers['integrations.list'] = { ok: false, error: 'settings.json unreadable' }
    main.answers['integrations.status'] = { ok: true, value: { statuses: [] } }
    await open()
    expect(screen.getByTestId('integrations-failure').textContent).toContain('settings.json unreadable')
    expect(asked('integrations.tools')).toEqual([])
    expect(asked('integrations.machine')).toEqual([])
  })

  it('asks no service after the statuses failed to read, though the list did', async () => {
    project([{ integration: A, project: entry(A.id), status: { state: 'signed-in' } }])
    main.answers['integrations.status'] = { ok: false, error: 'secrets.json unreadable' }
    await open()
    expect(screen.getByTestId('integrations-failure').textContent).toContain('secrets.json unreadable')
    expect(asked('integrations.tools')).toEqual([])
  })

  it('shows an Integration turned off in the Project, and only those the Project has an entry for', async () => {
    project([
      { integration: A, project: entry(A.id, { enabled: false }), status: { state: 'signed-in' } },
      { integration: B, project: null, status: { state: 'signed-in' } },
    ])
    await open()
    expect(screen.getAllByTestId('integration-row').map((each) => each.dataset.id)).toEqual([A.id])
    expect(within(row(A.id)).getByText('Off in this Project')).toBeTruthy()
    // A row off in the Project starts nothing.
    expect(asked('integrations.tools')).toEqual([])
  })

  it('an Integration added from a row of Claude plugins shows the server`s name, not its key (worfy-connector-catalogue ticket 03)', async () => {
    const listed = CLAUDE_PLUGINS_CATALOGUE.find((each) => each.key.split(':').length === 3)
    if (listed?.server.kind !== 'http') throw new Error('the catalogue has no row of a plugin with several servers')
    const plugin = integration('eeee0006', 'Assets — client A', { service: listed.key, transport: { kind: 'http', url: listed.server.url } })
    project([{ integration: plugin, project: entry(plugin.id), status: { state: 'needs-sign-in' } }])
    await open()
    const sub = within(row(plugin.id)).getByTestId('integration-sub').textContent ?? ''
    expect(sub).toContain(`${listed.name} · `)
    expect(sub).not.toContain(listed.key)
  })
})

describe('the Tools filter and the price', () => {
  it('counts the price after the filter: Read only shows «2 of 3 tools» and sends the filter to main', async () => {
    project([{ integration: A, project: entry(A.id), status: { state: 'signed-in' } }])
    main.answers['integrations.setTools'] = { ok: true, value: { project: entry(A.id, { tools: 'read-only' }) } }
    await open()
    fireEvent.click(within(row(A.id)).getByTestId('integration-filter'))
    const readOnly = await screen.findByRole('menuitemradio', { name: /Read only/u })
    expect(readOnly.getAttribute('aria-disabled')).not.toBe('true')
    fireEvent.click(readOnly)
    await flush()
    expect(asked('integrations.setTools')).toEqual([{ projectId: PROJECT.id, id: A.id, tools: 'read-only' }])
    expect(within(row(A.id)).getByTestId('integration-cost').textContent).toBe('2 of 3 tools · ~56 tokens')
    expect(within(row(A.id)).getByTestId('integration-filter').textContent).toContain('Read only')
  })

  it('offers no Read only for a service that marks no tool read-only, and says why', async () => {
    project([{ integration: A, project: entry(A.id), status: { state: 'signed-in' }, tools: { ok: true, value: { status: { state: 'signed-in' }, tools: NO_HINTS, hidden: [] } } }])
    await open()
    fireEvent.click(within(row(A.id)).getByTestId('integration-filter'))
    const readOnly = await screen.findByRole('menuitemradio', { name: /Read only/u })
    expect(readOnly.getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByTestId('integration-read-only-why').textContent).toContain('marks no tool read-only (no readOnlyHint)')
  })

  it('Choose… keeps the tools picked and the price of them', async () => {
    project([{ integration: A, project: entry(A.id), status: { state: 'signed-in' } }])
    main.answers['integrations.setTools'] = { ok: true, value: { project: entry(A.id, { tools: ['whoami'] }) } }
    await open()
    fireEvent.click(within(row(A.id)).getByTestId('integration-filter'))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Choose/u }))
    const dialog = await screen.findByTestId('integration-choose-dialog')
    for (const name of ['list_items', 'create_item']) fireEvent.click(within(dialog).getByText(name))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use these tools' }))
    await flush()
    expect(asked('integrations.setTools')).toEqual([{ projectId: PROJECT.id, id: A.id, tools: ['whoami'] }])
    expect(within(row(A.id)).getByTestId('integration-cost').textContent).toBe('1 of 3 tools · ~26 tokens')
  })
})

describe('the ticks and the menu «…»', () => {
  beforeEach(() => {
    project([{ integration: A, project: entry(A.id), status: { state: 'signed-in' } }])
  })

  it('Enabled in this Project and Available to Autopilot go to main at once', async () => {
    main.answers['integrations.setAutopilot'] = { ok: true, value: { project: entry(A.id, { autopilot: true }) } }
    main.answers['integrations.setEnabled'] = { ok: true, value: { project: entry(A.id, { enabled: false, autopilot: true }) } }
    await open()
    fireEvent.click(screen.getByLabelText(`Available to Autopilot: ${A.label}`))
    await flush()
    expect(asked('integrations.setAutopilot')).toEqual([{ projectId: PROJECT.id, id: A.id, autopilot: true }])
    expect(screen.getByLabelText(`Available to Autopilot: ${A.label}`).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByLabelText(`Enabled in this Project: ${A.label}`))
    await flush()
    expect(asked('integrations.setEnabled')).toEqual([{ projectId: PROJECT.id, id: A.id, enabled: false }])
    expect(within(row(A.id)).getByText('Off in this Project')).toBeTruthy()
  })

  // worfy-polish ticket 525: Health check sends here for a new token, and the button Sign in stands at «Sign-in needed» only.
  it('«New token…» of the menu takes another token at Error; the row shows what the service answered to it', async () => {
    project([{ integration: A, project: entry(A.id), status: { state: 'error', message: 'The token has no access (403)' } }])
    main.answers['integrations.setSecret'] = { ok: true, value: { status: { state: 'needs-sign-in' } } }
    await open()
    fireEvent.click(within(row(A.id)).getByTestId('integration-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'New token…' }))
    const dialog = await screen.findByTestId('integration-token-dialog')
    fireEvent.change(within(dialog).getByLabelText('API token'), { target: { value: ' typed-value ' } })
    fireEvent.click(within(dialog).getByTestId('integration-token-save'))
    await flush()
    expect(asked('integrations.setSecret')).toEqual([{ id: A.id, part: 'access', value: 'typed-value' }])
    expect(row(A.id).dataset.status).toBe('needs-sign-in')
  })

  it('«New token…» is only for an Integration that signs in with one', async () => {
    const O = integration('oooo0005', 'Notion — client A', { auth: 'oauth' })
    const N = integration('nnnn0006', 'Local', { auth: 'none', transport: { kind: 'stdio', command: 'npx', args: [], env: {}, secretEnv: [] } })
    project([O, N].map((each) => ({ integration: each, project: entry(each.id), status: { state: 'error', message: 'x' } })))
    await open()
    for (const each of [O, N]) {
      fireEvent.click(within(row(each.id)).getByTestId('integration-more'))
      await screen.findByRole('menuitem', { name: 'Test' })
      expect(screen.queryByRole('menuitem', { name: 'New token…' })).toBeNull()
      fireEvent.click(within(row(each.id)).getByTestId('integration-more'))
      await flush()
    }
  })

  it('Test asks the service again; Rename sends the new label; Sign out signs out', async () => {
    main.answers['integrations.rename'] = { ok: true, value: { integration: { ...A, label: 'Tracker — client B' } } }
    main.answers['integrations.signOut'] = { ok: true, value: { status: { state: 'needs-sign-in' } } }
    await open()
    fireEvent.click(within(row(A.id)).getByTestId('integration-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Test' }))
    await flush()
    expect(asked('integrations.tools')).toHaveLength(2)

    fireEvent.click(within(row(A.id)).getByTestId('integration-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    const dialog = await screen.findByTestId('integration-rename-dialog')
    fireEvent.change(within(dialog).getByLabelText('Label'), { target: { value: 'Tracker — client B' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename' }))
    await flush()
    expect(asked('integrations.rename')).toEqual([{ projectId: PROJECT.id, id: A.id, label: 'Tracker — client B' }])
    expect(within(row(A.id)).getByText('Tracker — client B')).toBeTruthy()

    fireEvent.click(within(row(A.id)).getByTestId('integration-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }))
    await flush()
    expect(asked('integrations.signOut')).toEqual([{ id: A.id }])
    expect(row(A.id).dataset.status).toBe('needs-sign-in')
  })

  it('Disable in this Project turns the tick off', async () => {
    main.answers['integrations.setEnabled'] = { ok: true, value: { project: entry(A.id, { enabled: false }) } }
    await open()
    fireEvent.click(within(row(A.id)).getByTestId('integration-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Disable in this Project' }))
    await flush()
    expect(asked('integrations.setEnabled')).toEqual([{ projectId: PROJECT.id, id: A.id, enabled: false }])
  })

  it('Remove from Machine asks first when other Projects use it, and removes once confirmed', async () => {
    main.answers['integrations.remove'] = (input) =>
      (input as { confirmed?: boolean }).confirmed === true ? { ok: true, value: { status: 'removed' } } : { ok: true, value: { status: 'confirm', projects: ['other-app'] } }
    await open()
    fireEvent.click(within(row(A.id)).getByTestId('integration-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove from Machine…' }))
    await flush()
    const dialog = await screen.findByTestId('integration-remove-dialog')
    expect(within(dialog).getByTestId('integration-remove-projects').textContent).toContain('other-app')
    // Nothing is removed before the confirmation.
    expect(asked('integrations.remove')).toEqual([{ projectId: PROJECT.id, id: A.id, confirmed: false }])
    main.answers['integrations.list'] = { ok: true, value: { items: [] } }
    fireEvent.click(within(dialog).getByTestId('integration-remove-confirm'))
    await flush()
    expect(asked('integrations.remove')).toEqual([
      { projectId: PROJECT.id, id: A.id, confirmed: false },
      { projectId: PROJECT.id, id: A.id, confirmed: true },
    ])
    expect(screen.queryAllByTestId('integration-row')).toEqual([])
  })

  it('Sign in of an Integration that needs it takes the token and shows what main answered', async () => {
    // main asks the service once the token is in: the answer is signed in.
    project([{ integration: A, project: entry(A.id), status: { state: 'needs-sign-in' }, tools: { ok: true, value: { status: { state: 'signed-in' }, tools: TOOLS, hidden: [] } } }])
    main.answers['integrations.setSecret'] = { ok: true, value: { status: { state: 'signed-in' } } }
    await open()
    fireEvent.click(within(row(A.id)).getByTestId('integration-sign-in'))
    const dialog = await screen.findByTestId('integration-token-dialog')
    fireEvent.change(within(dialog).getByLabelText('API token'), { target: { value: 'typed-value' } })
    fireEvent.click(within(dialog).getByTestId('integration-token-save'))
    await flush()
    expect(asked('integrations.setSecret')).toEqual([{ id: A.id, part: 'access', value: 'typed-value' }])
    expect(row(A.id).dataset.status).toBe('signed-in')
    expect(asked('integrations.tools')).toEqual([{ projectId: PROJECT.id, id: A.id }])
  })
})

// worfy-polish ticket 356: a token the service never answered for (it was away) can be tested without typing it again.
describe('Test of a token at «Sign-in needed»', () => {
  const testItem = async (): Promise<HTMLElement> => {
    fireEvent.click(within(row(A.id)).getByTestId('integration-more'))
    return screen.findByTestId('integration-test')
  }
  const needsSignIn = (each: Integration, kept: boolean): void => {
    project([{ integration: each, project: entry(each.id), status: { state: 'needs-sign-in' }, tools: { ok: true, value: { status: { state: 'signed-in' }, tools: TOOLS, hidden: [] } } }])
    main.answers['integrations.status'] = { ok: true, value: { statuses: [{ id: each.id, status: { state: 'needs-sign-in' }, ...(kept ? { kept } : {}) }] } }
  }
  const untried: Integration = { ...A, signIn: null }

  it('is offered while the token is kept, asks nothing by itself, and its success gives «Signed in»', async () => {
    needsSignIn(untried, true)
    await open()
    expect(asked('integrations.tools')).toEqual([])
    const item = await testItem()
    expect(item.getAttribute('aria-disabled')).not.toBe('true')
    fireEvent.click(item)
    await flush()
    expect(asked('integrations.tools')).toEqual([{ projectId: PROJECT.id, id: A.id }])
    expect(within(row(A.id)).getByTestId('integration-status').textContent).toBe('Signed in')
  })

  it.each<[string, Integration, boolean]>([
    ['no token is kept', untried, false],
    ['only a client of OAuth is kept', { ...untried, auth: 'oauth' }, true],
    ['a variable of a stdio server is missing', { ...untried, transport: { kind: 'stdio', command: 'server', args: [], env: {}, secretEnv: ['ONE', 'TWO'] } }, true],
  ])('is off when %s', async (_name, each, kept) => {
    needsSignIn(each, kept)
    await open()
    expect((await testItem()).getAttribute('aria-disabled')).toBe('true')
  })

  it.each([
    ['the token is still kept', true],
    ['nothing is kept any more', false],
  ])('follows a refusal met while the section is open: %s', async (_name, kept) => {
    project([{ integration: A, project: entry(A.id), status: { state: 'signed-in' }, tools: { ok: true, value: { status: { state: 'needs-sign-in' }, ...(kept ? { kept } : {}), tools: null, hidden: [] } } }])
    await open()
    expect(row(A.id).dataset.status).toBe('needs-sign-in')
    expect((await testItem()).getAttribute('aria-disabled') === 'true').toBe(!kept)
  })

  it('is offered at once after the service did not answer for the token typed on the row', async () => {
    needsSignIn(untried, false)
    main.answers['integrations.setSecret'] = { ok: true, value: { status: { state: 'error', message: 'the service answered 503' } } }
    await open()
    fireEvent.click(within(row(A.id)).getByTestId('integration-sign-in'))
    const dialog = await screen.findByTestId('integration-token-dialog')
    fireEvent.change(within(dialog).getByLabelText('API token'), { target: { value: 'typed-value' } })
    fireEvent.click(within(dialog).getByTestId('integration-token-save'))
    await flush()
    expect(dialog.textContent).toContain('the service answered 503')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await flush()
    expect((await testItem()).getAttribute('aria-disabled')).not.toBe('true')
  })
})

describe('«From Claude Code»', () => {
  const jira = integration('eeee0005', 'Jira — client A', { service: 'atlassian', transport: { kind: 'http', url: 'https://mcp.atlassian.com/v2/mcp' }, auth: 'basic' })
  const server = (name: string, source: McpServerRow['source']): McpServerRow => ({ name, status: 'connected', tools: 3, error: null, source, sourceWord: null, actions: [] })
  const profile = (allowed: string[]): Answer => ({
    ok: true,
    value: { available: true, name: 'demo', values: { 'mcp.allowed': allowed }, fixed: {}, fixedFingerprint: 'f1', interrupted: false, severalRepos: false, fingerprint: 'f2' },
  })

  it('warns of two Jira tool sets while the connector and the Integration are both on, and turns the connector off on request', async () => {
    project([{ integration: jira, project: entry(jira.id), status: { state: 'signed-in' } }])
    main.rows = [server('claude.ai Atlassian', 'claudeai'), server('qmd', 'user')]
    main.answers['profileEdit.read'] = profile(['claude.ai Atlassian', 'qmd'])
    main.answers['profileEdit.write'] = { ok: true, value: { status: 'saved', fingerprint: 'f3', warning: null } }
    await open({ path: true })
    const rows = screen.getAllByTestId('claude-server')
    expect(rows.map((each) => [each.dataset.name, each.dataset.allowed])).toEqual([
      ['claude.ai Atlassian', 'true'],
      ['qmd', 'true'],
    ])
    const twin = screen.getByTestId('claude-server-twin')
    expect(twin.textContent).toContain('Two Jira tool sets in this Project.')
    expect(twin.textContent).toContain('Jira — client A')
    // A server of no catalogue service gets no warning.
    expect(screen.getAllByTestId('claude-server-twin')).toHaveLength(1)
    fireEvent.click(within(twin).getByRole('button', { name: 'Turn off claude.ai Atlassian in this Project' }))
    await flush()
    expect(asked('profileEdit.write')).toEqual([{ root: PROJECT.path, values: { 'mcp.allowed': ['qmd'] }, expected: 'f2' }])
  })

  it('gives no warning while the Integration of that service is off in the Project', async () => {
    project([{ integration: jira, project: entry(jira.id, { enabled: false }), status: { state: 'signed-in' } }])
    main.rows = [server('claude.ai Atlassian', 'claudeai')]
    main.answers['profileEdit.read'] = profile(['claude.ai Atlassian'])
    await open({ path: true })
    expect(screen.queryByTestId('claude-server-twin')).toBeNull()
  })

  it('«Add as integration» opens Add integration on that service; the list does not change by itself', async () => {
    project([])
    main.rows = [server('linear', 'user')]
    main.answers['profileEdit.read'] = profile([])
    await open({ path: true })
    const linear = screen.getAllByTestId('claude-server').find((each) => each.dataset.name === 'linear')!
    expect(linear.dataset.allowed).toBe('false')
    fireEvent.click(within(linear).getByRole('button', { name: 'Add as integration' }))
    await flush()
    expect(screen.getByTestId('add-integration-form').dataset.key).toBe('linear')
    expect(asked('profileEdit.write')).toEqual([])
  })

  it('a server of a Claude Code plugin the catalogue has a row for: «Add as integration» opens that row (worfy-connector-catalogue ticket 03)', async () => {
    const several = CLAUDE_PLUGINS_CATALOGUE.find((each) => each.key.split(':').length === 3)
    if (several === undefined) throw new Error('the catalogue has no row of a plugin with several servers')
    const [, plugin, name] = several.key.split(':')
    project([])
    // Claude Code names a plugin's server plugin:<plugin>:<server>; worfy's own registration writes _ for :. A plugin's
    // server shows here as a name of the Profile's list.
    main.rows = []
    main.answers['profileEdit.read'] = profile(['plugin:context7:context7', `plugin_${plugin}_${name}`, 'plugin:no-such-plugin:any'])
    main.answers['integrations.signInWay'] = { ok: true, value: { auth: 'bearer', note: null } }
    await open({ path: true })
    const added = (serverName: string): HTMLElement | null =>
      within(screen.getAllByTestId('claude-server').find((each) => each.dataset.name === serverName)!).queryByRole('button', { name: 'Add as integration' })
    expect(added('plugin:no-such-plugin:any')).toBeNull()
    fireEvent.click(added('plugin:context7:context7')!)
    await flush()
    expect(screen.getByTestId('add-integration-form').dataset.key).toBe('claude-plugins:context7')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await flush()
    fireEvent.click(added(`plugin_${plugin}_${name}`)!)
    await flush()
    expect(screen.getByTestId('add-integration-form').dataset.key).toBe(several.key)
  })

  it('a Profile with no list shows the default one as allowed, as the Sessions get it, and Allow adds to it', async () => {
    project([])
    main.rows = [server('plugin_worfy_qmd', 'user'), server('linear', 'user')]
    main.answers['profileEdit.read'] = { ok: true, value: { available: true, name: 'demo', values: { 'mcp.allowed': null }, fixed: {}, fixedFingerprint: 'f1', interrupted: false, severalRepos: false, fingerprint: 'f2' } }
    main.answers['profileEdit.write'] = { ok: true, value: { status: 'saved', fingerprint: 'f3', warning: null } }
    await open({ path: true })
    const rows = screen.getAllByTestId('claude-server')
    expect(rows.map((each) => [each.dataset.name, each.dataset.allowed])).toEqual([
      ['plugin_worfy_qmd', 'true'],
      ['linear', 'false'],
    ])
    expect(screen.getByTestId('integrations-claude').textContent).not.toContain('no MCP servers list')
    fireEvent.click(within(rows[1]!).getByRole('button', { name: 'Allow' }))
    await flush()
    expect(asked('profileEdit.write')).toEqual([{ root: PROJECT.path, values: { 'mcp.allowed': ['plugin_worfy_qmd', 'worfy-canvas', 'linear'] }, expected: 'f2' }])
  })
})

describe('a window of a Linked machine with a Project of this Machine', () => {
  const profile: Answer = { ok: true, value: { available: true, name: 'demo', values: { 'mcp.allowed': [] }, fixed: {}, fixedFingerprint: 'f1', interrupted: false, severalRepos: false, fingerprint: 'f2' } }

  it('sends the Project’s channels of Add integration and «From Claude Code» to this Machine, not to the window’s', async () => {
    main.windowMachine = 'mac-l'
    const other = integration('ffff0006', 'Tracker — client B')
    project([{ integration: other, project: null, status: { state: 'signed-in' } }])
    main.answers['profileEdit.read'] = profile
    main.answers['integrations.setEnabled'] = { ok: true, value: { project: entry(other.id) } }
    main.answers['integrations.add'] = (input) => ({ ok: true, value: { integration: integration('ffff0007', (input as { label: string }).label), project: entry('ffff0007') } })
    main.answers['integrations.setSecret'] = { ok: true, value: { status: { state: 'signed-in' } } }
    main.answers['profileEdit.write'] = { ok: true, value: { status: 'saved', fingerprint: 'f3', warning: null } }
    main.rows = [{ name: 'linear', status: 'connected', tools: 3, error: null, source: 'user', sourceWord: null, actions: [] }]
    await open({ machine: null, path: true })
    const through = (channel: string): (string | null | undefined)[] => main.calls.filter((call) => call.channel === channel).map((call) => call.machine)
    expect(through('profileEdit.read').length).toBeGreaterThan(0)
    expect(new Set(through('profileEdit.read'))).toEqual(new Set([null]))
    // Allow reads the list again and writes it, both on this Machine.
    const reads = through('profileEdit.read').length
    fireEvent.click(within(screen.getAllByTestId('claude-server').find((each) => each.dataset.name === 'linear')!).getByRole('button', { name: 'Allow' }))
    await flush()
    expect(through('profileEdit.read').slice(reads)).toEqual([null, null])
    expect(through('profileEdit.write')).toEqual([null])

    fireEvent.click(screen.getByTestId('integrations-add'))
    fireEvent.click(within(screen.getByTestId('add-integration-reuse')).getByRole('button', { name: 'Use in this Project' }))
    await flush()
    expect(through('integrations.setEnabled')).toEqual([null])

    fireEvent.click(screen.getByTestId('integrations-add'))
    fireEvent.click(within(screen.getByTestId('add-integration-catalogue')).getByText('Linear'))
    fireEvent.change(within(screen.getByTestId('add-integration-form')).getByLabelText('API token', { exact: true }), { target: { value: 'typed-value' } })
    fireEvent.click(screen.getByTestId('add-integration-save'))
    await flush()
    expect(through('integrations.add')).toEqual([null])
    expect(through('integrations.tools').filter((machine) => machine !== null)).toEqual([])
    expect(asked('integrations.tools')).toContainEqual({ projectId: PROJECT.id, id: 'ffff0007' })
  })
})

describe('a Linked machine', () => {
  beforeEach(() => {
    project([{ integration: A, project: entry(A.id), status: { state: 'signed-in' } }])
  })

  it.each([
    ['this Machine', { machine: null }, 'mac-b'],
    ['Beta', { machine: 'mac-b' }, null],
    ['Beta', {}, 'mac-b'],
    ["the Project's Machine", { machine: 'mac-c' }, null],
  ] as const)('the hints say the Integrations are kept on %s (%o, a window on %s) (worfy-polish ticket 491)', async (name, props, shown) => {
    main.windowMachine = shown
    project([{ integration: integration('eeee0005', 'Mail', { onIn: 'all' }), project: entry('eeee0005'), status: { state: 'signed-in' } }])
    await open(props)
    expect(screen.getByTestId('integrations-section').textContent).toContain(`one per service and account, kept on ${name}. Sessions of`)
    expect(screen.getByLabelText('Off here: Mail').title).toBe(`On in every Project of ${name}: tick to turn it off in this one.`)
    cleanup()
    project([])
    await open(props)
    expect(screen.getByTestId('integrations-empty').textContent).toContain(`An account already on ${name} turns on here`)
  })

  it('with read-only access shows the list and the status, and every change is off', async () => {
    main.readOnly['mac-b'] = 'Shared read-only by mac-b.'
    await open({ machine: 'mac-b' })
    expect(row(A.id).dataset.status).toBe('signed-in')
    expect((screen.getByTestId('integrations-add') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByLabelText(`Enabled in this Project: ${A.label}`) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByLabelText(`Available to Autopilot: ${A.label}`) as HTMLButtonElement).disabled).toBe(true)
    expect((within(row(A.id)).getByTestId('integration-filter') as HTMLButtonElement).disabled).toBe(true)
    // The calls go to the Project's Machine, and the Machine-wide view (local) is not asked over the link.
    expect(main.calls.filter((call) => call.channel === 'integrations.list').map((call) => call.machine)).toEqual(['mac-b'])
    expect(asked('integrations.machine')).toEqual([])
  })

  it('with full access lets the ticks and the filter change, while Add integration and Sign out stay on the Project’s machine', async () => {
    await open({ machine: 'mac-b' })
    const add = screen.getByTestId('integrations-add') as HTMLButtonElement
    expect(add.disabled).toBe(true)
    expect(add.title).toContain("On the Project's machine only")
    expect((screen.getByLabelText(`Enabled in this Project: ${A.label}`) as HTMLButtonElement).disabled).toBe(false)
    expect((within(row(A.id)).getByTestId('integration-filter') as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(within(row(A.id)).getByTestId('integration-more'))
    expect((await screen.findByRole('menuitem', { name: 'Sign out' })).getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByRole('menuitem', { name: 'Remove from Machine…' }).getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByRole('menuitem', { name: 'New token…' }).getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByRole('menuitem', { name: 'Rename' }).getAttribute('aria-disabled')).not.toBe('true')
  })
})


// worfy-integrations ticket 09: an Integration that signs in with OAuth signs in from its row — Sign in, and Re-sign in
// in «…» — through integrations.signIn, whose window opens on the Project's Machine; the row reads checking, then the
// service's answer. A Linked machine with full access may sign in there too; read-only access may not.
describe('Sign in with OAuth', () => {
  const O = integration('oooo0005', 'Jira — client A', { service: 'atlassian', auth: 'oauth', transport: { kind: 'http', url: 'https://mcp.atlassian.com/v1/mcp' }, signIn: null })
  const signedIn = { ok: true as const, value: { signIn: { account: null, site: 'client-a.atlassian.net', at: '2026-11-22T10:00:00.000Z' } } }

  it('Sign in of a row that needs it asks integrations.signIn, shows checking, then the status and the site', async () => {
    project([{ integration: O, project: entry(O.id), status: { state: 'needs-sign-in' } }])
    let release: (answer: Answer) => void = () => undefined
    main.answers['integrations.signIn'] = () => new Promise<Answer>((resolve) => (release = resolve))
    await open()
    const button = within(row(O.id)).getByTestId('integration-sign-in') as HTMLButtonElement
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    await flush()
    expect(asked('integrations.signIn')).toEqual([{ projectId: PROJECT.id, id: O.id, via: 'browser' }])
    expect(row(O.id).dataset.status).toBe('checking')
    // main after the sign-in: the service answers its tools.
    main.answers['integrations.tools'] = { ok: true, value: { status: { state: 'signed-in' }, tools: TOOLS, hidden: [] } }
    release(signedIn)
    await flush()
    await flush()
    expect(row(O.id).dataset.status).toBe('signed-in')
    expect(within(row(O.id)).getByTestId('integration-sub').textContent).toContain('client-a.atlassian.net')
    expect(asked('integrations.tools')).toContainEqual({ projectId: PROJECT.id, id: O.id })
  })

  it.each([
    ['something of the sign-in is still kept: Sign out is active and erases it', true],
    ['nothing is kept: Sign out has nothing to do', undefined],
  ])('«Sign-in needed», %s (worfy-polish ticket 330)', async (_name, kept) => {
    project([{ integration: O, project: entry(O.id), status: { state: 'needs-sign-in' } }])
    main.answers['integrations.status'] = { ok: true, value: { statuses: [{ id: O.id, status: { state: 'needs-sign-in' }, kept }] } }
    main.answers['integrations.signOut'] = { ok: true, value: { status: { state: 'needs-sign-in' } } }
    await open()
    fireEvent.click(within(row(O.id)).getByTestId('integration-more'))
    const signOut = await screen.findByTestId('integration-sign-out')
    expect(signOut.getAttribute('aria-disabled') === 'true').toBe(kept !== true)
    if (kept !== true) return
    fireEvent.click(signOut)
    await flush()
    expect(asked('integrations.signOut')).toEqual([{ id: O.id }])
    // Erased: Sign out has nothing left to do.
    fireEvent.click(within(row(O.id)).getByTestId('integration-more'))
    expect((await screen.findByTestId('integration-sign-out')).getAttribute('aria-disabled')).toBe('true')
  })

  it('a sign-in that fails shows why, and the row still offers Sign in', async () => {
    project([{ integration: O, project: entry(O.id), status: { state: 'needs-sign-in' } }])
    main.answers['integrations.signIn'] = { ok: false, error: 'Jira — client A: the service did not sign you in: access_denied' }
    await open()
    fireEvent.click(within(row(O.id)).getByTestId('integration-sign-in'))
    await flush()
    expect(within(row(O.id)).getByTestId('integration-sign-in-problem').textContent).toContain('access_denied')
    expect(row(O.id).dataset.status).toBe('needs-sign-in')
  })

  // worfy-polish ticket 356: main knows only that tokens are kept (integrations.status); the service said more (integrations.tools).
  it.each([
    ['a sign-in window closed', 'Jira — client A: The sign-in window was closed before the sign-in finished.'],
    ['a sign-in the service refused', 'Jira — client A: the service did not sign you in: access_denied'],
  ])('%s after the service refused the kept sign-in leaves «Sign-in needed» with Sign in', async (_name, error) => {
    project([{ integration: O, project: entry(O.id), status: { state: 'signed-in' }, tools: { ok: true, value: { status: { state: 'needs-sign-in' }, tools: null, hidden: [] } } }])
    main.answers['integrations.signIn'] = { ok: false, error }
    await open()
    expect(row(O.id).dataset.status).toBe('needs-sign-in')
    fireEvent.click(within(row(O.id)).getByTestId('integration-sign-in'))
    await flush()
    expect(within(row(O.id)).getByTestId('integration-sign-in-problem').textContent).toContain(error)
    expect(within(row(O.id)).getByTestId('integration-status').textContent).toBe('Sign-in needed')
    expect(within(row(O.id)).getByTestId('integration-sign-in')).toBeTruthy()
  })

  it('Re-sign in closed on a signed-in row leaves its tools and their price as they were', async () => {
    project([{ integration: O, project: entry(O.id), status: { state: 'signed-in' } }])
    main.answers['integrations.signIn'] = { ok: false, error: 'Jira — client A: The sign-in window was closed before the sign-in finished.' }
    await open()
    const cost = within(row(O.id)).getByTestId('integration-cost').textContent
    expect(cost).toContain('3 tools')
    fireEvent.click(within(row(O.id)).getByTestId('integration-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Re-sign in' }))
    await flush()
    expect(row(O.id).dataset.status).toBe('signed-in')
    expect(within(row(O.id)).getByTestId('integration-cost').textContent).toBe(cost)
  })

  it('a Re-sign in that cost the kept sign-in shows «Sign-in needed», not the row from before', async () => {
    project([{ integration: O, project: entry(O.id), status: { state: 'signed-in' } }])
    main.answers['integrations.signIn'] = () => {
      // The service refused the code: main erased the tokens and keeps the client.
      main.answers['integrations.status'] = { ok: true, value: { statuses: [{ id: O.id, status: { state: 'needs-sign-in' }, kept: true }] } }
      return { ok: false, error: 'Jira — client A: invalid_grant' }
    }
    await open()
    fireEvent.click(within(row(O.id)).getByTestId('integration-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Re-sign in' }))
    await flush()
    await flush()
    expect(within(row(O.id)).getByTestId('integration-sign-in-problem').textContent).toContain('invalid_grant')
    expect(row(O.id).dataset.status).toBe('needs-sign-in')
    fireEvent.click(within(row(O.id)).getByTestId('integration-more'))
    expect((await screen.findByTestId('integration-sign-out')).getAttribute('aria-disabled')).not.toBe('true')
  })

  it('Sign out while the sign-in window is open is not undone when the window closes', async () => {
    project([{ integration: O, project: entry(O.id), status: { state: 'signed-in' } }])
    let closeWindow: (answer: Answer) => void = () => undefined
    main.answers['integrations.signIn'] = () => new Promise<Answer>((resolve) => (closeWindow = resolve))
    main.answers['integrations.signOut'] = () => {
      main.answers['integrations.status'] = { ok: true, value: { statuses: [{ id: O.id, status: { state: 'needs-sign-in' } }] } }
      return { ok: true, value: { status: { state: 'needs-sign-in' } } }
    }
    await open()
    for (const name of ['Re-sign in', 'Sign out']) {
      fireEvent.click(within(row(O.id)).getByTestId('integration-more'))
      fireEvent.click(await screen.findByRole('menuitem', { name }))
      await flush()
    }
    closeWindow({ ok: false, error: 'The sign-in window was closed before the sign-in finished.' })
    await flush()
    expect(row(O.id).dataset.status).toBe('needs-sign-in')
    // The person asked for that end: it needs no reason.
    expect(within(row(O.id)).queryByRole('alert')).toBeNull()
  })

  // worfy-polish ticket 364, review round 2.
  it('a sign-in asked for while Sign out goes on says so with Cancel alone, on any screen; then where to finish it', async () => {
    project([{ integration: O, project: entry(O.id), status: { state: 'signed-in' } }])
    let out: (answer: Answer) => void = () => undefined
    main.answers['integrations.signOut'] = () => new Promise<Answer>((resolve) => (out = resolve))
    main.answers['integrations.signIn'] = () => new Promise<Answer>(() => undefined)
    const choose = async (name: string): Promise<void> => {
      fireEvent.click(within(row(O.id)).getByTestId('integration-more'))
      fireEvent.click(await screen.findByRole('menuitem', { name }))
      await flush()
    }
    const buttons = (): (string | null)[] => within(lines()).getAllByRole('button').map((button) => button.textContent)
    await open()
    await choose('Sign out')
    // The section opened anew is another screen: the Sign out was not asked for in it.
    cleanup()
    await open()
    await choose('Re-sign in')
    expect(within(lines()).getByRole('status').textContent).toBe('Signing out first…')
    expect(lines().textContent).not.toContain('use a worfy window')
    expect(buttons()).toEqual(['Cancel'])
    out({ ok: true, value: { status: { state: 'needs-sign-in' } } })
    await flush()
    expect(within(lines()).getByRole('status').textContent).toBe('Finish signing in in your browser')
    expect(buttons()).toEqual(['Open again', 'Use a worfy window', 'Cancel'])

    // One asked for after a Sign out waits for nothing, not even at first.
    cleanup()
    await open()
    fireEvent.click(within(row(O.id)).getByTestId('integration-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Re-sign in' }))
    expect(within(lines()).getByRole('status').textContent).toBe('Finish signing in in your browser')
  })

  it('an answer of the service that comes while the sign-in window is open stays when the window closes', async () => {
    project([{ integration: O, project: entry(O.id), status: { state: 'signed-in' } }])
    await open()
    let answerTools: (answer: Answer) => void = () => undefined
    let closeWindow: (answer: Answer) => void = () => undefined
    main.answers['integrations.tools'] = () => new Promise<Answer>((resolve) => (answerTools = resolve))
    main.answers['integrations.signIn'] = () => new Promise<Answer>((resolve) => (closeWindow = resolve))
    for (const name of ['Re-sign in', 'Test']) {
      fireEvent.click(within(row(O.id)).getByTestId('integration-more'))
      fireEvent.click(await screen.findByRole('menuitem', { name }))
      await flush()
    }
    answerTools({ ok: true, value: { status: { state: 'needs-sign-in' }, tools: null, hidden: [] } })
    await flush()
    closeWindow({ ok: false, error: 'The sign-in window was closed before the sign-in finished.' })
    await flush()
    expect(row(O.id).dataset.status).toBe('needs-sign-in')
  })

  it('Re-sign in in «…» signs a signed-in Integration in again', async () => {
    project([{ integration: { ...O, signIn: signedIn.value.signIn }, project: entry(O.id), status: { state: 'signed-in' } }])
    main.answers['integrations.signIn'] = signedIn
    await open()
    fireEvent.click(within(row(O.id)).getByTestId('integration-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Re-sign in' }))
    await flush()
    expect(asked('integrations.signIn')).toEqual([{ projectId: PROJECT.id, id: O.id, via: 'browser' }])
  })

  // worfy-polish ticket 364: the default browser, and what the row says and offers while the person is in it.
  /** What the service answers once signed in. */
  const AFTER: Answer = { ok: true, value: { status: { state: 'signed-in' }, tools: TOOLS, hidden: [] } }
  /** A row whose sign-in goes on; `end` answers its nth call. */
  async function signingIn(props: Parameters<typeof open>[0] = {}): Promise<{ end: (answer: Answer, n?: number) => Promise<void> }> {
    project([{ integration: O, project: entry(O.id), status: { state: 'needs-sign-in' }, tools: AFTER }])
    const ends: ((answer: Answer) => void)[] = []
    main.answers['integrations.signIn'] = () => new Promise<Answer>((resolve) => void ends.push(resolve))
    main.answers['integrations.signInOpenAgain'] = { ok: true, value: { opened: true } }
    main.answers['integrations.signInCancel'] = { ok: true, value: { cancelled: true } }
    await open(props)
    fireEvent.click(within(row(O.id)).getByTestId('integration-sign-in'))
    await flush()
    return {
      end: async (answer, n = ends.length) => {
        ends[n - 1]!(answer)
        await flush()
      },
    }
  }
  const lines = (): HTMLElement => within(row(O.id)).getByTestId('integration-signing-in')
  const press = async (name: string): Promise<void> => {
    fireEvent.click(within(row(O.id)).getByRole('button', { name }))
    await flush()
  }

  it('while the browser is open the row says where to finish, and Open again opens the page once more', async () => {
    const { end } = await signingIn()
    expect(within(row(O.id)).getByTestId('integration-status').textContent).toBe('Signing in')
    expect(within(lines()).getByRole('status').textContent).toBe('Finish signing in in your browser')
    expect(within(lines()).getAllByRole('button').map((button) => button.textContent)).toEqual(['Open again', 'Use a worfy window', 'Cancel'])
    await press('Open again')
    expect(asked('integrations.signInOpenAgain')).toEqual([{ projectId: PROJECT.id, id: O.id }])
    expect(asked('integrations.signIn')).toHaveLength(1)
    // A browser that did not open says so beside the buttons; the sign-in goes on.
    main.answers['integrations.signInOpenAgain'] = { ok: false, error: 'integrations.signInOpenAgain failed: Jira — client A: your browser did not open. Use a worfy window.' }
    await press('Open again')
    expect(within(lines()).getByRole('alert').textContent).toBe('Jira — client A: your browser did not open. Use a worfy window.')
    await end(signedIn)
    expect(within(row(O.id)).queryByTestId('integration-signing-in')).toBeNull()
    expect(within(row(O.id)).queryByRole('alert')).toBeNull()
    expect(row(O.id).dataset.status).toBe('signed-in')
  })

  it('«Use a worfy window» takes the place of the browser: the row waits for the window, not for the end of the browser`s', async () => {
    const { end } = await signingIn()
    await press('Use a worfy window')
    expect(asked('integrations.signIn')).toEqual([
      { projectId: PROJECT.id, id: O.id, via: 'browser' },
      { projectId: PROJECT.id, id: O.id, via: 'window' },
    ])
    // Main ends the browser's one.
    await end({ ok: false, error: 'integrations.signIn failed: Jira — client A: The sign-in was ended: another way to sign in was chosen.' }, 1)
    expect(lines().dataset.via).toBe('window')
    expect(within(lines()).getByRole('status').textContent).toBe('Finish signing in in the worfy window')
    expect(within(lines()).getAllByRole('button').map((button) => button.textContent)).toEqual(['Cancel'])
    expect(within(row(O.id)).queryByRole('alert')).toBeNull()
    main.calls.length = 0
    await end(signedIn, 2)
    expect(row(O.id).dataset.status).toBe('signed-in')
    expect(asked('integrations.tools')).toHaveLength(1)
  })

  it('Cancel ends it, and the row is as before with no reason: the person asked for that', async () => {
    const { end } = await signingIn()
    await press('Cancel')
    expect(asked('integrations.signInCancel')).toEqual([{ projectId: PROJECT.id, id: O.id }])
    await end({ ok: false, error: 'integrations.signIn failed: Jira — client A: The sign-in was cancelled.' })
    expect(row(O.id).dataset.status).toBe('needs-sign-in')
    expect(within(row(O.id)).queryByTestId('integration-signing-in')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a Cancel that main refused leaves the sign-in on, and an end of it later has its reason', async () => {
    const { end } = await signingIn()
    main.answers['integrations.signInCancel'] = { ok: false, error: 'integrations.signInCancel: Beta is unreachable' }
    await press('Cancel')
    expect(within(lines()).getByRole('alert').textContent).toBe('The connection to Beta was lost.')
    await end({ ok: false, error: 'integrations.signIn failed: Jira — client A: The sign-in did not finish in 10 minutes.' })
    expect(within(row(O.id)).getByRole('alert').textContent).toBe('Jira — client A: The sign-in did not finish in 10 minutes.')
  })

  it('one that failed in the browser has its reason in the row and «Use a worfy window»; one that failed in the window, the reason alone', async () => {
    const { end } = await signingIn()
    await end({ ok: false, error: 'integrations.signIn failed: Jira — client A: the service does not accept the address your browser would come back to on this computer. Use a worfy window.' })
    expect(row(O.id).dataset.status).toBe('needs-sign-in')
    const failed = within(row(O.id)).getByTestId('integration-sign-in-failed')
    expect(within(failed).getByRole('alert').textContent).toMatch(/^Jira — client A: the service does not accept the address/u)
    await press('Use a worfy window')
    expect(asked('integrations.signIn').at(-1)).toEqual({ projectId: PROJECT.id, id: O.id, via: 'window' })
    expect(within(row(O.id)).queryByRole('alert')).toBeNull()
    await end({ ok: false, error: 'integrations.signIn failed: Jira — client A: The sign-in window was closed before the sign-in finished.' })
    expect(within(row(O.id)).getByRole('alert').textContent).toContain('window was closed')
    expect(within(within(row(O.id)).getByTestId('integration-sign-in-failed')).queryByRole('button')).toBeNull()
  })

  it('«Sign in in a worfy window» stands in «…» too, for a second account, and waits while a sign-in goes on', async () => {
    const { end } = await signingIn()
    fireEvent.click(within(row(O.id)).getByTestId('integration-more'))
    expect((await screen.findByTestId('integration-sign-in-window')).getAttribute('aria-disabled')).toBe('true')
    await end(signedIn)
    const item = await screen.findByTestId('integration-sign-in-window')
    expect(item.textContent).toMatch(/^Sign in in a worfy window.*second account of the same service/u)
    fireEvent.click(item)
    await flush()
    expect(asked('integrations.signIn').at(-1)).toEqual({ projectId: PROJECT.id, id: O.id, via: 'window' })
  })

  it('on a Linked machine the row names it, for the browser and for the window', async () => {
    await signingIn({ machine: 'mac-b' })
    expect(within(lines()).getByRole('status').textContent).toBe('Finish signing in in your browser on Beta')
    await press('Use a worfy window')
    expect(within(lines()).getByRole('status').textContent).toBe('Finish signing in in the worfy window on Beta')
  })

  it('a sign-in that goes on when the section opens is followed, not started: its end shows here', async () => {
    project([{ integration: O, project: entry(O.id), status: { state: 'needs-sign-in' }, tools: AFTER }])
    main.answers['integrations.status'] = { ok: true, value: { statuses: [{ id: O.id, status: { state: 'needs-sign-in' }, signingIn: 'browser' }] } }
    let end: (answer: Answer) => void = () => undefined
    main.answers['integrations.signInFollow'] = () => new Promise<Answer>((resolve) => (end = resolve))
    await open()
    expect(asked('integrations.signIn')).toEqual([])
    expect(asked('integrations.signInFollow')).toEqual([{ projectId: PROJECT.id, id: O.id }])
    expect(lines().dataset.via).toBe('browser')
    end(signedIn)
    await flush()
    expect(row(O.id).dataset.status).toBe('signed-in')
  })

  it('one that another screen moved to the window is followed there', async () => {
    const { end } = await signingIn()
    main.answers['integrations.status'] = { ok: true, value: { statuses: [{ id: O.id, status: { state: 'needs-sign-in' }, signingIn: 'window' }] } }
    main.answers['integrations.signInFollow'] = () => new Promise<Answer>(() => undefined)
    await end({ ok: false, error: 'integrations.signIn failed: Jira — client A: The sign-in was ended: another way to sign in was chosen.' })
    await flush()
    expect(lines().dataset.via).toBe('window')
    expect(within(row(O.id)).queryByRole('alert')).toBeNull()
  })

  // worfy-polish ticket 376; over a real link: test/contract/integrations-over-link.test.tsx.
  it('a Linked machine whose build cannot say how the sign-in ends: the row names it and says the sign-in may go on there', async () => {
    const { end } = await signingIn({ machine: 'mac-b' })
    main.answers['integrations.signInFollow'] = { ok: false, error: 'integrations.signInFollow is not open to Linked machines' }
    await end({ ok: false, error: 'integrations.signIn: Beta did not answer in time' })
    await flush()
    expect(within(row(O.id)).getByRole('alert').textContent).toBe('Beta did not answer in time. The sign-in may still go on there.')
    expect(asked('integrations.signIn')).toHaveLength(1)
  })

  it('a list of the tools that never comes over the link is asked until the check`s own limit, and is not told as the service`s answer', async () => {
    project([{ integration: O, project: entry(O.id), status: { state: 'signed-in' } }])
    let now = 0
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    main.answers['integrations.tools'] = () => {
      now += TOOLS_CHECK_MS / 4
      return { ok: false, error: 'integrations.tools: Beta did not answer in time' }
    }
    await open({ machine: 'mac-b' })
    vi.mocked(Date.now).mockRestore()
    expect(asked('integrations.tools')).toHaveLength(4)
    expect(row(O.id).dataset.status).toBe('error')
    expect(within(row(O.id)).getByTestId('integration-sub').textContent).toBe('Jira and Confluence · Beta did not answer in time.')
  })

  // worfy-polish ticket 364, review round 1.
  it('a section gone while the link gives no answer asks neither after the sign-in nor for the tools again', async () => {
    const { end } = await signingIn({ machine: 'mac-b' })
    main.answers['integrations.signInFollow'] = { ok: false, error: 'integrations.signInFollow: Beta did not answer in time' }
    cleanup()
    await end({ ok: false, error: 'integrations.signIn: Beta did not answer in time' })
    expect(asked('integrations.signInFollow')).toEqual([])

    project([{ integration: O, project: entry(O.id), status: { state: 'signed-in' } }])
    let answerTools: (answer: Answer) => void = () => undefined
    main.answers['integrations.tools'] = () => new Promise<Answer>((resolve) => (answerTools = resolve))
    await open({ machine: 'mac-b' })
    main.calls.length = 0
    cleanup()
    answerTools({ ok: false, error: 'integrations.tools: Beta did not answer in time' })
    await flush()
    expect(asked('integrations.tools')).toEqual([])
  })

  it('one replaced more than once is followed to the last one, and a replaced one whose end was asked for here is not', async () => {
    const { end } = await signingIn()
    const follows: Answer[] = [{ ok: false, error: `integrations.signInFollow failed: Jira — client A: ${SIGN_IN_REPLACED}` }, signedIn]
    main.answers['integrations.signInFollow'] = () => follows.shift()!
    await end({ ok: false, error: `integrations.signIn failed: Jira — client A: ${SIGN_IN_REPLACED}` })
    expect(asked('integrations.signInFollow')).toHaveLength(2)
    expect(row(O.id).dataset.status).toBe('signed-in')
    expect(within(row(O.id)).queryByRole('alert')).toBeNull()

    // Cancel pressed here just as another screen chose the other way: that one is not this screen's to wait for.
    cleanup()
    const cancelled = await signingIn()
    main.calls.length = 0
    await press('Cancel')
    await cancelled.end({ ok: false, error: `integrations.signIn failed: Jira — client A: ${SIGN_IN_REPLACED}` })
    expect(asked('integrations.signInFollow')).toEqual([])
    expect(row(O.id).dataset.status).toBe('needs-sign-in')
    expect(within(row(O.id)).queryByRole('alert')).toBeNull()
  })

  // worfy-polish ticket 376, review round 2; a refusal over a real link: test/contract/integrations-over-link.test.tsx.
  describe('a sign-in whose end the link lost, once the Machine is back', () => {
    let revision = 0
    const link = async (online: boolean): Promise<void> => {
      act(() => acceptLinkedState({ revision: ++revision, machines: [{ id: 'mac-b', online, epoch: 1 }] } as unknown as LinkedState))
      await flush()
    }
    const followed = (error: string): Answer => ({ ok: false, error: `integrations.signInFollow failed: Jira — client A: ${error}` })
    const alert = (): string | null => within(row(O.id)).queryByRole('alert')?.textContent ?? null
    /** The link goes while the person is in the browser; `before` runs just before it does. */
    async function lost(before: () => Promise<void> = async () => undefined): Promise<void> {
      await link(true)
      const { end } = await signingIn({ machine: 'mac-b' })
      await before()
      await link(false)
      await end({ ok: false, error: 'integrations.signIn: Beta is unreachable' })
      expect(asked('integrations.signInFollow')).toEqual([])
    }

    it('one that failed there has its reason; of one that nothing is known of the row says nothing', async () => {
      await lost()
      expect(alert()).toBe('The connection to Beta was lost. The sign-in may still go on there.')
      main.answers['integrations.signInFollow'] = followed('the service did not sign you in: refused')
      await link(true)
      expect(asked('integrations.signInFollow')).toEqual([{ projectId: PROJECT.id, id: O.id }])
      expect(alert()).toBe('Jira — client A: the service did not sign you in: refused')
      // It is asked about once.
      await link(false)
      await link(true)
      expect(asked('integrations.signInFollow')).toHaveLength(1)

      // worfy started anew there, or it is of a build that has no such channel.
      for (const answer of [followed(NO_SIGN_IN), { ok: false as const, error: 'integrations.signInFollow is not open to Linked machines' }]) {
        cleanup()
        main.calls.length = 0
        await lost()
        main.answers['integrations.signInFollow'] = answer
        await link(true)
        expect(asked('integrations.signInFollow')).toHaveLength(1)
        expect(alert()).toBeNull()
      }
    })

    it('one cancelled here needs no reason', async () => {
      await lost(() => press('Cancel'))
      expect(alert()).toBeNull()
      main.answers['integrations.signInFollow'] = followed('The sign-in was cancelled.')
      await link(true)
      expect(alert()).toBeNull()
    })

    it('one that goes on there and is cancelled here has no reason either, though the link brings two answers', async () => {
      await lost()
      main.answers['integrations.status'] = { ok: true, value: { statuses: [{ id: O.id, status: { state: 'needs-sign-in' }, signingIn: 'browser' }] } }
      const ends: ((answer: Answer) => void)[] = []
      main.answers['integrations.signInFollow'] = () => new Promise<Answer>((resolve) => void ends.push(resolve))
      await link(true)
      expect(lines().dataset.via).toBe('browser')
      expect(ends).toHaveLength(2)
      project([{ integration: O, project: entry(O.id), status: { state: 'needs-sign-in' }, tools: AFTER }])
      await press('Cancel')
      for (const end of ends.reverse()) {
        end(followed('The sign-in was cancelled.'))
        await flush()
      }
      expect(row(O.id).dataset.status).toBe('needs-sign-in')
      expect(alert()).toBeNull()
    })
  })

  it('an earlier answer with the tools does not take the place of a later one', async () => {
    project([{ integration: O, project: entry(O.id), status: { state: 'signed-in' } }])
    const answers: ((answer: Answer) => void)[] = []
    main.answers['integrations.tools'] = () => new Promise<Answer>((resolve) => void answers.push(resolve))
    const choose = async (name: string): Promise<void> => {
      fireEvent.click(within(row(O.id)).getByTestId('integration-more'))
      fireEvent.click(await screen.findByRole('menuitem', { name }))
      await flush()
    }
    await open()
    await choose('Test')
    expect(answers).toHaveLength(2)
    answers[1]!(AFTER)
    await flush()
    answers[0]!({ ok: true, value: { status: { state: 'needs-sign-in' }, tools: null, hidden: [] } })
    await flush()
    expect(row(O.id).dataset.status).toBe('signed-in')
    expect(within(row(O.id)).getByTestId('integration-cost').textContent).toContain('3 tools')

    // Nor does one that comes after Sign out: the row needs a sign-in.
    main.answers['integrations.signOut'] = { ok: true, value: { status: { state: 'needs-sign-in' } } }
    await choose('Test')
    await choose('Sign out')
    expect(row(O.id).dataset.status).toBe('needs-sign-in')
    answers[2]!(AFTER)
    await flush()
    expect(row(O.id).dataset.status).toBe('needs-sign-in')
  })

  it('the live region stands in the row before there is anything to say, and stays the same one', async () => {
    project([{ integration: O, project: entry(O.id), status: { state: 'needs-sign-in' }, tools: AFTER }])
    await open()
    const region = within(row(O.id)).getByRole('status')
    expect(region.textContent).toBe('')
    let end: (answer: Answer) => void = () => undefined
    main.answers['integrations.signIn'] = () => new Promise<Answer>((resolve) => (end = resolve))
    await press('Sign in')
    expect(within(row(O.id)).getByRole('status')).toBe(region)
    expect(region.textContent).toBe('Finish signing in in your browser')
    end(signedIn)
    await flush()
    expect(within(row(O.id)).getByRole('status')).toBe(region)
    expect(region.textContent).toBe('')
  })

  it('the focus stays in the row when the button that had it goes away, and is not taken from a person who is elsewhere', async () => {
    project([{ integration: O, project: entry(O.id), status: { state: 'needs-sign-in' }, tools: AFTER }])
    const ends: ((answer: Answer) => void)[] = []
    main.answers['integrations.signIn'] = () => new Promise<Answer>((resolve) => void ends.push(resolve))
    await open()
    const box = within(row(O.id)).getByRole('status').parentElement!
    const pressFocused = async (name: string): Promise<void> => {
      within(row(O.id)).getByRole('button', { name }).focus()
      await press(name)
    }
    await pressFocused('Sign in')
    expect(document.activeElement).toBe(box)
    await pressFocused('Use a worfy window')
    expect(document.activeElement).toBe(box)
    ends[1]!({ ok: false, error: 'integrations.signIn failed: Jira — client A: The sign-in window was closed before the sign-in finished.' })
    await flush()
    expect(document.activeElement).toBe(box)

    await pressFocused('Sign in')
    const elsewhere = document.createElement('input')
    document.body.append(elsewhere)
    elsewhere.focus()
    ends[2]!(signedIn)
    await flush()
    expect(document.activeElement).toBe(elsewhere)
    elsewhere.remove()
  })

  it('the lines of a sign-in asked for here come and change without taking the focus from elsewhere', async () => {
    const elsewhere = document.createElement('input')
    document.body.append(elsewhere)
    try {
      elsewhere.focus()
      await signingIn()
      expect(lines().dataset.via).toBe('browser')
      expect(document.activeElement).toBe(elsewhere)
      await press('Use a worfy window')
      expect(lines().dataset.via).toBe('window')
      expect(document.activeElement).toBe(elsewhere)
    } finally {
      elsewhere.remove()
    }
  })

  it('one that goes on from elsewhere does not take the focus when it shows', async () => {
    project([{ integration: O, project: entry(O.id), status: { state: 'needs-sign-in' }, tools: AFTER }])
    main.answers['integrations.status'] = { ok: true, value: { statuses: [{ id: O.id, status: { state: 'needs-sign-in' }, signingIn: 'browser' }] } }
    main.answers['integrations.signInFollow'] = () => new Promise<Answer>(() => undefined)
    await open()
    expect(lines()).toBeTruthy()
    expect(document.activeElement).toBe(document.body)
  })

  it('with read-only access a sign-in that goes on there is shown with its buttons off', async () => {
    project([{ integration: O, project: entry(O.id), status: { state: 'needs-sign-in' }, tools: AFTER }])
    main.answers['integrations.status'] = { ok: true, value: { statuses: [{ id: O.id, status: { state: 'needs-sign-in' }, signingIn: 'browser' }] } }
    let end: (answer: Answer) => void = () => undefined
    main.answers['integrations.signInFollow'] = () => new Promise<Answer>((resolve) => (end = resolve))
    main.readOnly['mac-b'] = 'Shared read-only by mac-b.'
    await open({ machine: 'mac-b' })
    const buttons = (): { name: string | null; off: boolean }[] => [...row(O.id).querySelectorAll<HTMLButtonElement>('.w-signing button')].map((button) => ({ name: button.textContent, off: button.disabled }))
    expect(buttons()).toEqual([
      { name: 'Open again', off: true },
      { name: 'Use a worfy window', off: true },
      { name: 'Cancel', off: true },
    ])
    main.answers['integrations.status'] = { ok: true, value: { statuses: [{ id: O.id, status: { state: 'needs-sign-in' } }] } }
    end({ ok: false, error: 'integrations.signInFollow failed: Jira — client A: refused' })
    await flush()
    expect(buttons()).toEqual([{ name: 'Use a worfy window', off: true }])
  })

  it('a token Integration has no Re-sign in: its Sign in takes a token', async () => {
    project([{ integration: A, project: entry(A.id), status: { state: 'signed-in' } }])
    await open()
    fireEvent.click(within(row(A.id)).getByTestId('integration-more'))
    await screen.findByRole('menuitem', { name: 'Sign out' })
    expect(screen.queryByRole('menuitem', { name: 'Re-sign in' })).toBeNull()
  })

  it('a Linked machine with full access signs in on the Project’s machine; read-only access cannot', async () => {
    project([{ integration: O, project: entry(O.id), status: { state: 'needs-sign-in' } }])
    main.answers['integrations.signIn'] = signedIn
    await open({ machine: 'mac-b' })
    fireEvent.click(within(row(O.id)).getByTestId('integration-sign-in'))
    await flush()
    expect(main.calls.filter((call) => call.channel === 'integrations.signIn').map((call) => call.machine)).toEqual(['mac-b'])
    cleanup()
    main.calls.length = 0
    main.readOnly['mac-b'] = 'Shared read-only by mac-b.'
    await open({ machine: 'mac-b' })
    expect((within(row(O.id)).getByTestId('integration-sign-in') as HTMLButtonElement).disabled).toBe(true)
  })
})

// worfy-mcp-accounts ticket 01: «On in» and «Accounts» of an Integration. An Integration «On in: all» stands in every
// Project — main answers it with the entry of a Project that has not touched it — and its tick is «Off here»; one the
// Project's account is not allowed for says so on its row; «On in» and «Accounts» change from the row, by a Linked
// machine with full access too.
// worfy-polish ticket 331: Add integration may have added one by the time its window goes away, whatever closed it; a
// sign-in or a check it left running ends later, and the list follows then too.
describe('Add integration closed without Done', () => {
  const O = integration('oooo0005', 'Linear — client A', { service: 'linear', auth: 'oauth', signIn: null })

  /** Opens Add integration on Linear in a Project with no Integration; `added` — what main has once it is asked to add. */
  async function openForm(added: Integration, status: IntegrationStatus): Promise<HTMLElement> {
    main.answers['integrations.claudeAi'] = { ok: false, error: 'not asked' }
    project([])
    await open()
    expect(screen.getByTestId('integrations-empty')).toBeTruthy()
    fireEvent.click(screen.getByTestId('integrations-add'))
    await flush()
    fireEvent.click(within(screen.getByTestId('add-integration-catalogue')).getByText('Linear'))
    main.answers['integrations.add'] = () => {
      project([{ integration: added, project: entry(added.id), status }])
      return { ok: true, value: { integration: added, project: entry(added.id) } }
    }
    return screen.getByTestId('add-integration-form')
  }

  /** Adds one with a token, up to the window's result. */
  async function addWithToken(): Promise<void> {
    const form = await openForm(A, { state: 'signed-in' })
    fireEvent.change(within(form).getByLabelText('API token'), { target: { value: 'tok-fake' } })
    main.answers['integrations.setSecret'] = { ok: true, value: { status: { state: 'signed-in' } } }
    fireEvent.click(screen.getByTestId('add-integration-save'))
    await flush()
    expect(screen.getByTestId('add-integration-result').textContent).toContain('is on this Machine and enabled in demo')
  }

  it.each([
    ['Esc', (window: HTMLElement) => fireEvent.keyDown(window, { key: 'Escape' })],
    ['a press outside the window', (window: HTMLElement) => fireEvent.mouseDown(window.parentElement!)],
    ['Done', () => fireEvent.click(screen.getByTestId('add-integration-done'))],
  ])('%s shows the Integration it added', async (_name, close) => {
    await addWithToken()
    close(screen.getByTestId('add-integration'))
    await flush()
    expect(screen.queryByTestId('add-integration')).toBeNull()
    expect(screen.queryByTestId('integrations-empty')).toBeNull()
    expect(row(A.id).dataset.status).toBe('signed-in')
  })

  it('Close while the sign-in goes on shows the Integration at once, and its status once the sign-in has ended', async () => {
    const form = await openForm(O, { state: 'needs-sign-in' })
    fireEvent.click(within(form).getByRole('radio', { name: /sign in/iu }))
    let end: (answer: Answer) => void = () => undefined
    main.answers['integrations.signIn'] = () => new Promise<Answer>((resolve) => (end = resolve))
    fireEvent.click(screen.getByTestId('add-integration-save'))
    await flush()
    fireEvent.click(within(form).getByRole('button', { name: 'Close' }))
    await flush()
    expect(asked('integrations.signInCancel')).toEqual([])
    expect(row(O.id).dataset.status).toBe('needs-sign-in')
    // The person finishes in the browser.
    project([{ integration: O, project: entry(O.id), status: { state: 'signed-in' } }])
    main.calls.length = 0
    end({ ok: true, value: { signIn: { account: null, site: null, at: '2026-12-23T00:00:00.000Z' } } })
    await flush()
    expect(row(O.id).dataset.status).toBe('signed-in')
    // Its tools are asked by the row, once: the window that is gone asks for none.
    expect(asked('integrations.tools')).toEqual([{ projectId: PROJECT.id, id: O.id }])
  })

  /** Adds one and closes the window while `channel` has not answered; what it returns answers it. */
  async function cancelDuring(channel: 'integrations.add' | 'integrations.signIn' | 'integrations.setSecret', added: Integration): Promise<(answer: Answer) => Promise<void>> {
    const form = await openForm(added, { state: 'needs-sign-in' })
    if (added.auth === 'oauth') fireEvent.click(within(form).getByRole('radio', { name: /sign in/iu }))
    else fireEvent.change(within(form).getByLabelText('API token'), { target: { value: 'tok-fake' } })
    fireEvent.change(within(form).getByLabelText('Label'), { target: { value: added.label } })
    let end: (answer: Answer) => void = () => undefined
    main.answers[channel] = () => new Promise<Answer>((resolve) => (end = resolve))
    fireEvent.click(screen.getByTestId('add-integration-save'))
    await flush()
    // A sign-in that goes on has a Cancel of its own; the window's button leaves it alone.
    fireEvent.click(within(form).getByRole('button', { name: channel === 'integrations.signIn' ? 'Close' : 'Cancel' }))
    await flush()
    return async (answer) => {
      end(answer)
      await flush()
    }
  }

  it.each<[string, Parameters<typeof cancelDuring>[0], Integration, Answer, string]>([
    // main names the Integration itself in a failed sign-in (IntegrationOAuth.signIn).
    ['a sign-in that failed', 'integrations.signIn', O, { ok: false, error: 'Linear — client A: The sign-in window was closed before the sign-in finished.' }, 'Linear — client A: The sign-in window was closed before the sign-in finished.'],
    ['a token that could not be kept', 'integrations.setSecret', A, { ok: false, error: 'The disk is full.' }, `${A.label}: The disk is full.`],
    ['a token the service refused', 'integrations.setSecret', A, { ok: true, value: { status: { state: 'needs-sign-in' } } }, `${A.label}: Sign-in needed: the service did not take the sign-in.`],
    ['a check that failed', 'integrations.setSecret', A, { ok: true, value: { status: { state: 'error', message: 'HTTP 503' } } }, `${A.label}: The service answered: HTTP 503`],
    ['an add that main refused', 'integrations.add', A, { ok: false, error: 'The list cannot be written.' }, `${A.label}: The list cannot be written.`],
  ])('%s after the window was closed says why in the section', async (_name, channel, added, answer, says) => {
    const end = await cancelDuring(channel, added)
    expect(screen.queryByTestId('integrations-problem')).toBeNull()
    await end(answer)
    expect(screen.getByTestId('integrations-problem').textContent).toBe(says)
  })

  it('a late failure with the section gone too says nothing and asks nothing', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const end = await cancelDuring('integrations.signIn', O)
    cleanup()
    main.calls.length = 0
    await end({ ok: false, error: 'The sign-in window was closed before the sign-in finished.' })
    expect(document.body.textContent).toBe('')
    expect(main.calls).toEqual([])
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('Cancel while the token is checked: the row follows the check', async () => {
    const end = await cancelDuring('integrations.setSecret', A)
    expect(row(A.id).dataset.status).toBe('needs-sign-in')
    project([{ integration: A, project: entry(A.id), status: { state: 'signed-in' } }])
    await end({ ok: true, value: { status: { state: 'signed-in' } } })
    expect(row(A.id).dataset.status).toBe('signed-in')
    expect(screen.queryByTestId('integrations-problem')).toBeNull()
  })
})

describe('«On in» and «Accounts»', () => {
  const ACCOUNTS = [
    { id: 'claude-first', vendor: 'claude', label: 'Personal' },
    { id: 'work-0000a1b2', vendor: 'claude', label: 'Work' },
    { id: 'codex-first', vendor: 'codex', label: 'Default' },
  ]
  const G = integration('gggg0007', 'Tracker — all', { onIn: 'all' })
  const W = integration('wwww0008', 'Tracker — work', { accounts: { claude: ['work-0000a1b2'] } })

  /** Chooses in «On in» of the row, the shared Select. */
  const chooseOnIn = (of: Integration, option: string): void => {
    fireEvent.click(within(row(of.id)).getByLabelText(`On in: ${of.label}`))
    fireEvent.click(screen.getByRole('option', { name: option }))
  }

  /** The list with the Machine's Vendor accounts and, for each Integration, the Project's accounts it is not allowed for. */
  function listed(items: { integration: Integration; project: ProjectIntegration; blocked?: { vendor: string; account: string }[] }[], accounts = ACCOUNTS): void {
    project(items.map((item) => ({ integration: item.integration, project: item.project, status: { state: 'signed-in' } })))
    main.answers['integrations.list'] = { ok: true, value: { items: items.map((item) => ({ integration: item.integration, project: item.project, blocked: item.blocked ?? [] })), accounts } }
  }

  it('an Integration «On in: all» has «Off here» in place of Enabled; ticking it turns it off in this Project only', async () => {
    listed([{ integration: G, project: entry(G.id) }])
    main.answers['integrations.setEnabled'] = { ok: true, value: { project: entry(G.id, { enabled: false }) } }
    await open()
    expect(within(row(G.id)).getByTestId('integration-on-in-all').textContent).toBe('On in all Projects')
    expect(screen.queryByLabelText(`Enabled in this Project: ${G.label}`)).toBeNull()
    const offHere = screen.getByLabelText(`Off here: ${G.label}`)
    expect(offHere.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(offHere)
    await flush()
    expect(asked('integrations.setEnabled')).toEqual([{ projectId: PROJECT.id, id: G.id, enabled: false }])
    expect(screen.getByLabelText(`Off here: ${G.label}`).getAttribute('aria-checked')).toBe('true')
    // «On in: all» leaves Autopilot off.
    expect(screen.getByLabelText(`Available to Autopilot: ${G.label}`).getAttribute('aria-checked')).toBe('false')
  })

  it('an Integration the Project`s account is not allowed for says why it is off', async () => {
    listed([
      { integration: W, project: entry(W.id), blocked: [{ vendor: 'claude', account: 'Personal' }, { vendor: 'codex', account: 'Personal' }] },
      { integration: A, project: entry(A.id), blocked: [{ vendor: 'claude', account: 'Personal' }] },
    ])
    await open()
    expect(within(row(W.id)).getByTestId('integration-not-allowed').textContent).toBe('Off: not allowed for "Personal"')
    expect(row(W.id).className).toContain('w-int__row--off')
    expect(within(row(A.id)).getByTestId('integration-not-allowed').textContent).toBe('Off in Claude Code: not allowed for "Personal"')
    expect(within(row(A.id)).queryByTestId('integration-not-allowed')).not.toBeNull()
  })

  it('a row allowed for the Project`s accounts has no such line', async () => {
    listed([{ integration: A, project: entry(A.id) }])
    await open()
    expect(within(row(A.id)).queryByTestId('integration-not-allowed')).toBeNull()
  })

  it('«On in» changes from the row', async () => {
    listed([{ integration: A, project: entry(A.id) }])
    main.answers['integrations.setOnIn'] = () => {
      // main's list, read again after the change, has it too.
      listed([{ integration: { ...A, onIn: 'all' }, project: entry(A.id) }])
      return { ok: true, value: { integration: { ...A, onIn: 'all' } } }
    }
    await open()
    const onIn = within(row(A.id)).getByLabelText(`On in: ${A.label}`)
    expect(onIn.dataset.value).toBe('projects')
    chooseOnIn(A, 'All Projects')
    await flush()
    expect(asked('integrations.setOnIn')).toEqual([{ projectId: PROJECT.id, id: A.id, onIn: 'all' }])
    expect(within(row(A.id)).getByLabelText(`On in: ${A.label}`).dataset.value).toBe('all')
  })

  it('after «On in» and «Accounts» change, the rows follow main`s list read again: a row on only by «On in: all» leaves, a reason appears', async () => {
    listed([
      { integration: G, project: entry(G.id) },
      { integration: A, project: entry(A.id) },
    ])
    main.answers['integrations.setOnIn'] = () => {
      // Back to «Projects that turn it on»: this Project never did, so main lists no entry of it.
      main.answers['integrations.list'] = {
        ok: true,
        value: {
          items: [
            { integration: { ...G, onIn: 'projects' }, project: null, blocked: [] },
            { integration: A, project: entry(A.id), blocked: [] },
          ],
          accounts: ACCOUNTS,
        },
      }
      return { ok: true, value: { integration: { ...G, onIn: 'projects' } } }
    }
    main.answers['integrations.setAccounts'] = () => {
      main.answers['integrations.list'] = {
        ok: true,
        value: { items: [{ integration: { ...A, accounts: { claude: ['work-0000a1b2'] } }, project: entry(A.id), blocked: [{ vendor: 'claude', account: 'Personal' }] }], accounts: ACCOUNTS },
      }
      return { ok: true, value: { integration: { ...A, accounts: { claude: ['work-0000a1b2'] } } } }
    }
    await open()
    chooseOnIn(G, 'Projects that turn it on')
    await flush()
    expect(screen.getAllByTestId('integration-row').map((each) => each.dataset.id)).toEqual([A.id])
    fireEvent.click(within(row(A.id)).getByLabelText(`Claude Code, all accounts: ${A.label}`))
    await flush()
    expect(within(row(A.id)).getByTestId('integration-not-allowed').textContent).toBe('Off in Claude Code: not allowed for "Personal"')
  })

  it('two changes in a row: the list read after the first, answering last, does not replace the one read after the second', async () => {
    listed([{ integration: A, project: entry(A.id) }])
    const answerOf = (onIn: 'all' | 'projects'): Answer => ({ ok: true, value: { items: [{ integration: { ...A, onIn }, project: entry(A.id), blocked: [] }], accounts: ACCOUNTS } })
    let release: (answer: Answer) => void = () => undefined
    let reads = 0
    main.answers['integrations.list'] = () => {
      reads += 1
      if (reads === 1) return answerOf('projects')
      // The read after the first change answers late, with what was true then.
      if (reads === 2) return new Promise<Answer>((resolve) => (release = resolve))
      return answerOf('projects')
    }
    main.answers['integrations.setOnIn'] = (input) => ({ ok: true, value: { integration: { ...A, onIn: (input as { onIn: 'all' | 'projects' }).onIn } } })
    await open()
    chooseOnIn(A, 'All Projects')
    await flush()
    chooseOnIn(A, 'Projects that turn it on')
    await flush()
    release(answerOf('all'))
    await flush()
    expect(reads).toBe(3)
    expect(within(row(A.id)).getByLabelText(`On in: ${A.label}`).dataset.value).toBe('projects')
  })

  it('«Accounts» has a line per Vendor: All, or the accounts ticked', async () => {
    listed([{ integration: A, project: entry(A.id) }])
    main.answers['integrations.setAccounts'] = (input) => {
      const { vendor, accounts } = input as { vendor: 'claude' | 'codex'; accounts: 'all' | string[] }
      const changed: Integration = { ...A, accounts: { [vendor]: accounts } }
      // main's list, read again after the change, has it too.
      listed([{ integration: changed, project: entry(A.id) }])
      return { ok: true, value: { integration: changed } }
    }
    await open()
    const all = within(row(A.id)).getByLabelText(`Claude Code, all accounts: ${A.label}`)
    expect(all.getAttribute('aria-checked')).toBe('true')
    expect((within(row(A.id)).getByLabelText(`Claude Code, Work: ${A.label}`) as HTMLButtonElement).disabled).toBe(true)
    // All off keeps every account ticked; then one is unticked.
    fireEvent.click(all)
    await flush()
    fireEvent.click(within(row(A.id)).getByLabelText(`Claude Code, Personal: ${A.label}`))
    await flush()
    expect(asked('integrations.setAccounts')).toEqual([
      { projectId: PROJECT.id, id: A.id, vendor: 'claude', accounts: ['claude-first', 'work-0000a1b2'] },
      { projectId: PROJECT.id, id: A.id, vendor: 'claude', accounts: ['work-0000a1b2'] },
    ])
    expect(within(row(A.id)).getByLabelText(`Claude Code, Personal: ${A.label}`).getAttribute('aria-checked')).toBe('false')
    expect(within(row(A.id)).getByLabelText(`Claude Code, Work: ${A.label}`).getAttribute('aria-checked')).toBe('true')
  })

  // worfy-polish ticket 363: with one account and All there is nothing to choose, and «All Default» says nothing.
  it('«Accounts» of a Vendor is hidden with a single account and All, shown with two accounts, and shown once limited', async () => {
    const vendors = (id: string): string[] => ['claude', 'codex'].filter((vendor) => within(row(id)).queryByTestId(`integration-accounts-${vendor}`) !== null)
    const single = [ACCOUNTS[0]!, ACCOUNTS[2]!]
    const limited = integration('llll0009', 'Tracker — limited', { accounts: { codex: ['codex-first'] } })
    const gone = integration('nnnn0010', 'Tracker — of an account that left', { accounts: { claude: ['work-0000a1b2'] } })
    const rows = [A, limited, gone].map((each) => ({ integration: each, project: entry(each.id) }))
    listed(rows, single)
    await open()
    expect([vendors(A.id), vendors(limited.id), vendors(gone.id)]).toEqual([[], ['codex'], ['claude']])
    expect(within(row(A.id)).queryByText('Accounts')).toBeNull()
    expect(within(row(limited.id)).getByText('Accounts')).toBeTruthy()
    cleanup()
    listed(rows)
    await open()
    expect([vendors(A.id), vendors(limited.id), vendors(gone.id)]).toEqual([['claude'], ['claude', 'codex'], ['claude']])
  })

  it('the hint at «Accounts» stands once, above the rows, when a Vendor has two accounts or more on the Machine', async () => {
    const rows = [A, B, C].map((each) => ({ integration: each, project: entry(each.id) }))
    listed(rows)
    await open()
    const hint = screen.getByTestId('integration-accounts-hint')
    expect(hint.textContent).toBe('Under Accounts, All lets every account of the Vendor use an Integration: a work one reaches a personal account too. Tick the accounts it is for.')
    expect(screen.getAllByTestId('integration-row')).toHaveLength(3)
    expect(hint.nextElementSibling?.contains(row(A.id))).toBe(true)
    cleanup()
    listed(rows, [ACCOUNTS[0]!, ACCOUNTS[2]!])
    await open()
    expect(screen.queryByTestId('integration-accounts-hint')).toBeNull()
  })

  // worfy-polish ticket 365: with one account and All there is nothing to choose, so ticking All takes the line away.
  it('All that takes the line of its Vendor away hands the focus to «On in» of the same row', async () => {
    const single = [ACCOUNTS[0]!, ACCOUNTS[2]!]
    const limited = integration('llll0009', 'Tracker — limited', { accounts: { claude: ['claude-first'] } })
    const rows = (own: Integration) => [B, own].map((each) => ({ integration: each, project: entry(each.id) }))
    listed(rows(limited), single)
    main.answers['integrations.setAccounts'] = () => {
      listed(rows({ ...limited, accounts: {} }), single)
      return { ok: true, value: { integration: { ...limited, accounts: {} } } }
    }
    await open()
    const all = within(row(limited.id)).getByLabelText(`Claude Code, all accounts: ${limited.label}`)
    act(() => all.focus())
    fireEvent.click(all)
    await flush()
    expect(within(row(limited.id)).queryByTestId('integration-accounts-claude')).toBeNull()
    expect(document.activeElement).toBe(within(row(limited.id)).getByLabelText(`On in: ${limited.label}`))
  })

  it('a line that goes without the focus in it leaves the focus where it is', async () => {
    const single = [ACCOUNTS[0]!, ACCOUNTS[2]!]
    const limited = integration('llll0009', 'Tracker — limited', { accounts: { claude: ['claude-first'] } })
    listed([{ integration: limited, project: entry(limited.id) }], single)
    main.answers['integrations.setAccounts'] = () => {
      listed([{ integration: { ...limited, accounts: {} }, project: entry(limited.id) }], single)
      return { ok: true, value: { integration: { ...limited, accounts: {} } } }
    }
    await open()
    const all = within(row(limited.id)).getByLabelText(`Claude Code, all accounts: ${limited.label}`)
    act(() => all.focus())
    fireEvent.click(all)
    // The person moves on before main answers.
    const autopilot = screen.getByLabelText(`Available to Autopilot: ${limited.label}`)
    act(() => autopilot.focus())
    await flush()
    expect(within(row(limited.id)).queryByTestId('integration-accounts-claude')).toBeNull()
    expect(document.activeElement).toBe(autopilot)
  })

  it('the tooltips of «Off here» and Autopilot say what the tick does', async () => {
    listed([{ integration: G, project: entry(G.id) }])
    await open()
    expect(screen.getByLabelText(`Off here: ${G.label}`).getAttribute('title')).toBe('On in every Project of this Machine: tick to turn it off in this one.')
    expect(screen.getByLabelText(`Available to Autopilot: ${G.label}`).getAttribute('title')).toBe('Autopilot Sessions get this Integration only with this on. Autopilot never opens a sign-in window.')
  })

  it('a Linked machine with full access changes «On in» and «Accounts» on the Project`s Machine; read-only cannot', async () => {
    listed([{ integration: A, project: entry(A.id) }])
    main.answers['integrations.setOnIn'] = { ok: true, value: { integration: { ...A, onIn: 'all' } } }
    await open({ machine: 'mac-b' })
    chooseOnIn(A, 'All Projects')
    await flush()
    expect(main.calls.filter((call) => call.channel === 'integrations.setOnIn').map((call) => call.machine)).toEqual(['mac-b'])
    cleanup()
    main.readOnly['mac-b'] = 'Shared read-only by mac-b.'
    await open({ machine: 'mac-b' })
    expect((within(row(A.id)).getByLabelText(`On in: ${A.label}`) as HTMLButtonElement).disabled).toBe(true)
    expect((within(row(A.id)).getByLabelText(`Claude Code, all accounts: ${A.label}`) as HTMLButtonElement).disabled).toBe(true)
  })
})

// A person never reads the name of a channel of worfy (worfy-polish ticket 477): every refusal here is main's own words, as
// invoke() gives it ("<channel> failed: <reason>"), and a Machine out of reach is named.
describe('what main refused', () => {
  const REASON = 'the settings cannot be written'
  const refuse = (channel: string): void => void (main.answers[channel] = { ok: false, error: `${channel} failed: ${REASON}` })
  const values = (allowed: string[]): Answer => ({
    ok: true,
    value: { available: true, name: 'demo', values: { 'mcp.allowed': allowed }, fixed: {}, fixedFingerprint: 'f1', interrupted: false, severalRepos: false, fingerprint: 'f2' },
  })
  const menu = async (item: string): Promise<void> => {
    fireEvent.click(within(row(A.id)).getByTestId('integration-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: item }))
    await flush()
  }
  const alerts = (): (string | null)[] => screen.queryAllByRole('alert').map((each) => each.textContent)

  beforeEach(() => {
    project([{ integration: A, project: entry(A.id), status: { state: 'signed-in' } }])
    main.rows = [{ name: 'linear', status: 'connected', tools: 3, error: null, source: 'user', sourceWord: null, actions: [] }]
    main.answers['profileEdit.read'] = values([])
  })

  it.each(['integrations.list', 'integrations.status'])('%s: the list says why it could not be read', async (channel) => {
    refuse(channel)
    await open()
    expect(screen.getByTestId('integrations-failure').textContent).toBe(`Integrations could not be read: ${REASON}`)
  })

  const ACTIONS: [string, () => Promise<void> | void][] = [
    ['integrations.setEnabled', () => void fireEvent.click(screen.getByLabelText(`Enabled in this Project: ${A.label}`))],
    ['integrations.setAutopilot', () => void fireEvent.click(screen.getByLabelText(`Available to Autopilot: ${A.label}`))],
    [
      'integrations.setTools',
      async () => {
        fireEvent.click(within(row(A.id)).getByTestId('integration-filter'))
        fireEvent.click(await screen.findByRole('menuitemradio', { name: /Read only/u }))
      },
    ],
    [
      'integrations.setOnIn',
      () => {
        fireEvent.click(within(row(A.id)).getByLabelText(`On in: ${A.label}`))
        fireEvent.click(screen.getByRole('option', { name: 'All Projects' }))
      },
    ],
    ['integrations.setAccounts', () => void fireEvent.click(within(row(A.id)).getByLabelText(`Claude Code, all accounts: ${A.label}`))],
    ['integrations.signOut', () => menu('Sign out')],
    ['integrations.remove', () => menu('Remove from Machine…')],
    [
      'integrations.rename',
      async () => {
        await menu('Rename')
        const dialog = screen.getByTestId('integration-rename-dialog')
        fireEvent.change(within(dialog).getByLabelText('Label'), { target: { value: 'Tracker — client B' } })
        fireEvent.click(within(dialog).getByRole('button', { name: 'Rename' }))
      },
    ],
    ['profileEdit.write', () => void fireEvent.click(within(screen.getByTestId('claude-server')).getByRole('button', { name: 'Allow' }))],
  ]
  it.each(ACTIONS)('%s: the reason alone', async (channel, act) => {
    refuse(channel)
    // The accounts of the Machine, for the line «Accounts».
    const list = main.answers['integrations.list'] as { ok: true; value: object }
    main.answers['integrations.list'] = { ok: true, value: { ...list.value, accounts: [{ vendor: 'claude', id: 'work', label: 'Work' }, { vendor: 'claude', id: 'personal', label: 'Personal' }] } }
    await open({ path: true })
    expect(alerts()).toEqual([])
    await act()
    await flush()
    expect(asked(channel)).toHaveLength(1)
    expect(alerts()).toEqual([REASON])
  })

  it('profileEdit.read: the reason alone, at the first read and before a change', async () => {
    refuse('profileEdit.read')
    await open({ path: true })
    expect(alerts()).toEqual([REASON])
    cleanup()
    main.answers['profileEdit.read'] = values([])
    await open({ path: true })
    refuse('profileEdit.read')
    fireEvent.click(within(screen.getByTestId('claude-server')).getByRole('button', { name: 'Allow' }))
    await flush()
    expect(alerts()).toEqual([REASON])
  })

  it('a Machine out of reach is named, as the sign-in names it', async () => {
    main.answers['integrations.setEnabled'] = { ok: false, error: 'integrations.setEnabled: Beta is unreachable' }
    await open({ machine: 'mac-b' })
    fireEvent.click(screen.getByLabelText(`Enabled in this Project: ${A.label}`))
    await flush()
    expect(alerts()).toEqual(['The connection to Beta was lost.'])
  })
})
