// The functions of worfy for the chat of the Assistant, in the running app (worfy-polish ticket 557): one ChatFunctions over
// the handlers of the app, one search over them, and the cards of the chat, kept in `<data folder>/assistant/
// change-cards.json` (ADR-0005). src/main/ipc/assistant-changes.ts hands the cards to the windows; the Session of the chat
// takes the server from functionsForChat().
import { join } from 'node:path'
import { BrowserWindow } from 'electron'
import { appWindowContents } from '../../broadcast'
import { appNow } from '../../clock'
import { appRemoteCalls, callOn } from '../../link/remote-calls'
import { appLinkService } from '../../link/service'
import { worfyFunctionsServer } from '../../mcp/calls-server'
import { readJsonFile, writeJsonFile } from '../../storage/json-file'
import { dataRoot } from '../../storage/paths'
import { claudeMcpServer, type ClaudeMcpServer } from '../../vendors/claude/mcp'
import { actionJournalFile, actionJournalPath } from '../actions/journal'
import { appAssistant } from '../session/app'
import { appAssistantWindow } from '../window/app'
import { ChatFunctions } from './calls'
import { ChangeCards, changeCardsFileSchema, type ChangeCardsStore } from './cards'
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
    machines: () => {
      const calls = appRemoteCalls()
      const service = appLinkService()
      if (calls === undefined || service === undefined) return []
      const names = new Map(service.linkedMachines().map(({ id, name }) => [id, name]))
      return calls.machines().map(({ id, online, sharing, readOnly }) => ({ id, name: names.get(id) ?? id, online, sharing, readOnly }))
    },
    callOn,
  })
  return functions
}

function appCatalog(): FunctionCatalog {
  catalog ??= new FunctionCatalog(() => appFunctions().channels())
  return catalog
}

/** The file of the cards under worfy's data root. */
export const changeCardsPath = (root: string): string => join(root, 'assistant', 'change-cards.json')

/** The cards in `file`; an unreadable one is set aside by readJsonFile, and the cards start afresh. */
export const changeCardsFile = (file: string): ChangeCardsStore => ({
  read: () => readJsonFile(file, changeCardsFileSchema) ?? { cards: [], untold: [] },
  write: (state) => writeJsonFile(file, changeCardsFileSchema, state),
})

/** The cards of the chat, made on first use. */
export function appChangeCards(): ChangeCards {
  cards ??= new ChangeCards({
    functions: appFunctions(),
    about: (channel) => appCatalog().about(channel),
    store: changeCardsFile(changeCardsPath(dataRoot())),
    now: appNow,
    request: () => appAssistantWindow().view().conversation.findLast((message) => message.who === 'you')?.text ?? null,
    record: (line) => actionJournalFile(actionJournalPath(dataRoot()), appNow).append(line),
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
