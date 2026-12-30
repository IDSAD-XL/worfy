// Records a list of the owner's Passes: the block "owner-check: record the list" of list.md beside this file runs it with the
// plugin root and the path of the list, a file worfy wrote. Each item goes through record.cjs, in the order of the list, as a decision of its own: one that
// is refused holds back no other. What the items share (the machine, the copy, the commit, the words, the day of the click) stands
// once, so the same list again asks for the same lines and adds none. Nothing of the file reaches a shell.
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process")
const [root, listFile] = process.argv.slice(2)
const { itemTextHash } = require(path.join(root, "lib", "evidence.cjs"))
const stop = (why) => { console.log(`refused: ${why}`); process.exit(1) }
let list
try { list = JSON.parse(fs.readFileSync(listFile, "utf8")) } catch (e) { stop(`the list cannot be read: ${e.message}`) }
const text = (x) => typeof x === "string"
if (list?.version !== 1) stop(`the list has the form ${JSON.stringify(list?.version)}, and this Harness reads 1`)
if (list.verdict !== "pass") stop("a list records only pass: each fail has words of its own")
if (![list.platform, list.copy, list.sha, list.words].every(text) || !/^\d{4}-\d{2}-\d{2}$/.test(list.date)) stop("the list lacks the machine, the copy, the commit, the words or the day")
// An epic is one folder of the tickets root, never a path.
const reads = (x) => text(x?.epic) && /^[^./\\][^/\\]*$/.test(x.epic) && Number.isInteger(x.num) && Number.isInteger(x.item) && text(x.text) && x.text !== ""
if (!Array.isArray(list.items) || !list.items.length || !list.items.every(reads)) stop("an item of the list lacks its epic, ticket, number or text")
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "owner-check-"))
const wordsFile = path.join(tmp, "words.txt")
fs.writeFileSync(wordsFile, list.words)
const count = { recorded: 0, "already recorded": 0, refused: 0 }
for (const { epic, num, item, text: seen } of list.items) {
    const nn = String(num).padStart(2, "0")
    const run = cp.spawnSync(process.execPath, [path.join(__dirname, "record.cjs"), root, epic, nn, String(item), "pass", list.platform, list.copy, list.sha, list.words === "" ? "-" : wordsFile, itemTextHash(seen), list.date, "list"], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] })
    const lines = `${run.stdout ?? ""}`.split(/\r?\n/)
    const refusal = lines.find((l) => l.startsWith("refused: "))?.slice(9)
    const outcome = run.status !== 0 ? "refused" : lines.some((l) => l.startsWith(`already recorded: ${epic} ${nn} item `)) ? "already recorded" : "recorded"
    count[outcome]++
    const why = refusal ?? (`${run.stderr ?? ""}`.trim().split("\n")[0] || run.error?.message || `exit ${run.status}`)
    console.log(`${epic} ${nn} item ${item}: ${outcome}${outcome === "refused" ? `: ${why}` : ""}`)
    if (outcome === "refused") console.log(`  the owner saw: ${seen.replace(/\s+/g, " ")}`)
    for (const l of lines) if (/^(?:note|closed|owner words): /.test(l)) console.log(`  ${l}`)
}
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`${list.items.length} items: ${count.recorded} recorded, ${count["already recorded"]} already recorded, ${count.refused} refused`)
process.exit(count.refused ? 1 : 0)
