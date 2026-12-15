import { defineConfig } from 'vite'

export default defineConfig(({ mode }) =>
  mode === 'pages'
    ? {
        base: '/FaultLens/',
        build: { outDir: 'dist-pages' },
      }
    : {
        build: { rollupOptions: { input: ['index.html', 'app.html'] } },
      },
)
