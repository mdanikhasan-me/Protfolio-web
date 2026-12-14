# Deployment & Security

## Private build & deployment pipeline

The live site at `https://mdanikhasan.com` deploys automatically from a private repository via GitHub Actions and GitHub Pages. Every build runs a multi-stage verification gate before going live:

1. **Static type and lint checks:** `astro check` (TypeScript diagnostics across all Astro/TS files) and ESLint must pass with zero errors.
2. **Static site generation:** Astro builds all HTML routes, feeds (`rss.xml`), sitemaps (`sitemap-index.xml`, `sitemap-0.xml`, `image-sitemap.xml`), `robots.txt`, and AI reference files.
3. **Automated SEO validator:** A custom build-time script checks every generated HTML route for unique titles and descriptions, valid canonical URLs, single `<h1>` tags, valid `og:image` paths, parseable JSON-LD, zero broken internal links, and exact parity between indexable routes and the XML sitemap.
4. **Search index & release manifest:** Pagefind builds the static search index, and a release manifest records byte lengths and SHA-256 checksums for every published artifact.
5. **Post-deploy live verification:** After GitHub Pages finishes publishing, a verification job fetches the live release manifest and verifies published routes and checksums on `https://mdanikhasan.com/`.
6. **IndexNow notification:** Once verified live, GitHub Actions notifies IndexNow (`Bing`, `Yandex`, `Seznam`, `Naver`) with the canonical list of indexable URLs.

## Security hardening

- **Strict Content Security Policy (CSP):** Built-in SHA-384 script and style hashing with `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, and `form-action 'self'`.
- **Self-hosted assets:** Fonts, scripts, and styles are served directly from the same origin with no external tracker or third-party script dependencies.
- **No secrets in repository:** The site is fully static and stores zero runtime credentials, API keys, or environment secrets.
- **Security contact:** Published at `https://mdanikhasan.com/.well-known/security.txt`.
