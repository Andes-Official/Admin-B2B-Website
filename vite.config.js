import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const buildId = `${Date.now().toString(36)}`
const builtAt = new Date().toISOString()

function emitVersionJsonPlugin() {
  return {
    name: 'emit-version-json',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ buildId, builtAt }),
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), emitVersionJsonPlugin()],
  define: {
    __APP_BUILD_ID__: JSON.stringify(buildId),
  },
  server: {
    host: true,
    allowedHosts: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-firebase': ['firebase/app', 'firebase/auth', 'firebase/firestore', 'firebase/storage'],
          'vendor-ui': ['react-icons', 'recharts', 'lucide-react'],
          'vendor-utils': ['jspdf', 'jspdf-autotable', 'jszip']
        }
      }
    },
    chunkSizeWarningLimit: 1000 // Increases the warning limit slightly
  }
})
