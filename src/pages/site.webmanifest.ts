import type { APIRoute } from 'astro';

export const GET: APIRoute = () =>
  new Response(
    JSON.stringify({
      id: '/',
      name: 'MD Anik Hasan | Website and Software Developer',
      short_name: 'MD Anik Hasan',
      description:
        'Portfolio, services, project case studies, and writing from MD Anik Hasan.',
      start_url: '/',
      scope: '/',
      display: 'browser',
      background_color: '#020109',
      theme_color: '#020109',
      lang: 'en',
      icons: [
        {
          src: '/icon-192.png',
          sizes: '192x192',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/icon-512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/icon-maskable-512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ],
    }),
    {
      headers: {
        'Content-Type': 'application/manifest+json; charset=utf-8',
      },
    },
  );
