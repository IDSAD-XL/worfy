// The state of Update (worfy-update epic): worfy's own file `<dataRoot>/update/state.json`
// (ADR-0005, ADR-0089 point 3), the folder the clone of ticket 03 shares. The schema is the whole
// epic's (src/shared/ipc/update.ts); ticket 01 writes the check, the later tickets their fields.
//
// The file goes through src/main/storage/json-file.ts: the write is atomic, and a file that does not
// read is set aside as `state.json.unreadable-<time>` and the state starts empty. Each change is one
// synchronous read-modify-write, so two writers in this process never drop each other's field.
//
// The end of a build must not be lost with a write that fails (a full disk, worfy-polish ticket 336):
// setUpdateBuild keeps it in memory then. Every read of this process sees it, and the next change that
// is written carries it into the file.
import { join } from 'node:path'
import { updateStateSchema, type UpdateState } from '../../shared/ipc/update'
import { readJsonFile, writeJsonFile } from '../storage/json-file'
import { dataRoot } from '../storage/paths'

/** The folder of Update in worfy's data folder. */
export function updateDir(root: string = dataRoot()): string {
  return join(root, 'update')
}

export function updateStateFile(root: string = dataRoot()): string {
  return join(updateDir(root), 'state.json')
}

/** The state of a new install: nothing checked, built or rolled back. */
export function emptyUpdateState(): UpdateState {
  return updateStateSchema.parse({})
}

/** The builds whose write failed, by their state file. */
const unwritten = new Map<string, UpdateState['build']>()

/** The state in `file`, with a build that could not be written there; the empty state when it is missing or did not read. */
export function readUpdateState(file: string = updateStateFile()): UpdateState {
  const state = readJsonFile(file, updateStateSchema) ?? emptyUpdateState()
  const build = unwritten.get(file)
  return build === undefined ? state : { ...state, build }
}

/** Changes the state in `file` and answers the state written. */
export function changeUpdateState(change: (state: UpdateState) => UpdateState, file: string = updateStateFile()): UpdateState {
  const next = change(readUpdateState(file))
  writeJsonFile(file, updateStateSchema, next)
  unwritten.delete(file)
  return updateStateSchema.parse(next)
}

/** Sets the build of the state in `file`, in memory when the write fails; answers the error of that write, else null. */
export function setUpdateBuild(build: UpdateState['build'], file: string = updateStateFile()): Error | null {
  try {
    changeUpdateState((state) => ({ ...state, build }), file)
    return null
  } catch (error) {
    unwritten.set(file, build)
    return error instanceof Error ? error : new Error(String(error))
  }
}
