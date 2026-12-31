// Handlers of the `home` domain (src/shared/ipc/home.ts, worfy-mobile ticket 17): the Projects of this Machine in one
// answer, for the first pages of the phone, pushed as they change (src/main/push/). All phones share one key, so the
// Projects are read once for all of them; the keeper (src/main/home/keeper.ts) starts at the first subscription and ends
// with the last: a phone that unsubscribes, goes, or whose access is taken away.
//
// Only a phone may ask. The answer is made for a small page and is masked: a window, and a computer that opens a Project
// of this one, have the channels of each Project.
import { homePatchOf, homePushed, homeUnwatch, homeWatch } from '../../shared/ipc/home'
import { appHomeParts } from '../home/app'
import { HomeKeeper } from '../home/keeper'
import { homeSources, type HomeParts } from '../home/sources'
import { LinkSender } from '../link/ipc-adapter'
import { pushHandlers } from '../push/handlers'
import { appPush, type PushScheduler } from '../push/scheduler'
import { defineHandler, emit, type HandlerModule } from './index'

/** What a touch of the scheduler names to have the Projects read again. */
const HOME_TOPIC = 'home'

/** What a caller that is no phone is told. */
export const PHONE_ONLY = 'Only a phone linked to this computer reads all its Projects at once'

/** The handlers over the app's scheduler and parts; tests pass their own. */
export function homeHandlers(push: PushScheduler, parts: () => HomeParts): HandlerModule {
  const handlers = pushHandlers(push, {
    channel: homeWatch.name,
    source: () => {
      const app = parts()
      const keeper = new HomeKeeper(homeSources(app), app.sessions, () => push.touch(HOME_TOPIC), app.timing?.clock)
      return { topics: [HOME_TOPIC], read: (fresh) => keeper.read(fresh), pace: () => keeper.pace(), closed: () => keeper.closed() }
    },
    send: (target, _input, update) => emit(target, homePushed, update),
    patches: { of: homePatchOf, send: (target, _input, patch) => emit(target, homePushed, patch) },
  })
  const phoneOnly = ({ event }: { event: { readonly sender?: unknown } }): void => {
    if (!(event.sender instanceof LinkSender) || !event.sender.isPhone) throw new Error(PHONE_ONLY)
  }
  return [
    defineHandler(homeWatch, (input, context) => {
      phoneOnly(context)
      return handlers.watch(input, context)
    }),
    defineHandler(homeUnwatch, (input, context) => {
      phoneOnly(context)
      return handlers.unwatch(input, context)
    }),
  ]
}

export default homeHandlers(appPush, appHomeParts) satisfies HandlerModule
