import { getCollection } from 'astro:content';
import type { APIRoute, GetStaticPaths } from 'astro';
import { SITE, SOCIAL_PROFILES } from '../config/site';

export const getStaticPaths: GetStaticPaths = () => [
  { params: { page: 'index' } },
  { params: { page: 'about' } },
  { params: { page: 'work' } },
  { params: { page: 'services' } },
  { params: { page: 'resume' } },
];

export const GET: APIRoute = async ({ params }) => {
  const page = params.page ?? 'index';
  const projects = (await getCollection('projects', ({ data }) => !data.draft)).sort(
    (a, b) => a.data.order - b.data.order,
  );
  const services = (await getCollection('services', ({ data }) => !data.draft)).sort(
    (a, b) => a.data.order - b.data.order,
  );
  const articles = (await getCollection('articles', ({ data }) => !data.draft)).sort(
    (a, b) => b.data.publishedAt.valueOf() - a.data.publishedAt.valueOf(),
  );

  let markdown: string;
  if (page === 'index') {
    markdown = [
      `# ${SITE.name}: Web, WebGL, and Windows Software Developer`,
      '',
      `Canonical HTML: ${SITE.origin}/`,
      `Full reference: ${SITE.origin}/llms-full.txt`,
      '',
      SITE.description,
      '',
      '## Selected work',
      ...projects.map(
        (p) => `- [${p.data.title}](${SITE.origin}${p.data.route}): ${p.data.description} (${p.data.status})`,
      ),
      '',
      '## Services',
      ...services.map(
        (s) => `- [${s.data.title}](${SITE.origin}/services/${s.id}/): ${s.data.intro}`,
      ),
      '',
      '## Technical writing',
      ...articles.map(
        (a) => `- [${a.data.title}](${SITE.origin}/writing/${a.id}/): ${a.data.description}`,
      ),
      '',
      '## Direct contact',
      `- Email: ${SITE.email}`,
      `- Discord: ${SITE.discord}`,
      ...SOCIAL_PROFILES.map((s) => `- ${s.label}: ${s.href}`),
      '',
    ].join('\n');
  } else if (page === 'about') {
    markdown = [
      `# About ${SITE.name} (Sawlper)`,
      '',
      `Canonical HTML: ${SITE.origin}/about/`,
      '',
      'MD Anik Hasan builds interactive 3D websites (WebGL2, Three.js, custom GLSL shaders), full-stack web apps, native Windows 11 software, and local AI tools, and founded Boilabin in Bangladesh.',
      '',
      '- **Name:** MD Anik Hasan (Sawlper)',
      '- **Focus:** Full-stack web, interactive WebGL2/Three.js, native Windows software, local AI, Python automation',
      '- **Degree:** BSc in Computer Science and Engineering (in progress)',
      '- **Background:** Motion graphics design (1.5 years)',
      '- **Languages:** Bengali, English',
      `- **Contact:** ${SITE.email} | GitHub: ${SITE.github} | Discord: ${SITE.discord}`,
      '',
      '## Featured projects',
      ...projects.map(
        (p) => `- [${p.data.title}](${SITE.origin}${p.data.route}) (${p.data.role}): ${p.data.description}`,
      ),
      '',
    ].join('\n');
  } else if (page === 'work') {
    markdown = [
      `# Selected Work | ${SITE.name}`,
      '',
      `Canonical HTML: ${SITE.origin}/work/`,
      '',
      ...projects.flatMap((p) => [
        `## ${p.data.title}`,
        `URL: ${SITE.origin}${p.data.route} | Status: ${p.data.status} | Role: ${p.data.role}`,
        `Stack: ${p.data.technologies.join(', ')}`,
        ...(p.data.publicRepository ? [`Repository: ${p.data.publicRepository}`] : []),
        '',
        p.data.description,
        '',
      ]),
    ].join('\n');
  } else if (page === 'services') {
    markdown = [
      `# Development Services | ${SITE.name}`,
      '',
      `Canonical HTML: ${SITE.origin}/services/`,
      `Start a project: ${SITE.origin}/hire/`,
      '',
      ...services.flatMap((s) => [
        `## ${s.data.title}`,
        `URL: ${SITE.origin}/services/${s.id}/`,
        `Focus: ${s.data.focus.join(', ')}`,
        '',
        s.data.description,
        '',
      ]),
    ].join('\n');
  } else {
    markdown = [
      `# Resume | ${SITE.name}`,
      '',
      `Canonical HTML: ${SITE.origin}/resume/`,
      `Email: ${SITE.email} | GitHub: ${SITE.github} | LinkedIn: ${SITE.linkedin}`,
      '',
      '## Education',
      '- BSc in Computer Science and Engineering (in progress)',
      '',
      '## Experience',
      '- Founder & Full-Stack Developer, Boilabin (Next.js 15, TypeScript, Tailwind CSS, Prisma, PostgreSQL, 49 models/enums)',
      '- Motion Graphics Designer (1.5 years prior experience)',
      '',
      '## Selected Software',
      ...projects.map((p) => `- **${p.data.title}** (${SITE.origin}${p.data.route}): ${p.data.description}`),
      '',
      '## Skills',
      '- Web & 3D: Next.js 15, Astro, React, TypeScript, Tailwind CSS, Prisma, PostgreSQL, WebGL2, Three.js, GLSL shaders, technical SEO',
      '- Windows: C#, .NET 8, WinUI 3, WebView2, XAML, MVVM, xUnit, Inno Setup',
      '- Automation & AI: Python, PyTorch, discord.py, SentencePiece, SafeTensors, GGUF local inference',
      '',
    ].join('\n');
  }

  return new Response(markdown, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
    },
  });
};
