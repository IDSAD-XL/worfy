// Which file a Session is read from when its transcript lies in two folders of the list (one copied into the other):
// the newest (ADR-0124, point 3). No Electron module: the worker of the transcript index bundles it.
import { stat } from 'node:fs/promises'

const missing = (): null => null

/**
 * The transcripts of one Session at `paths` that are there, the last written first; of two of one time the earlier in
 * `paths`, as the list of Sessions keeps it (ClaudeHomeRegistry.sessions). One path is given back without a look at the
 * disk: a Machine with one Claude Code folder reads nothing more.
 */
export async function newestFirst(
  paths: readonly string[],
  statOf: (path: string) => Promise<{ mtimeMs: number } | null> = (path) => stat(path).catch(missing),
): Promise<string[]> {
  if (paths.length < 2) return [...paths]
  const found = await Promise.all(paths.map(async (path) => ({ path, at: (await statOf(path))?.mtimeMs ?? null })))
  return found.flatMap(({ path, at }) => (at === null ? [] : [{ path, at }])).sort((a, b) => b.at - a.at).map(({ path }) => path)
}
