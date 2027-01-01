/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Sanzo Wada — A Dictionary of Color Combinations, Combination #69:
        // Warm Gray (#a1a39a) · Black (#111314)
        wada: {
          black: '#111314',
          warmGray: '#a1a39a',
        },
        ink: {
          950: '#0c0e0f', // deeper sibling of #111314: sidebar, terminals, logs
          900: '#111314', // Black (Wada #69): primary app & canvas background
          850: '#181b1c', // elevated matte-graphite glass card
          800: '#202425', // soft popover, hover well, sheet
          750: '#292d2e', // recessed well: segmented tracks & controls
          700: '#353a3b', // hairline border
          600: '#474c4c', // strong border / canvas structure
          500: '#858780', // muted Warm Gray stone ash (AA on #181b1c)
          400: '#989b92', // secondary copy bridged toward Warm Gray (6.14:1)
          300: '#a1a39a', // Warm Gray (Wada #69)
          200: '#cdd0c8', // luminous Warm Gray tint
          100: '#f2f3ef', // crisp warm paper-white primary text
        },
        // Warm Gray (#a1a39a) primary accent scale
        brand: {
          50: '#191b1a',
          100: '#262927',
          200: '#3e413e',
          300: '#bcbfb6',
          400: '#a1a39a', // Warm Gray (Wada #69)
          500: '#8d8f86',
          600: '#72746c',
          700: '#565851',
        },
        // Harmonized functional status indicators against #111314 & Warm Gray.
        ok: {
          950: '#0e1b16',
          900: '#133024',
          400: '#5fd4a0',
          300: '#99e6c1',
        },
        warn: {
          950: '#1d1810',
          400: '#e8bd6a',
          300: '#f5d698',
        },
        info: {
          950: '#181a1a',
          400: '#a1a39a', // Warm Gray
          300: '#cdd0c8',
        },
        err: {
          950: '#211315',
          400: '#ec7c84',
          300: '#f5a9af',
        },
      },
      fontFamily: {
        sans: [
          '"Plus Jakarta Sans"',
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          'ui-sans-serif',
          'system-ui',
          'sans-serif',
        ],
        display: [
          '"Space Grotesk"',
          '"Plus Jakarta Sans"',
          '-apple-system',
          'BlinkMacSystemFont',
          'ui-sans-serif',
          'system-ui',
          'sans-serif',
        ],
        mono: [
          '"JetBrains Mono"',
          '"SF Mono"',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'monospace',
        ],
      },
      boxShadow: {
        elevated: '0 22px 54px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(161, 163, 154, 0.16)',
        'elevated-hover': '0 28px 64px rgba(0, 0, 0, 0.8), inset 0 1px 0 rgba(161, 163, 154, 0.24)',
        'specular-sm': 'inset 0 1px 0 rgba(205, 208, 200, 0.18), 0 6px 20px rgba(0, 0, 0, 0.54)',
      },
    },
  },
  plugins: [],
};
