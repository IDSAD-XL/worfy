// Handlers of the `images` domain (src/shared/ipc/images.ts): the images worfy keeps, for a window
// of another Machine, the reason a window's image did not load, and whether the file on the disk is the one shown.
import { imagesDiffersOnDisk, imagesFile, imagesStatus } from '../../shared/ipc/images'
import { createImageHandler, differsOnDisk, imageStatus, readImageFileChunk } from '../images/protocol'
import { appLinkedImageSource } from '../images/remote'
import { appImageStore, appSharedImageStore } from '../images/stores'
import { defineHandler, type HandlerModule } from './index'

/** The protocol's own handler, as installImageProtocol serves it: the status is what the window got. */
const handler = createImageHandler(appImageStore, {}, appLinkedImageSource)

export default [
  // An image of this Machine for a Linked machine that shows it (worfy-canvas ticket 24): found as
  // this Machine's own protocol finds it, by store name and file name; a path never comes over the link.
  // Only the shared stores: a Project's Evidence files (worfy-evidence ticket 12) and Card pictures leave this Machine
  // only as files of a Result, by the Result's id (`results.file`, worfy-results ticket 13).
  defineHandler(imagesFile, ({ store, name, offset, length }) => readImageFileChunk(appSharedImageStore(store), name, offset, length)),
  defineHandler(imagesStatus, ({ url }) => imageStatus(handler, url)),
  defineHandler(imagesDiffersOnDisk, ({ url }) => differsOnDisk(handler, url)),
] satisfies HandlerModule
