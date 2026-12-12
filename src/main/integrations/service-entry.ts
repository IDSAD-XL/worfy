// The catalogue row main adds an Integration from and asks the way to sign in of (worfy-connector-catalogue ticket 03).
// It is serviceEntry of the shared catalogue: worfy's checked list, then the rows from Claude plugins of the data file.
// The e2e of Add integration (test/e2e/integrations.spec.ts) sets WORFY_CLAUDE_PLUGINS_FILE: a data file of the same
// form whose rows stand in for the rows from Claude plugins here in main, at addresses of this computer, so no real
// server is asked. The screen still lists the data file's rows; a key the stand-in file lacks is no service.
import { readFileSync } from 'node:fs'
import { catalogueEntry, type CatalogueEntry } from '../../shared/integrations/catalogue'
import { pluginRowsOf, serviceEntry } from '../../shared/integrations/plugin-catalogue'

/** The stand-in file last read, by its path. */
let standIn: { path: string; rows: readonly CatalogueEntry[] } | null = null

/** The row of `key`; with WORFY_CLAUDE_PLUGINS_FILE set, the rows from Claude plugins are that file's. Throws for a file not of the data file's form. */
export function mainServiceEntry(key: string, env: NodeJS.ProcessEnv = process.env): CatalogueEntry | undefined {
  const path = env.WORFY_CLAUDE_PLUGINS_FILE
  if (path === undefined || path === '') return serviceEntry(key)
  if (standIn?.path !== path) standIn = { path, rows: pluginRowsOf(JSON.parse(readFileSync(path, 'utf8'))) }
  return catalogueEntry(key) ?? standIn.rows.find((entry) => entry.key === key)
}
