// Records a list of the owner's checks, in one of two forms. The block "owner-check: record the list" of list.md beside this file
// runs it with the plugin root and the path of the list, a file worfy wrote: Passes that share the machine, the copy, the commit,
// the words and the day of the click. The block "owner-check: record the decisions" of decisions.md adds the word `decisions`: there
// the file holds the JSON of worfy's message, and each decision has its own verdict, words and hash of its item. Each item goes through
// record.cjs, in the order of the list, as a decision of its own: one that is refused holds back no other. The day stands in the
// file, so the same list again asks for the same lines and adds none. Nothing of the file reaches a shell.
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process")
const [root, listFile, form] = process.argv.slice(2)
const decisions = form === "decisions"
const { itemTextHash } = require(path.join(root, "lib", "evidence.cjs"))
// Nothing is written then. In the form with decisions the exit code says so by itself: 1 is a list with refusals.
const stop = (why) => { console.log(`refused: ${why}`); process.exit(decisions ? 2 : 1) }
let list
try { list = JSON.parse(fs.readFileSync(listFile, "utf8")) } catch (e) { stop(`the list cannot be read: ${e.message}`) }
const text = (x) => typeof x === "string"
const DAY = /^\d{4}-\d{2}-\d{2}$/
if (list?.version !== 1) stop(`the list has the form ${JSON.stringify(list?.version)}, and this Harness reads 1`)
// An epic is one folder of the tickets root, never a path.
const names = (x) => text(x?.epic) && /^[^./\\][^/\\]*$/.test(x.epic) && Number.isInteger(x.num) && Number.isInteger(x.item)
// What record.cjs gets for each item: its fields, the words, the hash of the item's text, the word of the form and the state.
const entries = decisions ? readDecisions() : readPasses()
function readPasses() {
    if (list.verdict !== "pass") stop("a list records only pass: each fail has words of its own")
    if (![list.platform, list.copy, list.sha, list.words].every(text) || !DAY.test(list.date)) stop("the list lacks the machine, the copy, the commit, the words or the day")
    if (!Array.isArray(list.items) || !list.items.length || !list.items.every((x) => names(x) && text(x.text) && x.text !== "")) stop("an item of the list lacks its epic, ticket, number or text")
    const { platform, copy, sha, words } = list
    return list.items.map(({ epic, num, item, text: seen }) => ({ epic, num, item, verdict: "pass", platform, copy, sha, words, hash: itemTextHash(seen), mode: "list", seen }))
}
function readDecisions() {
    const all = list.decisions
    if (!DAY.test(list.date)) stop("the list lacks its day")
    if (!Array.isArray(all) || !all.length) stop("the list has no decisions")
    if (list.count !== all.length) stop(`the list says ${JSON.stringify(list.count)} decisions and has ${all.length}: it was not copied whole`)
    // Only the words may hold a control character: record.cjs takes it out. In an argument a NUL starts no process.
    const plain = (x) => text(x) && !/\p{Cc}/u.test(x)
    const whole = (x) => names(x) && [x.epic, x.verdict, x.platform, x.copy, x.sha].every(plain) && text(x.words) && /^[0-9a-f]{16}$/.test(x.hash)
    const broken = all.findIndex((x) => !whole(x))
    if (broken >= 0) stop(`decision ${broken + 1} of the list lacks its epic, ticket, item, verdict, machine, copy, commit, hash or words`)
    if (new Set(all.map((x) => `${x.epic}/${x.num}/${x.item}`)).size !== all.length) stop("two decisions of the list are on one item")
    return all.map((x) => ({ ...x, mode: "decisions" }))
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "owner-check-"))
const wordsFile = path.join(tmp, "words.txt")
const count = { recorded: 0, "already recorded": 0, refused: 0 }
for (const { epic, num, item, verdict, platform, copy, sha, words, hash, mode, state, seen } of entries) {
    const nn = String(num).padStart(2, "0")
    fs.writeFileSync(wordsFile, words)
    const args = [root, epic, nn, String(item), verdict, platform, copy, sha, words === "" ? "-" : wordsFile, hash, list.date, mode]
    if (state !== undefined) args.push(JSON.stringify(state))
    const run = cp.spawnSync(process.execPath, [path.join(__dirname, "record.cjs"), ...args], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] })
    const lines = `${run.stdout ?? ""}`.split(/\r?\n/)
    const refusal = lines.find((l) => l.startsWith("refused: "))?.slice(9)
    const outcome = run.status !== 0 ? "refused" : lines.some((l) => l.startsWith(`already recorded: ${epic} ${nn} item `)) ? "already recorded" : "recorded"
    count[outcome]++
    const why = refusal ?? (`${run.stderr ?? ""}`.trim().split("\n")[0] || run.error?.message || `exit ${run.status}`)
    console.log(`${epic} ${nn} item ${item}${decisions ? ` ${verdict}` : ""}: ${outcome}${outcome === "refused" ? `: ${why}` : ""}`)
    if (outcome === "refused" && seen !== undefined) console.log(`  the owner saw: ${seen.replace(/\s+/g, " ")}`)
    for (const l of lines) if (/^(?:note|closed|owner words|rework ticket(?: already there)?): /.test(l)) console.log(`  ${l}`)
}
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`${entries.length} ${decisions ? "decisions" : "items"}: ${count.recorded} recorded, ${count["already recorded"]} already recorded, ${count.refused} refused`)
process.exit(count.refused ? 1 : 0)
