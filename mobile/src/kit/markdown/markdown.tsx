// An agent's text as it stands in a chat: paragraphs, lists, code and tables, the last two scrolling sideways. What is in the text
// is read by blocks.ts.
import { memo, useState } from 'react'
import { Linking, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { size, type Theme, useTheme } from '../theme'
import { type Block, blocksOf, plainOf, type Span } from './blocks'
import { columnsOf } from './columns'

/** The letters with equal widths that iOS itself has. */
const MONO = 'ui-monospace'

/** `text` grows while the agent writes it: then nothing of it is kept for later. */
export const Markdown = memo(function Markdown({ text, grows = false }: { text: string; grows?: boolean }) {
  return <Blocks blocks={blocksOf(text, !grows)} />
})

function Blocks({ blocks, close = false }: { blocks: readonly Block[]; close?: boolean }) {
  return (
    <View style={close ? styles.close : styles.blocks}>
      {blocks.map((block, at) => (
        <Part key={at} block={block} />
      ))}
    </View>
  )
}

function Part({ block }: { block: Block }) {
  const theme = useTheme()
  switch (block.kind) {
    case 'text':
      return (
        <Text selectable style={[styles.text, { color: theme.text }]}>
          <Spans spans={block.spans} />
        </Text>
      )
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
                <Blocks blocks={blocks} close />
              </View>
            </View>
          ))}
        </View>
      )
    case 'quote':
      return (
        <View style={[styles.quote, { borderColor: theme.border }]}>
          <Blocks blocks={block.blocks} />
        </View>
      )
    case 'code':
      return (
        <ScrollView horizontal testID="code" accessibilityLabel="Code" style={[styles.code, { backgroundColor: theme.code }]} contentContainerStyle={styles.inCode}>
          <Text selectable style={[styles.letters, { color: theme.text }]}>
            {block.text}
          </Text>
        </ScrollView>
      )
    case 'table':
      return <Table table={block} />
    case 'line':
      return <View style={[styles.line, { backgroundColor: theme.border }]} />
  }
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
  const widths = columnsOf(table, room, fontScale)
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
          {table.rows.map((row, n) => (
            <View key={n} style={[styles.row, styles.under, { borderColor: theme.hair }]} accessible accessibilityLabel={row.map((cell, at) => `${names[at]}: ${plainOf(cell)}`).join(', ')}>
              {row.map((cell, at) => (
                <View key={at} style={place(at)}>
                  <Text style={[styles.value, at === 0 && styles.bold, side(at), { color: theme.text }]}>
                    <Spans spans={cell} />
                  </Text>
                </View>
              ))}
            </View>
          ))}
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
  code: { borderRadius: 12, borderCurve: 'continuous', flexGrow: 0 },
  inCode: { paddingVertical: 12, paddingHorizontal: 14 },
  letters: { fontFamily: MONO, fontSize: size.letter.small, lineHeight: 20 },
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
