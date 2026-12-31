// A page that is a list: sections with a name and a number over cards of rows. Only what is near the screen is there, so a
// thousand rows scroll as ten do. It takes the place of kit/page.tsx, and the title bar shrinks over it in the same way.
import { memo, type ReactElement } from 'react'
import { Pressable, SectionList, StyleSheet, View } from 'react-native'
import type { ListRow } from '../data/projects'
import { ageOf } from '../../../src/shared/home/words'
import { Sign, TONE_COLOR } from './sign'
import { size, useStacked, useTheme } from './theme'
import { Words } from './words'

export interface Section<R extends ListRow> {
  title: string
  /** Beside the title; the number of its rows when it is not given. */
  number?: number
  rows: readonly R[]
  /** Under the rows, also when there are none. */
  note?: string
}
interface Props<R extends ListRow> {
  sections: readonly Section<R>[]
  onPress: (row: R) => void
  /** The time the ages are counted to. */
  now: number
  /** The names stand larger: the page is a list of names. */
  large?: boolean
  head?: ReactElement
  foot?: ReactElement
  testID?: string
}

export function List<R extends ListRow>({ sections, onPress, now, large = false, head, foot, testID }: Props<R>) {
  return (
    <SectionList
      testID={testID}
      sections={sections.filter(({ rows, note = '' }) => rows.length > 0 || note !== '').map(({ title, number, rows, note = '' }) => ({ title, number: number ?? rows.length, data: rows, note, key: title }))}
      keyExtractor={({ key }) => key}
      renderSectionHeader={({ section }) => <SectionHead title={section.title} number={section.number} />}
      renderItem={({ item, index, section }) => <ListRowView row={item} age={item.at === null ? '' : ageOf(item.at, now)} first={index === 0} last={index === section.data.length - 1} large={large} onPress={onPress as (row: ListRow) => void} />}
      renderSectionFooter={({ section }) =>
        section.note === '' ? null : (
          <View style={styles.note}>
            <Words look="small" color="muted">
              {section.note}
            </Words>
          </View>
        )
      }
      ListHeaderComponent={head}
      ListFooterComponent={foot}
      stickySectionHeadersEnabled={false}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      initialNumToRender={12}
      contentContainerStyle={styles.page}
    />
  )
}

/** The name of a part of a page, and how much is in it. */
export const SectionHead = ({ title, number }: { title: string; number?: number }) => (
  <View style={styles.head} accessible accessibilityRole="header" accessibilityLabel={number === undefined ? title : `${title}, ${number}`}>
    <Words look="section">{title}</Words>
    {number !== undefined && (
      <Words look="strong" color="muted">
        {number}
      </Words>
    )}
  </View>
)

interface ViewProps {
  row: ListRow
  age: string
  first: boolean
  last: boolean
  large?: boolean
  onPress: (row: ListRow) => void
}
const VALUES = ['key', 'title', 'tone', 'word', 'line', 'count', 'pale'] as const satisfies readonly (keyof ListRow)[]

/** One row. Drawn again only when a value of it changes: the lists are made anew with every change at a computer. */
export const ListRowView = memo(
  function ListRowView({ row, age, first, last, large = false, onPress }: ViewProps) {
    const theme = useTheme()
    const stacked = useStacked()
    const { title, tone, word, line, count, pale } = row
    const label = [title, word, count > 0 ? `${count} wait for you` : '', line, age].filter((part) => part !== '').join(', ')
    return (
      <Pressable
        testID="row"
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => onPress(row)}
        style={({ pressed }) => [{ backgroundColor: pressed ? theme.press : theme.surface }, first && styles.first, last && styles.last]}
      >
        {!first && <View style={[styles.line, { backgroundColor: theme.hair }]} />}
        <View style={[styles.row, large && styles.large, pale && styles.pale]}>
          <Sign tone={pale ? 'quiet' : tone} />
          <View style={styles.words}>
            <View style={[styles.top, stacked && styles.stacked]}>
              <View style={stacked ? styles.whole : styles.title}>
                <Words look={large ? 'name' : 'strong'} lines={3}>
                  {title}
                </Words>
              </View>
              {age !== '' && (
                <Words look="tiny" color="muted">
                  {age}
                </Words>
              )}
              {count > 0 && (
                <View style={[styles.badge, { backgroundColor: theme.blockedText }]}>
                  <Words look="badge" color="onBadge">
                    {count}
                  </Words>
                </View>
              )}
            </View>
            {word !== '' && (
              <Words look="state" color={pale ? 'muted' : TONE_COLOR[tone]}>
                {word}
              </Words>
            )}
            {line !== '' && (
              <Words look="line" color="text2" lines={2}>
                {line}
              </Words>
            )}
          </View>
        </View>
      </Pressable>
    )
  },
  (a, b) => a.age === b.age && a.first === b.first && a.last === b.last && a.large === b.large && a.onPress === b.onPress && VALUES.every((value) => a.row[value] === b.row[value]),
)

const styles = StyleSheet.create({
  page: { padding: size.page },
  head: { flexDirection: 'row', alignItems: 'baseline', gap: 7, paddingTop: 24, paddingBottom: 7 },
  note: { paddingTop: 7 },
  first: { borderTopLeftRadius: size.card, borderTopRightRadius: size.card, borderCurve: 'continuous' },
  last: { borderBottomLeftRadius: size.card, borderBottomRightRadius: size.card, borderCurve: 'continuous' },
  line: { height: StyleSheet.hairlineWidth, marginLeft: 43 },
  row: { flexDirection: 'row', gap: 11, minHeight: size.row, paddingVertical: 11, paddingHorizontal: 14 },
  large: { paddingTop: 13, paddingBottom: 14 },
  pale: { opacity: 0.75 },
  words: { flex: 1, gap: 2 },
  top: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  title: { flex: 1 },
  stacked: { flexWrap: 'wrap', rowGap: 2 },
  whole: { width: '100%' },
  badge: { minWidth: 22, minHeight: 22, borderRadius: 99, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
})
