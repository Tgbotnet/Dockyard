/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Sanzo Wada — A Dictionary of Color Combinations, Combination #69:
        // Black (#000000) · Warm Gray (#9cb29e)
        wada: {
          black: '#000000',
          warmGray: '#9cb29e',
        },
        ink: {
          950: '#000000', // Black (Wada #69): sidebar, terminals, logs, deepest void
          900: '#000000', // Black (Wada #69): primary app & canvas background
          850: '#0b0e0b', // elevated matte-black glass card tinted subtly toward Warm Gray
          800: '#121613', // soft popover, hover well, sheet
          750: '#1a201b', // recessed well: segmented tracks & controls
          700: '#272f28', // hairline border
          600: '#39453b', // strong border / canvas structure
          500: '#7c8d7e', // muted Warm Gray shadow (5.52:1 AA on #0b0e0b)
          400: '#93a695', // secondary copy bridged toward Warm Gray (7.51:1 AAA)
          300: '#9cb29e', // Warm Gray (Wada #69)
          200: '#cad6cb', // luminous Warm Gray tint
          100: '#eef2ee', // crisp paper-white primary text harmonized to Warm Gray
        },
        // Warm Gray (#9cb29e) primary accent scale
        brand: {
          50: '#0e130f',
          100: '#1b241d',
          200: '#303f32',
          300: '#b8cbb9',
          400: '#9cb29e', // Warm Gray (Wada #69)
          500: '#869d88',
          600: '#6a826c',
          700: '#4e6350',
        },
        // Harmonized functional status indicators against pure Black & Warm Gray.
        ok: {
          950: '#081811',
          900: '#102d20',
          400: '#5fd4a0',
          300: '#99e6c1',
        },
        warn: {
          950: '#19140b',
          400: '#e8bd6a',
          300: '#f5d698',
        },
        info: {
          950: '#101511',
          400: '#9cb29e', // Warm Gray
          300: '#cad6cb',
        },
        err: {
          950: '#1f0d0f',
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
        elevated: '0 22px 54px rgba(0, 0, 0, 0.8), inset 0 1px 0 rgba(156, 178, 158, 0.16)',
        'elevated-hover': '0 28px 64px rgba(0, 0, 0, 0.88), inset 0 1px 0 rgba(156, 178, 158, 0.24)',
        'specular-sm': 'inset 0 1px 0 rgba(202, 214, 203, 0.18), 0 6px 20px rgba(0, 0, 0, 0.6)',
      },
    },
  },
  plugins: [],
};
