// How the app is bundled. Two things differ from Expo's own configuration: it reads the shared code of worfy, ../src/shared,
// and every package it takes, also one that shared code imports (zod), comes from mobile/node_modules. The node_modules of the
// desktop app stand one folder up, where Metro would go on looking: with them the bundle could hold two reacts or two zods.
const { join, sep } = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const root = join(__dirname, '..')
const shared = join(root, 'src', 'shared')
const config = getDefaultConfig(__dirname)

const escaped = (path) => path.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
const taken = config.resolver.blockList ?? []

module.exports = {
  ...config,
  watchFolders: [...config.watchFolders, shared],
  resolver: {
    ...config.resolver,
    blockList: [...(Array.isArray(taken) ? taken : [taken]), new RegExp(`^${escaped(join(root, 'node_modules') + sep)}`)],
    resolveRequest(context, name, platform) {
      // A package the shared code names is looked for from here, as if the app named it.
      const fromShared = context.originModulePath.startsWith(shared + sep) && !name.startsWith('.')
      return context.resolveRequest(fromShared ? { ...context, originModulePath: join(__dirname, 'index.ts') } : context, name, platform)
    },
  },
}
