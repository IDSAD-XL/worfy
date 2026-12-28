// agent-instructions-app.md for the two kinds of Session that read it (worfy-polish ticket 556): the wakes, and the Chat
// under «Only worfy's own data», have no tool but those of worfy-app; the Chat that may do everything is a full Session.
// What only one of them is told stands between marker lines of its own: <!-- own-data --> … <!-- /own-data --> and
// <!-- everything --> … <!-- /everything -->. The other one's block goes with its markers, one's own loses the markers.
const block = (name: string): RegExp => new RegExp(`^<!-- ${name} -->\\r?\\n([\\s\\S]*?)^<!-- /${name} -->\\r?\\n`, 'gmu')

/** `text` as a Session reads it: `full`, the Chat that may do everything; else a wake's. */
export function instructionsFor(text: string, full: boolean): string {
  const [own, other] = full ? ['everything', 'own-data'] : ['own-data', 'everything']
  return text.replace(block(other), '').replace(block(own), '$1')
}
