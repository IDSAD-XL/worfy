// Settings → Integrations (worfy-integrations ticket 08; spec, the decision, 2; ADR-0111, 2): every Integration of this
// Machine, its status, the Projects that use it, Sign out and Remove. An Integration no Project uses any more (its
// Projects removed or turned it off) shows «Not used in any Project», so it can be removed. The entries a Project
// keeps of an Integration the Machine no longer has (a Remove cut short) are named in one line with Clean up.
// Everything here is this Machine's own, in every window. Most channels are `local`; integrations.signIn, setOnIn and
// setAccounts are `project` ones, which a window on a Linked machine would send there, so they name this Machine
// (invokeOn(null, …), worfy-polish ticket 320).
//
// worfy-integrations ticket 09: an OAuth Integration that needs a sign-in has Sign in here too — through the first
// Project that uses it, as integrations.signIn takes a Project; in the default browser, with the same lines as in the
// Project's Integrations while it goes on (worfy-polish ticket 364) — and while the Machine's list is set aside as
// unreadable, a line names the file and says Clean up waits: nothing can tell an orphan from an Integration then.
//
// worfy-mcp-accounts ticket 01: each Integration has «On in» and «Accounts» here (IntegrationReach); one «On in: all» is
// used in All Projects, and those that turned it off are named.
import { useCallback, useEffect, useState } from 'react'
import { serviceEntry } from '../../shared/integrations/plugin-catalogue'
import { integrationOnIn, type Integration, type IntegrationAccounts, type IntegrationOnIn } from '../../shared/integrations/types'
import type { IpcResult } from '../../shared/ipc/channels'
import type { IntegrationAccountChoice, MachineIntegration, SignInVia } from '../../shared/ipc/integrations'
import type { VendorId } from '../../shared/vendors/vendor'
import { IntegrationReach } from '../integrations/IntegrationsSection'
import { TokenDialog } from '../integrations/dialogs'
import { ACCOUNTS_HINT, accountsHintNeeded, noAccountAllowed, secretFields } from '../integrations/model'
import { integrationReason, useSignIns } from '../integrations/sign-in'
import { SignInLines } from '../integrations/SignInLines'
import { invoke, invokeOn } from '../ipc'
import { Button } from '../theme/Button'
import '../integrations/integrations.css'
import type { SettingsGroup, SettingsIconName } from './sections'

export const order = 72
export const title = 'Integrations'
export const group: SettingsGroup = 'Workspace'
export const icon: SettingsIconName = 'plug'
export const searchWords = 'accounts services connectors MCP sign in sign out remove clean up Jira Slack'

const STATUS_TEXT = { 'signed-in': 'Signed in', 'needs-sign-in': 'Sign-in needed', error: 'Error', checking: 'Checking' } as const

/** The channels of this Machine, whichever Machine the window shows. */
const here: typeof invoke = (channel, ...args) => invokeOn(null, channel, ...args)

export default function IntegrationsSection() {
  const [items, setItems] = useState<MachineIntegration[]>()
  const [accounts, setAccounts] = useState<IntegrationAccountChoice[]>([])
  const [dangling, setDangling] = useState<{ projectId: string; name: string; count: number }[]>([])
  const [setAside, setSetAside] = useState<string | null>(null)
  const signIns = useSignIns(here)
  const { goesOn, follow } = signIns
  const [problem, setProblem] = useState<string>()
  const [confirm, setConfirm] = useState<{ id: string; projects: string[] } | null>(null)

  /** The Integration whose new token is typed (worfy-polish ticket 525). */
  const [tokenFor, setTokenFor] = useState<Integration | null>(null)

  // Read again after a change: a new generation runs the effect once more.
  const [generation, setGeneration] = useState(0)
  const load = useCallback((): void => setGeneration((was) => was + 1), [])

  useEffect(() => {
    let active = true
    void invoke('integrations.machine').then((result) => {
      if (!active) return
      if (!result.ok) return setProblem(integrationReason('integrations.machine', result.error))
      setProblem(undefined)
      setItems(result.value.items)
      setAccounts(result.value.accounts ?? [])
      setDangling(result.value.dangling)
      setSetAside(result.value.setAside)
      // A sign-in started elsewhere goes on: its row shows it, and the list is read again when it ends.
      for (const { integration, signingIn, projects } of result.value.items) {
        const through = projects[0]?.id
        if (signingIn !== undefined && through !== undefined && !goesOn(integration.id)) void follow(through, integration.id, signingIn).then(load)
      }
    })
    return () => {
      active = false
    }
  }, [generation, goesOn, follow, load])

  const signOut = async (id: string): Promise<void> => {
    const result = await signIns.signOut(id, () => invoke('integrations.signOut', { id }))
    if (!result.ok) return setProblem(integrationReason('integrations.signOut', result.error))
    load()
  }
  const remove = async (id: string, confirmed: boolean): Promise<void> => {
    const result = await invoke('integrations.remove', { id, confirmed })
    if (!result.ok) return setProblem(integrationReason('integrations.remove', result.error))
    if (result.value.status === 'confirm') return setConfirm({ id, projects: result.value.projects })
    setConfirm(null)
    load()
  }
  const signIn = async (id: string, projectId: string, via: SignInVia = 'browser'): Promise<void> => {
    await signIns.signIn(projectId, id, via)
    load()
  }
  /**
   * «On in» or «Accounts» changed (worfy-mcp-accounts ticket 01): the row shows main's answer, and the Machine's list is
   * read again, since «Used in» follows «On in».
   */
  const changed = (channel: string, result: IpcResult<{ integration: Integration }>): void => {
    if (!result.ok) return setProblem(integrationReason(channel, result.error))
    setProblem(undefined)
    setItems((was) => was?.map((item) => (item.integration.id === result.value.integration.id ? { ...item, integration: result.value.integration } : item)))
    load()
  }
  const setOnIn = async (id: string, onIn: IntegrationOnIn): Promise<void> => changed('integrations.setOnIn', await invokeOn(null, 'integrations.setOnIn', { id, onIn }))
  const setAllowed = async (id: string, vendor: VendorId, allowed: IntegrationAccounts): Promise<void> => changed('integrations.setAccounts', await invokeOn(null, 'integrations.setAccounts', { id, vendor, accounts: allowed }))
  const cleanUp = async (): Promise<void> => {
    const result = await invoke('integrations.cleanUp')
    if (!result.ok) return setProblem(integrationReason('integrations.cleanUp', result.error))
    load()
  }

  return (
    <div className="w-int w-int--settings" data-testid="settings-integrations">
      <p className="w-int__lead">The accounts worfy signs in to, kept on this Machine. A Project turns each one on in Project settings → Integrations.</p>
      {items === undefined ? null : items.length === 0 ? (
        <p className="w-int__note" data-testid="settings-integrations-empty">
          No Integrations on this Machine yet: add one in a Project&apos;s settings.
        </p>
      ) : (
        <>
          {accountsHintNeeded(accounts) ? (
            <p className="w-int__note" data-testid="integration-accounts-hint">
              {ACCOUNTS_HINT}
            </p>
          ) : null}
          <ul className="w-int__rows">
            {items.map(({ integration, status, projects, kept }) => {
              const used = projects.filter((project) => project.enabled)
              const off = projects.filter((project) => !project.enabled)
              const everywhere = integrationOnIn(integration) === 'all'
              const signingIn = signIns.running[integration.id] !== undefined
              const newToken = secretFields(integration).length > 0 && (status.state === 'needs-sign-in' || status.state === 'error')
              const signsIn = integration.auth === 'oauth' && (status.state === 'needs-sign-in' || status.state === 'error')
              return (
                <li key={integration.id} className="w-int__mrow" data-testid="settings-integration" data-id={integration.id}>
                  <div className="w-int__main">
                    <div className="w-int__title">
                      <span className="w-int__label">{integration.label}</span>
                      <span className={`w-int__flag w-int__flag--${signingIn ? 'checking' : status.state}`} data-testid="settings-integration-status">
                        {signingIn ? 'Signing in' : STATUS_TEXT[status.state]}
                      </span>
                    </div>
                    <div className="w-int__sub">{serviceEntry(integration.service)?.name ?? integration.service}</div>
                    {status.state === 'error' ? (
                      <div className="w-int__sub w-int__sub--bad" data-testid="settings-integration-error">
                        {status.message}
                      </div>
                    ) : null}
                    {noAccountAllowed(integration, accounts) ? (
                      <div className="w-int__sub w-int__sub--bad" data-testid="settings-integration-no-account">
                        Not available to any account: tick one under Accounts.
                      </div>
                    ) : null}
                  </div>
                  <span className="w-int__acts">
                    {signsIn ? (
                      <Button
                        variant="primary"
                        disabled={used[0] === undefined || signingIn}
                        title={used[0] === undefined ? 'Turn it on in a Project first: a sign-in goes through a Project that uses it' : undefined}
                        onClick={() => (used[0] === undefined ? undefined : void signIn(integration.id, used[0].id))}
                      >
                        {signingIn ? 'Signing in…' : 'Sign in'}
                      </Button>
                    ) : null}
                    {newToken ? <Button onClick={() => setTokenFor(integration)}>New token…</Button> : null}
                    <Button disabled={status.state === 'needs-sign-in' && kept !== true} onClick={() => void signOut(integration.id)}>
                      Sign out
                    </Button>
                    <Button variant="danger" quiet onClick={() => void remove(integration.id, false)}>
                      Remove
                    </Button>
                  </span>
                  <SignInLines id={integration.id} signIns={signIns} machine={null} onUseWindow={() => (used[0] === undefined ? undefined : void signIn(integration.id, used[0].id, 'window'))} />
                  <IntegrationReach
                    integration={integration}
                    accounts={accounts}
                    usedIn={
                      <div data-testid="settings-integration-used">
                        {everywhere ? 'All Projects' : used.length === 0 ? 'Not used in any Project' : used.map((project) => project.name).join(', ')}
                        {off.length === 0 ? null : <div className="w-int__note">Off in {off.map((project) => project.name).join(', ')}</div>}
                      </div>
                    }
                    disabled={false}
                    onOnIn={(onIn) => void setOnIn(integration.id, onIn)}
                    onAccounts={(vendor, allowed) => void setAllowed(integration.id, vendor, allowed)}
                  />
                </li>
              )
            })}
          </ul>
        </>
      )}
      {tokenFor === null ? null : (
        <TokenDialog
          integration={tokenFor}
          onClose={() => setTokenFor(null)}
          onSignedIn={() => {
            setTokenFor(null)
            load()
          }}
          onKept={load}
        />
      )}
      {confirm === null ? null : (
        <div className="w-int__warnline" role="group" aria-label="Remove the Integration" data-testid="settings-integration-confirm">
          Remove {items?.find((item) => item.integration.id === confirm.id)?.integration.label} from this Machine? It is enabled in {confirm.projects.join(', ')}.
          <span className="w-int__acts">
            <Button variant="danger" onClick={() => void remove(confirm.id, true)}>
              Remove
            </Button>
            <Button onClick={() => setConfirm(null)}>Keep</Button>
          </span>
        </div>
      )}
      {dangling.length === 0 ? null : (
        <div className="w-int__warnline" data-testid="settings-integrations-dangling">
          {dangling.map((each) => `${each.name} (${each.count})`).join(', ')} still name{dangling.length === 1 ? 's' : ''} Integrations no longer on this Machine: a removal was cut short.
          <span className="w-int__acts">
            <Button onClick={() => void cleanUp()}>Clean up</Button>
          </span>
        </div>
      )}
      {setAside === null ? null : (
        <div className="w-int__warnline" data-testid="settings-integrations-set-aside">
          The list of Integrations on this Machine could not be read and was set aside as {setAside}. Clean up waits until a list reads again: until then nothing tells a Project&apos;s entry of a removed
          Integration from one of an Integration that is still here.
        </div>
      )}
      {problem === undefined ? null : (
        <p role="alert" className="w-int__error">
          {problem}
        </p>
      )}
    </div>
  )
}
