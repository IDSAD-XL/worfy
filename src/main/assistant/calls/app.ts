// The functions of worfy for the chat of the Assistant, in the running app (worfy-polish ticket 557): one ChatFunctions over
// the handlers of the app, one search over them, and the cards of the chat, kept in `<data folder>/assistant/
// change-cards.json` (ADR-0005). src/main/ipc/assistant-changes.ts hands the cards to the windows; the Session of the chat
// takes the server from functionsForChat().
import { BrowserWindow } from 'electron'
import { addClient, appWindowContents } from '../../broadcast'
import { appNow } from '../../clock'
import { appRemoteCalls, callOn } from '../../link/remote-calls'
import { appLinkService } from '../../link/service'
import { worfyFunctionsServer } from '../../mcp/calls-server'
import { projectStore } from '../../projects/store'
import { dataRoot } from '../../storage/paths'
import { claudeMcpServer, type ClaudeMcpServer } from '../../vendors/claude/mcp'
import { actionJournalFile, actionJournalPath } from '../actions/journal'
import { appAssistant } from '../session/app'
import { appAssistantWindow } from '../window/app'
import { ChatFunctions } from './calls'
import { ChangeCards } from './cards'
import { changeCardsFile, changeCardsPath } from './cards-file'
import { FunctionCatalog } from './catalog'

let functions: ChatFunctions | null = null
let catalog: FunctionCatalog | null = null
let cards: ChangeCards | null = null

/** The window a handler asks in: the focused one of worfy's own, else any open one. */
function openWindow(): object | null {
  const own = appWindowContents()
  const focused = BrowserWindow.getFocusedWindow()?.webContents
  return own.find((contents) => (contents as unknown) === focused) ?? own[0] ?? null
}

function appFunctions(): ChatFunctions {
  functions ??= new ChatFunctions({
    window: openWindow,
    listen: addClient,
    machines: () => {
      const calls = appRemoteCalls()
      const service = appLinkService()
      if (calls === undefined || service === undefined) return []
      // A phone answers no call: the chat is offered the computers.
      const known = new Map(calls.machines().map((machine) => [machine.id, machine]))
      return service.linkedComputers().flatMap(({ id, name }) => {
        const machine = known.get(id)
        return machine === undefined ? [] : [{ id, name, online: machine.online, sharing: machine.sharing, readOnly: machine.readOnly }]
      })
    },
    callOn,
  })
  return functions
}

function appCatalog(): FunctionCatalog {
  catalog ??= new FunctionCatalog(() => appFunctions().channels())
  return catalog
}

/** The cards of the chat, made on first use. */
export function appChangeCards(): ChangeCards {
  cards ??= new ChangeCards({
    functions: appFunctions(),
    about: (channel) => appCatalog().about(channel),
    store: changeCardsFile(changeCardsPath(dataRoot())),
    now: appNow,
    // Not one that waits for its turn: the card is of the answer under way.
    request: () => appAssistantWindow().view().conversation.findLast((message) => message.who === 'you' && message.waiting !== true)?.text ?? null,
    record: (line) => actionJournalFile(actionJournalPath(dataRoot()), appNow).append(line),
    localOnly: (id) => projectStore().list().some((project) => project.id === id && project.localOnly === true),
    tell: ({ at, text }) => {
      const assistant = appAssistant()
      if (assistant === null) return false
      assistant.tell({ at, reason: 'change', text })
      return true
    },
    say: (text) => appAssistantWindow().send(text),
    log: (message, error) => console.warn(message, error),
  })
  return cards
}

/** The server `worfy-functions` for one turn of the chat. */
export function functionsForChat(turn: string): Promise<ClaudeMcpServer> {
  return claudeMcpServer(worfyFunctionsServer({ catalog: appCatalog(), functions: appFunctions(), cards: appChangeCards(), turn }))
}
