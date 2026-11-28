import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './src/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        'bahi-red': 'var(--bahi-red)',
        ink: 'var(--ink)',
        paper: 'var(--paper)',
        rule: 'var(--rule)',
        marigold: 'var(--marigold)',
        ok: 'var(--ok)',
        warn: 'var(--warn)',
        bad: 'var(--bad)',
      },
      fontFamily: {
        sans: ['var(--font-mukta)', 'var(--font-tamil)', 'var(--font-kannada)', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        bahi: '6px',
      },
    },
  },
  plugins: [],
};

export default config;
