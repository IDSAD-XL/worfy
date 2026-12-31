// How soon a chat is there, for a person who measures it on their phone: mobile/README.md says how. Only when the app was started
// with WORFY_MEASURE=1; else nothing is counted, and nothing stands on the page.
import { useEffect, useState } from 'react'
import { nativeLink } from '../../modules/worfy-link'
import { wire } from '../link/use-computers'

interface Times {
  /** The page began: the press is a few milliseconds before that. */
  begun: number
  /** The largest answer since then: when it was there as text, and its length. */
  came: number
  letters: number
  /** Its events were read and joined. */
  read: number
}
let times: Times | null = null

if (nativeLink.measure) {
  wire.addListener('message', ({ text }) => {
    if (times === null || times.read !== 0 || text.length <= times.letters) return
    Object.assign(times, { came: performance.now(), letters: text.length })
  })
}

export const measure = {
  begin(): void {
    if (nativeLink.measure) times = { begun: performance.now(), came: 0, letters: 0, read: 0 }
  },
  /** The chat has lines now, and the page is about to hear of it. */
  read(): void {
    if (times !== null && times.read === 0) times.read = performance.now()
  },
}

/** `there`: the chat has lines. The words for the page once they are on the screen; else empty. */
export function useMeasure(there: boolean): string {
  const [words, setWords] = useState('')
  useEffect(() => {
    const all = times
    if (!there || all === null || all.came === 0 || all.read === 0) return
    times = null
    // The first frame puts the lines on the screen, the second comes after it.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const { begun, came, letters, read } = all
        const now = performance.now()
        const ms = (time: number): string => `${Math.round(time)} ms`
        setWords(`Text after ${ms(now - begun)}: ${Math.round(letters / 1024)} KB came after ${ms(came - begun)}, were read in ${ms(read - came)} and drawn in ${ms(now - read)}`)
      }),
    )
  }, [there])
  return words
}
