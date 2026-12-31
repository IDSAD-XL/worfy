// A list that begins at its end and stays there while something is added, as a chat does. A person who scrolled up stays where
// they are, whatever comes below or above. Only what is near the screen is there, so a long chat scrolls as a short one.
import { FlashList, type FlashListRef } from '@shopify/flash-list'
import { type ReactElement, type Ref, useCallback, useImperativeHandle, useRef } from 'react'
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native'
import { useKeyboardScroll } from './keyboard-page'
import { size } from './theme'

/** So near its end the list counts as being there. */
const NEAR = 60

export interface EndListRef {
  toEnd: () => void
}
interface Props<T> {
  rows: readonly T[]
  draw: (row: T, before: T | undefined) => ReactElement
  /** Rows of one kind are drawn into the places of each other. */
  kindOf: (row: T) => string
  /** What a row shows beside its own values: when it changes, the rows are drawn again. */
  extra?: unknown
  head: ReactElement | null
  foot: ReactElement | null
  ref?: Ref<EndListRef>
  testID: string
}

export function EndList<T extends { key: string }>({ rows, draw, kindOf, extra, head, foot, ref, testID }: Props<T>) {
  const list = useRef<FlashListRef<T>>(null)
  /** Whether the end is in sight, where the list stays. `last`: the length of the list and the place in it at the last event. */
  const at = useRef({ end: true, finger: false, length: 0, y: 0 })

  const toEnd = useCallback(() => {
    // Of the scroll view itself, which counts the keyboard in. The types of FlashList do not know those of React Native 0.88.
    const view = list.current?.getNativeScrollRef() as { scrollToEnd: (how: { animated: boolean }) => void } | null | undefined
    if (at.current.end && !at.current.finger) view?.scrollToEnd({ animated: false })
  }, [])
  useImperativeHandle(ref, () => ({ toEnd: () => ((at.current.end = true), (at.current.finger = false), toEnd()) }), [toEnd])

  const onScroll = useCallback(({ nativeEvent: { contentOffset, contentSize, contentInset, layoutMeasurement } }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { length, y } = at.current
    if (contentSize.height + contentInset.bottom - contentOffset.y - layoutMeasurement.height < NEAR) at.current.end = true
    // The person went up: the list itself did not change. Something that was added below moves the end away, not them.
    else if (contentSize.height === length && contentOffset.y < y) at.current.end = false
    Object.assign(at.current, { length: contentSize.height, y: contentOffset.y })
  }, [])

  return (
    <FlashList
      ref={list}
      testID={testID}
      data={rows}
      extraData={extra}
      keyExtractor={({ key }) => key}
      getItemType={kindOf}
      renderItem={({ item, index }) => draw(item, rows[index - 1])}
      ListHeaderComponent={head}
      ListFooterComponent={foot}
      maintainVisibleContentPosition={{ startRenderingFromBottom: true }}
      renderScrollComponent={useKeyboardScroll()}
      onScroll={onScroll}
      onScrollBeginDrag={() => (at.current.finger = true)}
      onScrollEndDrag={() => (at.current.finger = false)}
      onContentSizeChange={toEnd}
      onLayout={toEnd}
      contentContainerStyle={{ padding: size.page }}
    />
  )
}
