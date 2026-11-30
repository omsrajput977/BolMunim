import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './src/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        // Hex values (mirroring the :root variables in globals.css) so opacity
        // modifiers such as ring-marigold/80 or text-ink/75 are generated;
        // Tailwind drops those classes silently for plain var() colours.
        'bahi-red': '#8C1C2B',
        ink: '#1B2340',
        paper: '#FAFBF7',
        rule: '#D5E0EE',
        marigold: '#D9A21B',
        ok: '#1F7A4D',
        warn: '#9A5B00',
        bad: '#C62828',
      },
      fontFamily: {
        sans: ['var(--font-mukta)', 'var(--font-tamil)', 'var(--font-kannada)', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        bahi: '12px',
      },
    },
  },
  plugins: [],
};

export default config;
