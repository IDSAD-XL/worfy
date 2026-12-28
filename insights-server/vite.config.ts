import { fileURLToPath } from 'node:url'
import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vite'

// The schema of the Reports lies in the app (src/shared/insights/schema.ts) and imports zod. Without the
// alias Vite looks for zod from that file upwards, in the node_modules of the repository root, which
// nobody has to install to deploy the server.
export default defineConfig({
  plugins: [cloudflare()],
  resolve: { alias: { zod: fileURLToPath(new URL('./node_modules/zod', import.meta.url)) } },
})
