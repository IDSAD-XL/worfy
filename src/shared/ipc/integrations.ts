// The `integrations` domain (worfy-integrations ticket 03; ADR-0111): the Integrations of this Machine and which of
// them a Project uses. Handled in src/main/ipc/integrations.ts.
//
// The marks follow where the secret goes (spec, "decided without the owner", 3): reading the list and the status is
// `project` `read` — a Linked machine with read-only access sees them, and they carry no secret (a key in the address, the
// arguments or the variables is hidden there too: src/main/integrations/private-parts.ts, worfy-polish ticket 523); turning an
// Integration on or off in a Project, its tools filter, «Available to Autopilot» and its label are `project`
// `write` — full access only, and so are Sign in with OAuth (ticket 05), whose browser or window opens on the Machine of
// the Project and whose answer carries no token, its «Open again» and its Cancel (worfy-polish ticket 364); Add integration, a secret and Remove are `local` — never open to a Linked machine,
// so no token crosses the link. The screen's own channels (worfy-integrations ticket 08) follow the same rule: the
// tools of an Integration are `project` `read`; Sign out, the Machine's whole list, its clean-up and the gh account's
// token are `local`. «On in» and «Accounts» (worfy-mcp-accounts ticket 01) are `project` `write`: a Linked machine with
// full access changes them; they carry no secret. Asking a row's server how it signs in, before Add
// (worfy-connector-catalogue ticket 02), is `local` as Add is. «Add to claude.ai» and its hint (worfy-mcp-accounts
// ticket 03) are `local`: the hint names who the Project's account is signed in as, and the action runs Claude Code
// and opens the browser of the Project's Machine.
import { z } from 'zod'
import { vendorIdSchema } from '../vendors/vendor'
import {
  integrationAccountsSchema,
  integrationAuthSchema,
  integrationIdSchema,
  integrationLabelSchema,
  integrationOnInSchema,
  integrationSchema,
  integrationSecretPartSchema,
  integrationSignInSchema,
  integrationStatusSchema,
  integrationToolsSchema,
  integrationTransportSchema,
  projectIntegrationSchema,
} from '../integrations/types'
import { invokeChannel } from './channels'

const projectIdSchema = z.string().min(1)

/**
 * A Vendor account of the Machine as «Accounts» offers it (worfy-mcp-accounts ticket 01): its id, Vendor and label —
 * `Default` for a first account with none — never who it is signed in as.
 */
export const integrationAccountChoiceSchema = z.object({ id: z.string().min(1), vendor: vendorIdSchema, label: z.string().min(1) })
export type IntegrationAccountChoice = z.infer<typeof integrationAccountChoiceSchema>

/**
 * An Integration of the Machine and how the Project uses it; `project` is null for one the Project never enabled and
 * that is not «On in: all» — one that is reads as the entry of a Project that has not touched it (projectEntryOf).
 * `blocked` — the Project's accounts, by Vendor and label, that «Accounts» does not allow (worfy-mcp-accounts ticket
 * 01): the Integration is off for that Vendor's Sessions of the Project. Absent from a Machine on a build before it.
 */
export const integrationListItemSchema = z.object({
  integration: integrationSchema,
  project: projectIntegrationSchema.nullable(),
  blocked: z.array(z.object({ vendor: vendorIdSchema, account: z.string().min(1) })).optional(),
})
export type IntegrationListItem = z.infer<typeof integrationListItemSchema>

/** Every Integration of the Machine, with the Project's entry for each, and the Machine's Vendor accounts. Writes nothing. */
export const integrationsList = invokeChannel(
  'integrations.list',
  z.object({ projectId: projectIdSchema }),
  z.object({ items: z.array(integrationListItemSchema), accounts: z.array(integrationAccountChoiceSchema).optional() }),
  'project',
  'read',
)

/** What «On in» and «Accounts» answer: the Integration as the Machine keeps it now. */
const integrationOutput = z.object({ integration: integrationSchema })

/**
 * «On in» of an Integration of the Machine (worfy-mcp-accounts ticket 01): Settings → Integrations names no Project, a
 * Project's Integrations — by a Linked machine with full access too (spec, story 16) — name theirs.
 */
export const integrationsSetOnIn = invokeChannel(
  'integrations.setOnIn',
  z.object({ projectId: projectIdSchema.optional(), id: integrationIdSchema, onIn: integrationOnInSchema }),
  integrationOutput,
  'project',
  'write',
)

/** «Accounts» of an Integration for one Vendor: All, or ids of that Vendor's accounts on the Machine. As integrations.setOnIn. */
export const integrationsSetAccounts = invokeChannel(
  'integrations.setAccounts',
  z.object({ projectId: projectIdSchema.optional(), id: integrationIdSchema, vendor: vendorIdSchema, accounts: integrationAccountsSchema }),
  integrationOutput,
  'project',
  'write',
)

/**
 * With «Sign-in needed»: whether something of a sign-in is kept all the same — an OAuth client, a refused token, one the
 * service has not answered for yet — which Sign out erases (worfy-polish ticket 330) and, of a token, Test asks about. Absent: nothing is, or the Machine's worfy is older.
 */
const keptField = z.boolean().optional()

/** Where the person signs in: the default browser of the Project's Machine, or a worfy window with cookies of its own. */
export const signInViaSchema = z.enum(['window', 'browser'])
export type SignInVia = z.infer<typeof signInViaSchema>

/** Why a sign-in ended when another screen asked for the other way: that one goes on, and a screen follows it. */
export const SIGN_IN_REPLACED = 'The sign-in was ended: another way to sign in was chosen.'

/** The answer to a screen that asks how a sign-in ended (`integrations.signInFollow`) when main knows of none. */
export const NO_SIGN_IN = 'no sign-in is open.'

/**
 * How long a check of the tools may take: a connection's `initialize` and its `tools/list`, 60 seconds each, the default
 * limit of the MCP SDK. A screen that asks over the link, which waits less, asks again until then (worfy-polish ticket 376).
 */
export const TOOLS_CHECK_MS = 120_000

/** The sign-in of the Integration that goes on now, whoever started it (worfy-polish ticket 364); absent: none does. */
const signingInField = signInViaSchema.optional()

/** Where each Integration the Project uses stands. Writes nothing. */
export const integrationsStatus = invokeChannel(
  'integrations.status',
  z.object({ projectId: projectIdSchema }),
  z.object({ statuses: z.array(z.object({ id: integrationIdSchema, status: integrationStatusSchema, kept: keptField, signingIn: signingInField })) }),
  'project',
  'read',
)

/** The Project's entry after a change. */
const projectEntryOutput = z.object({ project: projectIntegrationSchema })

/** Turns an Integration of the Machine on or off in the Project: the tick in Integrations. */
export const integrationsSetEnabled = invokeChannel(
  'integrations.setEnabled',
  z.object({ projectId: projectIdSchema, id: integrationIdSchema, enabled: z.boolean() }),
  projectEntryOutput,
  'project',
  'write',
)

/** The tools of the Integration the Project's Sessions get: All, Read only, or the ones named. */
export const integrationsSetTools = invokeChannel(
  'integrations.setTools',
  z.object({ projectId: projectIdSchema, id: integrationIdSchema, tools: integrationToolsSchema }),
  projectEntryOutput,
  'project',
  'write',
)

/** «Available to Autopilot» of the Integration in the Project. */
export const integrationsSetAutopilot = invokeChannel(
  'integrations.setAutopilot',
  z.object({ projectId: projectIdSchema, id: integrationIdSchema, autopilot: z.boolean() }),
  projectEntryOutput,
  'project',
  'write',
)

/** A new label for the Integration, on the whole Machine; one another Integration has is refused. */
export const integrationsRename = invokeChannel(
  'integrations.rename',
  z.object({ projectId: projectIdSchema, id: integrationIdSchema, label: integrationLabelSchema }),
  z.object({ integration: integrationSchema }),
  'project',
  'write',
)

/** Add integration: a new Integration of the Machine, enabled in the Project it was added from. */
export const integrationsAdd = invokeChannel(
  'integrations.add',
  z.object({
    projectId: projectIdSchema,
    /** A key of the catalogue, `custom` for a custom server. */
    service: z.string().min(1),
    label: integrationLabelSchema,
    auth: integrationAuthSchema,
    /** The custom server's address or command; a catalogue service has its own. */
    transport: integrationTransportSchema.optional(),
    headerName: z.string().optional(),
  }),
  z.object({ integration: integrationSchema, project: projectIntegrationSchema }),
  'local',
)

/**
 * How the server of a catalogue row signs in, as the server told (worfy-connector-catalogue ticket 02): `oauth` — it
 * answered 401 with its OAuth metadata and takes a client that registers itself; `bearer` — the token field; `none` —
 * it answered `initialize` without a token, a public server (ticket 06). `note` — why the token, when the server does
 * OAuth but only for the clients it knows; null otherwise.
 */
export const signInWaySchema = z.object({ auth: z.enum(['oauth', 'bearer', 'none']), note: z.string().nullable() })
export type SignInWay = z.infer<typeof signInWaySchema>

/**
 * Add integration of a row that does not say how it signs in (`authFrom: 'server'`, the rows from Claude plugins): main
 * asks the row's own address without a token. Writes nothing; `local`, as Add.
 */
export const integrationsSignInWay = invokeChannel('integrations.signInWay', z.object({ service: z.string().min(1) }), signInWaySchema, 'local')

/** Keeps a token, the OAuth client or a secret variable of the Integration; the answer is its status. */
export const integrationsSetSecret = invokeChannel(
  'integrations.setSecret',
  z.object({ id: integrationIdSchema, part: integrationSecretPartSchema, value: z.string().min(1) }),
  z.object({ status: integrationStatusSchema }),
  'local',
)

/**
 * Removes the Integration from the Machine, with its secrets, and from every Project. One another Project has
 * enabled needs `confirmed`: without it the answer names those Projects and nothing is removed. Without `projectId`
 * (Settings → Integrations) every Project that has it enabled is another one.
 */
export const integrationsRemove = invokeChannel(
  'integrations.remove',
  z.object({ projectId: projectIdSchema.optional(), id: integrationIdSchema, confirmed: z.boolean().optional() }),
  z.discriminatedUnion('status', [z.object({ status: z.literal('removed') }), z.object({ status: z.literal('confirm'), projects: z.array(z.string()) })]),
  'local',
)

/**
 * A tool of the service as the screen counts it, never its schema: its name, whether the service marks it read-only
 * (`readOnlyHint`; null — the service says nothing), and `size` — the length of the JSON of its name, description and
 * schema, the measure of the proxy's toolsCost (src/main/integrations/proxy.ts).
 */
export const integrationToolInfoSchema = z.object({ name: z.string().min(1), readOnly: z.boolean().nullable(), size: z.number().int().nonnegative() })
export type IntegrationToolInfo = z.infer<typeof integrationToolInfoSchema>

/**
 * The Integration's tools as the service lists them now (initialize and tools/list through the proxy, the Test of the
 * screen), before the Project's filter, and the status that answer left. `tools` is null when the service gave no list;
 * `hidden` — tools a Session's server left out for their too long full name. Asked by a window of this Machine it
 * records the answer about a kept token no check let in before; asked over the link it changes nothing (worfy-polish
 * ticket 356). `kept` — as integrations.status.
 */
export const integrationsTools = invokeChannel(
  'integrations.tools',
  z.object({ projectId: projectIdSchema, id: integrationIdSchema }),
  z.object({ status: integrationStatusSchema, kept: keptField, tools: z.array(integrationToolInfoSchema).nullable(), hidden: z.array(z.string()) }),
  'project',
  'read',
)

/** Sign out: every secret of the Integration leaves the secret store, and it needs sign-in. */
export const integrationsSignOut = invokeChannel('integrations.signOut', z.object({ id: integrationIdSchema }), z.object({ status: integrationStatusSchema }), 'local')

/** An Integration of the Machine for Settings → Integrations: its status and the Projects that have an entry for it. */
export const machineIntegrationSchema = z.object({
  integration: integrationSchema,
  status: integrationStatusSchema,
  kept: keptField,
  signingIn: signingInField,
  projects: z.array(z.object({ id: projectIdSchema, name: z.string(), enabled: z.boolean() })),
})
export type MachineIntegration = z.infer<typeof machineIntegrationSchema>

/**
 * Every Integration of the Machine and where it is used. `dangling` — the Projects whose settings still name an
 * Integration the Machine no longer has (a Remove cut short), with how many; integrations.cleanUp drops them. Writes nothing
 * but what reading the list does: a damaged file is set aside, and `setAside` names it.
 */
export const integrationsMachine = invokeChannel(
  'integrations.machine',
  z.void(),
  z.object({
    items: z.array(machineIntegrationSchema),
    dangling: z.array(z.object({ projectId: projectIdSchema, name: z.string(), count: z.number().int().positive() })),
    /** The file of the list set aside as unreadable (`integrations.json.unreadable-…`), while it is there; Clean up waits for it (ticket 09). */
    setAside: z.string().nullable(),
    /** The Machine's Vendor accounts, for «Accounts» (worfy-mcp-accounts ticket 01). */
    accounts: z.array(integrationAccountChoiceSchema).optional(),
  }),
  'local',
)

/** Drops from every Project's settings the entries of Integrations the Machine no longer has; the answer is how many. */
export const integrationsCleanUp = invokeChannel('integrations.cleanUp', z.void(), z.object({ removed: z.number().int().nonnegative() }), 'local')

/** The gh account's token offered to a GitHub Integration: the account and its scopes, never the token. */
export const ghTokenOfferSchema = z.object({ account: z.string(), scopes: z.array(z.string()).nullable(), warning: z.string() })

/** The offer of the Project's gh account's token for a GitHub Integration; null when the Project has no GitHub account. */
export const integrationsGhOffer = invokeChannel('integrations.ghOffer', z.object({ projectId: projectIdSchema }), z.object({ offer: ghTokenOfferSchema.nullable() }), 'local')

/** Signs the GitHub Integration in with a copy of the Project's gh account's token, checked like a typed one. */
export const integrationsGhSignIn = invokeChannel(
  'integrations.ghSignIn',
  z.object({ projectId: projectIdSchema, id: integrationIdSchema }),
  z.object({ status: integrationStatusSchema }),
  'local',
)

/** What a sign-in that succeeded answers. */
const signInOutput = z.object({ signIn: integrationSignInSchema })

/**
 * Sign in with OAuth (ticket 05): the default browser of this Machine (`via: 'browser'`, what every screen asks for;
 * worfy-polish ticket 364), or a worfy window with cookies of its own, for a second account of one service (`window`;
 * also without `via`, as a build before ticket 364 asks). Answers when the person has signed in — up to 10 minutes —
 * with what the sign-in shows, never a token. One goes on per Integration: the same `via` joins it and opens its page
 * again, the other one ends it. Only a person starts it: an unattended Session never calls it (ticket 09).
 */
export const integrationsSignIn = invokeChannel(
  'integrations.signIn',
  z.object({ projectId: projectIdSchema, id: integrationIdSchema, via: signInViaSchema.optional() }),
  signInOutput,
  'project',
  'write',
)

/**
 * How the sign-in that goes on ends, or the last one ended: for a screen that did not start it, and for a call the link
 * to the Machine cut short (worfy-polish ticket 376). Starts and opens nothing: `read`.
 */
export const integrationsSignInFollow = invokeChannel('integrations.signInFollow', z.object({ projectId: projectIdSchema, id: integrationIdSchema }), signInOutput, 'project', 'read')

/** «Open again»: the page of the sign-in that goes on in the browser, once more. `opened` — whether there was one. */
export const integrationsSignInOpenAgain = invokeChannel(
  'integrations.signInOpenAgain',
  z.object({ projectId: projectIdSchema, id: integrationIdSchema }),
  z.object({ opened: z.boolean() }),
  'project',
  'write',
)

/** Cancel of the sign-in that goes on: its window or its listener is closed by the answer. `cancelled` — whether there was one. */
export const integrationsSignInCancel = invokeChannel(
  'integrations.signInCancel',
  z.object({ projectId: projectIdSchema, id: integrationIdSchema }),
  z.object({ cancelled: z.boolean() }),
  'project',
  'write',
)

/**
 * The Claude account of a Project as «Add to claude.ai» names it (worfy-mcp-accounts ticket 03): the person finishes
 * on claude.ai under it. Its label (`Default` for a first account with none), and who it was confirmed signed in as —
 * null before the first confirmed sign-in. Personal data: `local` channels only, never in a log.
 */
export const claudeAiAccountSchema = z.object({ label: z.string().min(1), email: z.string().nullable(), organization: z.string().nullable() })
export type ClaudeAiAccount = z.infer<typeof claudeAiAccountSchema>

/**
 * Whether Add integration offers «Add to claude.ai» to the Project, and the Claude account it would go to: not to a
 * Project on Codex, whose Sessions no claude.ai connector reaches (spec, advisor's decision 7). Writes nothing, runs
 * nothing. `local`: it names who the account is signed in as.
 */
export const integrationsClaudeAi = invokeChannel(
  'integrations.claudeAi',
  z.object({ projectId: projectIdSchema }),
  z.object({ offered: z.boolean(), account: claudeAiAccountSchema }),
  'local',
)

/**
 * «Add to claude.ai» of a row «claude.ai only» (worfy-mcp-accounts ticket 03): main runs `claude mcp add --web <name>
 * <url>` with the folder of the Project's Claude account and opens the claude.ai page where the person clicks Connect
 * (`way: 'web'`); when the command refuses, the install link of a custom connector (`way: 'link'`), with `refusal` —
 * why. `url` — the page opened. Refused for a Project on Codex. `local`: it runs a program and opens the browser of
 * this Machine.
 */
export const integrationsAddToClaudeAi = invokeChannel(
  'integrations.addToClaudeAi',
  z.object({ projectId: projectIdSchema, service: z.string().min(1) }),
  z.object({ way: z.enum(['web', 'link']), url: z.string().min(1), refusal: z.string().nullable(), account: claudeAiAccountSchema }),
  'local',
)

declare module './channels' {
  interface IpcContract {
    'integrations.list': typeof integrationsList
    'integrations.status': typeof integrationsStatus
    'integrations.setEnabled': typeof integrationsSetEnabled
    'integrations.setTools': typeof integrationsSetTools
    'integrations.setAutopilot': typeof integrationsSetAutopilot
    'integrations.setOnIn': typeof integrationsSetOnIn
    'integrations.setAccounts': typeof integrationsSetAccounts
    'integrations.rename': typeof integrationsRename
    'integrations.add': typeof integrationsAdd
    'integrations.signInWay': typeof integrationsSignInWay
    'integrations.setSecret': typeof integrationsSetSecret
    'integrations.remove': typeof integrationsRemove
    'integrations.tools': typeof integrationsTools
    'integrations.signOut': typeof integrationsSignOut
    'integrations.machine': typeof integrationsMachine
    'integrations.cleanUp': typeof integrationsCleanUp
    'integrations.ghOffer': typeof integrationsGhOffer
    'integrations.ghSignIn': typeof integrationsGhSignIn
    'integrations.signIn': typeof integrationsSignIn
    'integrations.signInFollow': typeof integrationsSignInFollow
    'integrations.signInOpenAgain': typeof integrationsSignInOpenAgain
    'integrations.signInCancel': typeof integrationsSignInCancel
    'integrations.claudeAi': typeof integrationsClaudeAi
    'integrations.addToClaudeAi': typeof integrationsAddToClaudeAi
  }
}
