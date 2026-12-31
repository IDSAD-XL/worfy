// What did not work, under the thing it is about. VoiceOver reads it aloud when it comes: a person who does not see the page would
// not know that anything changed.
import { useEffect } from 'react'
import { AccessibilityInfo } from 'react-native'
import { Words } from './words'

/** Reads `text` aloud when it comes, after what VoiceOver is saying: most often the button that was pressed. */
export function useAnnounce(text: string): void {
  useEffect(() => {
    if (text !== '') AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true })
  }, [text])
}

/** Nothing while `text` is empty. */
export function Problem({ text, testID }: { text: string; testID?: string }) {
  useAnnounce(text)
  if (text === '') return null
  return (
    <Words look="small" color="critical" testID={testID}>
      {text}
    </Words>
  )
}
