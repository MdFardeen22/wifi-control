/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['"SF Pro Text"', '"SF Pro Display"', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Inter', 'sans-serif'],
        display: ['"SF Pro Display"', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Inter', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', '"JetBrains Mono"', 'monospace'],
      },
      colors: {
        primary: {
          DEFAULT: '#0066cc',
          focus: '#0071e3',
          dark: '#2997ff',
        },
        ink: {
          DEFAULT: '#1d1d1f',
          80: '#333333',
          48: '#7a7a7a',
        },
        canvas: {
          DEFAULT: '#ffffff',
          parchment: '#f5f5f7',
          pearl: '#fafafc',
        },
        tile: {
          1: '#272729',
          2: '#2a2a2c',
          3: '#252527',
        },
        hairline: '#e0e0e0',
        divider: '#f0f0f0',
        chip: '#d2d2d7',
      },
      borderRadius: {
        none: '0px',
        xs: '5px',
        sm: '8px',
        md: '11px',
        lg: '18px',
        pill: '9999px',
      },
      keyframes: {
        shimmerSweep: {
          '0%': { transform: 'translateX(-100%)' },
          '100%': { transform: 'translateX(100%)' },
        },
        scanProgress: {
          '0%': { transform: 'translateX(-100%) scaleX(0.45)' },
          '50%': { transform: 'translateX(40%) scaleX(0.75)' },
          '100%': { transform: 'translateX(200%) scaleX(0.45)' },
        },
      },
      animation: {
        shimmer: 'shimmerSweep 1.6s cubic-bezier(0.4, 0, 0.2, 1) infinite',
        'scan-progress': 'scanProgress 1.3s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
