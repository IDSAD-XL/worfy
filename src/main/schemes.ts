// The app's own URL schemes and their privileges: worfy-card:// for Cards (src/main/cards/protocol.ts),
// worfy-image:// for the images worfy keeps (src/main/images/protocol.ts), worfy-prototype:// for the page a
// prototype's picture is taken from (src/main/results/prototype-pages.ts; served on the snapshot session alone) and
// worfy-pdf:// for the PDF viewer of the Epic overview (src/main/epic/pdf-viewer.ts; served on its own session). Electron
// takes the privileged schemes in one call, before the app is ready: a second call of registerSchemesAsPrivileged
// replaces the list of the first, so every scheme is named here.
import { protocol } from 'electron'
import { CARD_SCHEME_PRIVILEGES } from './cards/protocol'
import { PDF_SCHEME_PRIVILEGES } from './epic/pdf-viewer'
import { IMAGE_SCHEME_PRIVILEGES } from './images/protocol'
import { PROTOTYPE_SCHEME_PRIVILEGES } from './results/prototype-pages'

/** Must run before the app is ready: a scheme gets its privileges only then. */
export function registerAppSchemes(): void {
  protocol.registerSchemesAsPrivileged([CARD_SCHEME_PRIVILEGES, IMAGE_SCHEME_PRIVILEGES, PROTOTYPE_SCHEME_PRIVILEGES, PDF_SCHEME_PRIVILEGES])
}
