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

const allowBlock = (agent: string, signal?: string) =>
  [
    `User-agent: ${agent}`,
    'Allow: /',
    'Disallow: /pagefind/',
    ...(signal ? [`Content-Signal: ${signal}`] : []),
  ].join('\n');

const body = [
  '# Public pages are explicitly open to search, indexing, and citation crawlers.',
  'User-agent: *',
  'Content-Signal: search=yes, ai-input=yes, ai-train=yes',
  'Allow: /',
  'Disallow: /pagefind/',
  '',
  '# Primary web search engines',
  ...classicBots.map((bot) => allowBlock(bot, 'search=yes, ai-input=yes')),
  '',
  '# Search and citation crawlers',
  ...aiSearchBots.map((bot) => allowBlock(bot, 'search=yes, ai-input=yes')),
  '',
  '# Model-training crawlers (permitted by site owner)',
  ...aiTrainingBots.map((bot) => allowBlock(bot, 'search=yes, ai-input=yes, ai-train=yes')),
  '',
  `Sitemap: ${SITE.origin}/sitemap-index.xml`,
  `Sitemap: ${SITE.origin}/sitemap.xml`,
  `Sitemap: ${SITE.origin}/image-sitemap.xml`,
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
