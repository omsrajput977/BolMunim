import type { Metadata, Viewport } from 'next';
import '@fontsource/mukta/devanagari-500.css';
import '@fontsource/mukta/devanagari-700.css';
import '@fontsource/mukta/latin-500.css';
import '@fontsource/mukta/latin-700.css';
import '@fontsource/noto-sans-tamil/500.css';
import '@fontsource/noto-sans-tamil/700.css';
import '@fontsource/noto-sans-kannada/500.css';
import '@fontsource/noto-sans-kannada/700.css';
import './globals.css';
import { PwaRegistrar } from '@/ui/PwaRegistrar';

export const metadata: Metadata = {
  title: 'BolMunim — बोलमुनीम',
  description: 'Bolo, aur dukaan ka poora hisaab ho jaye.',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: '/icon.svg',
    shortcut: '/icon.svg',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'BolMunim',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#8C1C2B',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="hi">
      <body className="min-h-screen bg-paper text-ink antialiased">
        <PwaRegistrar />
        {children}
      </body>
    </html>
  );
}
