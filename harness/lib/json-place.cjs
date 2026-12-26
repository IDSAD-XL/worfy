// Where a text stops being JSON. The parser's own reason quotes the text around the place, and what a script prints
// stays in the transcript, so a script that reads a person's draft names this place instead.
//
//   jsonPlace(text) → { line, column }
//     Both from 1, for a text JSON.parse refused: the first character that cannot stand where it does, or the end of
//     the text when it is cut short. A word or a number is one piece: its place is where it starts.
"use strict"

const PIECES = {
    space: /[ \t\r\n]*/y,
    word: /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y,
    // eslint-disable-next-line no-control-regex -- JSON has no control character inside a string
    chars: /[^"\\\u0000-\u001f]*/y,
    escape: /\\(?:["\\/bfnrt]|u[\da-fA-F]{4})/y,
}

function jsonPlace(text) {
    let at = 0
    /** Steps over `piece` when it stands here; false when it does not. */
    const take = (piece) => {
        const re = PIECES[piece]
        re.lastIndex = at
        const found = re.exec(text)
        if (found !== null) at += found[0].length
        return found !== null
    }
    const takeChar = (char) => {
        if (text[at] !== char) return false
        at++
        return true
    }
    const takeString = () => {
        if (!takeChar('"')) return false
        do take("chars")
        while (take("escape"))
        return takeChar('"')
    }
    // The brackets that close what is open, the innermost last.
    const open = []
    const close = () => {
        if (open.length === 0 || !takeChar(open.at(-1))) return false
        open.pop()
        return true
    }
    let want = "value"
    /** Whether the bracket before this place opened: only then may it close right away. */
    let opened = false
    for (;;) {
        take("space")
        if (opened && close()) want = "comma"
        else if (want === "comma") {
            if (!close()) {
                if (open.length === 0 || !takeChar(",")) break
                want = open.at(-1) === "}" ? "key" : "value"
            }
        } else if (want === "key") {
            if (!takeString()) break
            take("space")
            if (!takeChar(":")) break
            want = "value"
        } else {
            const bracket = takeChar("{") ? "}" : takeChar("[") ? "]" : null
            if (bracket !== null) {
                open.push(bracket)
                opened = true
                want = bracket === "}" ? "key" : "value"
                continue
            }
            if (text[at] === '"' ? !takeString() : !take("word")) break
            want = "comma"
        }
        opened = false
    }
    const before = text.slice(0, at).split("\n")
    return { line: before.length, column: before.at(-1).length + 1 }
}

module.exports = { jsonPlace }
