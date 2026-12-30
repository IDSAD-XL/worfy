// The Assistant's notifications outside the window (worfy-assistant ticket 14; spec, UI; owner's decision 17): while worfy
// is not in front, a system notification only of an urgent item, only in work hours and only while the Assistant is on,
// titled «worfy Assistant» — the OS chooses where a notification stands, so the title and the text set it apart from
// worfy's usual ones, which name a Project or a Session. A click raises the window and opens the Assistant's section.
//
// One notification per item. An item seen while worfy is in front never comes later: the window showed it, as the card
// next to the Assistant's icon. One that came outside work hours waits for them, as long as it waits for the user.
// Which items these are outlives a restart of worfy (`told`, in the section's own file; worfy-polish 446). It is written once it
// is known what became of the notification: that file goes to the other Machine with the Assistant, and must not say of an
// item that it was told of when worfy ended before anybody saw it (worfy-polish 599).
//
// The user may turn them off (Settings → Assistant → System notifications, ticket 25): off, none shows, urgent or not,
// and an item that came while they were off is not told of once they are on again — it is in the window's list.
//
// Of a pair of Machines with one Assistant, the one the person used last shows it: the other Machine is asked first
// (../home/tell.ts; worfy-assistant-home ticket 07), before the two rules of this Machine alone, its focus and that switch.
import { ASSISTANT_NOTE_TITLE, type AssistantView, type WindowItem } from '../../../shared/assistant/window'

/** The longest text of a notification: the lock screen shows little more. */
const BODY_LIMIT = 160

export interface AssistantNoticeDeps {
  /** Whether a worfy window has focus now; a promise while the system is asked (src/main/foreground.ts). */
  focused(): boolean | Promise<boolean>
  show(note: { title: string; body: string }, onClick: () => void): void
  /** Raises worfy's window, or opens one, and shows the Assistant's section. */
  reveal(): void
  /** Whether the user lets them show (systemNoticesOf the app settings); they do while absent. */
  allowed?(): boolean
  /** The ids of the items told of, or seen in front, before this start; `write` adds to them. Absent: kept in memory only. */
  told?: { read(): readonly string[]; write(ids: readonly string[]): void }
  /** Asks the other Machine of the pair to show it (tellThere): true when nothing is left to show here; null: nobody is asked. Never rejects. */
  there?(item: WindowItem): Promise<boolean> | null
}

export function assistantNoteBody(item: AssistantView['items'][number]): string {
  const text = item.projectName === null ? item.title : `${item.projectName}: ${item.title}`
  return text.length > BODY_LIMIT ? `${text.slice(0, BODY_LIMIT - 1)}…` : text
}

export class AssistantNotices {
  /** The items told of, or seen in front, and those being told of now: not told of again. Also what the disk refused to keep. */
  private readonly done = new Set<string>()
  /** The view it looked at last. */
  private view: AssistantView | null = null

  constructor(private readonly deps: AssistantNoticeDeps) {}

  /** Looks at a view: tells of each urgent new item not told of yet, when the rules allow; not of one that may be old. */
  look(view: AssistantView): void {
    this.view = view
    if (!view.on || !view.workHours) return
    const { done } = this
    // At each look: with the Assistant comes what the other Machine told of (worfy-assistant-home ticket 05).
    for (const id of this.deps.told?.read() ?? []) done.add(id)
    const due = view.items.filter((item) => item.urgent && item.state === 'new' && item.unavailable !== true && !done.has(item.id))
    if (due.length === 0) return
    for (const item of due) done.add(item.id)
    const own = due.filter((item) => {
      const asked = this.deps.there?.(item) ?? null
      asked?.then((shown) => this.answered(item, shown)).catch((error: unknown) => console.warn('[assistant] a notification was not shown', error))
      return asked === null
    })
    if (own.length > 0) this.show(own)
  }

  /** The other Machine showed `item`, or did not (AssistantNoticeDeps.there). One that waits no more was told of nowhere: it counts as new when it does again. */
  private answered(item: WindowItem, shown: boolean): void {
    if (shown) this.keep([item])
    else if (this.waits(item.id)) this.show([item])
    else this.done.delete(item.id)
  }

  private keep(items: readonly WindowItem[]): void {
    try {
      this.deps.told?.write(items.map((item) => item.id))
    } catch (error) {
      console.warn('[assistant] which items a notification told of was not kept: a restart may tell of them again', error)
    }
  }

  /**
   * Whether the item still waits for the user, once the other Machine has answered. One of a Machine that cannot be asked
   * now does too: look() passes such a one over, and nobody would be told of it.
   */
  private waits(id: string): boolean {
    return this.view?.on === true && this.view.items.some((item) => item.id === id && item.urgent && item.state === 'new')
  }

  /** Tells of `items` on this Machine, when its own rules allow. */
  private show(items: readonly WindowItem[]): void {
    if (this.deps.allowed?.() === false) return this.keep(items)
    const tell = (focused: boolean): void => {
      if (!focused) for (const item of items) this.deps.show({ title: ASSISTANT_NOTE_TITLE, body: assistantNoteBody(item) }, () => this.deps.reveal())
      this.keep(items)
    }
    const focused = this.deps.focused()
    if (typeof focused === 'boolean') tell(focused)
    else focused.then(tell).catch((error: unknown) => console.warn('[assistant] a notification was not shown', error))
  }
}
