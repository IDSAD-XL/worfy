// The handler of the `epicReturns` domain (src/shared/ipc/epic-returns.ts; worfy-ticket-path ticket 06): the summary of
// an Epic's returns from the paths the app's one reader of Tickets' lives reads for it (readEpic of
// src/main/flight-recorder/ticket-path-reader.ts), when asked. Read-only (ADR-0002, ADR-0005): gh, git and the marks
// files are only read, and the summary is computed for each call, never stored (ADR-0092).
import { epicReturns } from '../../shared/flight-recorder/epic-returns'
import { epicReturnsRead, type EpicReturnsRead } from '../../shared/ipc/epic-returns'
import { appNow } from '../clock'
import type { EpicTicketPath, TicketPathReader } from '../flight-recorder/ticket-path-reader'
import { defineHandler, type HandlerModule } from './index'
import { sharedTicketPathReader } from './ticket-path'

/** The summary of the Epic over its Tickets' paths: those read are counted, the others named with their reason. */
export function summaryOf(epic: string, paths: readonly EpicTicketPath[], at: number): EpicReturnsRead {
  const read = paths.flatMap((item) => (item.state.state === 'read' ? [item.state] : []))
  return {
    epic,
    summary: epicReturns(read.map((state) => state.path)),
    failed: paths.flatMap((item) => (item.state.state === 'failed' ? [{ ticket: item.ticket, reason: item.state.reason }] : [])),
    problems: [...new Set(read.flatMap((state) => state.problems))],
    at,
  }
}

/** The handler over a reader; the app's (sharedTicketPathReader) when the module is loaded. */
export function epicReturnsHandlers(service: () => Promise<Pick<TicketPathReader, 'readEpic'>>): HandlerModule {
  return [defineHandler(epicReturnsRead, async ({ projectId, epic }) => summaryOf(epic, await (await service()).readEpic(projectId, epic), appNow()))]
}

export default epicReturnsHandlers(sharedTicketPathReader) satisfies HandlerModule
