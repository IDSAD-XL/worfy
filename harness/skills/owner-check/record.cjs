// Records the owner's decision on a manual item of a ticket: the block "owner-check: record the decision" of
// SKILL.md beside this file runs it with the words that skill names, in their order. A file and not `node -e`: bash
// on Windows cuts a command off after about 8,000 characters. record-list.cjs runs it once per item of a list, with a last
// word `list`: there an item that is closed or failed by now is refused, since nobody looked at it again. For a list of
// decisions the word is `decisions`, and after it comes the JSON of where the owner looked, for the rework ticket of a Fail.
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process")
const [root, epic, nn, itemArg, verdict, platform, copy, sha, wordsFile, hash, date, mode, stateArg] = process.argv.slice(2)
const { parseDoneSection, itemState, itemTextHash, itemByHash } = require(path.join(root, "lib", "evidence.cjs"))
const { RECIPE_PLACES, recipeNameOf } = require(path.join(root, "lib", "recipe.cjs"))
const privacy = require(path.join(root, "lib", "privacy.cjs"))
const { harnessHome } = require(path.join(root, "hooks", "eval-env.cjs"))
const { takeTicketLock } = require(path.join(root, "lib", "ticket-lock.cjs"))
const stop = (why) => { console.log(`refused: ${why}`); process.exit(1) }
// The answer of epic-status in a large project is more than the 1 MB execFileSync reads without maxBuffer.
const script = (name, args) => cp.execFileSync(process.execPath, [path.join(root, "bin", name), ...args], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] })
if (!["pass", "fail"].includes(verdict)) stop(`the verdict is pass or fail, got "${verdict}"`)
if (!["mac", "windows", "linux"].includes(platform)) stop(`the platform is mac, windows or linux, got "${platform}"`)
if (!["stable", "installed", "dev"].includes(copy)) stop(`the copy is stable, installed or dev, got "${copy}"`)
if (sha !== "-" && !/^[0-9a-f]{7,40}$/i.test(sha)) stop(`the sha is 7 to 40 hex digits or -, got "${sha}"`)
if (hash !== "-" && !/^[0-9a-f]{16}$/.test(hash)) stop(`the hash is 16 hex digits or -, got "${hash}"`)
if (!/^[0-9]+$/.test(itemArg) || !/^[0-9]+$/.test(nn)) stop(`the ticket and the item are numbers, got "${nn}" and "${itemArg}"`)
let prof
try { prof = JSON.parse(script("profile", ["--json"])) } catch { prof = null }
const opts = { doneSection: prof?.tickets?.done_section, manualMark: prof?.tickets?.manual_mark }
const scratch = script("ticket", ["root"]).trim()
const issues = (e) => path.join(scratch, e, "issues")
const ticketFile = (e, n) => {
    const dir = issues(e)
    const found = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".md") && new RegExp(`^0*${Number(n)}-`).test(f)) : []
    return found.length === 1 ? fs.realpathSync(path.join(dir, found[0])) : null
}
// The item: it must be a manual item of this ticket, read by the parser `ticket evidence` reads it with. `want`: the hash
// of its text once that is known, and then the text finds it, not the number, which another item may have by now; `count`:
// how many items there were at the read `k` is of, when that is known (itemByHash).
const LOST = {
    none: "no item has its text now",
    several: "several items have its text and the list of items has changed, so nothing tells which of them it is",
}
const itemOf = (e, n, k, want, count) => {
    const file = ticketFile(e, n)
    if (!file) return { why: `no single ticket ${n} in epic ${e}` }
    const items = parseDoneSection(fs.readFileSync(file, "utf8"), opts)
    const { item: it, why } = want === undefined ? { item: items.find((x) => x.index === k) } : itemByHash(items, want, k, count)
    if (why) return { why: `item ${k} of ${e} ${n} is not found again: ${LOST[why]}` }
    if (!it) return { why: `${e} ${n} has no item ${k}: its "done" section has ${items.length} checkbox item(s)` }
    if (!it.manual) return { why: `item ${k} of ${e} ${n} is not a manual item: an owner check proves only a manual item` }
    return { file, it, count: items.length }
}
// The ref of an owner-check line: the day and the words.
const refOf = (day, said, given) => `${day}: ${said || `${given}, no words`}`
/** The words before the quote in a rework ticket, and what it quotes when the owner said nothing. */
const IN_WORDS = "In the words of the owner:", NO_WORDS = "(no words)"
// What a rework ticket says of the Fail that filed it (below), null for another ticket: the item its `Source:` line names, and
// `ref`, the ref of that Fail. Only the quote after IN_WORDS is the owner's: a ticket written by hand may quote anything, and has no `ref`.
const reworkOf = (text) => {
    const lines = text.split(/\r?\n/)
    const end = lines.findIndex((l) => /^## /.test(l))
    const head = lines.slice(0, end < 0 ? lines.length : end)
    const src = head.map((l) => /^Source: owner-check fail (\S+) of (\S+) (\d+), item (\d+)/.exec(l)).find(Boolean)
    if (!src) return null
    const at = head.findIndex((l) => l.includes(IN_WORDS))
    const said = at < 0 ? undefined : head.slice(at + 1).find((l) => l.startsWith("> "))?.slice(2).trim()
    return { epic: src[2], num: src[3], item: Number(src[4]), ref: said && refOf(src[1], said === NO_WORDS ? "" : said, "fail") }
}
// The item a rework ticket reworks: it has the text `want` too, and its number `k` in `Source:` is of the day of the Fail. Of
// several items with the text it is the one whose last owner-check is a fail, or, when this Pass comes again, the one that has
// it already: its line ends with `mark`. `failRef`: the ref of the Fail that filed the rework ticket, when the ticket quotes the
// owner's words. What is left with the text may be the twin of the one that failed, whose words were changed since. So a
// single item counts only with a Fail of its own, and with this very one when another item has that; and no item counts whose
// Fail is another one, quoted by another rework ticket: that ticket's Pass is the one that ticks it.
const reworkedItem = (e, n, k, want, mark, failRef) => {
    const file = ticketFile(e, n)
    if (!file) return itemOf(e, n, k, want)
    const items = parseDoneSection(fs.readFileSync(file, "utf8"), opts)
    const same = items.filter((x) => x.manual && itemTextHash(x.text) === want)
    const checks = (x) => x.evidence.filter((line) => line.kind === "owner-check")
    const fails = (x) => checks(x).filter((line) => line.verdict === "fail").map((line) => line.ref)
    if (!same.length) return itemOf(e, n, k, want)
    const had = same.filter((x) => checks(x).some((line) => line.ref.endsWith(mark)))
    const found = had.length || same.length === 1 ? (had.length ? had : same) : same.filter((x) => checks(x).at(-1)?.verdict === "fail")
    if (found.length !== 1) return { why: `${same.length} items of ${e} ${n} have its text, and ${found.length} of them wait after a Fail, so nothing tells which it is` }
    const it = found[0], own = fails(it)
    if (!had.length && !own.includes(failRef)) {
        const dir = issues(e)
        const other = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort().find((f) => {
            const of = reworkOf(fs.readFileSync(path.join(dir, f), "utf8"))
            return of?.epic === e && Number(of.num) === Number(n) && own.includes(of.ref)
        })
        if (other) return { why: `the item of ${e} ${n} that has its text now failed by itself, and ${other} is the rework of that Fail` }
        if (failRef && same.length === 1 && (!own.length || items.some((x) => fails(x).includes(failRef))))
            return { why: `the one item of ${e} ${n} that has its text now has no line of that Fail under it: the line is not there or reads otherwise, so nothing tells whether it is the one that failed` }
    }
    return { file, it, count: items.length }
}
const first = itemOf(epic, nn, Number(itemArg))
if (first.why) stop(first.why)
if (hash !== "-" && itemTextHash(first.it.text) !== hash) stop(`item ${itemArg} of ${epic} ${nn} is not the item the owner decided on: its text has changed, or another item has this number now`)
// The line that the owner accepted the epic is not a check of its own: it goes after every other manual item of the epic,
// so a Pass on it waits while one is open. worfy's Accept by use sends it last, and an item may have come or failed since.
// Another such line does not count: a Fail of the line files a rework ticket with the same one, and each would wait for the other.
// shortcut: accepts the old Russian token, remove once every registered project's tickets are in English
const EPIC_LINE = /^(?:владелец принял|(?:the )?owner (?:has )?accept(?:s|ed)(?: the)?) epic(?![\p{L}\p{N}])/iu
const isEpicLine = (it) => EPIC_LINE.test(it.text.replace(/^\([^)]*\)\s*/u, ""))
if (verdict === "pass" && isEpicLine(first.it)) {
    const waits = fs.readdirSync(issues(epic)).filter((f) => /^\d+-.*\.md$/.test(f)).sort().flatMap((f) => {
        const num = Number(/^\d+/.exec(f)[0])
        return parseDoneSection(fs.readFileSync(path.join(issues(epic), f), "utf8"), opts)
            .filter((x) => x.manual && !x.checked && itemState(x).state !== "verified" && !isEpicLine(x))
            .map((x) => `${String(num).padStart(2, "0")} item ${x.index}`)
    })
    if (waits.length) stop(`the owner accepts ${epic} as a whole after its other manual items, and these still wait: ${waits.join(", ")}`)
}
// The words: one line with no control character (a NUL cannot go on to `ticket`), no " · " (it splits the fields), personal data replaced by a stand-in.
let words = wordsFile === "-" ? "" : fs.readFileSync(wordsFile, "utf8")
words = words.split(/\r?\n/).map((l) => l.replace(/^\s*>\s?/, "")).join(" ").replace(/·/g, "-").replace(/[\s\p{Cc}]+/gu, " ").trim()
const STAND_IN = { "home-path": "<home>", host: "<host>", "tailscale-ip": "<ip>", uuid: "<uuid>", email: "<email>", token: "<token>", deny: "<private>" }
const personalWords = () => { try { return privacy.personal(harnessHome()).deny } catch (e) { stop(e.message) } }
const privacyOptions = { hostname: os.hostname(), deny: personalWords() }
const replaced = []
for (const f of privacy.findings(words, privacyOptions).reverse()) {
    let start = f.index
    // A home folder path goes whole up to the user name: the root, the home folder and the name become <home>.
    if (f.rule === "home-path") while (start > 0 && !/[\s"`(<]/.test(words[start - 1])) start--
    words = words.slice(0, start) + (STAND_IN[f.rule] || "<private>") + words.slice(f.index + f.length)
    replaced.push(f.rule)
}
const left = privacy.findings(words, privacyOptions)
if (left.length) stop(`the owner words still hold personal data after the stand-ins (${left.map((f) => f.rule).join(", ")}): rewrite them`)
if (replaced.length) console.log(`owner words: replaced by a stand-in: ${[...new Set(replaced)].join(", ")}`)
const ref = refOf(date, words, verdict)
// Nobody looked at the item of a list again since the click, so what its lines say by now stands: a Fail wins, and one closed or
// proved another way gets no second word. The list sent again finds its own line, which is no other way.
if (mode === "list") {
    const it = first.it, { state } = itemState(it), at = `item ${itemArg} of ${epic} ${nn}`
    if (state === "failed") stop(`${at} has a Fail as its last line: it waits for its rework`)
    if (!it.evidence.some((x) => x.kind === "owner-check" && x.ref === ref)) {
        if (it.checked) stop(`${at} is closed already`)
        if (state === "verified") stop(`${at} is proved already by another line, only its box is not ticked`)
    }
}
// One owner-check line per decision: the same verdict, ref, platform and copy already there adds nothing.
const sameLine = (it, lineRef) => it.evidence.some((x) => x.kind === "owner-check" && x.verdict === verdict && x.ref === lineRef && x.platform === platform && x.copy === copy)
// A message of decisions sent again after its Pass was recorded and the owner failed the item: that Pass must not tick it,
// nor the item it reworks.
const failedSince = (it, lineRef) => mode === "decisions" && verdict === "pass" && itemState(it).state === "failed" && sameLine(it, lineRef)
if (failedSince(first.it, ref)) stop(`item ${itemArg} of ${epic} ${nn} has a Fail after this very Pass: it waits for its rework`)
// Where the owner looked, as the line of a rework ticket: "" without it. Each part has a form of its own; one that has another
// is left out with a note, for the decision counts more. A picture is named without a folder: it lies in worfy's data folder.
const stateLine = (given) => {
    if (!given) return ""
    let state
    try { state = JSON.parse(given) } catch { state = null }
    if (!state || typeof state !== "object" || Array.isArray(state)) { console.log("note: the state is left out: it is no object"); return "" }
    const text = (form) => (x) => typeof x === "string" && x.length <= 100 && form.test(x)
    const parts = [
        ["place", (x) => RECIPE_PLACES.includes(x), (x) => `place ${x}`],
        ["step", (x) => [1, 2, 3].includes(x), (x) => `step ${x}`],
        ["recipe", (x) => typeof x === "string" && x.startsWith("../checks/") && recipeNameOf(x.slice(10)) !== null, (x) => `recipe ${x}`],
        ["build", text(/^[0-9a-f]{7,40}$/i), (x) => `build ${x}`],
        ["picture", text(/^[A-Za-z0-9][A-Za-z0-9_-]*\.(?:png|jpe?g|webp)$/), (x) => `picture ${x} on the owner's Machine`],
    ].flatMap(([name, fits, line]) => {
        if (state[name] === undefined) return []
        if (fits(state[name])) return [line(state[name])]
        console.log(`note: the state goes without its ${name}: it has another form`)
        return []
    })
    return parts.length ? `**State:** ${parts.join(" · ")}` : ""
}
// A ticket that is nothing but the owner's checks (an epic's acceptance ticket) has no PR whose merge would close it, so
// the Pass that ticks its last item does. Only such a ticket: no `PR:`, no `Branch:`, not claimed by anyone, not blocked
// on something else than the owner, its blockers done, every item of its "done" section ticked. A ticket that only looks
// like one stays open with a note, and the block goes on: the reworked item is still to be recorded. One blocked with a
// `Question:` waits for the answer: `ticket done` would take the question out unanswered.
const closeWhole = (e, n) => {
    const file = ticketFile(e, n)
    const items = file ? parseDoneSection(fs.readFileSync(file, "utf8"), opts) : []
    if (!items.length || !items.every((x) => x.checked)) return
    let tickets
    try { tickets = JSON.parse(script("epic-status", ["--json"])).tickets } catch (err) {
        return console.log(`note: ${e} ${n} is not closed: epic-status did not run: ${String(err.stderr || err.message).trim().split("\n")[0]}`)
    }
    const own = tickets.filter((x) => x.epic === e)
    const t = own.find((x) => x.num === Number(n))
    if (!t || t.statusError || t.pr || (t.prs || []).length || t.branch) return
    if (t.state !== "open" && !(t.state === "blocked" && t.waits === "owner")) return
    if (t.state === "blocked" && t.question) return console.log(`note: ${e} ${n} is not closed: its Question: still waits for the owner's answer`)
    if (!t.blockedParsed) return console.log(`note: ${e} ${n} is not closed: it has no "Blocked by:" line that reads, so what it waits for is not known`)
    if (!t.blockedNums.every((num) => own.some((x) => x.num === num && x.state === "done"))) return
    try { process.stdout.write(script("ticket", ["done", e, n])) } catch (err) {
        return console.log(`note: ${e} ${n} is not closed: ticket done refused: ${String(err.stderr || err.message).trim().split("\n")[0]}`)
    }
    console.log(`closed: ${e} ${n}: every item is ticked and no PR closes it`)
}
const done = new Set()
// Writes the line of the decision, once (sameLine), and on a Pass ticks the item. `read`: the item as itemOf answered it.
const record = (e, n, read, lineRef) => {
    const k = read.it.index
    const want = itemTextHash(read.it.text)
    const key = `${e}/${Number(n)}/${k}`
    if (done.has(key)) return
    done.add(key)
    const { file, it, why } = itemOf(e, n, k, want, read.count)
    if (why && lineRef === ref) stop(why)
    if (why) return console.log(`note: not recorded: ${why}`)
    if (lineRef !== ref && failedSince(it, lineRef)) return console.log(`note: the reworked item is not recorded: item ${k} of ${e} ${n} has a Fail after this very Pass`)
    if (sameLine(it, lineRef))
        console.log(`already recorded: ${e} ${n} item ${k}, owner-check ${verdict}, nothing added`)
    else {
        const args = ["evidence", e, n, String(k), "owner-check", verdict, "--ref", lineRef, "--platform", platform, "--copy", copy]
        args.push("--hash", want, "--items", String(read.count))
        if (sha !== "-") args.push("--sha", sha)
        try { process.stdout.write(script("ticket", args)) } catch (err) {
            process.stdout.write(String(err.stdout || "")); process.stderr.write(String(err.stderr || "")); process.exit(err.status || 1)
        }
    }
    if (verdict !== "pass") return
    // Under the lock `ticket` writes under, given back before closeWhole runs `ticket done`.
    const lock = takeTicketLock(file)
    if (!lock) stop(`another writer has held ${e} ${n} for more than 30 s: item ${k} is not ticked; run the block again`)
    const text = fs.readFileSync(file, "utf8")
    const { item: now, why: lost } = itemByHash(parseDoneSection(text, opts), want, k, read.count)
    if (lost) {
        lock.release()
        stop(`the line of item ${k} of ${e} ${n} is written, but the item is not ticked: ${LOST[lost]}`)
    }
    if (!now.checked) {
        const lines = text.split("\n")
        lines[now.line - 1] = lines[now.line - 1].replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[ \]/, (m, lead) => `${lead}[x]`)
        fs.writeFileSync(file, lines.join("\n"))
        console.log(`[x] ${e} ${n} item ${now.index}`)
    }
    lock.release()
    closeWhole(e, n)
    // A Pass on the item of a rework ticket is a Pass on the item it reworks: its Source line names it.
    const of = reworkOf(text)
    if (!of) return
    const { epic: reworked, num } = of
    const from = reworkedItem(reworked, num, of.item, want, `(rework ${e} ${n})`, of.ref)
    if (from.why) return console.log(`note: the reworked item is not recorded: ${from.why}`)
    record(reworked, num, from, `${ref} (rework ${e} ${n})`)
}
record(epic, nn, first, ref)
if (verdict === "fail") {
    // The rework ticket: same epic, next free number, no blockers, the same manual item with its needs line. It names the item by
    // the number it has now, as its line went to it there. Lost since that line, it keeps the number of the decision.
    const found = itemOf(epic, nn, first.it.index, itemTextHash(first.it.text), first.count).it ?? first.it
    const dir = issues(epic)
    const nnPad = String(Number(nn)).padStart(2, "0")
    const source = `Source: owner-check fail ${date} of ${epic} ${nnPad}, item ${found.index}`
    const names = fs.readdirSync(dir).filter((f) => f.endsWith(".md"))
    const there = names.find((f) => fs.readFileSync(path.join(dir, f), "utf8").split(/\r?\n/).some((l) => l === source || l.startsWith(`${source} `)))
    if (there) { console.log(`rework ticket already there: ${there}`); process.exit(0) }
    const next = String(Math.max(0, ...names.map((f) => Number((/^(\d+)-/.exec(f) || [])[1] || 0))) + 1).padStart(2, "0")
    const heading = (prof?.tickets?.done_section || "## Done when").replace(/^(?!#)/, "## ")
    const it = first.it, state = stateLine(stateArg)
    const body = [
        `# ${next}: Rework of ${epic} ${nnPad}, item ${found.index}`, "",
        "Type: task", "Status: open", "Blocked by: None — can start immediately",
        `${source} — ${path.basename(first.file)}`, "",
        `**What to build:** the owner checked item ${found.index} of ${epic} ${nnPad} on ${platform} ${copy} and it failed. ${IN_WORDS}`, "",
        `> ${words || NO_WORDS}`, "",
        ...(state ? [state, ""] : []),
        heading, "",
        `- [ ] ${it.text}`,
        ...(it.needs ? [`${it.indent}- needs: ${it.needs.platform}${it.needs.copy ? ` ${it.needs.copy}` : ""}`] : []),
        // The item has the same words, so the hash in its Check recipe holds, and the same place opens again.
        ...(it.check ? [`${it.indent}- check: ${it.check}`] : []), "",
    ]
    const name = `${next}-rework-${nnPad}-item-${found.index}.md`
    fs.writeFileSync(path.join(dir, name), body.join("\n"))
    // Printed with "/" on every system: path.join would give "\" on Windows, and the owner reads the same form everywhere.
    console.log(`rework ticket: ${epic}/issues/${name}`)
}
