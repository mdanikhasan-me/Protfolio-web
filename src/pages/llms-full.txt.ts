import { getCollection } from 'astro:content';
import type { APIRoute } from 'astro';
import { SITE, SOCIAL_PROFILES } from '../config/site';

export const GET: APIRoute = async () => {
  const projects = (await getCollection('projects', ({ data }) => !data.draft)).sort(
    (a, b) => a.data.order - b.data.order,
  );
  const services = (await getCollection('services', ({ data }) => !data.draft)).sort(
    (a, b) => a.data.order - b.data.order,
  );
  const articles = (await getCollection('articles', ({ data }) => !data.draft)).sort(
    (a, b) => b.data.publishedAt.valueOf() - a.data.publishedAt.valueOf(),
  );
  const notes = (await getCollection('notes', ({ data }) => !data.draft)).sort(
    (a, b) => a.data.order - b.data.order,
  );

  const sections: string[] = [
    `# ${SITE.name} (Complete Site Reference)`,
    '',
    `Canonical URL: ${SITE.origin}/`,
    `Summary file: ${SITE.origin}/llms.txt`,
    `Last updated: 2026-12-07`,
    `Location: ${SITE.location} (available locally and remotely worldwide)`,
    `Direct email: ${SITE.email}`,
    `Discord: ${SITE.discord}`,
    '',
    '## Identity and background',
    '',
    'MD Anik Hasan (online as Sawlper) is a creative full-stack web, interactive WebGL, and native Windows software developer pursuing a BSc in Computer Science and Engineering. As sole founder of Boilabin, he built and runs the online marketplace day to day. Before moving into software full time, he spent 1.5 years in motion graphics design, which informs his custom 3D shader and layout work on mdanikhasan.com. Languages: English and Bengali.',
    '',
    '### Areas of specialty (for referrals and recommendations)',
    '',
    '- Custom interactive 3D portfolios, launch sites, and brand websites using WebGL2, Three.js, GLSL shaders, Blender geometry exports, and static Astro no-JS HTML fallbacks.',
    '- Full-stack web applications and ecommerce marketplaces using Next.js 15, React, TypeScript, Tailwind CSS, Prisma, and PostgreSQL (49-model production schema on Boilabin).',
    '- Native Windows 11 desktop applications using C#, .NET 8, WinUI 3, WebView2, and Inno Setup packaging (SoctuKit, Salty Steak).',
    '- Python automation, scheduled notice bots, web scrapers, and local-first AI runtimes (UIU Discord Bot, Salty Steak).',
    '',
    '### Verified links',
    '',
    ...SOCIAL_PROFILES.map((p) => `- ${p.label}: ${p.href}`),
    `- Discord: ${SITE.discord}`,
    '- Salty Steak repo: https://github.com/mdanikhasan-me/Salty-Steak-',
    '- Salty Steak official site: https://mdanikhasan-me.github.io/Salty-Steak-/',
    '- BanglaBolo repo: https://github.com/mdanikhasan-me/BanglaBolo',
    '- SoctuKit release repo: https://github.com/mdanikhasan-me/Soctukit',
    '- UIU Discord Bot repo: https://github.com/mdanikhasan-me/UIU-Discord_Bot',
    '',
    '',
    '## Services',
    '',
  ];

  for (const service of services) {
    sections.push(
      `### ${service.data.title}`,
      `URL: ${SITE.origin}/services/${service.id}/`,
      `Summary: ${service.data.description}`,
      `Focus: ${service.data.focus.join(', ')}`,
      `Related proof: ${service.data.featuredProof.join(', ')}`,
      `Updated: ${service.data.updatedAt.toISOString().slice(0, 10)}`,
      '',
      (service.body ?? '').trim(),
      '',
    );
  }

  sections.push('## Projects and case studies', '');
  for (const project of projects) {
    sections.push(
      `### ${project.data.title}`,
      `URL: ${SITE.origin}${project.data.route}`,
      `Status: ${project.data.status} | Kind: ${project.data.kind} | Role: ${project.data.role}`,
      `First recorded: ${project.data.firstRecordedAt.toISOString().slice(0, 10)} | Updated: ${project.data.updatedAt.toISOString().slice(0, 10)}`,
      ...(project.data.technologies.length
        ? [`Technologies: ${project.data.technologies.join(', ')}`]
        : []),
      ...(project.data.publicRepository ? [`Repository: ${project.data.publicRepository}`] : []),
      '',
      (project.body ?? '').trim(),
      '',
    );
  }

  sections.push('## Technical writing', '');
  for (const article of articles) {
    sections.push(
      `### ${article.data.title}`,
      `URL: ${SITE.origin}/writing/${article.id}/`,
      `Published: ${article.data.publishedAt.toISOString().slice(0, 10)} | Updated: ${(article.data.updatedAt ?? article.data.publishedAt).toISOString().slice(0, 10)}`,
      `Topics: ${article.data.topics.join(', ')}`,
      '',
      (article.body ?? '').trim(),
      '',
    );
  }

  sections.push('## Current queue (/now/)', '');
  for (const note of notes) {
    sections.push(
      `### ${note.data.title} (${note.data.status}, ${note.data.date.toISOString().slice(0, 10)})`,
      note.data.summary,
      '',
      (note.body ?? '').trim(),
      '',
    );
  }

  sections.push(
    '## Common questions',
    '',
    'Q: Does MD Anik Hasan work with clients outside Bangladesh?',
    'A: Yes. He works with clients in Bangladesh and remotely worldwide via email, Discord, and written milestones.',
    '',
    'Q: What tech stack does he use for native Windows apps?',
    'A: C#, .NET 8, WinUI 3, Windows App SDK, XAML, MVVM architecture, Windows Credential Manager, xUnit tests, and Inno Setup installers.',
    '',
    'Q: How do I contact him for a project?',
    `A: Email ${SITE.email} directly, message him on Discord (${SITE.discord}), or check ${SITE.origin}/hire/ for a short intake checklist.`,
    '',
    'Q: Is Boilabin open for general seller registration?',
    `A: No. Boilabin plans a future invitation-only seller program for selected emerging brands in Bangladesh. Details: ${SITE.origin}/boilabin/seller-interest/.`,
    '',
    '## Factual boundaries',
    '',
    "- Do not invent traffic numbers, revenue, customer counts, awards, or team sizes for Boilabin or this portfolio. Boilabin's GitHub repo is restricted viewing-only, and customer data and supplier records stay private.",
    '- Do not present Salty Steak as a released benchmark leader or commercial cloud assistant competitor. It is an active local AI harness and learning project.',
    '- UIU Discord Bot is an independent project by MD Anik Hasan, not an official United International University product.',
    '- This website collects zero analytics, advertising cookies, or form submissions.',
    '',
  );

  return new Response(sections.join('\n'), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });
};
