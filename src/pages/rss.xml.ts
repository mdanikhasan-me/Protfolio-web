import rss from '@astrojs/rss';
import { getCollection } from 'astro:content';
import type { APIRoute } from 'astro';
import { SITE } from '../config/site';

const escapeHtml = (input: string) =>
  input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const plainMarkdownToHtml = (body: string) =>
  body
    .trim()
    .split(/\r?\n\r?\n+/)
    .map((block) => `<p>${escapeHtml(block.replace(/\r?\n/g, ' ').trim())}</p>`)
    .join('\n');

export const GET: APIRoute = async (context) => {
  const articles = (await getCollection('articles', ({ data }) => !data.draft)).sort(
    (a, b) => b.data.publishedAt.valueOf() - a.data.publishedAt.valueOf(),
  );

  return rss({
    title: `${SITE.name} | Field Notes`,
    description:
      'First-hand notes about websites, custom software, practical automation, native Windows work, Boilabin, and building language models locally.',
    site: context.site ?? SITE.origin,
    xmlns: {
      atom: 'http://www.w3.org/2005/Atom',
    },
    items: articles.map((article) => ({
      title: article.data.title,
      description: article.data.description,
      pubDate: article.data.publishedAt,
      link: `/writing/${article.id}/`,
      author: `${SITE.email} (${SITE.name})`,
      categories: article.data.topics,
      ...(article.body ? { content: plainMarkdownToHtml(article.body) } : {}),
    })),
    customData: `<language>en-us</language><atom:link href="${SITE.origin}/rss.xml" rel="self" type="application/rss+xml" />`,
  });
};
