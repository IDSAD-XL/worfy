// Whether something the person has typed stands on a page: a pressed push takes nobody away from that (push/use-push.ts). Field of
// field.tsx says it for every page. A field that is not one of those has to say it itself.

const typed = new Set<object>()

/** What stands in `field` now, changed by the person; '' also when the field is gone. */
export function noteTyped(field: object, text: string): void {
  if (text === '') typed.delete(field)
  else typed.add(field)
}

export const isTyped = (): boolean => typed.size > 0
