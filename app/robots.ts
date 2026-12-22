import type { MetadataRoute } from 'next';

const BASE_URL = (process.env.APP_URL || 'https://drcode03.vercel.app').replace(/\/+$/, '');

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/repositories', '/docs'],
        disallow: ['/api/', '/auth/'],
      },
    ],
    sitemap: `${BASE_URL}/sitemap.xml`,
  };
}
