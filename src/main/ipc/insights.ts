// Handlers of the `insights` domain (src/shared/ipc/insights.ts; worfy-insights ticket 05) over the Insights of the running
// app (src/main/insights/). Of several windows one shows the notice: the first in front that asks, until it is closed, loads
// a page anew or goes behind without the person having seen it.
import { insightsChanged, insightsLastReport, insightsState, insightsTell, insightsTold, insightsTurn } from '../../shared/ipc/insights'
import { toEveryWindow } from '../broadcast'
import { clientOf, onNewDocument, type Client, type NavigatingClient } from '../clients'
import { appInsights, onInsightsChange } from '../insights'
import { NO_INSIGHTS, type Insights } from '../insights/service'
import { defineHandler, emit, type HandlerModule } from './index'

export function insightsHandlers(insights: () => Insights | null): HandlerModule {
  let teller: Client | null = null
  const followed = new WeakSet<Client>()
  const follow = (client: NavigatingClient): void => {
    if (followed.has(client)) return
    followed.add(client)
    onNewDocument(client, () => {
      if (teller === client) teller = null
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
  ]
}

onInsightsChange((state) => toEveryWindow((client) => emit(client, insightsChanged, state)))

export default insightsHandlers(appInsights)
