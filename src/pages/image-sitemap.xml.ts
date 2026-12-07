import type { APIRoute } from 'astro';
import { SITE } from '../config/site';

interface ImageEntry {
  loc: string;
  title: string;
  caption: string;
}

interface PageImages {
  route: string;
  images: readonly ImageEntry[];
}

const entries: readonly PageImages[] = [
  {
    route: '/',
    images: [
      {
        loc: '/media/og/default.png',
        title: 'MD Anik Hasan Interactive 3D Portfolio',
        caption: 'MD Anik Hasan interactive WebGL2, Three.js, and software engineering portfolio.',
      },
      {
        loc: '/media/projects/boilabin-preview-1600.webp',
        title: 'Boilabin Ecommerce Marketplace Storefront',
        caption: 'Boilabin online marketplace built with Next.js 15, TypeScript, Prisma, and PostgreSQL.',
      },
      {
        loc: '/media/projects/salty-steak-1600.webp',
        title: 'Salty Steak Local Windows AI Workspace',
        caption: 'Salty Steak Windows desktop AI harness with 95M-parameter Transformer and GGUF runtime.',
      },
      {
        loc: '/media/projects/soctukit-1600.webp',
        title: 'SoctuKit Native Windows 11 App',
        caption: 'SoctuKit Windows desktop automation app built with C#, .NET 8, and WinUI 3.',
      },
      {
        loc: '/media/projects/uiu-discord-bot-1600.webp',
        title: 'UIU Discord Bot Python Notice Automation',
        caption: 'UIU Discord Bot showing /notices, /summary, /calendar, and /cgpa slash commands.',
      },
    ],
  },
  {
    route: '/about/',
    images: [
      {
        loc: '/media/projects/boilabin-preview-1600.webp',
        title: 'Boilabin Storefront Preview',
        caption: 'Boilabin ecommerce marketplace founded and operated by MD Anik Hasan.',
      },
      {
        loc: '/media/projects/salty-steak-1600.webp',
        title: 'Salty Steak Desktop Preview',
        caption: 'Salty Steak local-first Windows AI application by MD Anik Hasan.',
      },
      {
        loc: '/media/projects/soctukit-1600.webp',
        title: 'SoctuKit Desktop Preview',
        caption: 'SoctuKit WinUI 3 Windows desktop software by MD Anik Hasan.',
      },
      {
        loc: '/media/projects/uiu-discord-bot-1600.webp',
        title: 'UIU Discord Bot Preview',
        caption: 'UIU Discord Bot Python automation project by MD Anik Hasan.',
      },
    ],
  },
  {
    route: '/work/boilabin/',
    images: [
      {
        loc: '/media/projects/boilabin-preview-1600.webp',
        title: 'Boilabin Full-Stack Marketplace Case Study',
        caption: 'Next.js 15 App Router storefront, relational PostgreSQL schema, and admin panel.',
      },
      {
        loc: '/media/og/boilabin.jpg',
        title: 'Boilabin Social Preview Card',
        caption: 'Boilabin ecommerce marketplace built in Bangladesh by MD Anik Hasan.',
      },
    ],
  },
  {
    route: '/lab/salty-potato-ai/',
    images: [
      {
        loc: '/media/projects/salty-steak-1600.webp',
        title: 'Salty Steak Workspace Interface',
        caption: 'Local Windows AI workspace with 95M-parameter decoder model, GGUF engine, and approval broker.',
      },
      {
        loc: '/media/og/salty-steak.jpg',
        title: 'Salty Steak Preview Card',
        caption: 'Salty Steak local AI desktop application on Windows.',
      },
    ],
  },
  {
    route: '/work/soctukit/',
    images: [
      {
        loc: '/media/projects/soctukit-1600.webp',
        title: 'SoctuKit Native Windows Interface',
        caption: 'WinUI 3, C#, and .NET 8 desktop automation software packaged with Inno Setup.',
      },
      {
        loc: '/media/og/soctukit.jpg',
        title: 'SoctuKit Preview Card',
        caption: 'SoctuKit Windows desktop application preview.',
      },
    ],
  },
  {
    route: '/work/uiu-discord-bot/',
    images: [
      {
        loc: '/media/projects/uiu-discord-bot-1600.webp',
        title: 'UIU Discord Bot Command Showcase',
        caption: 'Python and discord.py bot for public university notices, CGPA math, and text summaries.',
      },
      {
        loc: '/media/og/uiu-discord-bot.jpg',
        title: 'UIU Discord Bot Preview Card',
        caption: 'UIU Discord Bot open-source Python automation preview.',
      },
    ],
  },
];

const esc = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

const xml = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">',
  ...entries.map((entry) =>
    [
      '  <url>',
      `    <loc>${SITE.origin}${entry.route}</loc>`,
      ...entry.images.map((img) =>
        [
          '    <image:image>',
          `      <image:loc>${SITE.origin}${img.loc}</image:loc>`,
          `      <image:title>${esc(img.title)}</image:title>`,
          `      <image:caption>${esc(img.caption)}</image:caption>`,
          '    </image:image>',
        ].join('\n'),
      ),
      '  </url>',
    ].join('\n'),
  ),
  '</urlset>',
  '',
].join('\n');

export const GET: APIRoute = () =>
  new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
    },
  });
