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

function getManualChunk(id) {
  const norm = id.replace(/\\/g, '/')
  if (!norm.includes('/node_modules/')) return undefined
  if (/\/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom)\//.test(norm)) {
    return 'vendor-react'
  }
  if (/\/node_modules\/(@firebase|firebase)\//.test(norm)) {
    return 'vendor-firebase'
  }
  if (/\/node_modules\/echarts\/lib\/(chart\/(gauge|sankey|heatmap|scatter|treemap)|component\/(visualMap|polar|dataZoom))/.test(norm)) {
    return 'vendor-echarts-analytics'
  }
  if (/\/node_modules\/(echarts|zrender)\//.test(norm)) {
    return 'vendor-echarts'
  }
  if (/\/node_modules\/(recharts|d3-[^/]+|victory-vendor|@reduxjs|immer|decimal\.js-light)\//.test(norm)) {
    return 'vendor-recharts'
  }
  if (/\/node_modules\/(framer-motion|motion-dom|motion-utils)\//.test(norm)) {
    return 'vendor-motion'
  }
  if (/\/node_modules\/leaflet\//.test(norm)) {
    return 'vendor-leaflet'
  }
  return undefined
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
        manualChunks: getManualChunk,
      }
    },
    chunkSizeWarningLimit: 1000 // Increases the warning limit slightly
  }
})
