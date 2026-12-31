// Pushes in the app, without React Native: what the phone does for them (PushWire) and where a pressed one leads. What a push holds
// and how it is sealed is src/shared/phone-push.ts; the extension of the app opens it (targets/push), and only its ids come here.
import { z } from 'zod'
import { pushPlace, type PushPlace } from '../../../src/shared/phone-push'
import type { Homes } from '../data/home'

/** `unasked`: iOS has not asked the person yet. It asks once; after a no only its own settings help. */
export type Permission = 'unasked' | 'allowed' | 'denied'

/** The Swift module does it on a phone (modules/worfy-link), src/demo/push.ts in a UI test. */
export interface PushWire {
  permission(): Promise<Permission>
  /** iOS asks the person, once. Only by a press of theirs. */
  ask(): Promise<Permission>
  /**
   * What a computer needs to send to this phone, both in hex: the device token of Apple, which may be another one next time, and the
   * key to seal with, which the phone makes once. A secret: it goes to a linked computer and into no file and no log.
   */
  address(): Promise<{ device: string; key: string }>
  /** The push that was pressed and that nobody has taken yet; {} for one that did not open. */
  take(): Promise<Record<string, string> | null>
  addListener(name: 'pressed', heard: () => void): { remove(): void }
}

/** `null`: the list of Projects. `undefined`: the phone does not know yet, the list of that computer is still an old one. */
export function pageOf(place: PushPlace, homes: Homes): (PushPlace & { ask: string }) | null | undefined {
  const { computer, project: id, ask } = place
  const home = homes.get(computer)
  const project = home?.projects?.find((one) => one.id === id)
  const waits = project?.asks.some((one) => one.id === ask) === true
  if (home?.fresh !== true && !waits) return ask === null ? null : undefined
  // Answered meanwhile: the page of the thing says that. When worfy left some out of a long list, nobody knows.
  if (ask === null || project === undefined || (!waits && project.asksMore > 0)) return null
  return { computer, project: id, ask }
}

/** What Swift gives has '' for a push that is about no one thing. */
const pressed = z.object({ ask: z.string().transform((ask) => (ask === '' ? null : ask)) }).loose().pipe(pushPlace)

/** Leads a pressed push to its page: the one way from a push into the app. `wait`: how long a list may take, in ms. */
export function createPresses({ push, home, wait = 15_000 }: { push: Pick<PushWire, 'take' | 'addListener'>; home: { get(): Homes; subscribe(heard: () => void): () => void }; wait?: number }) {
  /**
   * `open(null)` shows the Projects, at once for every press; `open(page)` the page of the thing over them, as soon as the phone knows it.
   * Call it when there is a page to leave: a press that opened the app waits until then. Gives what ends it.
   */
  return function start(open: (page: (PushPlace & { ask: string }) | null) => void): () => void {
    let waiting: { place: PushPlace; until: number } | null = null
    let ended = false
    function look(): void {
      if (waiting === null) return
      const page = Date.now() > waiting.until ? null : pageOf(waiting.place, home.get())
      if (page === undefined) return
      waiting = null
      if (page !== null) open(page)
    }
    async function take(): Promise<void> {
      const given = await push.take()
      if (given === null || ended) return
      open(null)
      const place = pressed.safeParse(given)
      waiting = place.success ? { place: place.data, until: Date.now() + wait } : null
      look()
    }
    const listener = push.addListener('pressed', () => void take())
    const stop = home.subscribe(look)
    void take()
    return () => {
      ended = true
      listener.remove()
      stop()
    }
  }
}
