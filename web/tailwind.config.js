/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: '#4B2E83',
          hover: '#3C2469',
          soft: '#EFEAF8',
        },
        canvas: '#FAFAFC',
        surface: '#FFFFFF',
        ink: '#1C1B22',
        muted: '#5F5C6B',
        line: '#E4E2EA',
        risk: { DEFAULT: '#B42318', soft: '#FDF1F0' },
        review: { DEFAULT: '#B54708', soft: '#FDF6EC' },
        clear: { DEFAULT: '#176B4D', soft: '#EFF8F3' },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'Segoe UI', 'Arial', 'sans-serif'],
      },
      fontSize: {
        title: ['24px', { lineHeight: '32px', fontWeight: '600' }],
      },
      borderRadius: {
        DEFAULT: '6px',
        card: '8px',
      },
      boxShadow: {
        card: '0 1px 2px rgba(28, 27, 34, 0.04)',
      },
    },
  },
  plugins: [],
}
