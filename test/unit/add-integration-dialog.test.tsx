import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { catalogueEntry, type CatalogueEntry } from '../../src/shared/integrations/catalogue'
import { CLAUDE_PLUGINS_CATALOGUE } from '../../src/shared/integrations/plugin-catalogue'
import type { Integration } from '../../src/shared/integrations/types'
import { handlerFailure } from '../../src/shared/ipc/channels'
import type { IntegrationListItem, MachineIntegration } from '../../src/shared/ipc/integrations'
import { flush } from './kit-window'

// Add integration (worfy-integrations ticket 08): the catalogue without Slack (owner's answer Q6), «Use in this
// Project» for an Integration of the Machine the Project does not use, the Label unique on the Machine, the token
// fields of each way to sign in (Atlassian's e-mail and token with the admin's condition, GitHub's gh account), and a
// custom server over http or stdio with the Secret mark of a variable. main is replaced and records what it was asked.

type Answer = { ok: true; value: unknown } | { ok: false; error: string }
const main = vi.hoisted(() => ({
  answers: {} as Record<string, Answer | ((input: unknown) => Answer | Promise<Answer>)>,
  calls: [] as { channel: string; input: unknown }[],
}))
vi.mock('../../src/renderer/ipc', () => ({
  invoke: (channel: string, input?: unknown) => {
    main.calls.push({ channel, input })
    const set = main.answers[channel]
    return Promise.resolve(set === undefined ? { ok: false, error: `no answer for ${channel}` } : typeof set === 'function' ? set(input) : set)
  },
  invokeOn: () => Promise.resolve({ ok: false, error: 'not over the link' }),
  subscribe: () => () => undefined,
  windowMachine: () => null,
  hasPreloadBridge: () => false,
}))

const { AddIntegrationDialog } = await import('../../src/renderer/integrations/AddIntegrationDialog')
const { ChooseToolsDialog, RenameDialog, TokenDialog } = await import('../../src/renderer/integrations/dialogs')
const { catalogueView } = await import('../../src/renderer/integrations/model')

const PROJECT = { id: 'demo-00000001', name: 'demo' }
const NEW_ID = 'ffff0001'
const integration = (id: string, label: string, service = 'custom'): Integration => ({
  id,
  service,
  label,
  transport: { kind: 'http', url: 'http://127.0.0.1:4100/mcp' },
  auth: 'bearer',
  headerName: null,
  signIn: null,
})
const asked = (channel: string): unknown[] => main.calls.filter((call) => call.channel === channel).map((call) => call.input)

function open(props: { items?: IntegrationListItem[]; machineItems?: MachineIntegration[]; service?: string } = {}) {
  const onDone = vi.fn()
  render(<AddIntegrationDialog project={PROJECT} items={props.items ?? []} machineItems={props.machineItems ?? []} service={props.service} onClose={() => undefined} onDone={onDone} />)
  return { onDone }
}
const form = (): HTMLElement => screen.getByTestId('add-integration-form')
const pick = (name: string): void => {
  fireEvent.click(within(screen.getByTestId('add-integration-catalogue')).getByText(name))
}
const save = async (): Promise<void> => {
  fireEvent.click(screen.getByTestId('add-integration-save'))
  await flush()
}

beforeEach(() => {
  main.calls.length = 0
  main.answers = {
    'integrations.add': (input) => ({ ok: true, value: { integration: { ...integration(NEW_ID, (input as { label: string }).label), ...(input as object) }, project: { id: NEW_ID, enabled: true, tools: 'all', autopilot: false } } }),
    'integrations.setSecret': { ok: true, value: { status: { state: 'signed-in' } } },
    'integrations.tools': { ok: true, value: { status: { state: 'signed-in' }, tools: [{ name: 'whoami', readOnly: true, size: 100 }], hidden: [] } },
    'integrations.ghOffer': { ok: true, value: { offer: null } },
  }
})
afterEach(cleanup)

describe('the catalogue', () => {
  it('lists the services of the first version and a custom server, without Slack', () => {
    open()
    const names = [...screen.getByTestId('add-integration-catalogue').querySelectorAll('button')].map((button) => button.dataset.key)
    expect(names).toEqual(['atlassian', 'linear', 'notion', 'sentry', 'github', 'figma', 'custom'])
    expect(screen.getByTestId('add-integration-catalogue').textContent).not.toMatch(/slack/iu)
  })

  it('puts an Integration of the Machine the Project does not use on top: «Use in this Project», with where it is used', async () => {
    const other = integration('aaaa0001', 'Jira — client A', 'atlassian')
    const { onDone } = open({
      items: [{ integration: other, project: null }],
      machineItems: [
        {
          integration: other,
          status: { state: 'signed-in' },
          projects: [
            { id: 'p2', name: 'client-a-web', enabled: true },
            { id: 'p3', name: 'client-a-api', enabled: true },
          ],
        },
      ],
    })
    main.answers['integrations.setEnabled'] = { ok: true, value: { project: { id: other.id, enabled: true, tools: 'all', autopilot: false } } }
    const reuse = screen.getByTestId('add-integration-reuse')
    expect(reuse.textContent).toContain('Use in this Project: Jira — client A')
    expect(reuse.textContent).toContain('(used in 2 Projects: client-a-web, client-a-api)')
    fireEvent.click(within(reuse).getByRole('button', { name: 'Use in this Project' }))
    await flush()
    // One tick, no second sign-in.
    expect(asked('integrations.setEnabled')).toEqual([{ projectId: PROJECT.id, id: other.id, enabled: true }])
    expect(asked('integrations.setSecret')).toEqual([])
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('«Use in this Project» main refused says why, without the name of its channel', async () => {
    main.answers['integrations.setEnabled'] = { ok: false, error: 'integrations.setEnabled failed: the settings cannot be written' }
    const { onDone } = open({ items: [{ integration: integration('aaaa0001', 'Jira — client A', 'atlassian'), project: null }] })
    fireEvent.click(screen.getByRole('button', { name: 'Use in this Project' }))
    await flush()
    expect(screen.getByRole('alert').textContent).toBe('the settings cannot be written')
    expect(onDone).not.toHaveBeenCalled()
  })
})

// worfy-connector-catalogue ticket 03 (spec, user stories 1, 2, 5 and 8): a search over the name and the description,
// on this computer; worfy's checked list on top with no mark, the rows from Claude plugins under it, each marked; a
// row whose host the checked list has shows only as the checked one; Custom server as before.
describe('the search and the groups of Add integration', () => {
  const context7 = CLAUDE_PLUGINS_CATALOGUE.find((entry) => entry.key === 'claude-plugins:context7')
  if (context7 === undefined) throw new Error('the catalogue has no context7 row from Claude plugins')
  const keysIn = (testId: string): string[] => [...(screen.queryByTestId(testId)?.querySelectorAll('button') ?? [])].map((button) => button.dataset.key ?? '')
  const search = (text: string): void => {
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the catalogue' }), { target: { value: text } })
  }

  it('shows worfy`s list on top with no mark, then every row from Claude plugins, each marked, keyed by its own key', () => {
    open()
    const groups = [...screen.getByTestId('add-integration').querySelectorAll('.w-int__sect')].map((each) => each.textContent)
    expect(groups).toEqual(['worfy', 'From Claude plugins'])
    expect(keysIn('add-integration-catalogue')).toEqual(['atlassian', 'linear', 'notion', 'sentry', 'github', 'figma', 'custom'])
    expect(screen.getByTestId('add-integration-catalogue').textContent).not.toContain('from Claude plugins')
    const plugins = keysIn('add-integration-plugins')
    expect(plugins).toEqual(CLAUDE_PLUGINS_CATALOGUE.map((entry) => entry.key))
    expect(new Set(plugins).size).toBe(plugins.length)
    for (const button of screen.getByTestId('add-integration-plugins').querySelectorAll('button')) expect(button.textContent).toContain('from Claude plugins')
  })

  // worfy-connector-catalogue ticket 05 (spec, decided without the owner, 4): a row from Claude plugins shows its name,
  // its server's address and its description unchanged; the rows of worfy's checked list stay as they were.
  it('a row from Claude plugins shows its server`s address as written; a row of worfy`s list shows none', () => {
    open()
    for (const entry of CLAUDE_PLUGINS_CATALOGUE) {
      const button = screen.getByTestId('add-integration-plugins').querySelector(`button[data-key="${entry.key}"]`)
      const address = button?.querySelector('[data-testid="add-integration-row-address"]')
      expect(address?.textContent).toBe(entry.server.kind === 'http' ? entry.server.url : '')
      expect(button?.textContent).toContain(entry.hint)
    }
    const checked = screen.getByTestId('add-integration-catalogue')
    expect(checked.querySelector('[data-testid="add-integration-row-address"]')).toBeNull()
    for (const key of ['atlassian', 'linear', 'notion', 'sentry', 'github', 'figma']) {
      const entry = catalogueEntry(key)
      if (entry?.server.kind !== 'http') throw new Error(`${key} is not an http row of the checked list`)
      expect(checked.querySelector(`button[data-key="${key}"]`)?.textContent).not.toContain(new URL(entry.server.url).hostname)
    }
  })

  it('the form of a row from Claude plugins shows the full address next to its plugin page, whatever the way to sign in', async () => {
    main.answers['integrations.signInWay'] = { ok: true, value: { auth: 'oauth', note: null } }
    main.answers['shell.openExternal'] = { ok: true, value: { url: context7.pluginUrl ?? '' } }
    open({ service: context7.key })
    await flush()
    const address = within(form()).getByTestId('add-integration-address')
    expect(within(address).getByTestId('add-integration-address-url').textContent).toBe(context7.server.kind === 'http' ? context7.server.url : '')
    fireEvent.click(within(address).getByRole('button', { name: 'Plugin page' }))
    expect(asked('shell.openExternal')).toEqual([{ url: context7.pluginUrl }])
    cleanup()
    open({ service: 'atlassian' })
    expect(within(form()).queryByTestId('add-integration-address')).toBeNull()
  })

  it('finds a row by its name and by words of its description, without case, and asks main nothing', () => {
    open()
    search('CONTEXT7')
    expect(keysIn('add-integration-plugins')).toEqual([context7.key])
    // Custom server stays, as before: any other address is one click away.
    expect(keysIn('add-integration-catalogue')).toEqual(['custom'])
    search('rovo')
    expect(keysIn('add-integration-catalogue')).toEqual(['atlassian', 'custom'])
    expect(keysIn('add-integration-plugins')).toEqual([])
    search('up-to-date documentation lookup')
    expect(keysIn('add-integration-plugins')).toEqual([context7.key])
    // The search asks main nothing; the dialog asks once, on opening, for the account «Add to claude.ai» goes to.
    expect(main.calls.filter((call) => call.channel !== 'integrations.claudeAi')).toEqual([])
    expect(asked('integrations.claudeAi')).toEqual([{ projectId: PROJECT.id }])
  })

  it('says when nothing matches, and Custom server is still offered', () => {
    open()
    search('no service has this name')
    expect(screen.getByTestId('add-integration-nothing').textContent).toContain('no service has this name')
    expect(keysIn('add-integration-catalogue')).toEqual(['custom'])
    expect(screen.queryByTestId('add-integration-plugins')).toBeNull()
  })

  it('a found row from Claude plugins opens its form, which asks the server how it signs in', async () => {
    main.answers['integrations.signInWay'] = { ok: true, value: { auth: 'oauth', note: null } }
    open()
    search('context7')
    fireEvent.click(within(screen.getByTestId('add-integration-plugins')).getByText(context7.name))
    await flush()
    expect(form().dataset.key).toBe(context7.key)
    expect(asked('integrations.signInWay')).toEqual([{ service: context7.key }])
  })

  it('a second Integration of the same row takes another label (user story 5)', async () => {
    main.answers['integrations.signInWay'] = { ok: true, value: { auth: 'bearer', note: null } }
    open({ items: [{ integration: integration('aaaa0001', context7.defaultLabel, context7.key), project: { id: 'aaaa0001', enabled: true, tools: 'all', autopilot: false } }] })
    search('context7')
    fireEvent.click(within(screen.getByTestId('add-integration-plugins')).getByText(context7.name))
    await flush()
    fireEvent.change(within(form()).getByLabelText('API token'), { target: { value: 'tok-second' } })
    await save()
    expect(screen.getByTestId('add-integration-problem').textContent).toMatch(/already on this Machine/u)
    fireEvent.change(within(form()).getByLabelText('Label'), { target: { value: `${context7.defaultLabel} — client B` } })
    await save()
    expect(asked('integrations.add')).toEqual([{ projectId: PROJECT.id, service: context7.key, label: `${context7.defaultLabel} — client B`, auth: 'bearer' }])
  })
})

// The rows of Add integration without the screen (src/renderer/integrations/model.ts, catalogueView), on rows made up
// here: a row from Claude plugins at a host of the checked list shows only as the checked row.
// worfy-polish ticket 362: the search stays in view; what scrolls is one area, between it and Cancel.
describe('the search of Add integration stays in view', () => {
  const plugin = CLAUDE_PLUGINS_CATALOGUE.find((entry) => entry.key === 'claude-plugins:context7')!
  const field = (): HTMLInputElement => screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search the catalogue' })
  const scroll = (): HTMLElement => screen.getByTestId('add-integration-scroll')
  const search = (text: string): void => {
    fireEvent.change(field(), { target: { value: text } })
  }
  const groups = (): (string | null)[] => [...screen.getByTestId('add-integration').querySelectorAll('.w-int__sect')].map((each) => each.textContent)
  const jira: IntegrationListItem = { integration: integration('aaaa0001', 'Client Zzyzx', 'atlassian'), project: null }
  const claudeAi = { ok: true as const, value: { offered: true, account: { label: 'Work', email: null, organization: null } } }
  let styles: HTMLStyleElement

  beforeEach(() => {
    styles = document.createElement('style')
    styles.textContent = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'renderer', 'integrations', 'integrations.css'), 'utf8')
    document.head.append(styles)
  })
  afterEach(() => styles.remove())
  /** The elements of the window, itself included, that scroll by worfy's styles. */
  const scrolling = (): Element[] => {
    const window = screen.getByTestId('add-integration')
    return [window, ...window.querySelectorAll('*')].filter((each) => ['auto', 'scroll'].includes(getComputedStyle(each).overflowY))
  }

  it('the search and Cancel stand outside the one area that scrolls, every list inside it; the focus is in the search', async () => {
    main.answers['integrations.claudeAi'] = claudeAi
    open({ items: [jira] })
    await flush()
    expect(scrolling()).toEqual([scroll()])
    for (const id of ['add-integration-reuse', 'add-integration-catalogue', 'add-integration-claude-ai', 'add-integration-plugins']) expect(scroll().contains(screen.getByTestId(id))).toBe(true)
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    expect(scroll().contains(field()) || scroll().contains(cancel)).toBe(false)
    // In this order: the title, the search, the lists, Cancel.
    expect(screen.getByRole('heading', { name: 'Add integration' }).compareDocumentPosition(field()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(field().compareDocumentPosition(scroll()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(scroll().compareDocumentPosition(cancel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(document.activeElement).toBe(field())
  })

  it('the form scrolls as a whole, as before', () => {
    open()
    pick('Custom server')
    expect(scrolling()).toEqual([screen.getByTestId('add-integration')])
  })

  it('a search only a plugin answers shows it and Custom server, no heading of an empty section, from the top', async () => {
    main.answers['integrations.claudeAi'] = claudeAi
    open({ items: [jira] })
    await flush()
    expect(groups()).toEqual(['Already on this Machine', 'worfy', 'claude.ai only', 'From Claude plugins'])
    scroll().scrollTop = 900
    search(plugin.name)
    expect(scroll().scrollTop).toBe(0)
    expect(groups()).toEqual(['From Claude plugins'])
    expect([...scroll().querySelectorAll<HTMLElement>('button[data-key]')].map((button) => button.dataset.key)).toEqual(['custom', plugin.key])
    expect(screen.queryByTestId('add-integration-reuse')).toBeNull()
    expect(screen.queryByTestId('add-integration-claude-ai-account')).toBeNull()
    expect(screen.queryByTestId('add-integration-nothing')).toBeNull()
  })

  it('finds an Integration already on this Machine by its label or its service', () => {
    open({ items: [jira] })
    const service = catalogueEntry('atlassian')!.name
    for (const text of ['zzyzx', service]) {
      search(text)
      expect(groups()[0]).toBe('Already on this Machine')
      expect(screen.getByTestId('add-integration-reuse').textContent).toContain('Client Zzyzx')
      expect(screen.queryByTestId('add-integration-nothing')).toBeNull()
    }
  })

  it('«← Catalogue» comes back to the same search, with the focus in it', () => {
    open()
    search(plugin.name)
    fireEvent.click(within(screen.getByTestId('add-integration-plugins')).getByText(plugin.name))
    fireEvent.click(screen.getByRole('button', { name: '← Catalogue' }))
    expect(field().value).toBe(plugin.name)
    expect(groups()).toEqual(['From Claude plugins'])
    expect(document.activeElement).toBe(field())
  })
})

describe('catalogueView', () => {
  const checkedRow = catalogueEntry('linear')
  const custom = catalogueEntry('custom')
  if (checkedRow === undefined || custom === undefined) throw new Error('the checked list has no linear or custom row')
  const plugin = (key: string, url: string, hint = ''): CatalogueEntry => ({ ...(CLAUDE_PLUGINS_CATALOGUE[0] as CatalogueEntry), key, name: key, defaultLabel: key, hint, server: { kind: 'http', url } })
  const twin = plugin('claude-plugins:linear-twin', 'https://MCP.linear.app/sse')
  const other = plugin('claude-plugins:other', 'https://mcp.example.com/mcp', 'Issues and Projects')

  it('drops a row from Claude plugins at a host of the checked list, whatever its path or case', () => {
    expect(catalogueView('', [checkedRow, custom], [twin, other]).plugins.map((entry) => entry.key)).toEqual([other.key])
    expect(catalogueView('linear', [checkedRow, custom], [twin, other])).toEqual({ worfy: [checkedRow, custom], plugins: [] })
  })

  it('takes every word of the search, in the name or the description', () => {
    expect(catalogueView('  issues   PROJECTS ', [checkedRow, custom], [other]).plugins).toEqual([other])
    expect(catalogueView('issues tickets', [checkedRow, custom], [other]).plugins).toEqual([])
  })
})

describe('the form of a service', () => {
  it('refuses a Label another Integration of the Machine has, without case', async () => {
    open({ items: [{ integration: integration('aaaa0001', 'Linear — Client A', 'linear'), project: { id: 'aaaa0001', enabled: true, tools: 'all', autopilot: false } }] })
    pick('Linear')
    expect((within(form()).getByLabelText('Label') as HTMLInputElement).value).toBe('Linear')
    fireEvent.change(within(form()).getByLabelText('Label'), { target: { value: 'linear — client a' } })
    expect(form().textContent).toContain('is already on this Machine. Labels are unique on the Machine.')
    fireEvent.change(within(form()).getByLabelText('API token'), { target: { value: 'typed-value' } })
    await save()
    expect(asked('integrations.add')).toEqual([])
  })

  // worfy-polish ticket 525: the field hides what was pasted, so a space at its end is not seen.
  it.each([
    { service: 'Jira and Confluence', email: ' person@example.com ', value: 'person@example.com:typed-value' },
    { service: 'Linear', email: null, value: 'typed-value' },
  ])('$service: the spaces around a pasted token are not kept', async ({ service, email, value }) => {
    open()
    pick(service)
    if (email !== null) fireEvent.change(within(form()).getByLabelText('E-mail'), { target: { value: email } })
    fireEvent.change(within(form()).getByLabelText('API token'), { target: { value: ' typed-value\t' } })
    await save()
    expect(asked('integrations.setSecret')).toEqual([{ id: NEW_ID, part: 'access', value }])
  })

  it('Atlassian: e-mail and API token become one pair, with the admin’s condition and the token page shown', async () => {
    open()
    pick('Jira and Confluence')
    // Both ways of the service (worfy-integrations ticket 09): its sign-in page, and the API token, which is picked.
    expect(within(form()).getByRole('radio', { name: 'Sign in with Atlassian' })).toHaveProperty('disabled', false)
    expect(within(form()).getByRole('radio', { name: 'API token (e-mail and token)' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('add-integration-token-note').textContent).toContain('organization admin turned on API token sign-in')
    expect(within(form()).getByRole('button', { name: 'Where to get a token' })).toBeTruthy()
    fireEvent.change(within(form()).getByLabelText('Label'), { target: { value: 'Jira — client A' } })
    fireEvent.change(within(form()).getByLabelText('E-mail'), { target: { value: 'person@example.com' } })
    fireEvent.change(within(form()).getByLabelText('API token'), { target: { value: 'typed-value' } })
    await save()
    expect(asked('integrations.add')).toEqual([{ projectId: PROJECT.id, service: 'atlassian', label: 'Jira — client A', auth: 'basic' }])
    expect(asked('integrations.setSecret')).toEqual([{ id: NEW_ID, part: 'access', value: 'person@example.com:typed-value' }])
    // Then the check and the number of tools.
    expect(asked('integrations.tools')).toEqual([{ projectId: PROJECT.id, id: NEW_ID }])
    expect(screen.getByTestId('add-integration-result-status').textContent).toBe('Signed in · 1 tool · ~26 tokens')
  })

  it('GitHub: offers the token of the Project’s gh account with its warning, and signs in with it', async () => {
    main.answers['integrations.ghOffer'] = { ok: true, value: { offer: { account: 'octo-bot', scopes: ['repo'], warning: 'This is the token of the gh account octo-bot: it has the scopes repo.' } } }
    main.answers['integrations.ghSignIn'] = { ok: true, value: { status: { state: 'signed-in' } } }
    open()
    pick('GitHub')
    await flush()
    fireEvent.click(within(form()).getByRole('radio', { name: /The token of the gh account octo-bot/u }))
    expect(screen.getByTestId('add-integration-gh-warning').textContent).toContain('scopes repo')
    expect(within(form()).queryByLabelText('API token')).toBeNull()
    await save()
    expect(asked('integrations.add')).toEqual([{ projectId: PROJECT.id, service: 'github', label: 'GitHub', auth: 'bearer' }])
    expect(asked('integrations.ghSignIn')).toEqual([{ projectId: PROJECT.id, id: NEW_ID }])
    expect(asked('integrations.setSecret')).toEqual([])
  })

  it('GitHub: an offer of the gh account`s token that failed says why at the token field, which still takes a token', async () => {
    main.answers['integrations.ghOffer'] = { ok: false, error: "integrations.ghOffer failed: the Project's GitHub account could not be read from its Profile: no answer" }
    open()
    pick('GitHub')
    await flush()
    expect(screen.getByTestId('add-integration-gh-problem').textContent).toBe(
      "The token of the gh account cannot be offered: the Project's GitHub account could not be read from its Profile: no answer",
    )
    expect(within(form()).queryByRole('radio', { name: /gh account/u })).toBeNull()
    fireEvent.change(within(form()).getByLabelText('API token'), { target: { value: 'typed-value' } })
    await save()
    expect(asked('integrations.setSecret')).toEqual([{ id: NEW_ID, part: 'access', value: 'typed-value' }])
  })

  it('a refusal of main reads without the name of its channel', async () => {
    main.answers['integrations.add'] = { ok: false, error: 'integrations.add failed: the list cannot be written' }
    open()
    pick('GitHub')
    fireEvent.change(within(form()).getByLabelText('API token'), { target: { value: 'typed-value' } })
    await save()
    expect(screen.getByTestId('add-integration-problem').textContent).toBe('the list cannot be written')
  })

  it('GitHub: a refused sign-in with the gh account`s token reads without the name of its channel', async () => {
    main.answers['integrations.ghOffer'] = { ok: true, value: { offer: { account: 'octo-bot', scopes: ['repo'], warning: 'It has the scopes repo.' } } }
    main.answers['integrations.ghSignIn'] = { ok: false, error: 'integrations.ghSignIn failed: gh has no token of octo-bot' }
    open()
    pick('GitHub')
    await flush()
    fireEvent.click(within(form()).getByRole('radio', { name: /The token of the gh account octo-bot/u }))
    await save()
    expect(screen.getByTestId('add-integration-result-status').textContent).toBe('gh has no token of octo-bot')
  })

  it('GitHub: no word of a gh account when the Project has none, nor for a service without the offer', async () => {
    open()
    pick('GitHub')
    await flush()
    expect(screen.queryByTestId('add-integration-gh-problem')).toBeNull()
    cleanup()
    main.answers['integrations.ghOffer'] = { ok: false, error: 'refused' }
    open()
    pick('Linear')
    await flush()
    expect(asked('integrations.ghOffer')).toHaveLength(1)
    expect(screen.queryByTestId('add-integration-gh-problem')).toBeNull()
  })

  it('a custom server over http takes an https address, or http on this computer, and a header of its own', async () => {
    open()
    pick('Custom server')
    fireEvent.change(within(form()).getByLabelText('Label'), { target: { value: 'Builds' } })
    fireEvent.change(within(form()).getByLabelText('Address'), { target: { value: 'http://builds.example.com/mcp' } })
    expect(form().textContent).toContain('Only https:// addresses (http:// only on this computer).')
    fireEvent.change(within(form()).getByLabelText('Address'), { target: { value: 'http://127.0.0.1:4100/mcp' } })
    fireEvent.click(within(form()).getByRole('radio', { name: 'A header of its own' }))
    fireEvent.change(within(form()).getByLabelText('Header name'), { target: { value: 'X-Api-Key' } })
    fireEvent.change(within(form()).getByLabelText('X-Api-Key value'), { target: { value: 'typed-value' } })
    await save()
    expect(asked('integrations.add')).toEqual([
      { projectId: PROJECT.id, service: 'custom', label: 'Builds', auth: 'header', transport: { kind: 'http', url: 'http://127.0.0.1:4100/mcp' }, headerName: 'X-Api-Key' },
    ])
    expect(asked('integrations.setSecret')).toEqual([{ id: NEW_ID, part: 'access', value: 'typed-value' }])
  })

  it('a custom server over stdio: a variable marked Secret goes to the secret store, the others into its transport', async () => {
    open()
    pick('Custom server')
    fireEvent.click(within(form()).getByRole('radio', { name: 'Command worfy starts (stdio)' }))
    fireEvent.change(within(form()).getByLabelText('Label'), { target: { value: 'Logs' } })
    fireEvent.change(within(form()).getByLabelText('Command'), { target: { value: 'npx' } })
    fireEvent.change(within(form()).getByLabelText('Arguments'), { target: { value: 'logs-mcp  --stdio' } })
    for (let index = 0; index < 2; index++) fireEvent.click(within(form()).getByRole('button', { name: 'Add variable' }))
    const names = within(form()).getAllByLabelText('Variable name')
    fireEvent.change(names[0]!, { target: { value: 'LOG_LEVEL' } })
    fireEvent.change(names[1]!, { target: { value: 'LOGS_TOKEN' } })
    fireEvent.change(within(form()).getByLabelText('Value of LOG_LEVEL'), { target: { value: 'info' } })
    fireEvent.change(within(form()).getByLabelText('Value of LOGS_TOKEN'), { target: { value: 'typed-value' } })
    const secret = within(form()).getAllByRole('checkbox', { name: 'Secret' })[1]!
    fireEvent.click(secret)
    expect((within(form()).getByLabelText('Value of LOGS_TOKEN') as HTMLInputElement).type).toBe('password')
    await save()
    expect(asked('integrations.add')).toEqual([
      {
        projectId: PROJECT.id,
        service: 'custom',
        label: 'Logs',
        auth: 'none',
        transport: { kind: 'stdio', command: 'npx', args: ['logs-mcp', '--stdio'], env: { LOG_LEVEL: 'info' }, secretEnv: ['LOGS_TOKEN'] },
      },
    ])
    expect(asked('integrations.setSecret')).toEqual([{ id: NEW_ID, part: 'env:LOGS_TOKEN', value: 'typed-value' }])
    // No value of a variable is in the Integration's transport once it is marked Secret.
    expect(JSON.stringify(asked('integrations.add'))).not.toContain('typed-value')
  })

  // worfy-polish ticket 612: worfy starts the command by its name, so a whole line pasted there finds no program.
  describe('a whole line in Command', () => {
    const field = (name: string): HTMLInputElement => within(form()).getByLabelText<HTMLInputElement>(name)
    const typeIn = (name: string, value: string): void => {
      fireEvent.change(field(name), { target: { value } })
    }
    const stdio = (command: string): void => {
      open()
      pick('Custom server')
      fireEvent.click(within(form()).getByRole('radio', { name: 'Command worfy starts (stdio)' }))
      typeIn('Command', command)
    }

    it('says where the arguments go, and moves them there with one press, before the ones that are there; nothing is added by it', async () => {
      stdio('npx -y @example/server "/srv/my files"')
      expect(screen.getByTestId('add-integration-whole-line').textContent).toContain('Command takes the program alone')
      expect(document.getElementById(field('Command').getAttribute('aria-describedby')!)?.textContent).toContain('Command takes the program alone')
      typeIn('Arguments', '--read-only')
      fireEvent.click(within(form()).getByRole('button', { name: 'Move to Arguments' }))
      expect([field('Command').value, field('Arguments').value]).toEqual(['npx', '-y @example/server "/srv/my files" --read-only'])
      expect(document.activeElement).toBe(field('Arguments'))
      expect(screen.queryByTestId('add-integration-whole-line')).toBeNull()
      expect(field('Command').getAttribute('aria-describedby')).toBeNull()
      await flush()
      expect(asked('integrations.add')).toEqual([])
      await save()
      expect(asked('integrations.add')).toMatchObject([{ transport: { command: 'npx', args: ['-y', '@example/server', '/srv/my files', '--read-only'] } }])
    })

    it('moves a command of several lines from a README without the breaks', async () => {
      // As the field has it after a paste: a space for each line break.
      stdio('docker run -i --rm \\   -e TOKEN \\   example/server')
      fireEvent.click(within(form()).getByRole('button', { name: 'Move to Arguments' }))
      await save()
      expect(asked('integrations.add')).toMatchObject([{ transport: { command: 'docker', args: ['run', '-i', '--rm', '-e', 'TOKEN', 'example/server'] } }])
    })

    it('leaves a path with spaces whole, also while its quote is not closed, and a line the person keeps as they wrote it', async () => {
      stdio('/opt/my tools/server')
      expect(screen.queryByTestId('add-integration-whole-line')).toBeNull()
      typeIn('Command', '"/opt/my tools/ser')
      expect(screen.queryByTestId('add-integration-whole-line')).toBeNull()
      expect(within(form()).getByText('Separated by spaces. One with a space in it goes in quotes.')).toBeTruthy()
      typeIn('Command', 'npx -y server')
      await save()
      expect(asked('integrations.add')).toMatchObject([{ transport: { command: 'npx -y server', args: [] } }])
    })
  })

  it('asks the service nothing when keeping the token failed', async () => {
    main.answers['integrations.setSecret'] = { ok: false, error: handlerFailure('integrations.setSecret', 'the secret store could not be written') }
    open()
    pick('Linear')
    fireEvent.change(within(form()).getByLabelText('API token'), { target: { value: 'typed-value' } })
    await save()
    expect(asked('integrations.tools')).toEqual([])
    expect(screen.getByTestId('add-integration-result-status').textContent).toBe('the secret store could not be written')
  })
})

// worfy-integrations ticket 09: «Sign in with Atlassian» adds the Integration and opens the service's page in the
// default browser (integrations.signIn, worfy-polish ticket 364); then the check and the tools, as after a token. No token field for it.
describe('Sign in with the service', () => {
  it('Atlassian: «Sign in with Atlassian» adds, signs in in the browser, then checks and counts the tools', async () => {
    main.answers['integrations.signIn'] = { ok: true, value: { signIn: { account: null, site: null, at: '2026-11-22T10:00:00.000Z' } } }
    open()
    pick('Jira and Confluence')
    fireEvent.click(within(form()).getByRole('radio', { name: 'Sign in with Atlassian' }))
    expect(within(form()).queryByLabelText('API token')).toBeNull()
    expect(screen.getByTestId('add-integration-save').textContent).toBe('Sign in with Atlassian')
    fireEvent.change(within(form()).getByLabelText('Label'), { target: { value: 'Jira — client A' } })
    await save()
    await flush()
    expect(asked('integrations.add')).toEqual([{ projectId: PROJECT.id, service: 'atlassian', label: 'Jira — client A', auth: 'oauth' }])
    expect(asked('integrations.signIn')).toEqual([{ projectId: PROJECT.id, id: NEW_ID, via: 'browser' }])
    expect(asked('integrations.setSecret')).toEqual([])
    expect(asked('integrations.tools')).toEqual([{ projectId: PROJECT.id, id: NEW_ID }])
    expect(screen.getByTestId('add-integration-result-status').textContent).toBe('Signed in · 1 tool · ~26 tokens')
  })

  it('a sign-in that did not finish leaves the Integration added, needing a sign-in, and asks the service nothing', async () => {
    main.answers['integrations.signIn'] = { ok: false, error: 'Jira — client A: The sign-in was ended.' }
    open()
    pick('Jira and Confluence')
    fireEvent.click(within(form()).getByRole('radio', { name: 'Sign in with Atlassian' }))
    await save()
    await flush()
    expect(asked('integrations.tools')).toEqual([])
    expect(screen.getByTestId('add-integration-result').textContent).toContain('The sign-in was ended.')
  })

  it('while the browser is open the form says where to finish it; after a failure the last step offers a worfy window (worfy-polish ticket 364)', async () => {
    const ends: ((answer: Answer) => void)[] = []
    main.answers['integrations.signIn'] = () => new Promise<Answer>((resolve) => void ends.push(resolve))
    open()
    pick('Jira and Confluence')
    fireEvent.click(within(form()).getByRole('radio', { name: 'Sign in with Atlassian' }))
    await save()
    expect(within(form()).getByRole('status').textContent).toBe('Finish signing in in your browser')
    expect((screen.getByTestId('add-integration-save') as HTMLButtonElement).disabled).toBe(true)
    expect(within(form()).getByRole('button', { name: 'Close' })).toBeTruthy()
    ends[0]!({ ok: false, error: 'integrations.signIn failed: Jira: the service did not sign you in: access_denied' })
    await flush()
    const result = screen.getByTestId('add-integration-result')
    expect(screen.getByTestId('add-integration-result-status').textContent).toBe('Jira: the service did not sign you in: access_denied')
    fireEvent.click(within(result).getByRole('button', { name: 'Use a worfy window' }))
    await flush()
    expect(asked('integrations.signIn').at(-1)).toEqual({ projectId: PROJECT.id, id: NEW_ID, via: 'window' })
    expect(within(result).getByRole('status').textContent).toBe('Finish signing in in the worfy window')
    ends[1]!({ ok: true, value: { signIn: { account: null, site: null, at: '2026-11-22T10:00:00.000Z' } } })
    await flush()
    expect(screen.getByTestId('add-integration-result-status').textContent).toBe('Signed in · 1 tool · ~26 tokens')
    expect(within(result).queryByRole('button', { name: 'Use a worfy window' })).toBeNull()
    expect(asked('integrations.add')).toHaveLength(1)
  })
})

// worfy-connector-catalogue ticket 02: a row from Claude plugins does not say how it signs in; main asks its server.
describe('a row that does not say how it signs in', () => {
  const row = CLAUDE_PLUGINS_CATALOGUE[0]
  if (row === undefined) throw new Error('the catalogue has no row from Claude plugins')

  it('asks main how the server signs in before Add, and offers OAuth when the server said so', async () => {
    main.answers['integrations.signInWay'] = { ok: true, value: { auth: 'oauth', note: null } }
    main.answers['integrations.signIn'] = { ok: true, value: { signIn: { account: null, site: null, at: '2026-12-12T10:00:00.000Z' } } }
    open({ service: row.key })
    expect((screen.getByTestId('add-integration-save') as HTMLButtonElement).disabled).toBe(true)
    await flush()
    expect(asked('integrations.signInWay')).toEqual([{ service: row.key }])
    expect(within(form()).queryByLabelText('API token')).toBeNull()
    expect(screen.getByTestId('add-integration-save').textContent).toBe(`Sign in with ${row.defaultLabel}`)
    await save()
    await flush()
    expect(asked('integrations.add')).toEqual([{ projectId: PROJECT.id, service: row.key, label: row.defaultLabel, auth: 'oauth' }])
    expect(asked('integrations.signIn')).toEqual([{ projectId: PROJECT.id, id: NEW_ID, via: 'browser' }])
  })

  it('without OAuth: the token field, the plugin page above it, and the reason the server gave', async () => {
    main.answers['integrations.signInWay'] = { ok: true, value: { auth: 'bearer', note: 'The server lets in only the clients it knows.' } }
    main.answers['shell.openExternal'] = { ok: true, value: { url: row.pluginUrl ?? '' } }
    open({ service: row.key })
    await flush()
    expect(screen.getByTestId('add-integration-way-note').textContent).toBe('The server lets in only the clients it knows.')
    expect(within(form()).queryByRole('radio', { name: `Sign in with ${row.defaultLabel}` })).toBeNull()
    fireEvent.click(within(form()).getByRole('button', { name: 'Plugin page' }))
    expect(asked('shell.openExternal')).toEqual([{ url: row.pluginUrl }])
    fireEvent.change(within(form()).getByLabelText('API token'), { target: { value: 'tok-plugin' } })
    await save()
    expect(asked('integrations.add')).toEqual([{ projectId: PROJECT.id, service: row.key, label: row.defaultLabel, auth: 'bearer' }])
    expect(asked('integrations.setSecret')).toEqual([{ id: NEW_ID, part: 'access', value: 'tok-plugin' }])
  })

  // worfy-connector-catalogue ticket 06: a public server answers `initialize` without a token.
  it('a server that needs no sign-in: «No sign-in», no token field and no sign-in window; Add asks for the tools', async () => {
    main.answers['integrations.signInWay'] = { ok: true, value: { auth: 'none', note: null } }
    open({ service: row.key })
    await flush()
    expect(within(form()).queryByLabelText('API token')).toBeNull()
    expect(within(form()).getByRole('radio', { name: 'No sign-in' }).getAttribute('aria-checked')).toBe('true')
    expect(within(form()).queryByRole('radio', { name: `Sign in with ${row.defaultLabel}` })).toBeNull()
    expect(screen.getByTestId('add-integration-save').textContent).toBe('Add')
    await save()
    await flush()
    expect(asked('integrations.add')).toEqual([{ projectId: PROJECT.id, service: row.key, label: row.defaultLabel, auth: 'none' }])
    expect(asked('integrations.setSecret')).toEqual([])
    expect(asked('integrations.signIn')).toEqual([])
    expect(asked('integrations.tools')).toEqual([{ projectId: PROJECT.id, id: NEW_ID }])
  })

  it('main could not ask the server: its answer is shown, and the token is the way left', async () => {
    main.answers['integrations.signInWay'] = { ok: false, error: 'integrations.signInWay failed: the server did not answer' }
    open({ service: row.key })
    await flush()
    expect(screen.getByTestId('add-integration-way-note').textContent).toBe('the server did not answer')
    expect(within(form()).getByLabelText('API token')).toBeTruthy()
  })

  it('a sign-in the server refused names the other ways: a token or a Custom server', async () => {
    main.answers['integrations.signInWay'] = { ok: true, value: { auth: 'oauth', note: null } }
    main.answers['integrations.signIn'] = { ok: false, error: `${row.defaultLabel}: invalid_client` }
    open({ service: row.key })
    await flush()
    await save()
    await flush()
    expect(screen.getByTestId('add-integration-result').textContent).toMatch(/invalid_client.*token.*Custom server/u)
  })

  it('a later sign-in with a token shows the row`s hint and its plugin page', () => {
    main.answers['shell.openExternal'] = { ok: true, value: { url: row.pluginUrl ?? '' } }
    render(<TokenDialog integration={integration(NEW_ID, 'Plugin — client A', row.key)} onClose={() => undefined} onSignedIn={() => undefined} onKept={() => undefined} />)
    const dialog = screen.getByTestId('integration-token-dialog')
    expect(dialog.textContent).toContain(row.tokenHint ?? '')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Plugin page' }))
    expect(asked('shell.openExternal')).toEqual([{ url: row.pluginUrl }])
  })
})

// worfy-mcp-accounts ticket 03 (spec, advisor's decisions 6 and 7; stories 11, 12 and 14): the rows «claude.ai only»,
// Slack first, each with «Add to claude.ai»; the hint names the Claude account of the Project — label, e-mail,
// organisation — the person finishes under on claude.ai; «Browse Claude Marketplace» is only a link; a Project on Codex
// is offered none of it. main is replaced: what it runs is test/contract/integrations-claude-ai.test.ts's.
describe('«Add to claude.ai»', () => {
  const WORK = { label: 'Work', email: 'dev@example.com', organization: 'Example Org' }
  const offer = (offered: boolean): void => {
    main.answers['integrations.claudeAi'] = { ok: true, value: { offered, account: WORK } }
  }

  it('lists Slack under «claude.ai only», outside the catalogue, with the account of the Project and the Marketplace link', async () => {
    offer(true)
    main.answers['shell.openExternal'] = { ok: true, value: { url: 'https://claude.com/marketplace' } }
    open()
    await flush()
    expect(asked('integrations.claudeAi')).toEqual([{ projectId: PROJECT.id }])
    const rows = screen.getByTestId('add-integration-claude-ai')
    expect([...rows.querySelectorAll('li')].map((row) => row.dataset.key)).toEqual(['slack'])
    expect(within(rows).getByRole('button', { name: 'Add to claude.ai' })).toBeTruthy()
    expect(screen.getByTestId('add-integration-catalogue').textContent).not.toMatch(/slack/iu)
    expect(screen.getByTestId('add-integration-claude-ai-account').textContent).toContain('Work · dev@example.com · Example Org')
    fireEvent.click(screen.getByRole('button', { name: 'Browse Claude Marketplace' }))
    expect(asked('shell.openExternal')).toEqual([{ url: 'https://claude.com/marketplace' }])
  })

  it('a Project on Codex is offered no «Add to claude.ai», no row «claude.ai only» and no Marketplace link', async () => {
    offer(false)
    open()
    await flush()
    expect(screen.getByTestId('add-integration-catalogue-step').dataset.claudeAi).toBe('not-offered')
    expect(screen.queryByTestId('add-integration-claude-ai')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add to claude.ai' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Browse Claude Marketplace' })).toBeNull()
  })

  it('the search keeps Slack for «slack» and drops it for a word it has not', async () => {
    offer(true)
    open()
    await flush()
    const search = screen.getByRole('searchbox', { name: 'Search the catalogue' })
    fireEvent.change(search, { target: { value: 'slack' } })
    expect(screen.getByTestId('add-integration-claude-ai').textContent).toContain('Slack')
    expect(screen.queryByTestId('add-integration-nothing')).toBeNull()
    fireEvent.change(search, { target: { value: 'zzzz-nothing' } })
    expect(screen.queryByTestId('add-integration-claude-ai')).toBeNull()
  })

  it('names the account before the run, asks main for Slack, and says the install link opened when Claude Code refused', async () => {
    offer(true)
    main.answers['integrations.addToClaudeAi'] = {
      ok: true,
      value: { way: 'link', url: 'https://claude.ai/customize/connectors?modal=add-custom-connector', refusal: "Claude Code exited with 1: --web isn't available yet.", account: WORK },
    }
    open()
    await flush()
    fireEvent.click(within(screen.getByTestId('add-integration-claude-ai')).getByRole('button', { name: 'Add to claude.ai' }))
    const step = screen.getByTestId('add-to-claude-ai')
    expect(screen.getByTestId('add-to-claude-ai-hint').textContent).toMatch(/demo: Work · dev@example\.com · Example Org.*click Connect and sign in to Slack/u)
    expect(asked('integrations.addToClaudeAi')).toEqual([])
    fireEvent.click(within(step).getByRole('button', { name: 'Add to claude.ai' }))
    await flush()
    expect(asked('integrations.addToClaudeAi')).toEqual([{ projectId: PROJECT.id, service: 'slack' }])
    const result = screen.getByTestId('add-to-claude-ai-result')
    expect(result.dataset.way).toBe('link')
    expect(result.textContent).toMatch(/--web isn't available yet.*install link.*Work · dev@example\.com · Example Org/u)
  })

  it('says claude.ai is open when Claude Code took `--web`, and shows main`s refusal of the run', async () => {
    offer(true)
    main.answers['integrations.addToClaudeAi'] = { ok: true, value: { way: 'web', url: 'https://claude.ai/customize/connectors', refusal: null, account: WORK } }
    open()
    await flush()
    fireEvent.click(screen.getByTestId('add-integration-claude-ai-add'))
    fireEvent.click(screen.getByTestId('add-to-claude-ai-run'))
    await flush()
    expect(screen.getByTestId('add-to-claude-ai-result').dataset.way).toBe('web')
    expect(screen.getByTestId('add-to-claude-ai-result').textContent).toMatch(/claude\.ai is open.*Connect.*Work · dev@example\.com/u)

    cleanup()
    main.answers['integrations.addToClaudeAi'] = { ok: false, error: 'integrations.addToClaudeAi failed: the Project runs on Codex: a claude.ai connector does not reach Codex Sessions' }
    open()
    await flush()
    fireEvent.click(screen.getByTestId('add-integration-claude-ai-add'))
    fireEvent.click(screen.getByTestId('add-to-claude-ai-run'))
    await flush()
    expect(screen.getByTestId('add-to-claude-ai-problem').textContent).toBe('the Project runs on Codex: a claude.ai connector does not reach Codex Sessions')
  })

  it('a sign-in not confirmed yet is named as such', async () => {
    main.answers['integrations.claudeAi'] = { ok: true, value: { offered: true, account: { label: 'Default', email: null, organization: null } } }
    open()
    await flush()
    expect(screen.getByTestId('add-integration-claude-ai-account').textContent).toContain('Default (sign-in not confirmed in Settings → Vendors)')
  })
})

// worfy-polish ticket 448: what is typed in the form — a token above all — is not dropped by a press outside the window,
// nor by Esc, Cancel or «← Catalogue» without a question.
describe('a form with something typed is not dropped without a question', () => {
  const QUESTION = 'Close without saving your edits?'
  const dialog = (): HTMLElement => screen.getByTestId('add-integration')
  const esc = (): void => {
    fireEvent.keyDown(dialog(), { key: 'Escape' })
  }
  const outside = (): void => {
    fireEvent.mouseDown(dialog().parentElement!)
  }
  const button = (name: string): HTMLElement => screen.getByRole('button', { name })
  const token = (): HTMLInputElement => within(form()).getByLabelText('API token')
  function openLinear(): { onClose: ReturnType<typeof vi.fn> } {
    const onClose = vi.fn()
    render(<AddIntegrationDialog project={PROJECT} items={[]} machineItems={[]} onClose={onClose} onDone={() => undefined} />)
    pick('Linear')
    return { onClose }
  }

  it('a press outside the window does nothing over a typed token, and closes a form with nothing typed', () => {
    const { onClose } = openLinear()
    fireEvent.change(token(), { target: { value: 'typed-value' } })
    outside()
    expect(onClose).not.toHaveBeenCalled()
    expect(token().value).toBe('typed-value')
    fireEvent.change(token(), { target: { value: '' } })
    outside()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it.each([
    ['Esc', esc],
    ['Cancel', () => fireEvent.click(button('Cancel'))],
  ])('%s asks: Keep editing goes back to the typed token, Discard edits closes', (_name, close) => {
    const { onClose } = openLinear()
    fireEvent.change(token(), { target: { value: 'typed-value' } })
    close()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog', { name: QUESTION })).toBeTruthy()
    fireEvent.click(button('Keep editing'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(token().value).toBe('typed-value')
    close()
    fireEvent.click(button('Discard edits'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('the catalogue a dropped form went back to closes without a question, by Esc and by a press outside', () => {
    const { onClose } = openLinear()
    fireEvent.change(token(), { target: { value: 'typed-value' } })
    fireEvent.click(button('← Catalogue'))
    fireEvent.click(button('Discard edits'))
    outside()
    expect(onClose).toHaveBeenCalledOnce()
    esc()
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('«← Catalogue» asks: Keep editing stays in the form, Discard edits goes to the catalogue and the window stays', () => {
    const { onClose } = openLinear()
    fireEvent.change(token(), { target: { value: 'typed-value' } })
    fireEvent.click(button('← Catalogue'))
    expect(screen.getByRole('alertdialog', { name: QUESTION })).toBeTruthy()
    fireEvent.click(button('Keep editing'))
    expect(token().value).toBe('typed-value')
    fireEvent.click(button('← Catalogue'))
    fireEvent.click(button('Discard edits'))
    expect(screen.getByTestId('add-integration-catalogue-step')).toBeTruthy()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    // The form opened again is empty, and the window closes without a question.
    pick('Linear')
    expect(token().value).toBe('')
    esc()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a further edit answers the question', () => {
    openLinear()
    fireEvent.change(token(), { target: { value: 'typed' } })
    esc()
    fireEvent.change(token(), { target: { value: 'typed-value' } })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(token().value).toBe('typed-value')
  })

  it.each<[string, () => void]>([
    ['the address', () => fireEvent.change(within(form()).getByLabelText('Address'), { target: { value: 'https://mcp.example.com' } })],
    ['the label', () => fireEvent.change(within(form()).getByLabelText('Label'), { target: { value: 'Jira — client A' } })],
    [
      'a variable of a command',
      () => {
        fireEvent.click(within(form()).getByRole('radio', { name: 'Command worfy starts (stdio)' }))
        fireEvent.click(button('Add variable'))
        fireEvent.change(within(form()).getByLabelText('Variable name'), { target: { value: 'API_KEY' } })
      },
    ],
  ])('%s of a Custom server counts as typed', (_name, type) => {
    const onClose = vi.fn()
    render(<AddIntegrationDialog project={PROJECT} items={[]} machineItems={[]} onClose={onClose} onDone={() => undefined} />)
    pick('Custom server')
    type()
    esc()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog', { name: QUESTION })).toBeTruthy()
  })

  it('a form main refused to add still asks; while main adds it, a press outside does nothing', async () => {
    let end: (answer: Answer) => void = () => undefined
    main.answers['integrations.add'] = () => new Promise<Answer>((resolve) => (end = resolve))
    const { onClose } = openLinear()
    fireEvent.change(token(), { target: { value: 'typed-value' } })
    await save()
    outside()
    expect(onClose).not.toHaveBeenCalled()
    end({ ok: false, error: 'The list cannot be written.' })
    await flush()
    expect(token().value).toBe('typed-value')
    esc()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog', { name: QUESTION })).toBeTruthy()
  })

  it('Esc while main adds the Integration closes without a question: it goes on without the window', async () => {
    main.answers['integrations.add'] = () => new Promise<Answer>(() => undefined)
    const { onClose } = openLinear()
    fireEvent.change(token(), { target: { value: 'typed-value' } })
    await save()
    esc()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(onClose).toHaveBeenCalledOnce()
  })
})

describe('the small windows of an Integration ask too', () => {
  const each = integration(NEW_ID, 'Tracker')
  const tools = [
    { name: 'whoami', readOnly: true, size: 100 },
    { name: 'create_item', readOnly: false, size: 100 },
  ]
  const windowOf: Record<string, (onClose: () => void) => void> = {
    'integration-token-dialog': (onClose) => void render(<TokenDialog integration={each} onClose={onClose} onSignedIn={() => undefined} onKept={() => undefined} />),
    'integration-rename-dialog': (onClose) => void render(<RenameDialog integration={each} labels={['Tracker']} onClose={onClose} onRename={() => Promise.resolve(null)} />),
    'integration-choose-dialog': (onClose) => void render(<ChooseToolsDialog integration={each} tools={tools} filter="all" onClose={onClose} onChoose={() => undefined} />),
  }
  const editOf: Record<string, () => void> = {
    'integration-token-dialog': () => fireEvent.change(screen.getByLabelText('API token'), { target: { value: 'typed-value' } }),
    'integration-rename-dialog': () => fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Tracker — client B' } }),
    'integration-choose-dialog': () => fireEvent.click(screen.getByText('whoami')),
  }

  it.each(Object.keys(windowOf))('%s: a press outside keeps what is typed, Esc and Cancel ask', (testId) => {
    const onClose = vi.fn()
    windowOf[testId]!(onClose)
    const dialog = screen.getByTestId(testId)
    editOf[testId]!()
    fireEvent.mouseDown(dialog.parentElement!)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Discard edits' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it.each(Object.keys(windowOf))('%s: with nothing typed Esc closes at once', (testId) => {
    const onClose = vi.fn()
    windowOf[testId]!(onClose)
    fireEvent.keyDown(screen.getByTestId(testId), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a token main has kept, though the service did not answer, is not asked about', async () => {
    main.answers['integrations.setSecret'] = { ok: true, value: { status: { state: 'error', message: 'the service answered 503' } } }
    const onClose = vi.fn()
    windowOf['integration-token-dialog']!(onClose)
    editOf['integration-token-dialog']!()
    fireEvent.click(screen.getByTestId('integration-token-save'))
    await flush()
    expect(screen.getByTestId('integration-token-problem').textContent).toContain('503')
    fireEvent.keyDown(screen.getByTestId('integration-token-dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledOnce()
  })
})
