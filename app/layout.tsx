import type { Metadata } from 'next';
import { Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { AppProviders } from '@/components/providers/app-providers';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-plus-jakarta',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'DrCode — AI-Powered Open Source Contribution Partner',
  description: 'AI-powered open-source repository intelligence, code repair, and GitHub contribution platform.',
  openGraph: {
    title: 'DrCode — AI-Powered Open Source Contribution Partner',
    description: 'AI-powered open-source repository intelligence, code repair, and GitHub contribution platform.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'DrCode — AI-Powered Open Source Contribution Partner',
    description: 'AI-powered open-source repository intelligence, code repair, and GitHub contribution platform.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${plusJakartaSans.variable} ${jetbrainsMono.variable}`}>
      <body className="text-[#17153b] font-sans antialiased" suppressHydrationWarning>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
