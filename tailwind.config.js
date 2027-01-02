/** @type {import('tailwindcss').Config} */

// Calm neutral slate/zinc & Andes blue palette (Revolut / Linear / Resona).
// Legacy green overrides on blue/indigo/slate/gray have been removed.
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
    "!./src/**/__tests__/**",
    "!./src/**/*.test.*",
  ],
  theme: {
    extend: {
      colors: {
        accent: {
          DEFAULT: '#2b84ea',
          sky: '#6eaef7',
          hover: '#2273d4',
          soft: 'rgba(43, 132, 234, 0.11)',
        },
        console: {
          canvas: 'var(--bg-canvas)',
          surface: 'var(--bg-surface)',
          surface2: 'var(--bg-surface-2)',
          border: 'var(--border-hairline)',
          ink: 'var(--text-primary)',
          secondary: 'var(--text-secondary)',
          muted: 'var(--text-muted)',
        },
        brand: {
          DEFAULT: '#2b84ea',
          dark: '#2273d4',
          light: '#dbeafe',
          50: '#eff6ff',
          100: '#dbeafe',
          200: '#bfdbfe',
          600: '#2563eb',
          700: '#1d4ed8',
        },
        orange: {
          DEFAULT: '#FF6B35',
          light: '#FFF0EB',
        },
      },
      fontFamily: {
        sans: ['Inter', 'Plus Jakarta Sans', 'DM Sans', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['Plus Jakarta Sans', 'Inter', 'DM Sans', 'system-ui', 'sans-serif'],
        poppins: ['Poppins', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
