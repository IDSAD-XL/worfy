import { useLayoutEffect, type RefObject } from 'react'

// The height of a field to write a message in: the Session view's field (MessageInput.tsx) and the Assistant's
// (assistant/AssistantPanel.tsx). It is as tall as its text, up to FIELD_MAX_HEIGHT, and scrolls past that. The field's
// CSS holds its one-line `min-height`.

/** The tallest the field grows before it scrolls, in px. */
export const FIELD_MAX_HEIGHT = 200

function fit(element: HTMLTextAreaElement): void {
  element.style.height = 'auto'
  element.style.height = `${Math.min(element.scrollHeight, FIELD_MAX_HEIGHT)}px`
}

/**
 * Keeps `field` as tall as its `text`. Measured again when the field gets another width: the text wraps otherwise, and a
 * field that was hidden (the sidebar keeps its other sections mounted) had no height to measure.
 */
export function useGrowingField(field: RefObject<HTMLTextAreaElement | null>, text: string): void {
  useLayoutEffect(() => {
    if (field.current !== null) fit(field.current)
  }, [field, text])
  useLayoutEffect(() => {
    const element = field.current
    if (element === null || typeof ResizeObserver === 'undefined') return
    let width = element.clientWidth
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return
      width = element.clientWidth
      fit(element)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [field])
}
