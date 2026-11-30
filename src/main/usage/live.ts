// The model responses worfy saw live and no transcript of this Machine keeps (Epic worfy-limits-ledger, ticket 07):
// those of Codex Sessions, one per `thread/tokenUsage/updated` of a turn worfy started (src/main/vendors/codex/items.ts,
// CodexServerOptions.usage of src/main/vendors/codex/session.ts). Codex's history has only the sums of a thread, with
// no time, so the Limits ledger (service.ts) takes Codex's responses from here.
//
// In memory only, for the life of the app (ADR-0092): a response older than LIVE_KEEP_MS is let go when the next one
// comes, so a Codex Session that runs all week stays bounded by its own week. Kept apart from service.ts, so a Codex
// Session loads none of the readers.
import { isInsidePath } from '../claude-home/registry'
import type { CodexUsageRecord } from '../vendors/codex/items'

/** How long a live response is kept: the 7-day window and a day of margin. */
export const LIVE_KEEP_MS = 8 * 24 * 60 * 60_000

export class LiveUsage {
  private kept: { record: CodexUsageRecord; cwd: string }[] = []

  constructor(private readonly now: () => number = Date.now) {}

  /** A response of a Session started in the folder `cwd`. */
  note(record: CodexUsageRecord, cwd: string): void {
    const from = this.now() - LIVE_KEEP_MS
    if (this.kept.length > 0 && this.kept[0]!.record.ts < from) this.kept = this.kept.filter((each) => each.record.ts >= from)
    this.kept.push({ record: { ...record }, cwd })
  }

  /** The responses of the Sessions started in the Project's root or a folder under it (a worktree), oldest first. */
  of(root: string, platform: NodeJS.Platform = process.platform): CodexUsageRecord[] {
    const at = root.normalize('NFC')
    return this.kept.filter((each) => isInsidePath(each.cwd.normalize('NFC'), at, platform)).map((each) => ({ ...each.record }))
  }
}

/** The app's live responses. */
export const appLiveUsage = new LiveUsage()
