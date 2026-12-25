/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Railway design tokens (railway.com/design/color), dark theme.
        ink: {
          950: '#0b0a11', // deep inset (log panes, sidebars)
          900: '#13111c', // background
          850: '#181622', // secondary bg / cards
          800: '#1c1a28', // gray-50: raised surfaces
          750: '#211f2d', // gray-100
          700: '#2a2735', // hairline borders
          600: '#33323e', // gray-200: input borders / hover
          500: '#545260', // gray-300: dim text / icons
          400: '#a1a0ab', // gray-600: muted text
          300: '#c4c4ca', // gray-700
          200: '#dcdce0', // gray-800
          100: '#f7f7f8', // foreground
        },
        brand: {
          50: '#291839',
          100: '#3d2259',
          200: '#52297a',
          300: '#bf93ec',
          400: '#a667e4',
          500: '#853bce',
          600: '#6e31aa',
          700: '#52297a',
        },
        ok: {
          950: '#16241f',
          900: '#1b2f28',
          400: '#72c09c',
          300: '#95d0b4',
        },
        warn: {
          950: '#2a2213',
          400: '#dfaf2a',
          300: '#eac153',
        },
        info: {
          950: '#161d33',
          400: '#306ee8',
          300: '#5e8eed',
        },
        err: {
          950: '#2b1718',
          400: '#b62d2b',
          300: '#d85c5a',
        },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};
