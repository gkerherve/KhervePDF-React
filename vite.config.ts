import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Relative base so the same build works in Tauri and in a browser.
// Port 5184: kTeX, kBook and kPaint own 5174, 5176 and 5178.
export default defineConfig({
  base: './',
  plugins: [react()],
  clearScreen: false,
  server: { port: 5184, strictPort: true, proxy: { '/engine': 'http://127.0.0.1:5179' } },
})
