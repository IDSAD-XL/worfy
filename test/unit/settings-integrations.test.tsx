// Settings → Integrations (src/renderer/settings/IntegrationsSection.tsx; worfy-integrations ticket 08, the review's
// debts in ticket 09): while the Machine's list of Integrations is set aside as unreadable, the line of orphans and
// Clean up wait, and a line says why, naming the file; an OAuth Integration that needs a sign-in has Sign in here too,
// through a Project that uses it. The renderer's IPC client is the real one, over a fake preload: what main answers is
// set by each test, and what it was asked recorded.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CLAUDE_PLUGINS_CATALOGUE } from '../../src/shared/integrations/plugin-catalogue'
import type { Integration } from '../../src/shared/integrations/types'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import IntegrationsSection from '../../src/renderer/settings/IntegrationsSection'
import { flush } from './kit-window'

type Answer = { ok: true; value: unknown } | { ok: false; error: string }
const main = { answers: {} as Record<string, Answer | (() => Promise<Answer>)>, calls: [] as { channel: string; input: unknown }[] }
const bridge = {
  invoke: (channel: string, input?: unknown) => {
    main.calls.push({ channel, input })
    const set = main.answers[channel]
    if (typeof set === 'function') return set()
    return Promise.resolve(set ?? { ok: false, error: `no answer for ${channel}` })
  },
  on: () => 1,
  off: () => undefined,
} as unknown as WorfyBridge

const oauth: Integration = {
  id: 'oooo0005',
  service: 'atlassian',
  label: 'Jira — client A',
  transport: { kind: 'http', url: 'https://mcp.atlassian.com/v1/mcp' },
  auth: 'oauth',
  headerName: null,
  signIn: null,
}

beforeEach(() => {
  main.calls.length = 0
  main.answers = {}
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})
afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  window.history.replaceState(null, '', '/')
})

describe('Settings → Integrations', () => {
  it('says why Clean up waits while the Machine`s list is set aside, naming the file', async () => {
    main.answers['integrations.machine'] = { ok: true, value: { items: [], dangling: [], setAside: 'integrations.json.unreadable-2026-11-22T10-00-00' } }
    render(<IntegrationsSection />)
    await flush()
    const line = screen.getByTestId('settings-integrations-set-aside')
    expect(line.textContent).toContain('integrations.json.unreadable-2026-11-22T10-00-00')
    expect(line.textContent).toContain('Clean up')
    expect(screen.queryByRole('button', { name: 'Clean up' })).toBeNull()
  })

  it('has no such line while the list reads whole', async () => {
    main.answers['integrations.machine'] = { ok: true, value: { items: [], dangling: [], setAside: null } }
    render(<IntegrationsSection />)
    await flush()
    expect(screen.queryByTestId('settings-integrations-set-aside')).toBeNull()
  })

  // worfy-polish ticket 525
  it.each(['error', 'needs-sign-in'] as const)('a token Integration at %s has «New token…»; signed in with it, the list is read again', async (state) => {
    const token: Integration = { ...oauth, id: 'tttt0006', label: 'Tracker', auth: 'bearer' }
    const listed = (status: object) => ({ ok: true as const, value: { items: [{ integration: token, status, projects: [] }], dangling: [], setAside: null } })
    main.answers['integrations.machine'] = listed(state === 'error' ? { state, message: 'refused (403)' } : { state })
    main.answers['integrations.setSecret'] = { ok: true, value: { status: { state: 'signed-in' } } }
    render(<IntegrationsSection />)
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'New token…' }))
    fireEvent.change(await screen.findByLabelText('API token'), { target: { value: 'typed-value' } })
    main.answers['integrations.machine'] = listed({ state: 'signed-in' })
    fireEvent.click(screen.getByTestId('integration-token-save'))
    await flush()
    expect(main.calls).toContainEqual({ channel: 'integrations.setSecret', input: { id: token.id, part: 'access', value: 'typed-value' } })
    expect(screen.queryByTestId('integration-token-dialog')).toBeNull()
    expect(screen.getByTestId('settings-integration-status').textContent).toBe('Signed in')
    expect(screen.queryByRole('button', { name: 'New token…' })).toBeNull()
  })

  it('Sign in of an OAuth Integration that needs it goes through a Project that uses it', async () => {
    main.answers['integrations.machine'] = {
      ok: true,
      value: { items: [{ integration: oauth, status: { state: 'needs-sign-in' }, projects: [{ id: 'alpha-0000000a', name: 'alpha', enabled: true }] }], dangling: [], setAside: null },
    }
    main.answers['integrations.signIn'] = { ok: true, value: { signIn: { account: null, site: null, at: '2026-11-22T10:00:00.000Z' } } }
    render(<IntegrationsSection />)
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await flush()
    expect(main.calls.find((call) => call.channel === 'integrations.signIn')?.input).toEqual({ projectId: 'alpha-0000000a', id: oauth.id, via: 'browser' })
  })

  // worfy-polish ticket 364: the same lines as in a Project's Integrations, and why a sign-in failed in its own row.
  it('while the browser is open the row says where to finish it, with the worfy window as the other way', async () => {
    const projects = [{ id: 'alpha-0000000a', name: 'alpha', enabled: true }]
    main.answers['integrations.machine'] = { ok: true, value: { items: [{ integration: oauth, status: { state: 'needs-sign-in' }, projects }], dangling: [], setAside: null } }
    const ends: ((answer: Answer) => void)[] = []
    main.answers['integrations.signIn'] = () => new Promise<Answer>((resolve) => void ends.push(resolve))
    render(<IntegrationsSection />)
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await flush()
    expect(screen.getByTestId('settings-integration-status').textContent).toBe('Signing in')
    expect(screen.getByRole('status').textContent).toBe('Finish signing in in your browser')
    ends[0]!({ ok: false, error: 'integrations.signIn failed: Jira — client A: the service did not sign you in: access_denied' })
    await flush()
    expect(screen.getByRole('alert').textContent).toBe('Jira — client A: the service did not sign you in: access_denied')
    fireEvent.click(screen.getByRole('button', { name: 'Use a worfy window' }))
    await flush()
    expect(main.calls.filter((call) => call.channel === 'integrations.signIn').at(-1)?.input).toEqual({ projectId: 'alpha-0000000a', id: oauth.id, via: 'window' })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('follows a sign-in started elsewhere and reads the list again at its end', async () => {
    const projects = [{ id: 'alpha-0000000a', name: 'alpha', enabled: true }]
    const list = (more: object): Answer => ({ ok: true, value: { items: [{ integration: oauth, status: { state: 'needs-sign-in' }, projects, ...more }], dangling: [], setAside: null } })
    main.answers['integrations.machine'] = list({ signingIn: 'window' })
    let end: (answer: Answer) => void = () => undefined
    main.answers['integrations.signInFollow'] = () => new Promise<Answer>((resolve) => (end = resolve))
    render(<IntegrationsSection />)
    await flush()
    expect(screen.getByRole('status').textContent).toBe('Finish signing in in the worfy window')
    main.answers['integrations.machine'] = list({ status: { state: 'signed-in' } })
    end({ ok: true, value: { signIn: { account: null, site: null, at: '2026-11-22T10:00:00.000Z' } } })
    await flush()
    expect(screen.getByTestId('settings-integration-status').textContent).toBe('Signed in')
    expect(main.calls.filter((call) => call.channel === 'integrations.signIn')).toEqual([])
  })

  it('an OAuth Integration at an error has Sign in too, one on a token has none (worfy-polish ticket 330)', async () => {
    const error = { state: 'error', message: 'the sign-in could not be refreshed' }
    const projects = [{ id: 'alpha-0000000a', name: 'alpha', enabled: true }]
    main.answers['integrations.machine'] = {
      ok: true,
      value: {
        items: [
          { integration: { ...oauth, id: 'tttt0008', label: 'Jira — token', auth: 'bearer' }, status: error, projects },
          { integration: oauth, status: error, projects },
          { integration: { ...oauth, id: 'ssss0006', label: 'Jira — client B' }, status: { state: 'signed-in' }, projects },
        ],
        dangling: [],
        setAside: null,
      },
    }
    main.answers['integrations.signIn'] = { ok: true, value: { signIn: { account: null, site: null, at: '2026-11-22T10:00:00.000Z' } } }
    render(<IntegrationsSection />)
    await flush()
    // What the service answered stands on a line of its own; the status says Error alone (worfy-polish ticket 363).
    expect(screen.getAllByTestId('settings-integration-error').map((line) => line.textContent)).toEqual([error.message, error.message])
    expect(screen.getAllByTestId('settings-integration-status').map((flag) => flag.textContent)).toEqual(['Error', 'Error', 'Signed in'])
    // The only one: neither the token's row nor the signed-in one has it.
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await flush()
    expect(main.calls.filter((call) => call.channel === 'integrations.signIn').map((call) => call.input)).toEqual([{ projectId: 'alpha-0000000a', id: oauth.id, via: 'browser' }])
  })

  it.each([true, undefined])('Sign out at «Sign-in needed» is active only while something of the sign-in is kept: %s (worfy-polish ticket 330)', async (kept) => {
    main.answers['integrations.machine'] = { ok: true, value: { items: [{ integration: oauth, status: { state: 'needs-sign-in' }, projects: [], kept }], dangling: [], setAside: null } }
    main.answers['integrations.signOut'] = { ok: true, value: { status: { state: 'needs-sign-in' } } }
    render(<IntegrationsSection />)
    await flush()
    const signOut = screen.getByRole<HTMLButtonElement>('button', { name: 'Sign out' })
    expect(signOut.disabled).toBe(kept !== true)
    fireEvent.click(signOut)
    await flush()
    expect(main.calls.filter((call) => call.channel === 'integrations.signOut').map((call) => call.input)).toEqual(kept === true ? [{ id: oauth.id }] : [])
  })

  // worfy-polish ticket 480: the reason in main's own words, as a Project's Integrations show it.
  it.each([
    ['integrations.machine', undefined],
    ['integrations.signOut', 'Sign out'],
    ['integrations.remove', 'Remove'],
    ['integrations.cleanUp', 'Clean up'],
    ['integrations.setOnIn', undefined],
    ['integrations.setAccounts', undefined],
  ])('a refusal of %s says why, without the name of the channel', async (channel, button) => {
    const accounts = ['claude-first', 'work-0000a1b2'].map((id) => ({ id, vendor: 'claude', label: id }))
    const machine: Answer = {
      ok: true,
      value: { items: [{ integration: oauth, status: { state: 'signed-in' }, projects: [] }], dangling: [{ projectId: 'beta-0000000b', name: 'beta', count: 1 }], setAside: null, accounts },
    }
    main.answers = { 'integrations.machine': machine, [channel]: { ok: false, error: `${channel} failed: the disk is full` } }
    render(<IntegrationsSection />)
    await flush()
    if (button !== undefined) fireEvent.click(screen.getByRole('button', { name: button }))
    else if (channel === 'integrations.setOnIn') chooseOnIn('All Projects')
    else if (channel === 'integrations.setAccounts') fireEvent.click(screen.getByLabelText(`Claude Code, all accounts: ${oauth.label}`))
    await flush()
    expect(screen.getByRole('alert').textContent).toBe('the disk is full')
  })

  it('an Integration added from a row of Claude plugins shows the server`s name, not its key (worfy-connector-catalogue ticket 03)', async () => {
    const row = CLAUDE_PLUGINS_CATALOGUE.find((each) => each.key.split(':').length === 3)
    if (row?.server.kind !== 'http') throw new Error('the catalogue has no row of a plugin with several servers')
    const plugin: Integration = { ...oauth, id: 'pppp0007', service: row.key, label: 'Assets — client A', transport: { kind: 'http', url: row.server.url } }
    main.answers['integrations.machine'] = { ok: true, value: { items: [{ integration: plugin, status: { state: 'needs-sign-in' }, projects: [] }], dangling: [], setAside: null } }
    render(<IntegrationsSection />)
    await flush()
    const cell = screen.getByTestId('settings-integration')
    expect(cell.textContent).toContain(row.name)
    expect(cell.textContent).not.toContain(row.key)
  })
})

/** Chooses in «On in» of the Integration, the shared Select. */
const chooseOnIn = (option: string): void => {
  fireEvent.click(screen.getByLabelText(`On in: ${oauth.label}`))
  fireEvent.click(screen.getByRole('option', { name: option }))
}

// worfy-mcp-accounts ticket 01: «On in» and «Accounts» of each Integration of the Machine, set here without a Project.
describe('«On in» and «Accounts» in Settings → Integrations', () => {
  const ACCOUNTS = [
    { id: 'claude-first', vendor: 'claude', label: 'Personal' },
    { id: 'work-0000a1b2', vendor: 'claude', label: 'Work' },
    { id: 'codex-first', vendor: 'codex', label: 'Default' },
  ]
  const machine = (integration: Integration, projects: { id: string; name: string; enabled: boolean }[]): Answer => ({
    ok: true,
    value: { items: [{ integration, status: { state: 'signed-in' }, projects }], dangling: [], setAside: null, accounts: ACCOUNTS },
  })

  it('an Integration «On in: all» is used in all Projects but those that turned it off', async () => {
    main.answers['integrations.machine'] = machine({ ...oauth, onIn: 'all' }, [
      { id: 'alpha-0000000a', name: 'alpha', enabled: true },
      { id: 'beta-0000000b', name: 'beta', enabled: false },
    ])
    render(<IntegrationsSection />)
    await flush()
    const used = screen.getByTestId('settings-integration-used').textContent
    expect(used).toContain('All Projects')
    expect(used).toContain('Off in beta')
  })

  it('«Used in» follows the Machine`s list read again after «On in» changes', async () => {
    main.answers['integrations.machine'] = machine({ ...oauth, onIn: 'all' }, [
      { id: 'alpha-0000000a', name: 'alpha', enabled: true },
      { id: 'beta-0000000b', name: 'beta', enabled: true },
    ])
    main.answers['integrations.setOnIn'] = { ok: true, value: { integration: oauth } }
    render(<IntegrationsSection />)
    await flush()
    // Back to «Projects that turn it on»: neither Project has an entry of it.
    main.answers['integrations.machine'] = machine(oauth, [])
    chooseOnIn('Projects that turn it on')
    await flush()
    expect(screen.getByTestId('settings-integration-used').textContent).toBe('Not used in any Project')
  })

  it('sets «On in» and «Accounts» of the Machine`s Integration, with no Project named', async () => {
    main.answers['integrations.machine'] = machine(oauth, [{ id: 'alpha-0000000a', name: 'alpha', enabled: true }])
    main.answers['integrations.setOnIn'] = { ok: true, value: { integration: { ...oauth, onIn: 'all' } } }
    main.answers['integrations.setAccounts'] = { ok: true, value: { integration: { ...oauth, accounts: { claude: ['claude-first', 'work-0000a1b2'] } } } }
    render(<IntegrationsSection />)
    await flush()
    chooseOnIn('All Projects')
    await flush()
    fireEvent.click(screen.getByLabelText(`Claude Code, all accounts: ${oauth.label}`))
    await flush()
    expect(main.calls.filter((call) => call.channel === 'integrations.setOnIn').map((call) => call.input)).toEqual([{ id: oauth.id, onIn: 'all' }])
    expect(main.calls.filter((call) => call.channel === 'integrations.setAccounts').map((call) => call.input)).toEqual([{ id: oauth.id, vendor: 'claude', accounts: ['claude-first', 'work-0000a1b2'] }])
  })

  // worfy-polish ticket 365.
  const listOf = (integrations: object[], accounts: object[]): Answer => ({
    ok: true,
    value: { items: integrations.map((integration) => ({ integration, status: { state: 'signed-in' }, projects: [] })), dangling: [], setAside: null, accounts },
  })

  it('the hint at «Accounts» stands once, above the rows; with an account a Vendor there is none', async () => {
    const two = [oauth, { ...oauth, id: 'ssss0006', label: 'Jira — client B' }]
    main.answers['integrations.machine'] = listOf(two, ACCOUNTS)
    render(<IntegrationsSection />)
    await flush()
    const rows = screen.getAllByTestId('settings-integration')
    expect(rows).toHaveLength(2)
    expect(screen.getByTestId('integration-accounts-hint').nextElementSibling?.contains(rows[0]!)).toBe(true)
    cleanup()
    main.answers['integrations.machine'] = listOf(two, [ACCOUNTS[0]!, ACCOUNTS[2]!])
    render(<IntegrationsSection />)
    await flush()
    expect(screen.queryByTestId('integration-accounts-hint')).toBeNull()
  })

  it.each([
    ['its accounts are gone and the other Vendor is limited too', { claude: ['gone-0000ffff'], codex: ['gone-0000eeee'] }, ACCOUNTS, true],
    ['one of its accounts is still here', { claude: ['gone-0000ffff', 'work-0000a1b2'], codex: ['gone-0000eeee'] }, ACCOUNTS, false],
    ['another Vendor has All', { claude: ['gone-0000ffff'] }, ACCOUNTS, false],
    ['the Machine says no accounts', { claude: ['gone-0000ffff'], codex: ['gone-0000eeee'] }, [], false],
  ])('a row no account is allowed in says so: %s', async (_name, accounts, machineAccounts, shown) => {
    main.answers['integrations.machine'] = listOf([{ ...oauth, accounts }], machineAccounts)
    render(<IntegrationsSection />)
    await flush()
    expect(screen.queryByTestId('settings-integration-no-account')?.textContent).toBe(shown ? 'Not available to any account: tick one under Accounts.' : undefined)
  })
})

// worfy-polish ticket 320: the list is this Machine's in every window. Some of its calls are `project` channels, which a
// window on a Linked machine sends there by themselves.
describe('Settings → Integrations in a window on a Linked machine', () => {
  it('every change goes to this Machine, whose Integrations the section lists; nothing reaches the Linked machine', async () => {
    window.history.replaceState(null, '', '/?machine=22222222-2222-4222-8222-222222222222&project=alpha-0000000a')
    const listed = {
      items: [
        { integration: oauth, status: { state: 'needs-sign-in' }, projects: [{ id: 'alpha-0000000a', name: 'alpha', enabled: true }] },
        { integration: { ...oauth, id: 'ssss0006', label: 'Jira — client B' }, status: { state: 'signed-in' }, projects: [] },
      ],
      dangling: [{ projectId: 'beta-0000000b', name: 'beta', count: 1 }],
      setAside: null,
      accounts: [
        { id: 'claude-first', vendor: 'claude', label: 'Personal' },
        { id: 'work-0000a1b2', vendor: 'claude', label: 'Work' },
      ],
    }
    main.answers = {
      'integrations.machine': { ok: true, value: listed },
      'integrations.signIn': { ok: true, value: { signIn: { account: null, site: null, at: '2026-11-22T10:00:00.000Z' } } },
      'integrations.setOnIn': { ok: true, value: { integration: oauth } },
      'integrations.setAccounts': { ok: true, value: { integration: oauth } },
      'integrations.signOut': { ok: true, value: { status: { state: 'needs-sign-in' } } },
      'integrations.remove': { ok: true, value: { status: 'removed' } },
      'integrations.cleanUp': { ok: true, value: { removed: 1 } },
    }
    render(<IntegrationsSection />)
    await flush()
    const press = async (name: string, at = 0): Promise<void> => {
      fireEvent.click(screen.getAllByRole('button', { name })[at]!)
      await flush()
    }
    await press('Sign in')
    chooseOnIn('All Projects')
    await flush()
    fireEvent.click(screen.getByLabelText(`Claude Code, all accounts: ${oauth.label}`))
    await flush()
    await press('Sign out', 1)
    await press('Remove', 1)
    await press('Clean up')
    expect(main.calls.filter(({ channel }) => channel === 'linked.invoke').map(({ input }) => (input as { channel: string }).channel)).toEqual([])
    expect(main.calls.filter(({ channel }) => channel !== 'integrations.machine')).toEqual([
      { channel: 'integrations.signIn', input: { projectId: 'alpha-0000000a', id: oauth.id, via: 'browser' } },
      { channel: 'integrations.setOnIn', input: { id: oauth.id, onIn: 'all' } },
      { channel: 'integrations.setAccounts', input: { id: oauth.id, vendor: 'claude', accounts: ['claude-first', 'work-0000a1b2'] } },
      { channel: 'integrations.signOut', input: { id: 'ssss0006' } },
      { channel: 'integrations.remove', input: { id: 'ssss0006', confirmed: false } },
      { channel: 'integrations.cleanUp', input: undefined },
    ])
  })
})
