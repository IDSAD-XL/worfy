// The Jira sites of the Assistant in the running app (worfy-polish ticket 564): one JiraSites over its file of worfy's
// data folder. Apart from ./app.ts, which reaches the window: what shows an item asks here for the name of its site.
import type { AttentionItem } from '../../../shared/assistant/attention'
import { jiraSiteOf, siteOf } from '../../../shared/assistant/source-items'
import { appNow } from '../../clock'
import { dataRoot } from '../../storage/paths'
import { asksJiraSite, offSiteRefusal, siteName } from './jira'
import { JiraSites, jiraSitesFile, jiraSitesPath } from './jira-sites'

let shared: JiraSites | undefined

export function appJiraSites(): JiraSites {
  shared ??= new JiraSites(jiraSitesFile(jiraSitesPath(dataRoot())), appNow)
  return shared
}

/** The name of the Jira site of `item`, when it is to be shown: a key alone could be of another site (JiraSites.names). */
export function appJiraSiteOf(item: AttentionItem): string | null {
  if (item.source !== 'jira' || item.message === undefined) return null
  let shown = false
  try {
    shown = appJiraSites().names(siteOf(item.message))
  } catch (error) {
    console.warn('[assistant] the Jira sites could not be read', error)
  }
  return jiraSiteOf(item, shown)
}

/**
 * Why the Chat may not make a call of a Jira connector, or of a Jira server of the person's own: it is for a site the person turned off, or does not say that it is
 * for one that is on. Calls of anything else are not looked at.
 */
export function appOffJiraSite(tool: string, input: unknown): string | null {
  if (!asksJiraSite(tool)) return null
  let sites: ReturnType<JiraSites['switches']>
  try {
    sites = appJiraSites().switches()
  } catch (error) {
    console.warn('[assistant] the Jira sites could not be read', error)
    return 'worfy could not read which Jira sites the user turned off, so Assistant does not use Jira now. Say so.'
  }
  const refusal = offSiteRefusal(input, sites)
  if (refusal === null) return null
  const off = refusal.named ?? sites.off.map(siteName).join(', ')
  const said = `The user turned ${off} off in Settings → Assistant, so Assistant does not read or change it.`
  if (refusal.named !== null) return `${said} Say so, and that they can turn it on there.`
  if (sites.on.length === 0) return `${said} No Jira site is on: say so.`
  return `${said} This call does not name a site that is on: give its cloudId. On are ${sites.on.map((site) => `${siteName(site)} (cloudId ${site.id})`).join(', ')}.`
}
