// A picture that did not load for a reason that ends without news of it (worfy-polish ticket 485): the file is not in the
// Project folder yet, or a Linked machine was silent while the link to it held. Main is asked again until the reason ends.
import { useEffect, useRef } from 'react'
import type { ImageStatus } from '../../../shared/ipc/images'
import { imageFailure } from './image-url'

/**
 * While `src` is given, asks main why it does not show (`images.status`) `everyMs` after the answer before; `onAnswer`
 * hears each answer, and ends the asking by a `src` of null. A question under way when it ends is not heard.
 */
export function useAskAgain(src: string | null, everyMs: number, onAnswer: (status: ImageStatus) => void): void {
  const hear = useRef(onAnswer)
  useEffect(() => {
    hear.current = onAnswer
  })
  useEffect(() => {
    if (src === null) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let over = false
    const wait = (): void => {
      timer = setTimeout(() => {
        void imageFailure(src).then((status) => {
          if (over) return
          hear.current(status)
          wait()
        })
      }, everyMs)
    }
    wait()
    return () => {
      over = true
      clearTimeout(timer)
    }
  }, [src, everyMs])
}
