import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

// GitHub Pages sert le site sous https://<pseudo>.github.io/<dépôt>/ et non à la racine du domaine.
// Dans GitHub Actions, le nom du dépôt est lu automatiquement : renommer le dépôt ne casse rien.
const repo = process.env.GITHUB_REPOSITORY?.split('/')[1] ?? 'quant-sports-terminal'

// `npm run dev`          -> http://localhost:5173/
// `npm run build`        -> dist/, à servir sous /quant-sports-terminal/
// `npm run build:single` -> dist-single/index.html, un seul fichier autonome
export default defineConfig(({ command, mode }) => ({
  base: mode === 'single' ? './' : command === 'build' ? `/${repo}/` : '/',
  plugins: [react(), tailwindcss(), ...(mode === 'single' ? [viteSingleFile()] : [])],
  build: { outDir: mode === 'single' ? 'dist-single' : 'dist' },
}))
