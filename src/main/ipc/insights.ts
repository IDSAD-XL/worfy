// Handlers of the `insights` domain (src/shared/ipc/insights.ts; worfy-insights ticket 05) over the Insights of the running
// app (src/main/insights/). Of several windows one shows the notice: the first in front that asks, until it is closed or
// loads a page anew without the person having seen it.
import { insightsChanged, insightsLastReport, insightsState, insightsTell, insightsTold } from '../../shared/ipc/insights'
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
    defineHandler(insightsTell, (_input, { event }) => {
      const client = clientOf(event)
      if (client === undefined || insights()?.state().toTell !== true) return false
      if (teller !== null && teller !== client && !teller.isDestroyed()) return false
      follow(client)
      teller = client
      return true
    }),
    defineHandler(insightsTold, () => insights()?.tell()),
    defineHandler(insightsLastReport, () => insights()?.lastSent() ?? null),
  ]
}

onInsightsChange((state) => toEveryWindow((client) => emit(client, insightsChanged, state)))

export default insightsHandlers(appInsights)
