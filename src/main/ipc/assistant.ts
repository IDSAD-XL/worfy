// Handlers of the `assistant` domain (src/shared/ipc/assistant.ts; worfy-assistant ticket 14). A client (src/main/clients.ts)
// that opens the view gets the whole view again on `assistant.changed` after every change, until it is destroyed. Each
// click is the section's own function in main (src/main/assistant/window/view.ts), which refuses, with the reason, an
// item or a message that is no longer there. A window that opens the view follows the section: a clicked notification
// reveals the section in it (AssistantReveal). Settings → Assistant (ticket 15) reads its view and changes the duties
// and the checks through AssistantSettingsPanel (src/main/assistant/settings/app.ts); Apply and Undo (ticket 25) under a
// card «before → after» are the section's own functions. `assistant.waiting` is the one channel a Linked machine reaches (worfy-assistant
// ticket 18): it reads what waits here, and the link adapter answers it by the caller's access level. The texts of the items
// go there masked, by the table of the Session an item is about or by the Project's detectors (worfy-polish ticket 290).
import {
  assistantAnswer,
  assistantApply,
  assistantCardClosed,
  assistantChanged,
  assistantCheckNow,
  assistantConfigureDuty,
  assistantDismissProposal,
  assistantForgetRule,
  assistantItem,
  assistantNewChat,
  assistantOffer,
  assistantOpen,
  assistantPauseAfter,
  assistantRate,
  assistantResumeDuty,
  assistantSend,
  assistantSettings,
  assistantShown,
  assistantSnooze,
  assistantStart,
  assistantSummary,
  assistantUndo,
  assistantWaiting,
} from '../../shared/ipc/assistant'
import { sharedRegistry } from '../agent/app-registry'
import { linkedAnswer, maskedQuote, type MaskedSessions } from '../agent/client-events'
import { appAssistantIntro } from '../assistant/intro/app'
import type { AssistantIntro } from '../assistant/intro/intro'
import { appAssistantSettings, type AssistantSettingsPanel } from '../assistant/settings/app'
import { appAssistantSummary } from '../assistant/summary/app'
import type { SummaryTeller } from '../assistant/summary/teller'
import { appAssistantReveal, appAssistantWindow } from '../assistant/window/app'
import type { AssistantReveal } from '../assistant/window/reveal'
import type { AssistantWindow } from '../assistant/window/view'
import { clientOf, onPageGone, type Client, type NavigatingClient } from '../clients'
import { isRemoteCall } from '../link/caller'
import { defineHandler, emit, type HandlerModule } from './index'

/**
 * The handlers over a section; tests pass their own, their own reveal of a clicked notification, their own Settings →
 * Assistant, their own introduction (worfy-assistant ticket 16) and their own writer of the text of Summary (worfy-polish 370).
 */
export function assistantHandlers(
  section: () => AssistantWindow,
  reveal: () => AssistantReveal<Client> = appAssistantReveal,
  settings: () => AssistantSettingsPanel = appAssistantSettings,
  intro: () => Pick<AssistantIntro, 'answer'> = appAssistantIntro,
  sessions: () => MaskedSessions = sharedRegistry,
  summary: () => Pick<SummaryTeller, 'open' | 'close' | 'again'> | null = appAssistantSummary,
): HandlerModule {
  const subscribed = new WeakSet<Client>()
  return [
    defineHandler(assistantOpen, (_input, { event }) => {
      const client = clientOf(event)
      if (client !== undefined && !subscribed.has(client) && !client.isDestroyed()) {
        subscribed.add(client)
        const unsubscribe = section().subscribe(() => {
          if (!client.isDestroyed()) emit(client, assistantChanged, section().view())
        })
        const unfollow = reveal().follow(client)
        onPageGone(client as NavigatingClient, () => summary()?.close(client))
        client.once('destroyed', () => {
          unsubscribe()
          unfollow()
          summary()?.close(client)
          subscribed.delete(client)
        })
      }
      // A window that was loaded anew shows no Summary until it says so.
      if (client !== undefined) summary()?.close(client)
      return { view: section().view(), reveal: reveal().take() }
    }),
    // An item of the other Machine of the pair answers once that Machine confirmed it, or with the reason.
    defineHandler(assistantItem, async ({ itemId, op }) => {
      await section().item(itemId, op)
      return {}
    }),
    defineHandler(assistantSnooze, async ({ itemId, choice }) => ({ until: await section().snooze(itemId, choice) })),
    defineHandler(assistantRate, ({ target, rating }) => ({ rule: section().rate(target, rating) })),
    defineHandler(assistantForgetRule, ({ ruleId }) => {
      section().forgetRule(ruleId)
      return {}
    }),
    defineHandler(assistantDismissProposal, ({ proposalId }) => {
      section().dismissProposal(proposalId)
      return {}
    }),
    defineHandler(assistantStart, (request) => section().start(request)),
    defineHandler(assistantShown, ({ itemIds }) => {
      section().shown(itemIds)
      return {}
    }),
    defineHandler(assistantCardClosed, ({ items }) => {
      section().cardClosed(items)
      return {}
    }),
    defineHandler(assistantSend, ({ text }) => {
      section().send(text)
      return {}
    }),
    defineHandler(assistantNewChat, () => {
      section().newChat()
      return {}
    }),
    defineHandler(assistantAnswer, ({ requestId, optionId }) => ({ answered: section().answerQuestion(requestId, optionId) })),
    defineHandler(assistantWaiting, (_input, { event }) => {
      if (!isRemoteCall(event)) return section().waiting()
      return linkedAnswer(sessions(), (textsOf) =>
        section().waiting(({ subject }, cwd) => {
          const text = textsOf({ id: subject.kind === 'session' ? subject.id : null, cwd })
          return (words) => text((mask) => maskedQuote(mask, words))
        }),
      )
    }),
    defineHandler(assistantApply, ({ proposalId }) => {
      section().apply(proposalId)
      return {}
    }),
    defineHandler(assistantUndo, ({ proposalId }) => {
      section().undo(proposalId)
      return {}
    }),
    defineHandler(assistantSettings, () => settings().view()),
    defineHandler(assistantConfigureDuty, ({ dutyId, ...choice }) => {
      settings().configureDuty(dutyId, choice)
      return {}
    }),
    defineHandler(assistantResumeDuty, ({ dutyId }) => {
      settings().resumeDuty(dutyId)
      return {}
    }),
    defineHandler(assistantPauseAfter, ({ count }) => {
      settings().setPauseAfter(count)
      return {}
    }),
    defineHandler(assistantCheckNow, ({ kind }) => settings().checkNow(kind)),
    defineHandler(assistantSummary, ({ op }, { event }) => {
      const client = clientOf(event)
      if (op === 'again') summary()?.again()
      // Only a window that follows the view: its end is known, so it never stays among the open ones.
      else if (client !== undefined && subscribed.has(client)) summary()?.[op](client)
      return {}
    }),
    defineHandler(assistantOffer, ({ answer }) => {
      intro().answer(answer)
      return {}
    }),
  ]
}

export default assistantHandlers(appAssistantWindow) satisfies HandlerModule
