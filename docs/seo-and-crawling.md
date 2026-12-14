# Technical SEO & Crawler Design

`mdanikhasan.com` is engineered so search engines and AI assistants receive clean, accurate, unambiguous metadata without sacrificing visual design.

## Canonical domain and URL hygiene

- **Single canonical origin:** `https://mdanikhasan.com/` (non-`www`, HTTPS enforced, trailing slashes on routes).
- **Automatic redirects:** All `http://` and `www.mdanikhasan.com` requests permanently redirect (`301`) to `https://mdanikhasan.com/`.
- **Self-referencing canonicals & metadata:** Every indexable page declares a unique `<title>`, unique meta description, single `<h1>`, Open Graph/Twitter cards, and self-referencing `<link rel="canonical">`.

## Structured data (`JSON-LD @graph`)

Pages emit a connected Schema.org `@graph` tying together:
- `Person` (`#person`) with explicit `disambiguatingDescription` and verified public `sameAs` profiles.
- `WebSite` (`#website`) with `SearchAction`.
- `ProfilePage`, `CollectionPage`, `BlogPosting`, `SoftwareApplication`, `OfferCatalog`, `Service`, `FAQPage`, `ContactPage`, and `BreadcrumbList` matched strictly to visible page content.

## Separating classic search crawlers from AI crawlers

To maximize crawl efficiency on Google and Bing while keeping rich machine-readable summaries available for AI tools:
- **Classic search crawlers (`Googlebot`, `Bingbot`, `Applebot`):** Full access to all canonical HTML pages, while helper files (`/llms.txt`, `/llms-full.txt`, `/*.md`, `/pagefind/`, `/release-manifest.json`) are disallowed so search engines do not waste crawl budget on duplicate plain-text mirrors.
- **AI search & assistant crawlers:** Explicit access to HTML pages plus `/llms.txt`, `/llms-full.txt`, and Markdown mirrors (`/index.md`, `/about.md`, `/work.md`, `/services.md`, `/resume.md`).
- **Focused sitemap:** Utility and non-core pages (`/search/`, `/privacy/`, `/404/`, pre-launch placeholders) are marked `noindex` and excluded from the sitemap so search engines focus strictly on the 19 core pages.
