// A list that begins at its end and stays there while something is added, as a chat does. A person who scrolled up stays where
// they are, whatever comes below or above. Only what is near the screen is there, so a long chat scrolls as a short one.
import { FlashList, type FlashListRef } from '@shopify/flash-list'
import { type ReactElement, type Ref, useCallback, useImperativeHandle, useRef } from 'react'
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native'
import { useKeyboardScroll } from './keyboard-page'
import { size } from './theme'

/** So near its end the list counts as being there. */
const NEAR = 60
/** So long, in milliseconds, the first rows and those that were put before the others get their real heights. */
const SETTLES = 700
/** So long after any other new row FlashList moves the list by itself, up too: that is no person who goes up. */
const MOVES = 150

export interface EndListRef {
  toEnd: () => void
  /** What comes under this place from now on does not move the list, also when its end was in sight. */
  stay: () => void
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
  /** How many rows there are, and until when FlashList may move the list for the last ones that came. */
  const came = useRef({ count: 0, until: 0 })

  const toEnd = useCallback(() => {
    // Of the scroll view itself, which counts the keyboard in. The types of FlashList do not know those of React Native 0.88.
    const view = list.current?.getNativeScrollRef() as { scrollToEnd: (how: { animated: boolean }) => void } | null | undefined
    if (at.current.end && !at.current.finger) view?.scrollToEnd({ animated: false })
  }, [])
  useImperativeHandle(ref, () => ({ toEnd: () => ((at.current.end = true), (at.current.finger = false), toEnd()), stay: () => void (at.current.end = false) }), [toEnd])

  /** The first row whose beginning is in sight, and how far under the edge of the list it stands. `first`: the first row of all then. */
  const seen = useRef<{ first: string; key: string; place: number } | null>(null)
  /** Until then the row of `seen` is held where it is: rows were put before it, and their heights are not known at once. */
  const held = useRef(0)
  const look = useCallback(() => {
    const view = list.current
    if (view === null || rows.length === 0) return
    const placeOf = (index: number): number => (view.getLayout(index)?.y ?? 0) + view.getFirstItemOffset() - at.current.y
    const top = Math.min(Math.max(0, view.computeVisibleIndices().startIndex), rows.length - 1)
    const row = placeOf(top) < 0 && top + 1 < rows.length ? top + 1 : top
    seen.current = { first: rows[0]!.key, key: rows[row]!.key, place: placeOf(row) }
  }, [rows])
  // FlashList holds the topmost row, and when that is a new one of an unknown height, everything under it moves.
  const hold = useCallback(() => {
    const [view, row] = [list.current, seen.current]
    const index = row === null ? -1 : rows.findIndex(({ key }) => key === row.key)
    if (view === null || row === null || index < 0 || Date.now() > held.current) return
    view.scrollToOffset({ offset: (view.getLayout(index)?.y ?? 0) + view.getFirstItemOffset() - row.place, animated: false })
  }, [rows])
  const onLaidOut = useCallback(() => {
    const [row, first] = [seen.current, rows[0]?.key]
    if (row !== null && first !== undefined && first !== row.first && !at.current.end && rows.some(({ key }) => key === row.first)) {
      held.current = Date.now() + SETTLES
      row.first = first
      const index = rows.findIndex(({ key }) => key === row.key)
      // For a tenth of a second after new rows FlashList hears of no scrolling, so of `hold` neither: it would make the rows of
      // another place, and this one would stay empty. This way it learns where the list is.
      if (index >= 0) queueMicrotask(() => void list.current?.scrollToIndex({ index, viewOffset: -row.place, animated: false }))
    }
    if (rows.length !== came.current.count) {
      const moves = came.current.count === 0 ? SETTLES : MOVES
      came.current = { count: rows.length, until: Date.now() + moves }
      setTimeout(toEnd, moves)
    }
    // After what FlashList itself moves, which it does in this same task.
    if (Date.now() <= held.current) queueMicrotask(hold)
    else look()
  }, [rows, hold, look, toEnd])

  const onScroll = useCallback(
    ({ nativeEvent: { contentOffset, contentSize, contentInset, layoutMeasurement } }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { length, y, finger } = at.current
      if (contentSize.height + contentInset.bottom - contentOffset.y - layoutMeasurement.height < NEAR) at.current.end = true
      // The person went up: the list itself did not change. Something that was added below moves the end away, not them.
      else if (contentSize.height === length && contentOffset.y < y && (finger || Date.now() > came.current.until)) at.current.end = false
      Object.assign(at.current, { length: contentSize.height, y: contentOffset.y })
      if (Date.now() > held.current) look()
    },
    [look],
  )
  const onFinger = useCallback(() => {
    at.current.finger = true
    held.current = 0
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
      onCommitLayoutEffect={onLaidOut}
      onScrollBeginDrag={onFinger}
      onScrollEndDrag={() => (at.current.finger = false)}
      onContentSizeChange={toEnd}
      onLayout={toEnd}
      contentContainerStyle={{ padding: size.page }}
    />
  )
}
