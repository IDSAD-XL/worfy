// Handlers of the `assistant` domain (src/shared/ipc/assistant.ts; worfy-assistant ticket 14). A client (src/main/clients.ts)
// that opens the view gets the whole view again on `assistant.changed` after every change, until it is destroyed. Each
// click is the section's own function in main (src/main/assistant/window/view.ts), which refuses, with the reason, an
// item or a message that is no longer there. A window that opens the view follows the section: a clicked notification
// reveals the section in it (AssistantReveal). Settings → Assistant (ticket 15) reads its view and changes the duties
// and the checks through AssistantSettingsPanel (src/main/assistant/settings/app.ts); Apply and Undo (ticket 25) under a
// card «before → after» are the section's own functions. `assistant.waiting` is the one channel a Linked machine reaches (worfy-assistant
// ticket 18): it reads what waits here, and the link adapter answers it by the caller's access level. The texts of the items
// go there masked, by the table of the Session an item is about or by the Project's detectors (worfy-polish ticket 290).
//
// On the Machine of a pair where the Assistant does not work (worfy-assistant-home ticket 03; ADR-0129) each channel goes by
// HOME_ROUTES (src/shared/ipc/assistant-home-view.ts): its section shows the home's screen, a click is done there, and what
// belongs to the settings of the home is refused with where to change it. Without a pair nothing of it applies.
import {
  assistantAnswer,
  assistantApply,
  assistantCardClosed,
  assistantChanged,
  assistantCheckNow,
  assistantJiraSite,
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
  assistantSteps,
  assistantStop,
  assistantSummary,
  assistantUndo,
  assistantUnsend,
  assistantWaiting,
} from '../../shared/ipc/assistant'
import { HOME_ROUTES, type AssistantChannel, type HomeOp } from '../../shared/ipc/assistant-home-view'
import type { AssistantView } from '../../shared/assistant/window'
import { sharedRegistry } from '../agent/app-registry'
import { linkedAnswer, maskedQuote, type MaskedSessions } from '../agent/client-events'
import type { HomeForward } from '../assistant/home/forward'
import { appHomeForward } from '../assistant/home/forward-app'
import type { HomeMove } from '../assistant/home/move'
import { appHomeMove } from '../assistant/home/move-app'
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
import { defineHandler, emit, type HandlerModule, type InvokeHandler } from './index'

type Forward = Pick<HomeForward, 'home' | 'view' | 'trouble' | 'subscribe' | 'do' | 'steps' | 'summary'>

/** `handler` as it answers on the Machine where the Assistant does not work, too. */
function routed(handler: InvokeHandler, forward: () => Forward): InvokeHandler {
  const channel = handler.channel.name as AssistantChannel
  const route = HOME_ROUTES[channel]
  if (route === 'view' || route === 'here') return handler
  return {
    ...handler,
    handle: (input, context) => {
      const home = forward().home()
      if (home === null) return handler.handle(input, context)
      if (route === 'refused') throw new Error(`Change this on ${home.name}`)
      // Its item is of this Machine while the home's screen is not here: nothing of the home is asked.
      if (channel === 'assistant.item' && forward().trouble() !== null) {
        if ((input as { op?: unknown }).op === 'open') return handler.handle(input, context)
      }
      if (channel === 'assistant.summary') return handler.handle(input, context)
      return forward().do(channel.slice('assistant.'.length) as HomeOp, input)
    },
  }
}

/**
 * The handlers over a section; tests pass their own, their own reveal of a clicked notification, their own Settings →
 * Assistant, their own introduction (worfy-assistant ticket 16), their own writer of the text of Summary (worfy-polish 370) and
 * their own other Machine of a pair (worfy-assistant-home tickets 03 and 05).
 */
export function assistantHandlers(
  section: () => AssistantWindow,
  reveal: () => AssistantReveal<Client> = appAssistantReveal,
  settings: () => AssistantSettingsPanel = appAssistantSettings,
  intro: () => Pick<AssistantIntro, 'answer'> = appAssistantIntro,
  sessions: () => MaskedSessions = sharedRegistry,
  summary: () => Pick<SummaryTeller, 'open' | 'close' | 'again'> | null = appAssistantSummary,
  forward: () => Forward = appHomeForward,
  home: () => Pick<HomeMove, 'settings'> = appHomeMove,
): HandlerModule {
  const subscribed = new WeakSet<Client>()
  const view = (): AssistantView => forward().view(section().view())
  /** The window no longer shows the tab Summary, wherever its text is written. */
  const closeSummary = (client: Client): void => {
    summary()?.close(client)
    void forward().summary('close', client)
  }
  const handlers: InvokeHandler[] = [
    defineHandler(assistantOpen, (_input, { event }) => {
      const client = clientOf(event)
      if (client !== undefined && !subscribed.has(client) && !client.isDestroyed()) {
        subscribed.add(client)
        const changed = (): void => {
          if (!client.isDestroyed()) emit(client, assistantChanged, view())
        }
        const stops = [section().subscribe(changed), forward().subscribe(changed)]
        const unfollow = reveal().follow(client)
        onPageGone(client as NavigatingClient, () => closeSummary(client))
        client.once('destroyed', () => {
          for (const stop of stops) stop()
          unfollow()
          closeSummary(client)
          subscribed.delete(client)
        })
      }
      // A window that was loaded anew shows no Summary until it says so.
      if (client !== undefined) closeSummary(client)
      return { view: view(), reveal: reveal().take() }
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
    defineHandler(assistantStop, ({ messageId }) => ({ stopped: section().stopAnswer(messageId) })),
    defineHandler(assistantUnsend, ({ messageId }) => ({ removed: section().unsend(messageId) })),
    // The answers of the home are on its screen, so its steps are asked for there.
    defineHandler(assistantSteps, async (asked) => (forward().home() === null ? { strips: await section().stepsOf(asked.messageIds, asked.index) } : forward().steps(asked))),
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
    // Where the Assistant of a pair does not work: the settings of the Machine where it does (worfy-assistant-home ticket 05).
    defineHandler(assistantSettings, () => home().settings(() => settings().view())),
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
    defineHandler(assistantJiraSite, ({ siteId, on }) => {
      settings().setJiraSite(siteId, on)
      return {}
    }),
    defineHandler(assistantCheckNow, ({ kind }) => settings().checkNow(kind)),
    defineHandler(assistantSummary, ({ op }, { event }) => {
      const client = clientOf(event)
      if (forward().home() !== null) {
        if (op === 'again') return forward().summary(op, null).then(() => ({}))
        if (client !== undefined && subscribed.has(client)) void forward().summary(op, client)
        return {}
      }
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
  return handlers.map((handler) => routed(handler, forward))
}

export default assistantHandlers(appAssistantWindow) satisfies HandlerModule
