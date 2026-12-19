import { defineConfig } from 'vite'

export default defineConfig({
  publicDir: false,
  build: {
    target: 'safari16',
    rollupOptions: {
      output: {
        entryFileNames: 'web/app.js',
        assetFileNames: 'web/[name][extname]'
      }
    }
  }
})
