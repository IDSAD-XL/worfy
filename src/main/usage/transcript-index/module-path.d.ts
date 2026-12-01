// electron-vite's `?modulePath` import (electron-vite/node.d.ts): the module bundled into a file of its own, as the
// path of that file. The transcript index's worker thread is started from it (app-index.ts).
declare module '*?modulePath' {
  const path: string
  export default path
}
