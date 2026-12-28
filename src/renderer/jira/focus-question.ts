/** Moves the focus to the head of a question of the Scoping screen (./Questions.tsx), once it is drawn (worfy-jira ticket 09). */
export function focusQuestion(root: HTMLElement | null, id: string): void {
  const head = [...(root?.querySelectorAll<HTMLElement>('[data-question]') ?? [])].find((each) => each.dataset.question === id)
  if (head === undefined) return
  head.focus({ preventScroll: true })
  head.scrollIntoView({ block: 'nearest' })
}

/** Moves the focus to the question that is open, or to the heading «Decide» when none is: from a button that goes away. */
export function focusDecide(root: HTMLElement | null): void {
  const open = root?.querySelector<HTMLElement>('[data-question][aria-expanded="true"]') ?? root?.querySelector<HTMLElement>('h4')
  open?.focus()
}
