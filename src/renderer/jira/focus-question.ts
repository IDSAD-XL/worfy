/** Moves the focus to the head of a question of the Scoping screen (./Questions.tsx), once it is drawn (worfy-jira ticket 09). */
export function focusQuestion(root: HTMLElement | null, id: string): void {
  const head = [...(root?.querySelectorAll<HTMLElement>('[data-question]') ?? [])].find((each) => each.dataset.question === id)
  if (head === undefined) return
  head.focus({ preventScroll: true })
  head.scrollIntoView({ block: 'nearest' })
}
