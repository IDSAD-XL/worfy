// Stands in for `electron` when run-tasks.mjs loads parts of main under node.
export const app = { isPackaged: false, getAppPath: () => '/nowhere', getPath: () => '/nowhere', on: () => undefined }
export default { app }
