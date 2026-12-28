// The Jira sites of the Assistant in the running app (worfy-polish ticket 564): one JiraSites over its file of worfy's
// data folder. Apart from ./app.ts, which reaches the window: what shows an item asks here for the name of its site.
import type { AttentionItem } from '../../../shared/assistant/attention'
import { jiraSiteOf } from '../../../shared/assistant/source-items'
import { appNow } from '../../clock'
import { dataRoot } from '../../storage/paths'
import { JiraSites, jiraSitesFile, jiraSitesPath } from './jira-sites'

let shared: JiraSites | undefined

export function appJiraSites(): JiraSites {
  shared ??= new JiraSites(jiraSitesFile(jiraSitesPath(dataRoot())), appNow)
  return shared
}

/** The name of the Jira site of `item`, when it is to be shown: more than one site is on. */
export function appJiraSiteOf(item: AttentionItem): string | null {
  if (item.source !== 'jira') return null
  let several = false
  try {
    several = appJiraSites().several()
  } catch (error) {
    console.warn('[assistant] the Jira sites could not be read', error)
  }
  return jiraSiteOf(item, several)
}
