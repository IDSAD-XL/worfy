import { app } from 'electron'

// Each module of main that holds something to end when the app quits — a store to flush, a watcher,
// a child process, the link — subscribes to the app's `will-quit` itself, once, next to what it ends
// (18 places on 2026-10-24, 31 on 2026-11-21, 42 on 2026-12-04, and one more per Autopilot run while it keeps the Mac
// awake, one more per scheduled run while it runs: its keep-awake, up to ACTIVE_SCHEDULES_MAX at once, worfy-schedules
// ticket 05, and one each for the link's two: src/main/link/keep-awake.ts). Node warns
// at the eleventh listener of one event (MaxListenersExceededWarning in the log of the Stable copy,
// 2026-10-19): a check for listeners added again and again, which these are not. A single quit
// handler that calls the stops in order would also change which listener may hold the quit
// (preventDefault: the Terminal's, the link's and the Integrations'), so the limit is raised instead, with room to grow.
// It applies to every event of `app`; test/unit/quit-listeners.test.ts keeps it above the count.
export const QUIT_LISTENERS_MAX = 80

app.setMaxListeners(QUIT_LISTENERS_MAX)
