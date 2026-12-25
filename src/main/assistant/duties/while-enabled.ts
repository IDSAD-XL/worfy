// What runs only while a duty is enabled (worfy-assistant ticket 21, worfy-polish ticket 446): the check of the CI of the
// main branches (main-ci-check.ts) and the checks of Slack and Jira (../sources/app.ts). The user turns a duty off in
// Settings → Assistant → Duties; its items are not shown then, so nothing is read for them either.
import { sourceDutyId } from '../../../shared/assistant/duties'
import type { SourceCheckKind } from '../../../shared/assistant/schedule/settings'
import type { CheckRun, CheckScheduler } from '../schedule/scheduler'

/** A duty as what follows it sees it: whether it is enabled, and the changes of the duties (Duties). */
export interface DutySwitch {
  enabled(id: string): boolean
  onChange(listener: () => void): () => void
}

/** Calls `start` while the duty `id` is enabled, and what it answered once the duty is turned off; answers the function that ends both. */
export function whileDutyEnabled(duties: DutySwitch, id: string, start: () => () => void): () => void {
  let stop: (() => void) | null = null
  const end = (): void => {
    const running = stop
    stop = null
    running?.()
  }
  const follow = (): void => {
    if (!duties.enabled(id)) end()
    else stop ??= start()
  }
  const unfollow = duties.onChange(follow)
  follow()
  return () => {
    unfollow()
    end()
  }
}

/** `scheduler` as the check of an outside source registers on it: each is there only while the duty that shows its items is enabled. */
export function sourceCheckScheduler(scheduler: Pick<CheckScheduler, 'register'>, duties: DutySwitch): { register(kind: SourceCheckKind, run: CheckRun): () => void } {
  return { register: (kind, run) => whileDutyEnabled(duties, sourceDutyId(kind), () => scheduler.register(kind, run)) }
}
