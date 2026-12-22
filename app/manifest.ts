import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'DrCode',
    short_name: 'DrCode',
    description:
      'Find the problems. Fix with intelligence. Contribute with confidence. Automated repository audits, code repairs, and GitHub Pull Requests.',
    start_url: '/',
    display: 'standalone',
    background_color: '#f5f6ff',
    theme_color: '#6338f5',
    icons: [
      {
        src: '/assets/drcode/drcode-logo.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/favicon.png',
        sizes: '64x64',
        type: 'image/png',
      },
    ],
  };
}
