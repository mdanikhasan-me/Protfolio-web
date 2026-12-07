import type { APIRoute } from 'astro';
import { SITE } from '../config/site';

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>${SITE.origin}/sitemap-0.xml</loc>
  </sitemap>
  <sitemap>
    <loc>${SITE.origin}/image-sitemap.xml</loc>
  </sitemap>
</sitemapindex>
`;

export const GET: APIRoute = () =>
  new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
    },
  });
