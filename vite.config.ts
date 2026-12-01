import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// GitHub Pages では https://<ユーザー>.github.io/logistics-sim/ の下に置くので、その時だけ base を付ける
export default defineConfig({
  base: process.env.GITHUB_PAGES ? '/logistics-sim/' : '/',
  plugins: [react(), tailwindcss()],
  server: { host: '127.0.0.1', port: 5174 },
})
