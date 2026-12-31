// An agent's text as it stands in a chat: paragraphs, lists, code and tables, the last two scrolling sideways. What is in the text
// is read by blocks.ts.
import { createContext, memo, useContext, useMemo, useState } from 'react'
import { Linking, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { Code } from '../code'
import { Opened } from '../opened'
import { size, type Theme, useTheme } from '../theme'
import { type Block, blocksOf, growingBlocksOf, piecesOf, plainOf, type Span } from './blocks'
import { columnsOf } from './columns'

/** The letters with equal widths that iOS itself has. */
const MONO = 'ui-monospace'

/** The key of the text on its page. */
const Of = createContext('')

/** `text` grows while the agent writes it. `of`: what it is on a page that draws one text into the place of another. */
export const Markdown = memo(function Markdown({ text, grows = false, of = '' }: { text: string; grows?: boolean; of?: string }) {
  return (
    <Of value={of}>
      <Blocks blocks={grows ? growingBlocksOf(text) : blocksOf(text)} path="" />
    </Of>
  )
})

/** `path`: where they stand in the text. */
function Blocks({ blocks, path, close = false }: { blocks: readonly Block[]; path: string; close?: boolean }) {
  const of = useContext(Of)
  return (
    <View style={close ? styles.close : styles.blocks}>
      {blocks.map((block, at) => {
        const place = `${path}/${at}`
        // What goes under a finger to the side is another one in each text: else it stands where the finger left the one before.
        return <Part key={block.kind === 'code' || block.kind === 'table' ? of + place : at} block={block} place={place} />
      })}
    </View>
  )
}

/** Drawn again only when the block itself is another one: of a text that grows, the last. */
const Part = memo(function Part({ block, place }: { block: Block; place: string }) {
  const theme = useTheme()
  switch (block.kind) {
    case 'text': {
      const words = piecesOf(block.spans).map((spans, at) => (
        <Text key={at} selectable style={[styles.text, { color: theme.text }]}>
          <Spans spans={spans} />
        </Text>
      ))
      return words.length === 1 ? words[0] : <View>{words}</View>
    }
    case 'heading':
      return (
        <Text selectable accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>
          <Spans spans={block.spans} />
        </Text>
      )
    case 'list':
      return (
        <View style={styles.list}>
          {block.items.map(({ mark, blocks }, at) => (
            <View key={at} style={styles.item}>
              <Text style={[styles.text, styles.mark, { color: theme.muted }]}>{mark}</Text>
              <View style={styles.grow}>
                <Blocks blocks={blocks} path={`${place}/${at}`} close />
              </View>
            </View>
          ))}
        </View>
      )
    case 'quote':
      return (
        <View style={[styles.quote, { borderColor: theme.border }]}>
          <Blocks blocks={block.blocks} path={place} />
        </View>
      )
    case 'code':
      return <Program text={block.text} place={place} />
    case 'table':
      return <Table table={block} />
    case 'line':
      return <View style={[styles.line, { backgroundColor: theme.border }]} />
  }
})

function Program({ text, place }: { text: string; place: string }) {
  const opened = useContext(Opened)
  const key = useContext(Of) + place
  return <Code text={text} wide testID="code" {...(opened === null ? {} : { whole: opened.all.has(key), onWhole: () => opened.onOpen(key) })} />
}

const lookOf = ({ bold, italic, strike, code, href }: Span, theme: Theme) => [
  bold && styles.bold,
  italic && styles.italic,
  strike && styles.strike,
  code && [styles.inline, { backgroundColor: theme.raised }],
  href !== undefined && { color: theme.accent },
]
function Spans({ spans }: { spans: readonly Span[] }) {
  const theme = useTheme()
  return spans.map((span, at) => {
    const { text, href } = span
    // Nothing can be done about a link that no app of the phone opens.
    const open = href === undefined ? undefined : () => void Linking.openURL(href).catch(() => undefined)
    return (
      <Text key={at} style={lookOf(span, theme)} onPress={open} accessibilityRole={open === undefined ? undefined : 'link'}>
        {text}
      </Text>
    )
  })
}

function Table({ table }: { table: Extract<Block, { kind: 'table' }> }) {
  const theme = useTheme()
  const { fontScale } = useWindowDimensions()
  const [room, setRoom] = useState(0)
  const widths = useMemo(() => columnsOf(table, room, fontScale), [table, room, fontScale])
  const names = table.head.map(plainOf)
  const place = (at: number) => [styles.cell, { width: widths[at] }]
  const side = (at: number) => table.right[at] === true && styles.right
  return (
    <View onLayout={({ nativeEvent }) => setRoom(nativeEvent.layout.width)} style={[styles.table, { backgroundColor: theme.surface }]}>
      <ScrollView horizontal testID="table">
        <View>
          <View style={styles.row} accessible accessibilityRole="header" accessibilityLabel={`Table: ${names.join(', ')}`}>
            {table.head.map((cell, at) => (
              <View key={at} style={place(at)}>
                <Text style={[styles.name, side(at), { color: theme.muted }]}>
                  <Spans spans={cell} />
                </Text>
              </View>
            ))}
          </View>
          {table.rows.map((row, n) => {
            const words = row.map((cell, at) => `${names[at]}: ${plainOf(cell)}`)
            // VoiceOver reads a row at once. One with a link it reads cell by cell: inside of one thing nothing can be pressed.
            const leads = row.some((cell) => cell.some(({ href }) => href !== undefined))
            return (
              <View key={n} style={[styles.row, styles.under, { borderColor: theme.hair }]} accessible={!leads} accessibilityLabel={leads ? undefined : words.join(', ')}>
                {row.map((cell, at) => (
                  <View key={at} style={place(at)}>
                    <Text style={[styles.value, at === 0 && styles.bold, side(at), { color: theme.text }]} accessibilityLabel={leads ? words[at] : undefined}>
                      <Spans spans={cell} />
                    </Text>
                  </View>
                ))}
              </View>
            )
          })}
        </View>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  blocks: { gap: 10 },
  close: { gap: 5 },
  text: { fontSize: size.letter.body, lineHeight: 23 },
  heading: { fontSize: size.letter.name, lineHeight: 23, fontWeight: '700', letterSpacing: -0.2 },
  list: { gap: 5 },
  item: { flexDirection: 'row', gap: 8 },
  mark: { minWidth: 14, fontVariant: ['tabular-nums'] },
  grow: { flex: 1 },
  quote: { borderLeftWidth: 3, paddingLeft: 12 },
  inline: { fontFamily: MONO, fontSize: size.letter.small },
  bold: { fontWeight: '600' },
  italic: { fontStyle: 'italic' },
  strike: { textDecorationLine: 'line-through' },
  table: { borderRadius: 12, borderCurve: 'continuous', overflow: 'hidden' },
  row: { flexDirection: 'row' },
  under: { borderTopWidth: StyleSheet.hairlineWidth },
  cell: { paddingHorizontal: 12, paddingVertical: 9 },
  name: { fontSize: size.letter.tiny, fontWeight: '600' },
  value: { fontSize: size.letter.line, lineHeight: 20, fontVariant: ['tabular-nums'] },
  right: { textAlign: 'right' },
  line: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
})
