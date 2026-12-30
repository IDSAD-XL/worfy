// Records the owner's decision on a manual item of a ticket: the block "owner-check: record the decision" of
// SKILL.md beside this file runs it with the words that skill names, in their order. A file and not `node -e`: bash
// on Windows cuts a command off after about 8,000 characters. record-list.cjs runs it once per item of a list, with a last
// word `list`: there a closed item is refused, since nobody looked at it again.
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process")
const [root, epic, nn, itemArg, verdict, platform, copy, sha, wordsFile, hash, date, mode] = process.argv.slice(2)
const { parseDoneSection, itemState, itemTextHash, itemByHash } = require(path.join(root, "lib", "evidence.cjs"))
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
// The item a rework ticket reworks: it has the text `want` too, and its number `k` in `Source:` is of the day of the Fail. Of
// several items with the text it is the one whose last owner-check is a fail, or, when this Pass comes again, the one that has
// it already: its line ends with `mark`. `failRef`: the ref of the Fail that filed the rework ticket, when the ticket quotes the
// owner's words. A single item left with the text may be the twin of the one that failed, whose words were changed since:
// it counts only with a Fail of its own, and with this very one when another item has that.
const reworkedItem = (e, n, k, want, mark, failRef) => {
    const file = ticketFile(e, n)
    if (!file) return itemOf(e, n, k, want)
    const items = parseDoneSection(fs.readFileSync(file, "utf8"), opts)
    const same = items.filter((x) => x.manual && itemTextHash(x.text) === want)
    const checks = (x) => x.evidence.filter((line) => line.kind === "owner-check")
    const fails = (x) => checks(x).filter((line) => line.verdict === "fail").map((line) => line.ref)
    if (same.length === 1 && failRef && !checks(same[0]).some((line) => line.ref.endsWith(mark)) && !fails(same[0]).includes(failRef)
        && (!fails(same[0]).length || items.some((x) => fails(x).includes(failRef))))
        return { why: `the one item of ${e} ${n} that has its text now is not the one that failed: that one has other words by now, or is gone` }
    if (same.length < 2) return itemOf(e, n, k, want)
    const had = same.filter((x) => checks(x).some((line) => line.ref.endsWith(mark)))
    const found = had.length ? had : same.filter((x) => checks(x).at(-1)?.verdict === "fail")
    if (found.length !== 1) return { why: `${same.length} items of ${e} ${n} have its text, and ${found.length} of them wait after a Fail, so nothing tells which it is` }
    return { file, it: found[0], count: items.length }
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
// The words: one line, no " · " (it splits the fields), personal data replaced by a stand-in.
let words = wordsFile === "-" ? "" : fs.readFileSync(wordsFile, "utf8")
words = words.split(/\r?\n/).map((l) => l.replace(/^\s*>\s?/, "")).join(" ").replace(/·/g, "-").replace(/\s+/g, " ").trim()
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
const refOf = (day, said, given) => `${day}: ${said || `${given}, no words`}`
const ref = refOf(date, words, verdict)
if (mode === "list" && (first.it.checked || itemState(first.it).state === "verified") && !first.it.evidence.some((x) => x.kind === "owner-check" && x.ref === ref))
    stop(`item ${itemArg} of ${epic} ${nn} is closed already`)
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
/** What the rework ticket quotes when the owner said nothing. */
const NO_WORDS = "(no words)"
const done = new Set()
// One owner-check line per decision: the same verdict, ref, platform and copy already there adds nothing. `read`: the item
// as itemOf answered it.
const record = (e, n, read, lineRef) => {
    const k = read.it.index
    const want = itemTextHash(read.it.text)
    const key = `${e}/${Number(n)}/${k}`
    if (done.has(key)) return
    done.add(key)
    const { file, it, why } = itemOf(e, n, k, want, read.count)
    if (why && lineRef === ref) stop(why)
    if (why) return console.log(`note: not recorded: ${why}`)
    if (it.evidence.some((x) => x.kind === "owner-check" && x.verdict === verdict && x.ref === lineRef && x.platform === platform && x.copy === copy))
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
    const lines = text.split(/\r?\n/)
    const end = lines.findIndex((l) => /^## /.test(l))
    const src = lines.slice(0, end < 0 ? lines.length : end).map((l) => /^Source: owner-check fail (\S+) of (\S+) (\d+), item (\d+)/.exec(l)).find(Boolean)
    if (!src) return
    const [, day, reworked, num, k2] = src
    // The words as the Fail put them there (below), the first quote of the ticket.
    const said = lines.find((l) => l.startsWith("> "))?.slice(2).trim()
    const from = reworkedItem(reworked, num, Number(k2), want, `(rework ${e} ${n})`, said && refOf(day, said === NO_WORDS ? "" : said, "fail"))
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
    const it = first.it
    const body = [
        `# ${next}: Rework of ${epic} ${nnPad}, item ${found.index}`, "",
        "Type: task", "Status: open", "Blocked by: None — can start immediately",
        `${source} — ${path.basename(first.file)}`, "",
        `**What to build:** the owner checked item ${found.index} of ${epic} ${nnPad} on ${platform} ${copy} and it failed. In the words of the owner:`, "",
        `> ${words || NO_WORDS}`, "",
        heading, "",
        `- [ ] ${it.text}`,
        ...(it.needs ? [`${it.indent}- needs: ${it.needs.platform}${it.needs.copy ? ` ${it.needs.copy}` : ""}`] : []), "",
    ]
    const name = `${next}-rework-${nnPad}-item-${found.index}.md`
    fs.writeFileSync(path.join(dir, name), body.join("\n"))
    // Printed with "/" on every system: path.join would give "\" on Windows, and the owner reads the same form everywhere.
    console.log(`rework ticket: ${epic}/issues/${name}`)
}
