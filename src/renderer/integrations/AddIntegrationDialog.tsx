// Add integration (worfy-integrations ticket 08; spec, the user's path through the screens, 2–5; the prototype Card of
// ticket 02). First the catalogue (src/shared/integrations/catalogue.ts) with the way each service signs in, under the
// Integrations of this Machine the Project does not use yet — «Use in this Project: <label> (used in N Projects)»
// turns one on without a second sign-in (Q2). Then the service's form: the Label, unique on the Machine; the way to
// sign in and its token (Atlassian: e-mail and API token, the admin's condition and the token page; GitHub: a
// personal access token or the Project's gh account's token, with its scopes); a custom server's address, or its
// command, arguments and variables, each variable with a Secret mark. Saving adds the Integration, keeps its secrets
// (the token is checked by main, ticket 04) and asks the service for its tools (ticket 06): the last step shows both.
//
// Only on the Project's own Machine: every channel here but the tools is `local` (spec, decided without the owner, 3).
// Sign in through the service's page (OAuth, worfy-integrations ticket 09): its way adds the Integration, then opens the
// service's page in the person's default browser (integrations.signIn; worfy-polish ticket 364), then asks for the tools
// as after a token; no token field for it. Meanwhile the form says where to finish it (SignInLines.tsx), and after a failure
// the last step offers a worfy window. Closed on the way, the window leaves the sign-in to the Integration's row.
//
// A row that does not say how it signs in (a row from Claude plugins, `authFrom: 'server'`; worfy-connector-catalogue
// ticket 02): the form asks main first (integrations.signInWay), and Add waits for the answer. A server that does OAuth
// gets its sign-in, with a token as the other way; one without OAuth gets the token field, the plugin's page as where
// to read about the token, and the reason when the server's OAuth lets in only the clients it knows. A sign-in such a
// server refused names the other ways: a token, or a Custom server. One that answered without a token (ticket 06) gets
// «No sign-in» alone: no token field, no sign-in window.
//
// The search (worfy-connector-catalogue ticket 03): a field over the name and the description of every row, on this
// computer, never the network (model.ts, catalogueView). worfy's checked list on top with no mark; the rows from Claude
// plugins under it, each marked «from Claude plugins»; Custom server stays whatever the search. The field stands under
// the title and stays there: the lists scroll between it and Cancel, as one area, and a new search starts them from the
// top (worfy-polish ticket 362). The Integrations of this Machine are searched too, by label and service; while a search
// is typed, a section it leaves empty has no heading.
//
// The address (worfy-connector-catalogue ticket 05; spec, decided without the owner, 4): a row from Claude plugins shows
// its server's address under its description, and its form the full address with the plugin's page, whatever the way
// to sign in. The rows of worfy's checked list show no address, as before.
//
// «claude.ai only» (worfy-mcp-accounts ticket 03; spec, advisor's decisions 6 and 7): under worfy's list, the services
// that are a claude.ai connector only — Slack first — each with «Add to claude.ai», the Claude account of the Project
// the connector goes to, and the link «Browse Claude Marketplace» (only a link). A Project on Codex is offered none of
// it: no claude.ai connector reaches a Codex Session (integrations.claudeAi answers `offered: false`).
//
// A form with something typed (worfy-polish ticket 448): Esc, Cancel and «← Catalogue» ask before they drop it, and a
// press outside the window does nothing. The token stays in the state of the form: no store, no log.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { CLAUDE_AI_ONLY, CLAUDE_MARKETPLACE_URL, type CatalogueEntry, type ClaudeAiOnlyEntry } from '../../shared/integrations/catalogue'
import { commandWords, splitCommand } from '../../shared/integrations/command-line'
import { serviceEntry } from '../../shared/integrations/plugin-catalogue'
import type { IntegrationAuth, IntegrationSecretPart, IntegrationStatus, IntegrationTransport } from '../../shared/integrations/types'
import type { ClaudeAiAccount, IntegrationListItem, MachineIntegration, SignInWay } from '../../shared/ipc/integrations'
import { invoke } from '../ipc'
import { DiscardQuestion } from '../projects/DiscardQuestion'
import { useDiscardQuestion, type DiscardQuestionState } from '../projects/useDiscardQuestion'
import { Button } from '../theme/Button'
import { Checkbox } from '../theme/kit/Checkbox'
import { Dialog } from '../theme/kit/Dialog'
import { RadioGroup, RadioOption } from '../theme/kit/RadioGroup'
import { SpinnerWords } from '../theme/kit/Spinner'
import { costText } from './cost'
import { AddToClaudeAi } from './dialogs'
import { addressProblem, basicPair, catalogueView, claudeAiAccountText, firstWay, keepSecrets, offered, pluginAddress, sameLabel, wayName } from './model'
import { integrationReason, useSignIns, type SignIns } from './sign-in'
import { SignInLines } from './SignInLines'

export interface AddIntegrationDialogProps {
  project: { id: string; name: string }
  /** integrations.list of the Project: every Integration of the Machine, with the Project's entry or null. */
  items: readonly IntegrationListItem[]
  /** integrations.machine: where each Integration is used. */
  machineItems: readonly MachineIntegration[]
  /** A service to open the form of at once («Add as integration» of From Claude Code). */
  service?: string | undefined
  onClose: () => void
  /** Something changed: the section reads the list again. */
  onDone: () => void
  /**
   * The Integration this window was adding is through its sign-in or its check, and the window is gone by then. `failed` —
   * why it did not go through, which this window would have shown; null when it did. `signInOf` — the Integration whose
   * sign-in it was: its row may have followed the same one.
   */
  onLate?: (failed: string | null, signInOf?: string) => void
  /**
   * The channels of the Project's Machine (IntegrationsSection's `call`): this Machine's bridge for its own Project,
   * also in a window of a Linked machine, where a bare `invoke` of a `project` channel goes to the window's Machine.
   */
  call?: typeof invoke
}

interface EnvRow {
  name: string
  value: string
  secret: boolean
}

/** Whether every word of the search `query` is in `text`, without case, as catalogueView. */
function found(query: string, text: string): boolean {
  const words = query.toLocaleLowerCase().split(/\s+/u).filter((word) => word !== '')
  return words.every((word) => text.toLocaleLowerCase().includes(word))
}

type Step =
  | { kind: 'catalogue' }
  | { kind: 'form'; entry: CatalogueEntry }
  | { kind: 'claude-ai'; entry: ClaudeAiOnlyEntry }
  | ({ kind: 'result' } & Added)

/** What the last step shows of the Integration added. */
interface Added {
  id: string
  label: string
  status: IntegrationStatus | null
  problem: string | null
  tools: string | null
}

export function AddIntegrationDialog({ project, items, machineItems, service, onClose, onDone, onLate, call = invoke }: AddIntegrationDialogProps) {
  const preset = service === undefined ? undefined : serviceEntry(service)
  const [step, setStep] = useState<Step>(preset === undefined ? { kind: 'catalogue' } : { kind: 'form', entry: preset })
  const titleId = useId()
  const signIns = useSignIns(call)
  const usedIn = (id: string): string[] =>
    machineItems
      .find((each) => each.integration.id === id)
      ?.projects.filter((each) => each.enabled)
      .map((each) => each.name) ?? []
  const [problem, setProblem] = useState<string>()
  const [query, setQuery] = useState('')
  const view = catalogueView(query)
  const reuse = items.filter(({ integration, project: own }) => own?.enabled !== true && found(query, `${integration.label} ${serviceEntry(integration.service)?.name ?? integration.service}`))
  /** Whether worfy's list has more for the search than Custom server, which always stays. */
  const worfyFound = query.trim() === '' || view.worfy.some((entry) => entry.server.kind !== 'custom')
  // The Claude account «Add to claude.ai» goes to, and whether the Project is offered it; null while asked or refused.
  const [claudeAi, setClaudeAi] = useState<{ offered: boolean; account: ClaudeAiAccount } | null>(null)
  const claudeAiShown = claudeAi?.offered === true ? CLAUDE_AI_ONLY.filter((entry) => found(query, `${entry.name} ${entry.hint}`)) : []

  useEffect(() => {
    let active = true
    void call('integrations.claudeAi', { projectId: project.id }).then((result) => {
      if (active && result.ok) setClaudeAi(result.value)
    })
    return () => {
      active = false
    }
  }, [call, project.id])

  /** What the form on screen holds: words not sent to main, or words it is adding; null without any. */
  const [typed, setTyped] = useState<Typed>(null)
  // Words main is adding are no edit to lose: the Integration goes on without the window (onLate).
  const question = useDiscardQuestion({ edited: typed === 'unsent', onClose })

  const toCatalogue = (): void => {
    // The window stays, so the question ends here.
    question.answerByEdit()
    setStep({ kind: 'catalogue' })
  }

  const search = useRef<HTMLInputElement>(null)
  const lists = useRef<HTMLDivElement>(null)
  // Back from a form by «← Catalogue», whose button is gone with the focus. On opening the Dialog moves it (initialFocus).
  useEffect(() => {
    if (step.kind === 'catalogue') search.current?.focus()
  }, [step.kind])

  const use = async (id: string): Promise<void> => {
    const result = await call('integrations.setEnabled', { projectId: project.id, id, enabled: true })
    if (!result.ok) return setProblem(integrationReason('integrations.setEnabled', result.error))
    onDone()
  }

  /** «Use a worfy window» after the sign-in in the browser failed: the last step shows how that one ended. */
  const inWindow = async (added: Added): Promise<void> => {
    const outcome = await signIns.signIn(project.id, added.id, 'window')
    if (outcome.state === 'signed-in') setStep({ kind: 'result', ...added, problem: null, status: { state: 'signed-in' }, ...(await checked(call, project.id, added.id)) })
    else if (outcome.state === 'failed') setStep({ kind: 'result', ...added, problem: outcome.reason })
  }

  return (
    <Dialog
      open
      onClose={question.close}
      closeOnBackdrop={typed === null}
      labelledBy={titleId}
      className={`w-int-dialog w-int-dialog--wide${step.kind === 'catalogue' ? ' w-int-dialog--catalogue' : ''}`}
      initialFocus={() => search.current}
      data-testid="add-integration"
    >
      <div className="w-int-dialog__head">
        {(step.kind === 'form' && preset === undefined) || step.kind === 'claude-ai' ? (
          <Button quiet onClick={() => question.leave(toCatalogue)}>
            ← Catalogue
          </Button>
        ) : null}
        <h3 id={titleId} className="w-int-dialog__title">
          {step.kind === 'form' || step.kind === 'claude-ai' ? step.entry.name : 'Add integration'}
        </h3>
        <span className="w-mono w-int__note">{project.name}</span>
      </div>
      {step.kind === 'catalogue' ? (
        // `data-claude-ai`: what main answered about «Add to claude.ai» — `asking` until then; a test waits for it.
        <div className="w-int-dialog__body" data-testid="add-integration-catalogue-step" data-claude-ai={claudeAi === null ? 'asking' : claudeAi.offered ? 'offered' : 'not-offered'}>
          <input
            ref={search}
            type="search"
            className="w-int-field__input w-int-catalogue__search"
            aria-label="Search the catalogue"
            placeholder="Search by name or description"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              if (lists.current !== null) lists.current.scrollTop = 0
            }}
            data-testid="add-integration-search"
          />
          <div ref={lists} className="w-int-catalogue__scroll" data-testid="add-integration-scroll">
            {reuse.length > 0 ? (
              <>
                <div className="w-int__sect">Already on this Machine</div>
                <ul className="w-int-reuse" data-testid="add-integration-reuse">
                  {reuse.map((item) => {
                    const projects = usedIn(item.integration.id)
                    return (
                      <li key={item.integration.id} className="w-int-reuse__row">
                        <span>
                          Use in this Project: <b>{item.integration.label}</b>{' '}
                          <span className="w-int__note">
                            (used in {projects.length} Project
                            {projects.length === 1 ? '' : 's'}
                            {projects.length > 0 ? `: ${projects.join(', ')}` : ''})
                          </span>
                        </span>
                        <Button onClick={() => void use(item.integration.id)}>Use in this Project</Button>
                      </li>
                    )
                  })}
                </ul>
              </>
            ) : null}
            {worfyFound ? <div className="w-int__sect">worfy</div> : null}
            <ul className="w-int-catalogue" data-testid="add-integration-catalogue">
              {view.worfy.map((entry) => (
                <CatalogueRow key={entry.key} entry={entry} onPick={() => setStep({ kind: 'form', entry })} />
              ))}
            </ul>
            {claudeAi?.offered === true && claudeAiShown.length > 0 ? (
              <>
                <div className="w-int__sect">claude.ai only</div>
                <ul className="w-int-catalogue" data-testid="add-integration-claude-ai">
                  {claudeAiShown.map((entry) => (
                    <li key={entry.key} className="w-int-reuse__row" data-key={entry.key}>
                      <span>
                        <span className="w-int-catalogue__name">{entry.name}</span> <span className="w-int__note">{entry.hint}</span>
                      </span>
                      <Button onClick={() => setStep({ kind: 'claude-ai', entry })} data-testid="add-integration-claude-ai-add">
                        Add to claude.ai
                      </Button>
                    </li>
                  ))}
                </ul>
                <p className="w-int__note" data-testid="add-integration-claude-ai-account">
                  Goes to the claude.ai account of {project.name}: <b>{claudeAiAccountText(claudeAi.account)}</b>. Finish on claude.ai as that account.{' '}
                  <Button variant="link" onClick={() => void invoke('shell.openExternal', { url: CLAUDE_MARKETPLACE_URL })} data-testid="add-integration-marketplace">
                    Browse Claude Marketplace
                  </Button>
                </p>
              </>
            ) : null}
            {view.plugins.length > 0 ? (
              <>
                <div className="w-int__sect">From Claude plugins</div>
                <ul className="w-int-catalogue w-int-catalogue--plugins" data-testid="add-integration-plugins">
                  {view.plugins.map((entry) => (
                    <CatalogueRow key={entry.key} entry={entry} onPick={() => setStep({ kind: 'form', entry })} />
                  ))}
                </ul>
              </>
            ) : null}
            {!worfyFound && view.plugins.length === 0 && claudeAiShown.length === 0 && reuse.length === 0 ? (
              <p className="w-int__note" data-testid="add-integration-nothing">
                Nothing in the catalogue matches «{query.trim()}». Custom server takes any address.
              </p>
            ) : null}
          </div>
          {problem === undefined ? null : (
            <p role="alert" className="w-int__error">
              {problem}
            </p>
          )}
          <div className="w-int-dialog__foot">
            <Button onClick={onClose}>Cancel</Button>
          </div>
        </div>
      ) : step.kind === 'claude-ai' ? (
        claudeAi === null ? null : <AddToClaudeAi entry={step.entry} project={project} account={claudeAi.account} call={call} onClose={onClose} />
      ) : step.kind === 'form' ? (
        <ServiceForm entry={step.entry} project={project} labels={items.map((item) => item.integration.label)} question={question} onTyped={setTyped} onAdded={(result) => setStep({ kind: 'result', ...result })} onLate={onLate} call={call} signIns={signIns} />
      ) : (
        <div className="w-int-dialog__body" data-testid="add-integration-result">
          <p className="w-int__note">
            <b>{step.label}</b> is on this Machine and enabled in {project.name}.
          </p>
          {signIns.running[step.id] !== undefined ? null : (
            <p data-testid="add-integration-result-status" data-status={step.status?.state ?? 'none'}>
              {step.problem ?? (step.status === null ? null : whyNot(step.status)) ?? `Signed in${step.tools === null ? '' : ` · ${step.tools}`}`}
            </p>
          )}
          <SignInLines id={step.id} signIns={signIns} machine={null} reason={false} onUseWindow={() => void inWindow(step)} />
          <div className="w-int-dialog__foot">
            <Button variant="primary" onClick={onDone} data-testid="add-integration-done">
              Done
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  )
}

/**
 * A row of the catalogue: its name and description, then its ways to sign in, or, for a row from Claude plugins, its
 * mark and its server's address as the plugin wrote it (worfy-connector-catalogue ticket 05; spec, decided without the
 * owner, 4: name, address and description unchanged).
 */
function CatalogueRow({ entry, onPick }: { entry: CatalogueEntry; onPick: () => void }) {
  const address = pluginAddress(entry)
  return (
    <li>
      <button type="button" className="w-int-catalogue__item" onClick={onPick} data-key={entry.key}>
        <span className="w-int-catalogue__name">{entry.name}</span>
        <span className="w-int__note w-int-catalogue__hint">{entry.hint}</span>
        {address === null ? null : (
          <span className="w-mono w-int__note w-int-catalogue__address" title={address} data-testid="add-integration-row-address">
            {address}
          </span>
        )}
        {entry.source === 'claude-plugins' ? (
          <span className="w-int-catalogue__ways w-int-catalogue__source">from Claude plugins</span>
        ) : (
          <span className="w-int-catalogue__ways">
            {entry.auth
              .map((auth) => (auth === 'oauth' ? 'Sign in' : auth === 'none' ? null : 'API token'))
              .filter((way, index, all) => way !== null && all.indexOf(way) === index)
              .join(' · ')}
          </span>
        )}
        {entry.mayRefuse === null ? null : <span className="w-int__note">{entry.mayRefuse}</span>}
      </button>
    </li>
  )
}

/** See `typed` of AddIntegrationDialog. */
type Typed = 'unsent' | 'sent' | null

interface ServiceFormProps {
  entry: CatalogueEntry
  project: { id: string; name: string }
  labels: readonly string[]
  /** The window's question before it drops what is typed: its `close` is Cancel of the form. */
  question: DiscardQuestionState
  onTyped: (typed: Typed) => void
  onAdded: (result: Added) => void
  onLate: AddIntegrationDialogProps['onLate']
  call: typeof invoke
  signIns: SignIns
}

/** What a failed sign-in of a row that does not say how it signs in adds: the ways left. */
const OTHER_WAYS = 'The server may let in only the clients it knows: Remove this Integration and add it again with a token, or as a Custom server.'

/** Why the sign-in did not hold by its status; null when it did. */
function whyNot(status: IntegrationStatus): string | null {
  if (status.state === 'error') return `The service answered: ${status.message}`
  return status.state === 'needs-sign-in' ? 'Sign-in needed: the service did not take the sign-in.' : null
}

/** The status and the price of the tools of an Integration whose sign-in held; nothing when the check itself failed. */
async function checked(call: typeof invoke, projectId: string, id: string): Promise<Partial<Pick<Added, 'status' | 'tools'>>> {
  const listed = await call('integrations.tools', { projectId, id })
  if (!listed.ok) return {}
  return { status: listed.value.status, tools: listed.value.tools === null ? null : costText(listed.value.tools, 'all') }
}

function ServiceForm({ entry, project, labels, question, onTyped, onAdded, onLate, call, signIns }: ServiceFormProps) {
  const { asking, close, keep, discard, answerByEdit, cancelButton } = question
  /** Told once this window is gone: `why` with the label, which main has put before some errors itself. */
  const late = (why: string | null, signInOf?: string): void => onLate?.(why === null || why.startsWith(label.trim()) ? why : `${label.trim()}: ${why}`, signInOf)
  const fromServer = entry.authFrom === 'server'
  const address = pluginAddress(entry)
  // The way the server told (integrations.signInWay); null while main asks it.
  const [told, setTold] = useState<SignInWay | null>(null)
  const ways: IntegrationAuth[] = fromServer ? (told === null ? [] : told.auth === 'oauth' ? ['oauth', 'bearer'] : [told.auth]) : offered(entry)
  const custom = entry.server.kind === 'custom'
  const [label, setLabel] = useState(entry.defaultLabel)
  const [auth, setAuth] = useState<IntegrationAuth | 'gh'>(firstWay(ways))
  const [email, setEmail] = useState('')
  const [token, setToken] = useState('')
  const [headerName, setHeaderName] = useState('Authorization')
  const [kind, setKind] = useState<'http' | 'stdio'>('http')
  const [url, setUrl] = useState('')
  const [command, setCommand] = useState('')
  const [args, setArgs] = useState('')
  const [env, setEnv] = useState<EnvRow[]>([])
  const [gh, setGh] = useState<{ account: string; warning: string } | null>(null)
  /** Why the gh account's token cannot be offered. */
  const [ghProblem, setGhProblem] = useState<string | null>(null)
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState(false)
  /** The Integration whose sign-in this form runs, once it is added. */
  const [signing, setSigning] = useState<string | null>(null)
  const id = useId()
  // The window closed under a running sign-in or check (Esc, Cancel, a press outside): submit() goes on without it.
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])

  // The Project's gh account, offered for GitHub (ticket 04): asked once, never its token.
  useEffect(() => {
    if (entry.key !== 'github') return
    let active = true
    void call('integrations.ghOffer', { projectId: project.id }).then((result) => {
      if (!active) return
      if (result.ok) setGh(result.value.offer)
      else setGhProblem(integrationReason('integrations.ghOffer', result.error))
    })
    return () => {
      active = false
    }
  }, [call, entry.key, project.id])

  // A row that does not say how it signs in: its server is asked once, without a token. A failure to ask leaves the token.
  useEffect(() => {
    if (!fromServer) return
    let active = true
    void call('integrations.signInWay', { service: entry.key }).then((result) => {
      if (!active) return
      const way: SignInWay = result.ok ? result.value : { auth: 'bearer', note: integrationReason('integrations.signInWay', result.error) }
      setTold(way)
      setAuth(way.auth)
    })
    return () => {
      active = false
    }
  }, [call, entry.key, fromServer])

  // Typed words only: a way to sign in or a kind of server picked is one press to pick again.
  const edited =
    label !== entry.defaultLabel || headerName !== 'Authorization' || [email, token, url, command, args].some((text) => text !== '') || env.some((row) => row.name !== '' || row.value !== '')
  const typed: Typed = !edited ? null : busy ? 'sent' : 'unsent'
  useEffect(() => {
    onTyped(typed)
    return () => {
      onTyped(null)
    }
  }, [onTyped, typed])

  const taken = labels.find((other) => sameLabel(other, label))
  const stdio = custom && kind === 'stdio'
  const authNow: IntegrationAuth = auth === 'gh' ? 'bearer' : stdio ? 'none' : auth
  const urlProblem = custom && kind === 'http' && url !== '' ? addressProblem(url) : null

  /** A whole line pasted as the command: worfy starts the command by its name, so it would find no such program. */
  const line = stdio ? splitCommand(command) : null
  const argsField = useRef<HTMLInputElement>(null)
  const moveArguments = (whole: { command: string; args: string }): void => {
    setCommand(whole.command)
    setArgs([whole.args, args.trim()].filter((part) => part !== '').join(' '))
    // The button goes with the line: the focus stays on what it moved.
    argsField.current?.focus()
  }

  const submit = async (): Promise<void> => {
    if (label.trim() === '') return setProblem('Needs a label.')
    if (taken !== undefined) return setProblem(`${taken} is already on this Machine. Labels are unique on the Machine.`)
    let transport: IntegrationTransport | undefined
    if (custom && kind === 'http') {
      const bad = addressProblem(url)
      if (bad !== null) return setProblem(bad)
      transport = { kind: 'http', url: url.trim() }
    }
    if (stdio) {
      if (command.trim() === '') return setProblem('Needs the command.')
      const named = env.filter((row) => row.name.trim() !== '')
      if (named.some((row) => !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(row.name.trim()))) return setProblem('A variable name is letters, digits and _, not starting with a digit.')
      transport = {
        kind: 'stdio',
        command: command.trim(),
        args: commandWords(args),
        env: Object.fromEntries(named.filter((row) => !row.secret).map((row) => [row.name.trim(), row.value])),
        secretEnv: named.filter((row) => row.secret).map((row) => row.name.trim()),
      }
    }
    const secrets: { part: IntegrationSecretPart; value: string }[] = []
    if (authNow === 'basic') {
      const pair = basicPair(email, token)
      if ('problem' in pair) return setProblem(pair.problem)
      secrets.push({ part: 'access', value: pair.value })
    } else if ((authNow === 'bearer' || authNow === 'header') && auth !== 'gh') {
      if (token.trim() === '') return setProblem('Needs the token.')
      secrets.push({ part: 'access', value: token.trim() })
    }
    if (authNow === 'header' && !/^[A-Za-z0-9-]+$/u.test(headerName)) return setProblem('A header name is letters, digits and -.')
    if (stdio) {
      for (const row of env.filter((each) => each.secret && each.name.trim() !== '')) {
        if (row.value.trim() === '') return setProblem(`Needs the value of ${row.name.trim()}.`)
        secrets.push({ part: `env:${row.name.trim()}`, value: row.value.trim() })
      }
    }
    setProblem(undefined)
    setBusy(true)
    const added = await call('integrations.add', {
      projectId: project.id,
      service: entry.key,
      label: label.trim(),
      auth: authNow,
      ...(transport === undefined ? {} : { transport }),
      ...(authNow === 'header' ? { headerName } : {}),
    })
    if (!added.ok) {
      const reason = integrationReason('integrations.add', added.error)
      if (gone.current) return late(reason)
      setBusy(false)
      return setProblem(reason)
    }
    const integrationId = added.value.integration.id
    let status: IntegrationStatus | null = null
    let failed: string | null = null
    if (auth === 'gh') {
      const signed = await call('integrations.ghSignIn', { projectId: project.id, id: integrationId })
      if (signed.ok) status = signed.value.status
      else failed = integrationReason('integrations.ghSignIn', signed.error)
    } else if (authNow === 'oauth') {
      // The service's page in the browser; a sign-in that did not finish leaves the Integration added, needing one.
      setSigning(integrationId)
      const signed = await signIns.signIn(project.id, integrationId, 'browser')
      if (signed.state === 'signed-in') status = { state: 'signed-in' }
      else if (signed.state === 'cancelled') failed = 'The sign-in was cancelled. Sign in from its row when you are ready.'
      else failed = fromServer ? `${signed.reason} ${OTHER_WAYS}` : signed.reason
    } else if (secrets.length > 0) {
      const kept = await keepSecrets(integrationId, secrets)
      if ('problem' in kept) failed = kept.problem
      else status = kept.status
    } else status = { state: 'signed-in' }
    // The window is gone: the section tells a failure, reads the list again and asks for the tools itself.
    if (gone.current) return late(failed ?? (status === null ? null : whyNot(status)), authNow === 'oauth' ? integrationId : undefined)
    let tools: string | null = null
    // The tools are asked only of an Integration whose sign-in held: nothing starts after a failure.
    if (failed === null && status?.state !== 'needs-sign-in') {
      const found = await checked(call, project.id, integrationId)
      status = found.status ?? status
      tools = found.tools ?? null
    }
    setBusy(false)
    onAdded({ id: integrationId, label: label.trim(), status, problem: failed, tools })
  }

  const field = (key: string, text: string, input: ReactNode, help?: ReactNode) => (
    <div className="w-int-field" key={key}>
      <label htmlFor={`${id}-${key}`} className="w-int-field__label">
        {text}
      </label>
      {input}
      {help === undefined ? null : <span className="w-int__note">{help}</span>}
    </div>
  )

  return (
    <div className="w-int-dialog__body" data-testid="add-integration-form" data-key={entry.key} onChange={answerByEdit}>
      <span className="w-int__note">{entry.hint}</span>
      {address === null ? null : (
        // Where worfy will connect, in full, with the plugin the row comes from (worfy-connector-catalogue ticket 05).
        <span className="w-int__note" data-testid="add-integration-address">
          Server: <span className="w-mono w-int__address" data-testid="add-integration-address-url">{address}</span>
          {entry.pluginUrl === null ? null : (
            <>
              {' · '}
              <Button variant="link" onClick={() => void invoke('shell.openExternal', { url: entry.pluginUrl ?? '' })}>
                Plugin page
              </Button>
            </>
          )}
        </span>
      )}
      {entry.mayRefuse === null ? null : <span className="w-int__note">{entry.mayRefuse}</span>}
      {field(
        'label',
        'Label',
        <input id={`${id}-label`} className="w-int-field__input" value={label} aria-invalid={taken !== undefined} onChange={(event) => setLabel(event.target.value)} />,
        taken !== undefined ? <span className="w-int__error">{taken} is already on this Machine. Labels are unique on the Machine.</span> : 'Unique on this Machine: «Jira — client A».',
      )}
      {custom ? (
        <RadioGroup className="w-int-field" aria-label="Server" value={kind} onValueChange={setKind}>
          <span className="w-int-field__label">Server</span>
          <RadioOption value="http">Address (streamable HTTP)</RadioOption>
          <RadioOption value="stdio">Command worfy starts (stdio)</RadioOption>
        </RadioGroup>
      ) : null}
      {custom && kind === 'http'
        ? field(
            'url',
            'Address',
            <input id={`${id}-url`} className="w-int-field__input w-mono" value={url} placeholder="https://…" aria-invalid={urlProblem !== null} onChange={(event) => setUrl(event.target.value)} />,
            urlProblem ?? 'worfy holds the connection; Sessions get worfy’s server under the label’s name.',
          )
        : null}
      {stdio ? (
        <>
          {field(
            'command',
            'Command',
            <>
              <input id={`${id}-command`} className="w-int-field__input w-mono" value={command} aria-describedby={line === null ? undefined : `${id}-line`} onChange={(event) => setCommand(event.target.value)} />
              {line === null ? null : (
                <span className="w-int__warn" data-testid="add-integration-whole-line">
                  <span id={`${id}-line`}>Command takes the program alone; what stands after it goes in Arguments.</span>{' '}
                  <Button variant="link" onClick={() => moveArguments(line)}>
                    Move to Arguments
                  </Button>
                </span>
              )}
            </>,
            'worfy starts the process itself; secrets go into its environment, never into its arguments.',
          )}
          {field(
            'args',
            'Arguments',
            <input ref={argsField} id={`${id}-args`} className="w-int-field__input w-mono" value={args} onChange={(event) => setArgs(event.target.value)} />,
            'Separated by spaces. One with a space in it goes in quotes.',
          )}
          <div className="w-int-field" aria-label="Environment variables" role="group">
            <span className="w-int-field__label">Environment variables</span>
            {env.map((row, index) => (
              <div key={index} className="w-int-env">
                <input
                  className="w-int-field__input w-mono"
                  aria-label="Variable name"
                  value={row.name}
                  onChange={(event) => setEnv(env.map((each, at) => (at === index ? { ...each, name: event.target.value } : each)))}
                />
                <input
                  className="w-int-field__input w-mono"
                  aria-label={`Value of ${row.name || 'the variable'}`}
                  type={row.secret ? 'password' : 'text'}
                  autoComplete="off"
                  value={row.value}
                  onChange={(event) => setEnv(env.map((each, at) => (at === index ? { ...each, value: event.target.value } : each)))}
                />
                <Checkbox checked={row.secret} onCheckedChange={(secret) => setEnv(env.map((each, at) => (at === index ? { ...each, secret } : each)))}>
                  Secret
                </Checkbox>
                <Button quiet aria-label={`Remove ${row.name || 'the variable'}`} onClick={() => setEnv(env.filter((_each, at) => at !== index))}>
                  ×
                </Button>
              </div>
            ))}
            <Button quiet onClick={() => setEnv([...env, { name: '', value: '', secret: false }])}>
              Add variable
            </Button>
            <span className="w-int__note">A value marked Secret goes to worfy’s secret store, not to the Integration’s list.</span>
          </div>
        </>
      ) : (
        <RadioGroup className="w-int-field" aria-label="Sign-in" value={auth} onValueChange={setAuth}>
          <span className="w-int-field__label">Sign-in</span>
          {fromServer && told === null ? (
            <span className="w-int__note" data-testid="add-integration-asking">
              <SpinnerWords>Asking the server how it signs in…</SpinnerWords>
            </span>
          ) : null}
          {ways.map((way) => (
            <RadioOption key={way} value={way}>
              {wayName(entry, way)}
            </RadioOption>
          ))}
          {gh === null ? null : <RadioOption value="gh">The token of the gh account {gh.account}</RadioOption>}
          {auth === 'gh' && gh !== null ? (
            <span className="w-int__warn" data-testid="add-integration-gh-warning">
              {gh.warning}
            </span>
          ) : null}
          {ghProblem === null ? null : (
            <span className="w-int__warn" data-testid="add-integration-gh-problem">
              The token of the gh account cannot be offered: {ghProblem}
            </span>
          )}
          {told?.note == null ? null : (
            <span className="w-int__warn" data-testid="add-integration-way-note">
              {told.note}
            </span>
          )}
        </RadioGroup>
      )}
      {authNow === 'header' && !stdio
        ? field('header', 'Header name', <input id={`${id}-header`} className="w-int-field__input w-mono" value={headerName} onChange={(event) => setHeaderName(event.target.value)} />)
        : null}
      {authNow === 'basic'
        ? field('email', 'E-mail', <input id={`${id}-email`} className="w-int-field__input" value={email} placeholder="you@example.com" onChange={(event) => setEmail(event.target.value)} />)
        : null}
      {!stdio && auth !== 'gh' && authNow !== 'none' && authNow !== 'oauth'
        ? field(
            'token',
            authNow === 'header' ? `${headerName || 'Header'} value` : 'API token',
            <input
              id={`${id}-token`}
              className="w-int-field__input w-mono"
              type="password"
              autoComplete="off"
              value={token}
              placeholder="Paste the token"
              onChange={(event) => setToken(event.target.value)}
            />,
            <>
              {entry.tokenHint ?? 'The value goes to worfy’s secret store.'}
              {entry.tokenUrl === null ? null : (
                <>
                  {' '}
                  <Button variant="link" onClick={() => void invoke('shell.openExternal', { url: entry.tokenUrl ?? '' })}>
                    Where to get a token
                  </Button>
                </>
              )}
            </>,
          )
        : null}
      {entry.tokenNote !== null && (authNow === 'basic' || authNow === 'bearer') && auth !== 'gh' ? (
        <span className="w-int__warn" data-testid="add-integration-token-note">
          {entry.tokenNote.text}{' '}
          <Button variant="link" onClick={() => void invoke('shell.openExternal', { url: entry.tokenNote?.url ?? '' })}>
            How to turn it on
          </Button>
        </span>
      ) : null}
      {problem === undefined ? null : (
        <p role="alert" className="w-int__error" data-testid="add-integration-problem">
          {problem}
        </p>
      )}
      {/* There before the sign-in too: its live region tells what changes in it. */}
      <SignInLines id={signing ?? ''} signIns={signIns} machine={null} onUseWindow={() => undefined} />
      <div className="w-int-dialog__foot">
        {asking ? (
          <DiscardQuestion onKeep={keep} onDiscard={discard} Answer={Button} />
        ) : (
          <>
            {/* The sign-in has a Cancel of its own; closed, the window leaves it to the Integration's row. */}
            <Button ref={cancelButton} onClick={close}>
              {signing === null ? 'Cancel' : 'Close'}
            </Button>
            <Button variant="primary" disabled={busy || (fromServer && told === null)} onClick={() => void submit()} data-testid="add-integration-save">
              {authNow === 'oauth' ? (busy ? 'Signing in…' : wayName(entry, 'oauth')) : busy ? 'Checking…' : 'Add'}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
