import { builtinModules } from 'node:module'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import reactHooks from 'eslint-plugin-react-hooks'
import { reactRefresh } from 'eslint-plugin-react-refresh'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import { noCyrillic } from './scripts/check-cyrillic.mjs'
import { lintVersion } from './scripts/eslint-cache-version.mjs'
import { effectCleanup } from './scripts/eslint-effect-cleanup.mjs'
import { ownFields } from './scripts/eslint-own-fields.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const srcDir = resolve(root, 'src')
const nodeBuiltins = new Set(builtinModules)

// Process boundaries (spec.md, the section on where things live). Code in these layers runs outside the main
// process, so it may reach Electron and Node only through the preload bridge, and never imports
// the main process (or, for shared, the renderer) directly. Type-only imports count too: one
// `import type ... from 'electron'` pulls Node's types into the web typecheck project and hides
// every later node:* import there.
// Nothing of worfy is built from the phone app: a change of mobile/ alone runs no job of the window (scripts/ci-scope.mjs).
const forbiddenLayers = {
  main: ['mobile'],
  preload: ['mobile'],
  renderer: ['main', 'preload', 'mobile'],
  'card-runtime': ['main', 'preload', 'mobile'],
  shared: ['main', 'preload', 'renderer', 'mobile'],
  // The insights server runs in the Workers runtime at Cloudflare (worfy-insights ticket 04): no Node module, and of the
  // app only src/shared, the schema of the Reports.
  'insights-server': ['main', 'preload', 'renderer', 'card-runtime', 'mobile'],
  // The push server runs there too (worfy-mobile ticket 09).
  'push-server': ['main', 'preload', 'renderer', 'card-runtime', 'mobile'],
  // The phone app runs in Hermes (worfy-mobile ticket 01, ADR-0135): of worfy only src/shared.
  mobile: ['main', 'preload', 'renderer', 'card-runtime'],
}

/** The layers that have Electron and Node. */
const onNode = ['main', 'preload']
/** The two that run at Cloudflare, each in a folder of its own beside src/. */
const servers = ['insights-server', 'push-server']
/** The code of the phone app that runs on the phone: not its tests, its scripts and its configuration, which run under Node. */
const phoneCode = ['mobile/index.ts', 'mobile/src/**/*.{ts,tsx}', 'mobile/modules/*/index.ts', 'mobile/hermes/both.ts']

const layerOf = (file) => {
  const server = servers.find((name) => {
    const inServer = relative(resolve(root, name, 'src'), file)
    return !inServer.startsWith('..') && !isAbsolute(inServer)
  })
  if (server !== undefined) return server
  const inPhone = relative(resolve(root, 'mobile'), file)
  if (!inPhone.startsWith('..') && !isAbsolute(inPhone)) return 'mobile'
  const rel = relative(srcDir, file)
  if (rel.startsWith('..') || isAbsolute(rel)) return undefined
  return rel.split(sep)[0]
}

const processBoundary = {
  meta: {
    type: 'problem',
    docs: { description: 'Keep src/renderer, src/card-runtime, src/shared, insights-server/src, push-server/src and mobile off Electron, Node and the main process, and all of worfy off mobile' },
    schema: [],
    messages: {
      electron:
        "{{place}} must not import '{{source}}': only src/main and src/preload run where Electron is available.",
      node: "{{place}} must not import the Node module '{{source}}': only src/main and src/preload run under Node.",
      layer: "{{place}} must not import from {{target}} ('{{source}}'): that crosses a process boundary.",
    },
  },
  create(context) {
    const layer = layerOf(context.filename)
    const forbidden = forbiddenLayers[layer]
    if (!forbidden) return {}
    const placeOf = (name) => (name === 'mobile' ? name : servers.includes(name) ? `${name}/src` : `src/${name}`)
    const place = placeOf(layer)
    const hasNode = onNode.includes(layer)

    const check = (sourceNode) => {
      if (!sourceNode || sourceNode.type !== 'Literal' || typeof sourceNode.value !== 'string') return
      const source = sourceNode.value
      const data = { place, source }
      if (source === 'electron' || source.startsWith('electron/')) {
        if (!hasNode) context.report({ node: sourceNode, messageId: 'electron', data })
      } else if (source.startsWith('node:') || nodeBuiltins.has(source) || nodeBuiltins.has(source.split('/')[0])) {
        if (!hasNode) context.report({ node: sourceNode, messageId: 'node', data })
      } else if (source.startsWith('.') || isAbsolute(source)) {
        const target = layerOf(resolve(dirname(context.filename), source))
        if (forbidden.includes(target)) context.report({ node: sourceNode, messageId: 'layer', data: { ...data, target: placeOf(target) } })
      }
    }

    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source ?? node.argument?.literal),
      TSExternalModuleReference: (node) => check(node.expression),
      CallExpression: (node) => {
        if (node.callee.type === 'Identifier' && node.callee.name === 'require') check(node.arguments[0])
      },
    }
  },
}

// The message of the rule that keeps Base UI inside the kit (ADR-0106).
const BASE_UI_ONLY_IN_KIT = 'Base UI is imported only under src/renderer/theme/kit/ (ADR-0106): take the kit wrapper instead.'

// One plugin object for the local rules: flat config refuses a plugin name defined twice. Its version voids the cache
// of `pnpm lint` when a rule changes (scripts/eslint-cache-version.mjs).
const worfy = { meta: { name: 'worfy', version: lintVersion(root) }, rules: { 'process-boundary': processBoundary, 'no-cyrillic': noCyrillic, 'effect-cleanup': effectCleanup, 'own-fields': ownFields } }

export default defineConfig(
  {
    // .claude/worktrees/ holds other tickets' checkouts: never lint them from here.
    // ZzVitestProbe* is a probe file an older discovery test left in src/ (ADR-0036).
    // evals-history/ holds records of eval runs: the published pilot results keep the code the agents
    // of the runs wrote, as they left it. .cloudflare/ is what `cf` generates in the two servers.
    ignores: ['**/.cloudflare/**', 'node_modules/**', 'out/**', 'dist/**', 'test-results/**', 'playwright-report/**', '.claude/worktrees/**', '**/ZzVitestProbe*', 'evals-history/**', 'mobile/node_modules/**', 'mobile/ios/**', 'mobile/build/**', 'mobile/.expo/**'],
  },
  {
    // Every file has the plugin, also one no local rule checks: its version is part of the key of the lint cache.
    plugins: { worfy },
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['src/main/**/*.ts', 'src/preload/**/*.ts', 'test/**/*.ts', '*.config.{js,ts}', 'electron.vite.config.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    // The Harness scripts (harness/hooks/*.mjs) run under Node, outside the app. They skip a path
    // that cannot be read with an empty catch on purpose (gate-resolve.mjs), so that is allowed.
    files: ['harness/**/*.{js,mjs}'],
    languageOptions: { globals: globals.node },
    rules: { 'no-empty': ['error', { allowEmptyCatch: true }] },
  },
  {
    // The scripts of a trial or a check kept beside the Tickets of an Epic run under Node too.
    files: ['.scratch/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    // A CommonJS module of the Harness (hooks/eval-env.cjs), so that the CommonJS scripts of bin/
    // can require it as well as the ES modules can import it.
    files: ['harness/**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node, ...globals.commonjs } },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: servers.map((name) => `${name}/src/**/*.ts`),
    languageOptions: { globals: globals.serviceworker },
    plugins: { worfy },
    rules: { 'worfy/process-boundary': 'error' },
  },
  {
    files: phoneCode,
    extends: [reactHooks.configs.flat.recommended],
    plugins: { worfy },
    rules: { 'worfy/process-boundary': 'error' },
  },
  {
    // What stands around the phone app runs under Node; Metro takes its configuration as a CommonJS module.
    files: ['mobile/*.{ts,js}', 'mobile/{hermes,plugins,scripts,test,uitests}/**/*.{ts,mts,mjs}'],
    ignores: phoneCode,
    languageOptions: { globals: globals.node },
  },
  {
    files: ['mobile/metro.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.commonjs },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}', 'test/**/*.tsx'],
    languageOptions: { globals: globals.browser },
    extends: [reactHooks.configs.flat.recommended],
  },
  {
    // An effect returns a cleanup function or nothing: React 19 calls whatever it returns (worfy-polish 165).
    files: ['src/renderer/**/*.{ts,tsx}'],
    plugins: { worfy },
    rules: { 'worfy/effect-cleanup': 'error' },
  },
  {
    // The renderer draws its own Select, Checkbox and RadioGroup (ADR-0106, Amendments); src/renderer/theme holds them.
    files: ['src/renderer/**/*.{ts,tsx}'],
    ignores: ['src/renderer/theme/**'],
    plugins: { worfy },
    rules: { 'worfy/own-fields': 'error' },
  },
  {
    files: ['src/renderer/**/*.tsx'],
    extends: [reactRefresh.configs.vite()],
  },
  {
    // A section of Settings exports the rows it draws beside its component: what the window searches (worfy-polish 555).
    files: ['src/renderer/settings/*.tsx'],
    extends: [reactRefresh.configs.vite({ allowExportNames: ['searchRows', 'updateRows'] })],
  },
  {
    // Accessibility of the markup (worfy-ui-kit ticket 18): the recommended set of jsx-a11y, plus the
    // rules the renderer already passes. control-has-associated-label is what catches an icon-only
    // <button> without a name (an svg inside, no aria-label); its options are the plugin's own strict
    // ones, which leave the fields to label-has-associated-control. A label here often wraps the text
    // two spans deep (a radio card: label > span > span > text), so that rule looks three levels down.
    // The rules left out, and why, are listed in the ticket's result section.
    files: ['src/renderer/**/*.tsx'],
    extends: [jsxA11y.flatConfigs.recommended],
    rules: {
      'jsx-a11y/control-has-associated-label': ['error', jsxA11y.flatConfigs.strict.rules['jsx-a11y/control-has-associated-label'][1]],
      'jsx-a11y/label-has-associated-control': ['error', { depth: 3 }],
      'jsx-a11y/anchor-ambiguous-text': 'error',
      'jsx-a11y/lang': 'error',
    },
  },
  {
    // .mjs and .mts too: src/shared/flight-recorder holds plain ES modules (with .d.mts declarations) that a
    // script runs without a build, and they cross the same boundary as the TypeScript next to them.
    files: ['src/**/*.{ts,tsx,mjs,mts}'],
    plugins: { worfy },
    rules: { 'worfy/process-boundary': 'error' },
  },
  {
    // Base UI is imported only by the kit, src/renderer/theme/kit/ (ADR-0106): every other place takes
    // a kit wrapper, so the behaviour of popups, menus and windows stays in one place.
    files: ['src/**/*.{js,mjs,ts,mts,tsx}'],
    ignores: ['src/renderer/theme/kit/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@base-ui/*', '@base-ui/**'],
              message: BASE_UI_ONLY_IN_KIT,
            },
          ],
        },
      ],
      // no-restricted-imports sees static imports and re-exports only: a dynamic import() and an
      // import type (`typeof import(...)`) are caught here.
      'no-restricted-syntax': [
        'error',
        { selector: 'ImportExpression[source.value=/^@base-ui\\//]', message: BASE_UI_ONLY_IN_KIT },
        { selector: 'TSImportType[argument.literal.value=/^@base-ui\\//]', message: BASE_UI_ONLY_IN_KIT },
      ],
    },
  },
  {
    // No Cyrillic in code (scripts/check-cyrillic.mjs says where it is allowed); the same script
    // checks the shell, extensionless and Markdown files ESLint does not read.
    files: ['src/**', 'scripts/**', 'test/**', 'harness/**', 'insights-server/**', 'push-server/**', 'mobile/**'],
    plugins: { worfy },
    rules: { 'worfy/no-cyrillic': 'error' },
  },
)
