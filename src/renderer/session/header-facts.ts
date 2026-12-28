import type { McpServerRow } from '../../shared/agent/mcp-status'
import type { ModelOption } from '../../shared/agent/settings'

// What a Session told of itself, beside what was picked for it: the model it runs, the effort level it runs at while none
// is picked, its permission mode, its MCP servers. The Session header showed the first three until worfy-polish ticket 559;
// they are in the tooltips of the pickers under the input field now (composer/Pickers.tsx), which show the picks.

/** The model a Session runs: its last system/init's, else its view's; null while neither names one. An empty name reads as none (worfy-polish 52). */
export function reportedModel(initModel: string | null, viewModel: string | null): string | null {
  for (const model of [initModel, viewModel]) if (model !== null && model !== '') return model
  return null
}

/**
 * The level the next turn of a Codex Session runs at while none is picked: the defaultEffort of the model
 * picked since the last init, else of the model it runs (`model`), else of Codex's default model (the
 * Default row of the list). Null when the list does not name it.
 */
export function codexDefaultEffort(models: readonly ModelOption[], pick: { model: string | null } | null, model: string | null): string | null {
  const wanted = pick !== null ? pick.model : model
  const row = wanted === null || wanted === '' ? models.find((each) => each.value === null) : models.find((each) => each.value === wanted)
  return row?.defaultEffort ?? null
}

/**
 * The tooltip of the effort picker. Codex names the level it runs at with none picked (`agent.models`,
 * ModelOption.defaultEffort: the one it took when the Session started or resumed, else its model's); Claude Code names none.
 */
export function effortTitle(effort: string | null, vendor: string | undefined, defaultEffort: string | null): string {
  if (vendor !== 'codex') return 'Claude Code does not report the effort it applies: this is the level worfy asked for'
  if (effort !== null) return 'The level worfy asked Codex for'
  return defaultEffort === null ? "No level is picked: Codex runs the model's default level" : `No level is picked: Codex runs at ${defaultEffort}, its default for this Session`
}

/**
 * The numbers of the chip «MCP n/m» (McpChip.tsx, worfy-mcp-live ticket 04): n the servers that
 * are connected, m every server of the Session but those not allowed in the Project, and whether the chip
 * warns: a server failed or needs auth.
 */
export function mcpCount(rows: readonly McpServerRow[]): { connected: number; total: number; warn: boolean } {
  const counted = rows.filter((row) => row.status !== 'not-allowed')
  return {
    connected: counted.filter((row) => row.status === 'connected').length,
    total: counted.length,
    warn: counted.some((row) => row.status === 'failed' || row.status === 'needs-auth' || row.status === 'not-started'),
  }
}
