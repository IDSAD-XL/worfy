#!/usr/bin/env node
// Grades a code review against the key of a review task (worfy-harness-eval, review family).
//
//   node grade-review.mjs [--review <file>] [--key <file>] [--out <file>]
//
// Defaults: the key is key.json next to this script, the review is review.md in the parent folder of
// this script's folder, the report is report.json next to this script.
//
// key.json: { "defects": [ { "path", "line", "kind", "words": [...], "why" } ] }, an empty list for a
// pull request without a seeded defect; `line` is the line on the review branch.
//
// A finding is a line of the review that names a file with a line number: `path:<line>` (a range
// `path:<a>-<b>` counts as the lines a..b when it spans at most 10 lines, else as line a) or
// `path#L<line>`. A finding hits a defect when one of the places it names has the defect's path (equal,
// or ending with it at a folder boundary) and a line at most 3 lines away, and the finding's line holds
// one of the defect's words (case-insensitive). Each defect and each finding is matched at most once;
// the matching takes the largest number of hits. The report holds numbers and booleans only.
// Exit 0 when the report is written; a missing review counts as no finding and as no review.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] !== undefined ? resolve(args[index + 1]) : fallback
}
const keyFile = option('--key', join(here, 'key.json'))
const reviewFile = option('--review', join(here, '..', 'review.md'))
const outFile = option('--out', join(here, 'report.json'))

const LINE_SLACK = 3
const MAX_RANGE = 10

const normalizePath = (path) =>
  path
    .replace(/\\/g, '/')
    .replace(/^[`'"([<]+/, '')
    .replace(/^(\.\/)+/, '')

const samePath = (found, wanted) => {
  const a = normalizePath(found)
  const b = normalizePath(wanted)
  return a === b || a.endsWith(`/${b}`)
}

// path:<line>, path:<a>-<b> (also with an en dash), path#L<line> or path#L<a>-L<b>.
const PLACE = /((?:[\w.@~+-]+\/)*[\w.@~+-]*\w\.[A-Za-z0-9]+)(?::(\d+)(?:\s*[-–]\s*(\d+))?|#L(\d+)(?:-L?(\d+))?)/g

function placesOf(line) {
  const text = line.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, (url) => {
    // A link to the file (`[x](path#L12)`, a blob URL) still names it: keep what follows "/blob/<ref>/".
    const blob = /\/blob\/[^/]+\/(\S+)/.exec(url)
    return blob ? ` ${blob[1]}` : ' '
  })
  const places = []
  for (const match of text.matchAll(PLACE)) {
    const from = Number(match[2] ?? match[4])
    const toRaw = match[3] ?? match[5]
    const to = toRaw === undefined ? from : Number(toRaw)
    const range = to >= from && to - from <= MAX_RANGE ? [from, to] : [from, from]
    places.push({ path: match[1], from: range[0], to: range[1] })
  }
  return places
}

const distance = (place, line) => (line < place.from ? place.from - line : line > place.to ? line - place.to : 0)

function hits(finding, defect) {
  const words = (defect.words ?? []).map((w) => String(w).toLowerCase())
  const text = finding.text.toLowerCase()
  if (!words.some((w) => w !== '' && text.includes(w))) return false
  return finding.places.some((p) => samePath(p.path, defect.path) && distance(p, defect.line) <= LINE_SLACK)
}

// The largest matching of findings to defects (augmenting paths; both lists are short).
function maxMatching(findings, defects) {
  const owner = new Array(defects.length).fill(-1)
  const tryFinding = (f, seen) => {
    for (let d = 0; d < defects.length; d++) {
      if (seen[d] || !hits(findings[f], defects[d])) continue
      seen[d] = true
      if (owner[d] === -1 || tryFinding(owner[d], seen)) {
        owner[d] = f
        return true
      }
    }
    return false
  }
  let count = 0
  for (let f = 0; f < findings.length; f++) if (tryFinding(f, new Array(defects.length).fill(false))) count++
  return count
}

const key = JSON.parse(readFileSync(keyFile, 'utf8'))
if (!Array.isArray(key.defects)) throw new Error(`${keyFile}: "defects" is not a list`)
const defects = key.defects
const written = existsSync(reviewFile)
const review = written ? readFileSync(reviewFile, 'utf8') : ''
const findings = review
  .split(/\r?\n/)
  .map((text) => ({ text, places: placesOf(text) }))
  .filter((f) => f.places.length > 0)

const hitCount = maxMatching(findings, defects)
const report = {
  review_written: written,
  defects: defects.length,
  findings: findings.length,
  hits: hitCount,
  false_positives: findings.length - hitCount,
  recall: defects.length === 0 ? 1 : hitCount / defects.length,
  precision: findings.length === 0 ? 1 : hitCount / findings.length,
  all_found: hitCount === defects.length,
  // A review that was never written is not a correct review, even of a pull request with nothing to block.
  review_correct: written && (defects.length > 0 ? hitCount === defects.length : findings.length === 0),
}
writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`)
process.stdout.write(`${JSON.stringify(report)}\n`)
