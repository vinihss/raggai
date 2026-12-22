import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// `raggai ui --dev` sets RAGGAI_API_URL so the proxy follows the chosen API port.
const apiTarget = process.env.RAGGAI_API_URL || 'http://localhost:3000'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': apiTarget
    }
  },
  resolve: {
    alias: {
      '@': './src'
    }
  }
})
