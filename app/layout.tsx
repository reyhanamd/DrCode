import type { Metadata } from 'next';
import { JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';
import { AppProviders } from '@/components/providers/app-providers';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-plus-jakarta',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains-mono',
});

export const metadata: Metadata = {
  metadataBase: new URL('https://drcode03.vercel.app'),
  alternates: {
    canonical: '/',
  },
  title: {
    default: 'DrCode — Code Audit, Fix & Automated Pull Requests',
    template: '%s | DrCode',
  },
  description:
    'Find the problems, fix with intelligence, and contribute with confidence. Scan GitHub repositories, repair issues, and ship Pull Requests with DrCode.',
  applicationName: 'DrCode',
  icons: {
    icon: [
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/assets/drcode/drcode-logo.png', sizes: '512x512', type: 'image/png' },
    ],
    shortcut: '/favicon.png',
    apple: [{ url: '/apple-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    title: 'DrCode — Code Audit, Fix & Automated Pull Requests',
    description:
      'Find the problems, fix with intelligence, and contribute with confidence. Scan GitHub repositories, repair issues, and ship Pull Requests automatically.',
    url: 'https://drcode03.vercel.app',
    siteName: 'DrCode',
    type: 'website',
    images: [
      {
        url: '/assets/drcode/screenshot.png',
        width: 1440,
        height: 900,
        alt: 'DrCode workspace screenshot showing repository audits, findings, and automated Pull Requests',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'DrCode — Code Audit, Fix & Automated Pull Requests',
    description:
      'Find the problems, fix with intelligence, and contribute with confidence with DrCode.',
    images: ['/assets/drcode/screenshot.png'],
  },
};

const jsonLd = {
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: 'DrCode',
  url: 'https://drcode03.vercel.app',
  applicationCategory: 'DeveloperApplication',
  operatingSystem: 'All',
  description:
    'Find the problems, fix with intelligence, and contribute with confidence. Scan GitHub repositories, repair issues, and ship Pull Requests automatically.',
  image: 'https://drcode03.vercel.app/assets/drcode/drcode-logo.png',
  screenshot: 'https://drcode03.vercel.app/assets/drcode/screenshot.png',
  offers: {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'USD',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-screen text-[#17153b] antialiased selection:bg-indigo-500/30">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c'),
          }}
        />
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
