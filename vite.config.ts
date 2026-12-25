import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    allowedHosts: ['e6f5451c-4e74-4c09-8e35-4cd32a74eda9--5173.westus3.adcproxy.io'],
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
})
