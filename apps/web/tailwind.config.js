/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Pure Monochrome: Obsidian Black, Graduated Ash, Crisp White (iOS Pro dark).
        ink: {
          950: '#050506', // deep obsidian: sidebar, terminals, log panes
          900: '#0b0b0d', // matte carbon black: canvas & app background
          850: '#131316', // dark graphite: elevated cards & lists
          800: '#1b1b1f', // soft charcoal: popovers, hover wells, sheets
          750: '#26262b', // ash well: input tracks, segmented controls
          700: '#303036', // hairline ash border
          600: '#45454e', // strong ash border / canvas dots
          500: '#787882', // muted ash: labels, timestamps
          400: '#a8a8b2', // silver ash: secondary copy
          300: '#d1d1d8', // light silver
          200: '#e8e8ee', // platinum
          100: '#f7f7f9', // crisp white primary text
        },
        // Monochrome accent scale (crisp white & titanium silver).
        brand: {
          50: '#1e1e22',
          100: '#2c2c32',
          200: '#44444d',
          300: '#ededf2',
          400: '#ffffff',
          500: '#f5f5f7',
          600: '#dcdce2',
          700: '#a1a1aa',
        },
        // Subtle jewel-toned functional status indicators (clean against B/W/Ash).
        ok: {
          950: '#101d18',
          900: '#1b3128',
          400: '#34d399',
          300: '#6ee7b7',
        },
        warn: {
          950: '#211c12',
          400: '#fbbf24',
          300: '#fcd34d',
        },
        info: {
          950: '#151922',
          400: '#93c5fd',
          300: '#bfdbfe',
        },
        err: {
          950: '#231416',
          400: '#f87171',
          300: '#fca5a5',
        },
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          'Inter',
          'ui-sans-serif',
          'system-ui',
          'sans-serif',
        ],
        display: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Display"',
          '"Inter Tight"',
          'Inter',
          'ui-sans-serif',
          'system-ui',
          'sans-serif',
        ],
        mono: ['"SF Mono"', '"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
};
