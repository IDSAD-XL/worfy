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

/**
 * `null`: the list of Projects. `undefined`: the phone does not know yet. A thing that is in the list is found in an old one too. That
 * it is not there says something only when the list is `fresh` and the computer has been `heard` since the press: right after the app is
 * back the phone takes a connection that is long dead for a living one, and so its list for the newest.
 */
export function pageOf(place: PushPlace, homes: Homes, heard: boolean): (PushPlace & { ask: string }) | null | undefined {
  const { computer, project: id, ask } = place
  if (ask === null) return null
  const home = homes.get(computer)
  const project = home?.projects?.find((one) => one.id === id)
  const page = { computer, project: id, ask }
  if (project?.asks.some((one) => one.id === ask) === true) return page
  if (!heard || home?.fresh !== true) return undefined
  // Answered meanwhile: the page of the thing says that. When worfy left some out of a long list, nobody knows.
  return project === undefined || project.asksMore > 0 ? null : page
}

/** What Swift gives has '' for a push that is about no one thing. */
const pressed = z.object({ ask: z.string().transform((ask) => (ask === '' ? null : ask)) }).loose().pipe(pushPlace)

/** One that waits for its page. */
interface Press {
  place: PushPlace
  until: number
}

interface Parts {
  push: Pick<PushWire, 'take' | 'addListener'>
  home: { get(): Homes; subscribe(heard: () => void): () => void }
  /** Asks a computer for a sign of life. It answers after all the news it had for the phone, and the promise fails when it is away. */
  alive: (computer: string) => Promise<unknown>
  /** Whether the person has typed something that would be lost. Then a press opens the app and no more: they are in the middle of it. */
  busy: () => boolean
  /** How long the phone may take to know the page, in ms. */
  wait?: number
}

/** Leads a pressed push to its page: the one way from a push into the app. */
export function createPresses({ push, home, alive, busy, wait = 15_000 }: Parts) {
  /**
   * `open(null)` shows the Projects, at once for every press; `open(page)` the page of the thing over them, as soon as the phone knows it.
   * Call it when there is a page to leave: a press that opened the app waits until then. Gives what ends it.
   */
  return function start(open: (page: (PushPlace & { ask: string }) | null) => void): () => void {
    let waiting: Press | null = null
    /** The press a sign of life is being asked for. */
    let asking: Press | null = null
    let ended = false
    function look(heard = false): void {
      if (waiting === null) return
      const page = Date.now() > waiting.until ? null : pageOf(waiting.place, home.get(), heard)
      if (page === undefined) return void ask(waiting)
      waiting = null
      if (page !== null) open(page)
    }
    async function ask(press: Press): Promise<void> {
      if (asking === press || home.get().get(press.place.computer)?.fresh !== true) return
      asking = press
      const before = home.get()
      const heard = await alive(press.place.computer).then(
        () => true,
        () => false,
      )
      if (asking === press) asking = null
      // After a refusal only what has changed is a reason to ask again.
      if (waiting === press && (heard || home.get() !== before)) look(heard)
    }
    async function take(): Promise<void> {
      const given = await push.take()
      if (given === null || ended || busy()) return
      open(null)
      const place = pressed.safeParse(given)
      waiting = place.success ? { place: place.data, until: Date.now() + wait } : null
      look()
    }
    const listener = push.addListener('pressed', () => void take())
    const stop = home.subscribe(() => look())
    void take()
    return () => {
      ended = true
      waiting = null
      listener.remove()
      stop()
    }
  }
}
