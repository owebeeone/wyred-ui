import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The standalone wyred host (GrythWyredUiDesignPlan §3.5b host 2, step
// 1.5). Mirrors gryth-ui/vite.config.ts, plus the cross-package dedupes:
// this app bundles TS SOURCE from four linked workspace packages, and the
// grip registry / plugin-api runtime must stay singletons however deep the
// import graph resolves (§3.1).
export default defineConfig({
  plugins: [react()],
  resolve: {
    dedupe: [
      'react',
      'react-dom',
      '@grythjs/plugin-api',
      '@owebeeone/grip-react',
      '@owebeeone/grip-core',
    ],
  },
  optimizeDeps: { exclude: ['@owebeeone/grip-react'] },
  // plugin-wyred statically imports the contract schema JSON from the
  // sibling wyred-contract checkout (outside this package root); the dev
  // server must be allowed to serve it. '../..' from app/ = the wyred-wz
  // workspace root.
  server: { fs: { allow: ['../..'] } },
})
