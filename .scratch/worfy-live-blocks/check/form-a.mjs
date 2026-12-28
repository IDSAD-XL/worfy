// Form A: reads a round of questions written in the format of the skill `grilling`
// (`❓ **Q1** - **title**: body`, then `➡️ advice`). Pure functions, no dependencies.
// Rule of the whole file: when in doubt, the text is not a round, and a question has no options.
// The person then sees the text as it is, which is what worfy shows today.

const HEAD = /^ {0,3}❓\uFE0F?\s*\*\*\s*Q(\d{1,2})\s*(?:\*\*\s*[-–—:.]?\s*\*\*|[-–—:.]\s*)(.+?)\*\*\s*(.*)$/u
const ADVICE = /^ {0,3}➡\uFE0F?\s*(.*)$/u
const RULE = /^ {0,3}(?:-\s*){3,}$|^ {0,3}(?:\*\s*){3,}$/
const ITEM = /^( {0,3})(?:[-*+]|\d{1,2}[.)])\s+(.*)$/
const PLACEHOLDER = /^<[^<>]+>$/
const MAX_QUESTIONS = 30
const MAX_OPTIONS = 8
const MAX_LABEL = 200
const LATIN = 'abcdefgh'
const CYRILLIC = 'абвгдежз'

const none = (reason) => ({ kind: 'none', reason })

/** One line of text for comparisons: no Markdown marks, no emoji selector, single spaces, lower case. */
export function plain(text) {
  return text.replace(/\uFE0F/g, '').replace(/[*_`"«»“”]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
}

// Marks each line that is the agent's own top-level text: not in a code fence, not quoted, not indented code.
function topLevel(lines) {
  let fence = null
  return lines.map((line) => {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null
      return false
    }
    if (mark) { fence = mark[1]; return false }
    return !/^ {0,3}>/.test(line) && !/^(?: {4}|\t)/.test(line)
  })
}

/**
 * Reads one text block of the agent.
 * `foreign`: what the Session has read or was told (results of tools, messages of the person). A question that
 * stands there word for word is a copy, so the text is not a round.
 * `skillCalled`: false when the Session is known not to have called `grilling`; undefined when nobody can tell.
 */
export function parseRound(text, { foreign = [], skillCalled } = {}) {
  if (skillCalled === false) return none('the skill was not called in this Session')
  const lines = text.split(/\r?\n/)
  const top = topLevel(lines)
  const heads = []
  lines.forEach((line, at) => {
    const m = top[at] ? HEAD.exec(line) : null
    if (m) heads.push({ at, n: Number(m[1]), title: m[2].replace(/[:\s]+$/, '').trim(), rest: m[3].replace(/^\s*:\s*/, '').trim() })
  })
  if (!heads.length) return none('no question line')
  if (heads.length > MAX_QUESTIONS) return none('too many questions')
  if (heads.some((h, i) => h.n !== heads[0].n + i)) return none('the numbers do not follow each other')
  if (heads.some((h) => !h.title || PLACEHOLDER.test(h.title) || PLACEHOLDER.test(h.rest))) return none('a template, not a question')
  const seen = foreign.map(plain)
  if (heads.some((h) => seen.some((s) => s.includes(plain(`Q${h.n} - ${h.title}`)) || s.includes(plain(`Q${h.n} — ${h.title}`)))))
    return none('a copy of a text the Session has read')

  let tail = ''
  const questions = heads.map((h, i) => {
    const last = i === heads.length - 1
    const end = last ? lines.length : heads[i + 1].at
    const adviceAt = lines.findIndex((l, at) => at > h.at && at < end && top[at] && ADVICE.test(l))
    const bodyEnd = adviceAt < 0 ? end : adviceAt
    const body = [h.rest, ...lines.slice(h.at + 1, bodyEnd).filter((l, k) => !(adviceAt < 0 && top[h.at + 1 + k] && RULE.test(l)))].join('\n').trim()
    let advice = ''
    if (adviceAt >= 0) {
      const own = [ADVICE.exec(lines[adviceAt])[1]]
      let at = adviceAt + 1
      for (; at < end; at++) {
        if (top[at] && RULE.test(lines[at])) { at++; break }
        // After the last question a new plain paragraph is a closing remark, not a part of the advice.
        if (last && own.join('').trim() && top[at] && lines[at].trim() && !lines[at - 1].trim() && !ITEM.test(lines[at])) break
        own.push(lines[at])
      }
      advice = own.join('\n').trim()
      if (last) tail = lines.slice(at).join('\n').trim()
    }
    const found = PLACEHOLDER.test(advice) ? null : optionsOf(h.title, body, advice)
    return { n: h.n, title: h.title, body, advice, options: found?.options ?? [], recommended: found?.recommended ?? null, how: found?.how ?? null }
  })
  if (questions.some((q) => PLACEHOLDER.test(q.advice))) return none('a template, not a question')
  if (!questions.some((q) => q.advice)) return none('no advice at all')
  return { kind: 'round', intro: lines.slice(0, heads[0].at).join('\n').trim(), questions, tail }
}

const letterIndex = (c) => { const l = c.toLowerCase(); const i = LATIN.indexOf(l); return i >= 0 ? i : CYRILLIC.indexOf(l) }

// "**Card** - money returns in 3 days" -> { label: 'Card', note: 'money returns in 3 days' }
function option(raw) {
  const text = raw.replace(/\s+/g, ' ').trim().replace(/[;,.]$/, '').trim()
  const bold = /^\*\*(.+?)\*\*\s*[-–—:.,]*\s*(.*)$/.exec(text)
  if (bold) return { label: bold[1].replace(/[:.]$/, '').trim(), note: bold[2].trim() }
  const cut = /^(.{1,80}?)(?:\s[-–—]\s|:\s)(.+)$/.exec(text)
  return cut ? { label: cut[1].trim(), note: cut[2].trim() } : { label: text, note: '' }
}

const usable = (options) => options.length >= 2 && options.length <= MAX_OPTIONS && options.every((o) => o.label && o.label.length <= MAX_LABEL) &&
  new Set(options.map((o) => plain(o.label))).size === options.length

const startsWith = (advice, label) => {
  const a = plain(advice), l = plain(label)
  return l.length > 0 && a.startsWith(l) && !/[\p{L}\p{N}]/u.test(a[l.length] ?? '')
}
const namedFirst = (advice, options) => {
  const hits = options.flatMap((o, i) => (startsWith(advice, o.label) ? [i] : []))
  // "Card" and "Card and balance": the longer one is meant.
  return hits.length ? hits.sort((a, b) => options[b].label.length - options[a].label.length)[0] : null
}
function letterFirst(advice, count) {
  const m = /^(?:option|variant|вариант)?\s*\(?([a-hа-з])(?:\)|\.(?=\s|$)|(?=\s*[-–—:,]|$))/iu.exec(plain(advice))
  const i = m ? letterIndex(m[1]) : -1
  return i >= 0 && i < count ? i : null
}

export function optionsOf(title, body, advice) {
  return lettered(body, advice) ?? listed(body, advice) ?? either(title, body, advice)
}

// "(a) … (b) …", in one paragraph or one a line. The letters must run from the first one without a gap.
function lettered(body, advice) {
  const text = body.replace(/^\s*(?:[-*+]\s+)?\*\*\(?([a-hа-з])[).]\s*\*\*/gimu, '($1)').replace(/^\s*(?:[-*+]\s+)?\(?([a-hа-з])\)\s/gimu, '($1) ')
    .replace(/^\s*(?:[-*+]\s+)\*\*\(?([a-hа-з])[).]\s+/gimu, '($1) **')
  const marks = [...text.matchAll(/(^|[\s*])\(([a-hа-з])\)\s*/gimu)]
  if (marks.length < 2 || marks.some((m, i) => letterIndex(m[2]) !== i)) return null
  const options = marks.map((m, i) => {
    const from = m.index + m[0].length
    let piece = text.slice(from, i + 1 < marks.length ? marks[i + 1].index : undefined).split(/\n\s*\n/)[0]
    if (i + 1 === marks.length) piece = piece.split(/\n(?!\s{2,})/)[0].split(/(?<=[^.\s][.?!])\s+(?=[\p{Lu}])/u)[0].replace(/\?$/, '')
    return option(piece.trim().replace(/[\s,;]*(?:\s(?:or|and|или|и|либо))?[\s,;]*$/iu, ''))
  })
  if (!usable(options)) return null
  return { options, recommended: letterFirst(advice, options.length) ?? namedFirst(advice, options), how: 'letters' }
}

// A list without letters may hold facts, not options. It counts only when it is the only list, stands after a line that
// ends with ":" or "?", and the advice begins with one of its items.
function listed(body, advice) {
  const lines = body.split('\n')
  const at = lines.flatMap((l, i) => (ITEM.test(l) ? [i] : []))
  if (at.length < 2) return null
  const inside = lines.slice(at[0], at.at(-1) + 1)
  if (inside.some((l) => l.trim() && !ITEM.test(l) && !/^\s{2,}/.test(l))) return null
  const before = lines.slice(0, at[0]).filter((l) => l.trim()).at(-1) ?? ''
  if (!/[:?]\**\s*$/.test(before)) return null
  const options = at.map((from, i) => option([ITEM.exec(lines[from])[2], ...lines.slice(from + 1, at[i + 1] ?? from + 1)].join(' ')))
  if (!usable(options)) return null
  const recommended = namedFirst(advice, options)
  return recommended === null ? null : { options, recommended, how: 'list' }
}

// "X or Y" only where both ends of both parts are visible: the whole title, the words after a colon, or parts marked by
// bold, code or quotes. And the advice begins with one of them.
function either(title, body, advice) {
  const asked = (body.replace(/\n+/g, ' ').match(/[^.?!]*\?/g) ?? []).at(-1) ?? ''
  const marked = [...asked.matchAll(/\*\*([^*]+)\*\*|`([^`]+)`|«([^»]+)»|"([^"]+)"|“([^”]+)”/g)]
  const candidates = [title.replace(/\?$/, '')]
  if (asked.includes(':')) candidates.push(asked.slice(asked.lastIndexOf(':') + 1).replace(/\?$/, ''))
  if (marked.length === 2 && /^,?\s+(?:or|или|либо)\s+$/iu.test(asked.slice(marked[0].index + marked[0][0].length, marked[1].index)))
    candidates.unshift(marked.map((m) => m.slice(1).find(Boolean)).join(' or '))
  for (const c of candidates) {
    const parts = c.split(/,?\s+(?:or|или|либо)\s+|,\s+/iu).map((p) => p.trim())
    if (parts.length < 2 || !/\s(?:or|или|либо)\s/iu.test(c)) continue
    const options = parts.map((p) => ({ label: p.replace(/[*`"«»“”]/g, ''), note: '' }))
    if (!usable(options) || options.some((o) => o.label.split(/\s+/).length > 4)) continue
    const recommended = namedFirst(advice, options)
    if (recommended !== null) return { options, recommended, how: 'either' }
  }
  return null
}

/** A loose look: could this question have options at all? Wider than the parser on purpose, only for the count of what it may have missed. */
export function mayHaveOptions(title, body) {
  const letters = new Set([...body.matchAll(/(?:^|[\s*(])([a-hа-з])\)/gimu)].map((m) => m[1].toLowerCase()))
  const items = body.split('\n').filter((l) => /^\s*(?:[-*+]|\d{1,2}[.)])\s+/.test(l)).length
  const asked = [title, ...(body.match(/[^.?!\n]*\?/g) ?? [])].some((s) => /\s(?:or|vs\.?|или|либо)\s/iu.test(s))
  return letters.size >= 2 || items >= 2 || asked
}
