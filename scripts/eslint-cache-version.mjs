// What the cache of `pnpm lint` depends on besides the file it checked (worfy-polish ticket 551).
//
// `eslint --cache` keeps the verdict on a file until the file or its config changes. ESLint tells a config by its
// options and by the name and version a plugin gives itself, never by the code of a rule. Two things would slip by:
//   - a rule of this repository (eslint.config.js, scripts/eslint-*.mjs, scripts/check-cyrillic.mjs) made stricter:
//     the files checked before stay "clean";
//   - an upgrade of a plugin that names no version (eslint-plugin-react-refresh 0.5.7) or a wrong one
//     (eslint-plugin-react-hooks 7.1.1 says 7.0.0).
// So eslint.config.js gives its own plugin, which every file has, this version: a hash of the config, of the modules
// it imports from the repository and of both lock files, the one of the repository and the one of what is installed.
//
// What the version does not cure: ESLint takes the hash of a file after it checked it. A file that changes in between, or
// gets back the text it had before an `eslint --fix` on the same cache, can stay "clean" until its next change. CI starts
// without a cache.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const CONFIG = 'eslint.config.js'

/** The files whose change makes every cached verdict void, from the root of the repository. */
export function lintInputs(root) {
  const config = readFileSync(join(root, CONFIG), 'utf8')
  const own = [...config.matchAll(/from '\.\/([^']+)'/g)].map((found) => found[1])
  return [CONFIG, ...own, 'pnpm-lock.yaml', 'node_modules/.pnpm/lock.yaml']
}

/** The version of the lint rules: the same while none of lintInputs changed. */
export function lintVersion(root) {
  const hash = createHash('sha256')
  for (const file of lintInputs(root)) {
    let text = 'none'
    try {
      text = createHash('sha256').update(readFileSync(join(root, file))).digest('hex')
    } catch {
      // Not there: nothing installed by pnpm yet, or a lock file of another layout. It counts as such.
    }
    hash.update(`${file} ${text}\n`)
  }
  return hash.digest('hex').slice(0, 16)
}
