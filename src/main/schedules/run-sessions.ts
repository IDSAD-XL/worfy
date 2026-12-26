// The Sessions scheduled runs drive now (worfy-schedules ticket 06): the run tells of them itself — its outcome, its
// Attention items and its notifications (run.ts) — so the notifications of a Session (src/main/notify.ts) and the
// Session items of the attention core (src/main/assistant/core/sources.ts) leave them out until the run ends and a
// person may lead the Session. A module of its own, so that neither of those two imports the run.
const ids = new Set<string>()
/** The Sessions a run that ended gave to a person: unattended still until their agent took the change of hands. */
const given = new Set<string>()

/** The Session `id` is a scheduled run's from now on. */
export function markRunSession(id: string): void {
  ids.add(id)
}

/** The run ended and its Session goes to a person, under every id it had: theirs from now on, whatever its agent answers. */
export function giveRunSession(...known: readonly string[]): void {
  unmarkRunSession(...known)
  for (const id of known) given.add(id)
}

/** Whether a run that ended gave the Session `id` to a person. */
export function isRunSessionGiven(id: string): boolean {
  return given.has(id)
}

/** The Session took the id its Vendor gave it: both ids count, so an event under either is left out. */
export function renameRunSession(from: string, to: string): void {
  if (ids.has(from)) ids.add(to)
}

/** The run ended: the Session is a person's from now on, under every id it had. */
export function unmarkRunSession(...known: readonly string[]): void {
  for (const id of known) ids.delete(id)
}

/** Whether the Session `id` is driven by a scheduled run now. */
export function isRunSession(id: string): boolean {
  return ids.has(id)
}
