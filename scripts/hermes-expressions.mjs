// The regular expressions of the code the phone app loads, for scripts/hermes-check.mjs, which gives them to the compiler of
// Hermes, and for mobile/hermes/check.mjs, which runs them in Hermes itself (worfy-mobile tickets 24 and 01).
import { globSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * The code the phone app may load: all of src/shared/, not a list of what the app loads today, which grows with every ticket of
 * it, and the app itself.
 */
const PHONE = ['src/shared/**/*.{ts,mjs}', 'mobile/index.ts', 'mobile/src/**/*.{ts,tsx}', 'mobile/modules/*/index.ts']

/** Every module of the code the phone app may load, as absolute paths. */
export const phoneModules = () => globSync(PHONE, { cwd: root }).map((file) => join(root, file))

/** Packages that load only in an app: React Native, Expo and what stands on them. */
const NATIVE = /^(?:react|expo|react-native(?:-[\w-]+)?|expo-[\w-]+|@(?:react-native|react-navigation|expo|shopify)\/[\w-]+)(?:\/|$)/
/** What stands for them here: any name is there, may be called and gives the same again (`StyleSheet.create({…}).row`). */
const STAND_IN = `const anything = new Proxy(function () {}, {
  get: (target, name) => (name === 'prototype' ? target.prototype : name === 'then' ? undefined : name === Symbol.toPrimitive ? () => '' : anything),
  apply: () => anything,
  construct: () => anything,
})
export default anything
`

/** Calls `found` with each node of a syntax tree. */
function eachNode(node, found) {
  if (node === null || typeof node !== 'object') return
  if (typeof node.type === 'string') found(node)
  for (const child of Object.values(node)) eachNode(child, found)
}

const isMatchAll = ({ type, callee }) => type === 'CallExpression' && callee.type === 'MemberExpression' && (callee.property.name ?? callee.property.value) === 'matchAll'

/**
 * The statements of a syntax tree, from their text `code`, that call `matchAll` and read `groups`: a loop with its body, or the
 * innermost other statement. Hermes gives no named groups there.
 */
function groupsOfMatchAll(tree, code) {
  const found = []
  const walk = (node, statement) => {
    if (node === null || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach((each) => walk(each, statement))
    // The head of a loop belongs to the whole loop, any other call to the statement it stands in.
    const inner = /(?:Statement|Declaration)$/.test(node.type ?? '') && node.type !== 'BlockStatement' ? node : statement
    if (isMatchAll(node) && inner !== null) {
      let reads = false
      // `match.groups`, `{ groups }` and `match['groups']`.
      eachNode(inner, ({ type, name, value }) => (reads ||= (type === 'Identifier' && name === 'groups') || (type === 'Literal' && value === 'groups')))
      if (reads) found.push(code.slice(node.start, node.end))
    }
    for (const child of Object.values(node)) walk(child, inner)
  }
  walk(tree, null)
  return found
}

/** Runs `load` with a RegExp that hands `created` each expression made with it. */
async function watchingRegExp(created, load) {
  const Original = globalThis.RegExp
  const made = (expression) => {
    created(Original.prototype.toString.call(expression))
    return expression
  }
  globalThis.RegExp = new Proxy(Original, {
    apply: (target, self, args) => made(Reflect.apply(target, self, args)),
    // newTarget: the class that extends RegExp, when it is one that is created.
    construct: (target, args, newTarget) => made(Reflect.construct(target, args, newTarget)),
  })
  try {
    await load()
  } finally {
    globalThis.RegExp = Original
  }
}

/**
 * Every expression of `files` and of what they import, as a literal, with the modules it stands in; the calls of `matchAll` whose
 * named groups are read, with theirs; and how many modules were looked at. `folder` takes the built modules.
 */
export async function expressionsOf(files, folder) {
  const expressions = new Map()
  const matchAlls = new Map()
  const modules = new Set()
  // Some packages have another build for development, which vite would take under vitest: the app ships this one.
  process.env.NODE_ENV = 'production'
  const add = (to, text, id) => {
    const places = to.get(text) ?? new Set()
    places.add(relative(root, id).replaceAll('\\', '/'))
    to.set(text, places)
  }
  const result = await build({
    configFile: false,
    root,
    logLevel: 'silent',
    esbuild: { jsx: 'automatic' },
    plugins: [
      {
        name: 'native-packages',
        enforce: 'pre',
        resolveId: (id) => (NATIVE.test(id) ? { id: `\0native:${id}`, syntheticNamedExports: 'default' } : null),
        load: (id) => (id.startsWith('\0native:') ? STAND_IN : null),
      },
      {
        name: 'hermes-expressions',
        enforce: 'post',
        transform(code, id) {
          if (id.startsWith('\0')) return
          modules.add(id)
          const tree = this.parse(code)
          eachNode(tree, (node) => {
            if (node.type === 'Literal' && node.regex) add(expressions, `/${node.regex.pattern}/${node.regex.flags}`, id)
          })
          for (const call of groupsOfMatchAll(tree, code)) add(matchAlls, call, id)
        },
      },
    ],
    build: {
      ssr: true,
      outDir: folder,
      minify: false,
      // Nothing rewritten for an older engine, nothing left out, and a file for each module, which tells where an expression was created.
      target: 'esnext',
      rollupOptions: { input: files, treeshake: false, output: { format: 'es', preserveModules: true, entryFileNames: '[name].mjs' } },
    },
    ssr: { noExternal: true },
  })
  const built = new Map()
  for (const chunk of result.output) if (chunk.type === 'chunk') built.set(pathToFileURL(join(folder, chunk.fileName)).href, chunk)
  const nowhere = []
  const created = (expression) => {
    // An address goes to the line and the column behind it: the name of a module or of a folder may hold `)` or `.mjs`.
    const urls = [...new Error('where').stack.matchAll(/file:\/\/\S+?\.mjs(?=:\d+:\d+)/g)]
    const from = urls.map(([url]) => built.get(url)).find((chunk) => chunk !== undefined)
    if (from === undefined) nowhere.push(expression)
    else add(expressions, expression, from.facadeModuleId)
  }
  await watchingRegExp(created, async () => {
    for (const [url, chunk] of built) if (chunk.isEntry) await import(url)
  })
  if (nowhere.length > 0) throw new Error(`no module is known for ${nowhere.join(' and ')}, created while the modules loaded`)
  return { expressions, matchAlls, modules: modules.size }
}
