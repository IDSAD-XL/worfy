/**
 * Every match of `pattern` (flag `g`) in `text`, as `text.matchAll(pattern)` gives them, with the named groups. In Hermes, the
 * engine of the phone app, `matchAll` leaves `groups` and `indices.groups` undefined, and `exec` does not (worfy-mobile
 * ticket 01). scripts/hermes-check.mjs refuses a `matchAll` whose `groups` are read.
 */
export function* execAll(text: string, pattern: RegExp): Generator<RegExpExecArray, void> {
  // As matchAll does: without the flag, exec would find the first match for ever.
  if (!pattern.global) throw new TypeError(`execAll needs the flag g: ${String(pattern)}`)
  // A copy, as matchAll makes one: the caller's pattern keeps its lastIndex, and two loops over one pattern do not meet.
  const own = new RegExp(pattern)
  own.lastIndex = pattern.lastIndex
  const whole = /[uv]/.test(own.flags)
  for (let match = own.exec(text); match; match = own.exec(text)) {
    if (match[0] === '') own.lastIndex += whole && (text.codePointAt(own.lastIndex) ?? 0) > 0xffff ? 2 : 1
    yield match
  }
}
