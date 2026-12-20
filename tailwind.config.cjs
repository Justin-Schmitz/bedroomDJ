/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', 'SF Pro Text', 'system-ui', 'sans-serif'],
        mono: ['SF Mono', 'ui-monospace', 'Menlo', 'monospace'],
      },
      colors: {
        ink: { 900: '#0e0e12', 800: '#15151b', 700: '#1c1c24', 600: '#262631', 500: '#34343f' },
        line: '#2a2a35',
        text: { DEFAULT: '#e9e9ee', dim: '#9a9aa8', faint: '#676775' },
        accent: { DEFAULT: '#ff7a45', soft: 'rgba(255,122,69,0.14)' },
        good: '#4fd1a1',
        bad: '#ff5d73',
        star: '#ffc94d',
      },
    },
  },
  plugins: [],
};
