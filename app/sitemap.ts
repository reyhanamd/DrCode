import type { MetadataRoute } from 'next';

const BASE_URL = (process.env.APP_URL || 'https://drcode03.vercel.app').replace(/\/+$/, '');

export default function sitemap(): MetadataRoute.Sitemap {
  const routes = [
    '',
    '/repositories',
    '/docs',
    '/findings',
    '/repairs',
    '/preview',
    '/contributions',
    '/activity',
    '/integrations',
    '/settings',
    '/workspace',
    '/models',
  ];

  const lastModified = new Date();

  return routes.map((route) => ({
    url: `${BASE_URL}${route}`,
    lastModified,
    changeFrequency: route === '' || route === '/repositories' ? 'daily' : 'weekly',
    priority: route === '' ? 1 : route === '/repositories' ? 0.9 : 0.7,
  }));
}
