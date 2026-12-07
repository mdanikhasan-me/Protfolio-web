// @ts-check
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';

const ROUTE_LASTMOD = new Map([
  ['/', '2026-12-07'],
  ['/about/', '2026-12-07'],
  ['/work/', '2026-12-07'],
  ['/work/boilabin/', '2026-12-07'],
  ['/work/soctukit/', '2026-12-07'],
  ['/work/uiu-discord-bot/', '2026-12-07'],
  ['/lab/salty-potato-ai/', '2026-12-07'],
  ['/boilabin/seller-interest/', '2026-08-02'],
  ['/services/', '2026-12-07'],
  ['/services/website-development/', '2026-12-07'],
  ['/services/custom-software-development/', '2026-12-07'],
  ['/services/native-windows-software/', '2026-12-07'],
  ['/writing/', '2026-12-07'],
  ['/writing/what-a-university-notice-bot-needs-to-get-right/', '2026-12-07'],
  ['/writing/why-build-a-language-model-from-scratch/', '2026-12-07'],
  ['/contact/', '2026-12-07'],
  ['/hire/', '2026-12-07'],
  ['/resume/', '2026-12-07'],
  ['/now/', '2026-12-07'],
  ['/open-source/', '2026-12-07'],
  ['/privacy/', '2026-12-07'],
]);

export default defineConfig({
  site: 'https://www.mdanikhasan.com',
  output: 'static',
  trailingSlash: 'always',
  // Keep bundled assets on the same origin so font subsets satisfy font-src 'self'.
  vite: {
    build: {
      assetsInlineLimit: 0,
    },
  },
  integrations: [
    mdx(),
    sitemap({
      filter: (page) => {
        const pathname = new globalThis.URL(page).pathname;
        return !['/404/', '/search/', '/works/'].includes(pathname);
      },
      serialize(item) {
        const pathname = new globalThis.URL(item.url).pathname;
        const lastmod = ROUTE_LASTMOD.get(pathname) ?? '2026-12-07';
        return {
          ...item,
          lastmod: `${lastmod}T00:00:00.000Z`,
        };
      },
    }),
  ],
  markdown: {
    syntaxHighlight: 'prism',
  },
  security: {
    csp: {
      algorithm: 'SHA-384',
      scriptDirective: {
        // Allow Pagefind's WebAssembly search index on /search/ without enabling unsafe-eval.
        resources: ["'self'", "'wasm-unsafe-eval'"],
      },
      directives: [
        "default-src 'self'",
        "base-uri 'self'",
        "connect-src 'self'",
        "font-src 'self'",
        "form-action 'self'",
        "img-src 'self' data:",
        "manifest-src 'self'",
        "media-src 'self'",
        "object-src 'none'",
        "worker-src 'self'",
      ],
    },
  },
});
