// Handlers of the `insights` domain (src/shared/ipc/insights.ts; worfy-insights ticket 05) over the Insights of the running
// app (src/main/insights/). Of several windows one shows the notice: the first in front that asks, until it is closed, loads
// a page anew or goes behind without the person having seen it. The lines of the toast «Fixed: …» (ticket 11) go to one window too:
// the first that asks, until the person has seen them or the window is closed or loads a page anew.
import { insightsChanged, insightsFixed, insightsFixedChanged, insightsFixedShown, insightsLastDiagnosis, insightsLastReport, insightsState, insightsTell, insightsTold, insightsTurn } from '../../shared/ipc/insights'
import { toEveryWindow } from '../broadcast'
import { clientOf, onNewDocument, type Client, type NavigatingClient } from '../clients'
import { appInsights, onFixedChange, onInsightsChange } from '../insights'
import type { FixedBatch } from '../insights/fixed/pick'
import { NO_INSIGHTS, type Insights } from '../insights/service'
import { defineHandler, emit, type HandlerModule } from './index'

export function insightsHandlers(insights: () => Insights | null): HandlerModule {
  let teller: Client | null = null
  let fixes: { client: Client; batch: FixedBatch } | null = null
  const followed = new WeakSet<Client>()
  const follow = (client: NavigatingClient): void => {
    if (followed.has(client)) return
    followed.add(client)
    onNewDocument(client, () => {
      if (teller === client) teller = null
      if (fixes?.client === client) fixes = null
    })
  }
  return [
    defineHandler(insightsState, () => insights()?.state() ?? NO_INSIGHTS),
    defineHandler(insightsTurn, (on) => insights()?.turn(on)),
    defineHandler(insightsTell, (asks, { event }) => {
      const client = clientOf(event)
      if (!asks) {
        if (teller !== client) return false
        teller = null
        // One that came in front meanwhile asked too early.
        insights()?.announce()
        return false
      }
      if (client === undefined || insights()?.state().toTell !== true) return false
      if (teller !== null && teller !== client && !teller.isDestroyed()) return false
      follow(client)
      teller = client
      return true
    }),
    defineHandler(insightsTold, () => {
      try {
        insights()?.tell()
      } catch (error) {
        // It could not be written, so the person has to be told once more, in whatever window.
        teller = null
        throw error
      }
    }),
    defineHandler(insightsLastReport, () => insights()?.lastSent() ?? null),
    defineHandler(insightsLastDiagnosis, () => insights()?.lastDiagnosis() ?? null),
    defineHandler(insightsFixed, (_, { event }) => {
      const client = clientOf(event)
      if (client === undefined || (fixes !== null && fixes.client !== client && !fixes.client.isDestroyed())) return null
      const batch = insights()?.fixed() ?? null
      fixes = batch === null ? null : { client, batch }
      if (batch === null) return null
      follow(client)
      return { id: batch.id, lines: batch.lines }
    }),
    defineHandler(insightsFixedShown, (id, { event }) => {
      if (fixes === null || fixes.client !== clientOf(event) || fixes.batch.id !== id) return
      // When this throws the window keeps them: no other one shows them in this run.
      insights()?.fixedShown(fixes.batch.groups)
      fixes = null
    }),
  ]
}

onInsightsChange((state) => toEveryWindow((client) => emit(client, insightsChanged, state)))

onFixedChange(() => toEveryWindow((client) => emit(client, insightsFixedChanged, undefined)))

export default insightsHandlers(appInsights)
