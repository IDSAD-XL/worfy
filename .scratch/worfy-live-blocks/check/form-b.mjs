// Form B: reads a fenced block `worfy-ui`: one statement a line, `name = Component(...)`, arguments by position.
// Pure functions, no dependencies. A block with anything unknown in it is broken as a whole.

const ARITY = { Blocks: [1, 1], Questions: [1, 1], Question: [3, 5], Option: [1, 3] }

/** The blocks at the top level of the text; a block in a quote, in a list or inside another fence is not one of them. */
export function blocksOf(text) {
  const out = []
  let fence = null, own = null
  for (const line of text.split(/\r?\n/)) {
    const mark = /^ {0,3}(`{3,}|~{3,})\s*(.*)$/.exec(line)
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) { if (own) out.push(own.join('\n')); fence = own = null }
      else own?.push(line)
    } else if (mark) { fence = mark[1]; own = mark[2].trim() === 'worfy-ui' ? [] : null }
  }
  if (own) out.push(own.join('\n'))
  return out
}

function tokens(source) {
  const out = []
  const re = /\s+|("(?:[^"\\\n]|\\.)*")|(-?\d+(?:\.\d+)?)|([A-Za-z_]\w*)|([=(),[\]])/gy
  while (re.lastIndex < source.length) {
    const at = re.lastIndex, m = re.exec(source)
    if (!m) throw new Error(`unexpected text at ${at}`)
    if (m[1]) out.push({ value: JSON.parse(m[1]) })
    else if (m[2]) out.push({ value: Number(m[2]) })
    else if (m[3]) out.push({ word: m[3] })
    else if (m[4]) out.push({ sign: m[4] })
  }
  return out
}

function statements(source) {
  const list = tokens(source), names = new Map()
  let i = 0
  const sign = (s) => { if (list[i]?.sign !== s) throw new Error(`"${s}" expected`); i++ }
  const args = (close) => {
    const out = []
    while (list[i]?.sign !== close) { out.push(expression()); if (list[i]?.sign === ',') i++; else break }
    sign(close)
    return out
  }
  function expression() {
    const t = list[i++]
    if (!t) throw new Error('the block ends too early')
    if ('value' in t) return t.value
    if (t.sign === '[') return args(']')
    if (!t.word) throw new Error(`unexpected "${t.sign}"`)
    if (t.word === 'true' || t.word === 'false') return t.word === 'true'
    if (t.word === 'null') return null
    if (list[i]?.sign !== '(') return { ref: t.word }
    i++
    const known = ARITY[t.word]
    if (!known) throw new Error(`unknown component ${t.word}`)
    const a = args(')')
    if (a.length < known[0] || a.length > known[1]) throw new Error(`${t.word} has ${a.length} arguments`)
    return { is: t.word, args: a }
  }
  while (i < list.length) {
    const name = list[i++].word
    if (!name) throw new Error('a name expected')
    sign('=')
    if (names.has(name)) throw new Error(`${name} is written twice`)
    names.set(name, expression())
  }
  return names
}

/** `foreign`: what the Session has read or was told. A round whose question stands there word for word is a copy, as in form A. */
export function parseBlock(source, { foreign = [] } = {}) {
  const r = readBlock(source)
  const copy = r.kind === 'round' && r.questions.some((q) => foreign.some((f) => f.includes(JSON.stringify(q.title)) && f.includes(JSON.stringify(q.body))))
  return copy ? { kind: 'none', reason: 'a copy of a text the Session has read' } : r
}

function readBlock(source) {
  try {
    const names = statements(source), open = new Set(), used = new Set(['root'])
    const get = (x) => {
      if (Array.isArray(x)) return x.map(get)
      if (!x || typeof x !== 'object') return x
      if (x.is) return { is: x.is, args: x.args.map(get) }
      if (!names.has(x.ref)) throw new Error(`${x.ref} is not written`)
      if (open.has(x.ref)) throw new Error(`${x.ref} holds itself`)
      open.add(x.ref); used.add(x.ref)
      const v = get(names.get(x.ref))
      open.delete(x.ref)
      return v
    }
    const list = (x, is) => { if (!Array.isArray(x) || !x.length || x.some((v) => v?.is !== is)) throw new Error(`a list of ${is} expected`); return x }
    const words = (x) => { if (typeof x !== 'string') throw new Error('a string expected'); return x }
    const root = get({ ref: 'root' })
    if (root?.is !== 'Blocks') throw new Error('root is not Blocks')
    const unused = [...names.keys()].filter((n) => !used.has(n))
    if (unused.length) throw new Error(`never used: ${unused.join(', ')}`)
    const questions = list(root.args[0], 'Questions').flatMap((qs) => list(qs.args[0], 'Question')).map((q, i) => ({
      n: i + 1, title: words(q.args[0]), body: words(q.args[1]), advice: words(q.args[2]), multiple: q.args[4] === true,
      options: (q.args[3]?.length ? list(q.args[3], 'Option') : []).map((o) => ({ label: words(o.args[0]), note: o.args[1] ?? '', recommended: o.args[2] === true })),
    }))
    return { kind: 'round', questions }
  } catch (e) {
    return { kind: 'broken', reason: e.message }
  }
}
