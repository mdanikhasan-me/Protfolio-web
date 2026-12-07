import { access, readFile, readdir } from 'node:fs/promises';
import { resolve, relative, sep } from 'node:path';
import process from 'node:process';
import console from 'node:console';
import { URL } from 'node:url';

const root = resolve(process.argv[2] || 'dist');
const origin = 'https://www.mdanikhasan.com';
const errors = [];
const warnings = [];
const titles = new Map();
const descriptions = new Map();
const indexed = new Set();
const allHtmlRoutes = new Set();

const check = (ok, message) => {
  if (!ok) errors.push(message);
};

async function exists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

const pageLinks = [];

async function visit(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const filePath = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      await visit(filePath);
    } else if (entry.name === 'index.html') {
      const relativePath = relative(root, filePath).split(sep).join('/');
      const route = '/' + relativePath.replace(/index\.html$/, '');
      allHtmlRoutes.add(route);
      const html = await readFile(filePath, 'utf8');
      const title = html.match(/<title>([^<]+)<\/title>/i)?.[1];
      const canonical = html.match(/<link\b[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["']/i)?.[1];
      const descMatch = html.match(/<meta\b[^>]*name=["']description["'][^>]*content=(?:"([^"]+)"|'([^']+)')/i);
      const description = descMatch?.[1] ?? descMatch?.[2];
      const robots = html.match(/<meta\b[^>]*name=["']robots["'][^>]*content=["']([^"']+)["']/i)?.[1] || '';

      // Collect internal hrefs for broken-link check.
      for (const linkMatch of html.matchAll(/<a\b[^>]*href=["']([^"']+)["']/gi)) {
        const href = linkMatch[1];
        if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) continue;
        if (href.startsWith('/')) {
          pageLinks.push({ from: route, href });
        } else if (href.startsWith(origin + '/')) {
          pageLinks.push({ from: route, href: href.slice(origin.length) });
        }
      }

      if (robots.includes('noindex')) continue;

      indexed.add(origin + route);
      check(Boolean(title), `${route}: missing title`);
      check(!titles.has(title), `${route}: duplicate title with ${titles.get(title)}`);
      titles.set(title, route);

      check(Boolean(description), `${route}: missing description`);
      if (description) {
        check(!descriptions.has(description), `${route}: duplicate description with ${descriptions.get(description)}`);
        descriptions.set(description, route);
        if (description.length < 70 || description.length > 170) {
          warnings.push(`${route}: description length ${description.length} chars`);
        }
      }

      check(canonical === origin + route, `${route}: invalid canonical ${canonical}`);
      check(
        html.includes(`hreflang="x-default"`),
        `${route}: missing hreflang="x-default" alternate link`,
      );
      check(
        html.includes('rel="sitemap"'),
        `${route}: missing rel="sitemap" discovery link`,
      );
      check(
        html.includes('href="/llms.txt"'),
        `${route}: missing llms.txt discovery link`,
      );
      check((html.match(/<h1\b/gi) || []).length === 1, `${route}: expected one H1`);

      const ogImage = html.match(/<meta\b[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i)?.[1];
      check(Boolean(ogImage), `${route}: missing og:image`);
      if (ogImage && ogImage.startsWith(origin + '/')) {
        const assetPath = resolve(root, ogImage.slice(origin.length + 1));
        check(await exists(assetPath), `${route}: og:image missing in dist (${ogImage})`);
      }

      check(
        /<meta\b[^>]*name=["']twitter:card["'][^>]*content=["']summary_large_image["']/i.test(html),
        `${route}: missing twitter:card summary_large_image`,
      );

      const nodes = [...html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
      check(nodes.length > 0, `${route}: missing JSON-LD`);
      for (const node of nodes) {
        try {
          JSON.parse(node[1]);
        } catch {
          errors.push(`${route}: invalid JSON-LD`);
        }
      }
    }
  }
}

await visit(root);

// Verify core crawl, discovery, Markdown mirror, feed, and icon assets exist.
for (const requiredFile of [
  'robots.txt',
  'sitemap-index.xml',
  'sitemap.xml',
  'image-sitemap.xml',
  'rss.xml',
  'llms.txt',
  'llms-full.txt',
  'index.md',
  'about.md',
  'work.md',
  'services.md',
  'resume.md',
  'humans.txt',
  '.well-known/security.txt',
  'favicon.ico',
  'site.webmanifest',
  '404.html',
  '7f4c9a2e8b1d4063a5e7c9f1284b6d03.txt',
]) {
  check(await exists(resolve(root, requiredFile)), `Missing required output file: ${requiredFile}`);
}

const robots = await readFile(resolve(root, 'robots.txt'), 'utf8');
check(robots.includes('Content-Signal:'), 'robots.txt Content-Signal directive missing');
check(robots.includes(`Sitemap: ${origin}/sitemap-index.xml`), 'robots.txt sitemap-index declaration missing');
check(robots.includes(`Sitemap: ${origin}/sitemap.xml`), 'robots.txt sitemap.xml declaration missing');
check(robots.includes(`Sitemap: ${origin}/image-sitemap.xml`), 'robots.txt image-sitemap.xml declaration missing');

const imageSitemap = await readFile(resolve(root, 'image-sitemap.xml'), 'utf8');
for (const match of imageSitemap.matchAll(/<image:loc>([^<]+)<\/image:loc>/g)) {
  const imgUrl = new URL(match[1]);
  check(imgUrl.origin === origin, `foreign image-sitemap entry ${imgUrl.href}`);
  check(await exists(resolve(root, imgUrl.pathname.slice(1))), `image-sitemap missing file ${imgUrl.pathname}`);
}

const sitemapIndex = await readFile(resolve(root, 'sitemap-index.xml'), 'utf8');
const sitemapUrls = new Set();
for (const match of sitemapIndex.matchAll(/<loc>([^<]+)<\/loc>/g)) {
  const url = new URL(match[1]);
  check(url.origin === origin, `foreign sitemap ${url.href}`);
  if (url.origin !== origin) continue;
  const sitemap = await readFile(resolve(root, url.pathname.slice(1)), 'utf8');
  for (const page of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) sitemapUrls.add(page[1]);
}

for (const url of indexed) check(sitemapUrls.has(url), `indexable route missing from sitemap: ${url}`);
for (const url of sitemapUrls) check(indexed.has(url), `sitemap contains non-indexable or missing route: ${url}`);

check(indexed.has(`${origin}/`), 'homepage not indexable');
check(indexed.has(`${origin}/about/`), 'profile not indexable');

// Verify all internal links resolve to an HTML route or static file in dist.
for (const { from, href } of pageLinks) {
  const cleanPath = href.split('#')[0].split('?')[0];
  if (!cleanPath) continue;
  if (allHtmlRoutes.has(cleanPath)) continue;
  const asFile = resolve(root, cleanPath.slice(1));
  const asIndex = resolve(root, cleanPath.slice(1), 'index.html');
  const ok = (await exists(asFile)) || (await exists(asIndex));
  check(ok, `${from}: broken internal link ${href}`);
}

if (warnings.length) {
  console.warn('SEO warnings:\n' + warnings.map((w) => `  - ${w}`).join('\n'));
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
} else {
  console.log(
    `SEO validation passed for ${indexed.size} indexable pages, ${sitemapUrls.size} sitemap entries, and ${pageLinks.length} internal links.`,
  );
}
