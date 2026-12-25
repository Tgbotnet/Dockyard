/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Railway design tokens (railway.com/design/color), dark theme.
        ink: {
          950: '#0d0b14', // canvas-deep: sidebar / log panes
          900: '#13111c', // canvas background
          850: '#181622', // surface-1: node cards, lists
          800: '#1d1b29', // surface-2: drawers, popovers, hover
          750: '#262336', // surface-3: nested blocks, keycaps, input wells
          700: '#2b2740', // hairline borders
          600: '#38344f', // dot grid / strong borders
          500: '#6e6a85', // ink-3: labels, timestamps
          400: '#a19db5', // ink-2: secondary text
          300: '#c9c6d8',
          200: '#e2e0ec',
          100: '#f7f7f8', // primary text
        },
        brand: {
          50: '#291839',
          100: '#3d2259',
          200: '#52297a',
          300: '#c4a1ff', // brand-soft: links, highlight text
          400: '#a970ff', // brand-bright: connectors, focus ring, active tab
          500: '#853bce', // brand: primary button, selected node
          600: '#6e31aa',
          700: '#52297a',
        },
        ok: {
          950: '#10241c',
          900: '#163126',
          400: '#3dd68c',
          300: '#6fe3ab',
        },
        warn: {
          950: '#2a2213',
          400: '#f5c451',
          300: '#f8d27a',
        },
        info: {
          950: '#141d31',
          400: '#5b9dff',
          300: '#7fb2ff',
        },
        err: {
          950: '#2b1518',
          400: '#f2555a',
          300: '#f67a7e',
        },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        display: ['Inter Tight', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};
