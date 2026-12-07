import type { APIRoute } from 'astro';
import { SITE } from '../config/site';

const aiSearchBots = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'PerplexityBot',
  'Perplexity-User',
  'Claude-SearchBot',
  'Claude-User',
  'MistralAI-User',
  'DuckAssistBot',
  'YouBot',
  'Amazonbot',
];

const aiTrainingBots = [
  'GPTBot',
  'ClaudeBot',
  'Google-Extended',
  'CCBot',
  'Applebot-Extended',
  'Meta-ExternalAgent',
];

const classicBots = ['Googlebot', 'GoogleOther', 'Bingbot', 'Applebot'];

const allowBlock = (agent: string) =>
  `User-agent: ${agent}\nAllow: /\nDisallow: /pagefind/`;

const body = [
  '# Search engines and AI systems are explicitly permitted to crawl and index public pages.',
  'User-agent: *',
  'Allow: /',
  'Disallow: /pagefind/',
  '',
  ...classicBots.map(allowBlock),
  '',
  '# AI search and citation crawlers',
  ...aiSearchBots.map(allowBlock),
  '',
  '# AI model-training crawlers (explicitly allowed by site owner)',
  ...aiTrainingBots.map(allowBlock),
  '',
  `Sitemap: ${SITE.origin}/sitemap-index.xml`,
  `Sitemap: ${SITE.origin}/sitemap.xml`,
  '',
  `# Structured site reference: ${SITE.origin}/llms.txt`,
  `# Full site reference: ${SITE.origin}/llms-full.txt`,
  '',
].join('\n');

export const GET: APIRoute = () =>
  new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });
