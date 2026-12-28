// Checks the recipes of the trial against this checkout and writes index.html from page.html (worfy-guided-acceptance
// ticket 01). Run again a week later on the new main: `node build-page.mjs --check` writes nothing and names each recipe
// whose item, section, file or data is gone. Exit 1 when one is broken.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import console from 'node:console'
import { createRequire } from 'node:module'
import { basename, join, relative } from 'node:path'
import process from 'node:process'
import { COPY_BUILD, DATA } from './copy/data.mjs'

const HERE = import.meta.dirname
const SCRATCH = join(HERE, '..', '..')
const { parseDoneSection, itemTextHash } = createRequire(import.meta.url)(join(SCRATCH, '..', 'harness', 'lib', 'evidence.cjs'))

/** The items of the «done» section of `<epic>/<NN>`. */
function itemsOf(ticket) {
  const [epic, number] = ticket.split('/')
  const dir = join(SCRATCH, epic, 'issues')
  const file = readdirSync(dir).find((name) => name.startsWith(`${number}-`))
  if (file === undefined) throw new Error(`no Ticket ${ticket}`)
  return parseDoneSection(readFileSync(join(dir, file), 'utf8'))
}

/** The list items of section `title`, continuation lines joined; code blocks are left out. */
function listOf(file, title) {
  const lines = readFileSync(file, 'utf8').split('\n')
  const start = lines.findIndex((line) => line === `## ${title}`)
  if (start < 0) throw new Error(`no section «${title}» in ${basename(file)}`)
  const items = []
  let code = false
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('```')) code = !code
    else if (code) continue
    else if (/^##? /u.test(line)) break
    else if (line.startsWith('- ')) items.push(line.slice(2))
    else if (/^ {2}\S/u.test(line) && items.length > 0) items[items.length - 1] += ` ${line.trim()}`
  }
  return items
}

function placeOf(recipe) {
  if (recipe.place === 'app') {
    if (!(recipe.data in DATA)) throw new Error(`no data «${recipe.data}»`)
    return {}
  }
  if (recipe.place === 'pictures') {
    for (const picture of Object.values(recipe.open)) if (!existsSync(join(HERE, 'recipes', picture))) throw new Error(`no picture ${picture}`)
    return { pictures: Object.fromEntries(Object.entries(recipe.open).map(([name, path]) => [name, path.replace('../', '')])) }
  }
  const file = join(HERE, 'recipes', recipe.open.file)
  const all = listOf(file, recipe.open.section).map((text) => ({ text, mark: text.includes(recipe.open.quote) }))
  if (all.filter((line) => line.mark).length !== 1) throw new Error(`«${recipe.open.quote}» is not in one place of «${recipe.open.section}»`)
  // A short section is shown whole; of a long one only the item in question.
  return { source: relative(SCRATCH, file), section: recipe.open.section, lines: all.length <= 6 ? all : all.filter((line) => line.mark) }
}

const order = JSON.parse(readFileSync(join(HERE, 'order.json'), 'utf8'))
let broken = 0
const checks = []
for (const each of order) {
  try {
    if (each.recipe === undefined) {
      const items = itemsOf(each.ticket)
      const found = each.number === undefined ? items.find((item) => item.manual) : items.find((item) => item.index === each.number)
      if (found === undefined) throw new Error(`no such item in ${each.ticket}`)
      each.ref = `${each.ticket} · ${found.index}`
      continue
    }
    const recipe = JSON.parse(readFileSync(join(HERE, 'recipes', `${each.recipe}.json`), 'utf8'))
    const item = itemsOf(recipe.ticket).find((one) => itemTextHash(one.text) === recipe.item)
    if (item === undefined) throw new Error('the text of the item has changed')
    if (recipe.look.length === 0 || recipe.look.length > 3) throw new Error('look has one to three steps')
    const { title, place, look, prepared, not_real, written_for } = recipe
    checks.push({ id: each.recipe, ref: `${recipe.ticket} · ${item.index}`, title, place, look, prepared, not_real, written_for, item_text: item.text.replace(/^\((?:вручную|manual)\) /u, ''), ...placeOf(recipe) })
    console.log(`ok      ${each.recipe}`)
  } catch (error) {
    broken += 1
    console.log(`broken  ${each.recipe ?? each.ticket}: ${error.message}`)
  }
}
console.log(`${checks.length} recipes, ${order.length} checks, ${broken} broken`)
if (broken > 0) process.exit(1)
if (!process.argv.includes('--check')) {
  // «<» is escaped, so no text of a Ticket closes the script element.
  const data = JSON.stringify({ order: order.map(({ recipe, today, ref }) => ({ recipe, today, ref })), checks, copy_build: COPY_BUILD }, null, 1).replaceAll('<', '\\u003c')
  writeFileSync(join(HERE, 'index.html'), readFileSync(join(HERE, 'page.html'), 'utf8').replace('/*DATA*/', () => data))
}
