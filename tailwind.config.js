/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      screens: {
        short: { raw: '(max-height: 820px)' },
        vshort: { raw: '(max-height: 680px)' },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
        display: ['"Chakra Petch"', '"Rajdhani"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        // Dinamički primarni akcent — zadano Acid Volt (#a3e635) s logotipa kazete
        volt: {
          DEFAULT: 'rgb(var(--accent-400) / <alpha-value>)',
          300: 'rgb(var(--accent-300) / <alpha-value>)',
          400: 'rgb(var(--accent-400) / <alpha-value>)',
          500: 'rgb(var(--accent-500) / <alpha-value>)',
          600: 'rgb(var(--accent-600) / <alpha-value>)',
          950: 'rgb(var(--accent-950) / <alpha-value>)',
        },
        brand: {
          DEFAULT: 'rgb(var(--accent-400) / <alpha-value>)',
          dark: 'rgb(var(--accent-500) / <alpha-value>)',
          glow: 'rgb(var(--accent-400) / 0.16)',
        },
        // Refined Obsidian Graphite neutralna paleta — čišći slojevi površina
        zinc: {
          950: '#0a0b0e', // Najdublja podloga (canvas)
          900: '#121318', // Glavni paneli, sidebar, modali
          850: '#171920', // Povišene kartice i interaktivne površine
          800: '#22252e', // Fini 1px obrubi
          700: '#313542', // Aktivni obrubi i hover stanja
          600: '#4b5162', // Prigušene oznake i skale
          500: '#767d90', // Sekundarne labele (visoka čitljivost)
          400: '#9ea5b8', // Sekundarni tekst
          300: '#cdd2df', // Primarni tekst kartica
          200: '#e7e9f0', // Svijetli brojčani prikazi
          100: '#f4f5f8', // Naglašeni naslovi
          50:  '#fafafa', // Vršni kontrast
        },
      },
      animation: {
        'pulse-slow': 'pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'spin-flywheel': 'spin 8s linear infinite',
      },
      boxShadow: {
        'volt-glow': '0 6px 18px -6px rgb(var(--accent-400) / var(--accent-glow-alpha, 0.16)), 0 1px 4px -1px rgb(var(--accent-400) / var(--accent-glow-sub-alpha, 0.09))',
        'hardware': 'inset 0 1px 0 0 rgba(255, 255, 255, 0.045), 0 4px 16px -4px rgba(0, 0, 0, 0.45)',
        'soft-card': '0 2px 10px -2px rgba(0, 0, 0, 0.35), 0 1px 3px -1px rgba(0, 0, 0, 0.25)',
      }
    },
  },
  plugins: [],
}
