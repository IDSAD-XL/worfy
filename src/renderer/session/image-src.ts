import type { ImageMediaType } from '../../shared/agent/attachments'
import { machineLabel } from '../../shared/cards/bridge'
import { attachmentImageUrl } from '../../shared/images'
import { windowMachine } from '../ipc'

/**
 * The address of an image's copy, on the Machine whose Sessions the window shows (windowMachine):
 * a window on a Linked machine names it by its machine label. null when there is no copy, or that
 * Machine's id gives no label.
 */
export function imageSrc(image: { ref: string | null; mediaType: ImageMediaType }): string | null {
  if (image.ref === null) return null
  const machine = windowMachine()
  const label = machine === null ? null : machineLabel(machine)
  return machine !== null && label === null ? null : attachmentImageUrl(image.ref, image.mediaType, label)
}
