// A prototype of a Linked machine's Project, shown in the prototype viewer of this Machine (worfy-results ticket 13;
// ADR-0120, Amendment of 2026-12-06). The window of a Linked machine opens the viewer of its own Machine — the viewer's
// channels are `local` — and names the Linked machine; main fetches the prototype's `.html` from it with `results.file`
// (src/shared/ipc/results.ts), by the Project's id and the prototype's Result id, never a path, and keeps it in a cache
// of this Machine's data folder, `<data root>/linked-prototypes/<viewer token>/<file>`, while that viewer is open. The
// viewer's handler serves the copy as it serves a prototype of this Machine (prototype-pages.ts, PROTOTYPE_VIEWER_CSP),
// at an address that names the Linked machine. Nothing else of the Linked machine is written here: the copy goes when
// its viewer closes or its window is gone, and the whole cache when worfy starts (clearLinkedPrototypes).
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { machineLabel } from '../../shared/cards/bridge'
import { isPrototypeFile, prototypeResultId } from '../../shared/results/rules'
import { fetchLinkedFile, type LinkedFileDeps } from '../link/file-chunks'
import { removeTreeAsync } from '../storage/remove'
import { PROTOTYPE_FILE_LIMIT_BYTES } from './prototype-pages'

/** The folder of the cache in worfy's data folder. */
export const LINKED_PROTOTYPES_DIR = 'linked-prototypes'

/** The cache folder of the data root `root`. */
export const linkedPrototypesDir = (root: string): string => join(root, LINKED_PROTOTYPES_DIR)

/** What the viewer asks the Linked machine for: prototype `file` of `topic` of its Project `projectId`. */
export interface LinkedPrototypeRequest {
  projectId: string
  topic: string
  file: string
}

/**
 * The bytes of the prototype `request` names, from Linked machine `machine` (its id), with `results.file`, up to
 * PROTOTYPE_FILE_LIMIT_BYTES. Throws with the reason when there are none: no such Linked machine, no such prototype in
 * its list, a file over the limit or not an `.html`, a Linked machine that did not answer or does not know the channel.
 */
export async function fetchLinkedPrototype(deps: LinkedFileDeps, machine: string, request: LinkedPrototypeRequest): Promise<Uint8Array> {
  const label = machineLabel(machine)
  if (label === null) throw new Error('no such Linked machine')
  const resultId = prototypeResultId(request.topic, request.file)
  const file = await fetchLinkedFile(deps, {
    machineLabel: label,
    channel: 'results.file',
    input: (offset, length) => ({ projectId: request.projectId, resultId, part: 'prototype', offset, length }),
    head: false,
    limit: PROTOTYPE_FILE_LIMIT_BYTES,
  })
  switch (file.status) {
    case 'file':
      // A Linked machine does not choose what this side serves: a prototype is an `.html`.
      if (!isPrototypeFile(`prototype${file.extension}`)) throw new Error('the Linked machine sent no prototype')
      return file.bytes
    case 'unknown-machine':
      throw new Error('no such Linked machine')
    case 'missing':
      throw new Error('the Linked machine has no such prototype')
    case 'too-large':
      throw new Error(`the prototype is over ${PROTOTYPE_FILE_LIMIT_BYTES} bytes`)
    case 'unreachable':
      throw new Error(`the Linked machine did not give the prototype: ${file.reason}`)
  }
}

/** Keeps `bytes` as `file` in the cache folder of viewer `token`; answers that folder, the topic folder the viewer serves from. */
export async function keepLinkedPrototype(dir: string, token: string, file: string, bytes: Uint8Array): Promise<string> {
  const folder = join(dir, token)
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, file), bytes, { flag: 'wx' })
  return folder
}

/** Removes the copy of viewer `token`; a failure is logged, never thrown. */
export async function dropLinkedPrototype(dir: string, token: string): Promise<void> {
  try {
    await removeTreeAsync(join(dir, token))
  } catch (error) {
    console.error('[results] the copy of a Linked machine’s prototype could not be removed', error)
  }
}

/** Removes the whole cache: at the start of worfy, before any viewer is open. A failure is logged, never thrown. */
export async function clearLinkedPrototypes(dir: string): Promise<void> {
  try {
    await removeTreeAsync(dir)
  } catch (error) {
    console.error('[results] the cache of Linked machines’ prototypes could not be removed', error)
  }
}
