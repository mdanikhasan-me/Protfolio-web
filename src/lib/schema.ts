import { SITE, SOCIAL_PROFILES } from '../config/site';

export type SchemaNode = Record<string, unknown>;

const ORIGIN = `${SITE.origin}/`;
const PERSON_ID = `${SITE.origin}/#person`;
const WEBSITE_ID = `${SITE.origin}/#website`;
const BOILABIN_ID = `${SITE.origin}/work/boilabin/#organization`;
const DEFAULT_IMAGE = `${SITE.origin}/media/og/default.png`;

export function buildSchemaGraph(nodes: SchemaNode[]): SchemaNode {
  const seenIds = new Set<string>();
  const graph: SchemaNode[] = [];
  for (const node of nodes) {
    const clean: SchemaNode = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === '@context' || value === undefined) continue;
      clean[key] = value;
    }
    const id = typeof clean['@id'] === 'string' ? clean['@id'] : null;
    if (id && seenIds.has(id)) continue;
    if (id) seenIds.add(id);
    graph.push(clean);
  }
  return {
    '@context': 'https://schema.org',
    '@graph': graph,
  };
}

export function personSchema(): SchemaNode {
  return {
    '@type': 'Person',
    '@id': PERSON_ID,
    name: SITE.name,
    alternateName: ['Md. Anik Hasan', 'Anik Hasan', 'Anik', 'Sawlper'],
    url: ORIGIN,
    image: {
      '@type': 'ImageObject',
      url: DEFAULT_IMAGE,
      width: 1200,
      height: 630,
    },
    description: SITE.description,
    jobTitle: 'Creative Full-Stack Web, WebGL, and Native Windows Software Developer',
    email: `mailto:${SITE.email}`,
    address: {
      '@type': 'PostalAddress',
      addressCountry: 'BD',
    },
    nationality: {
      '@type': 'Country',
      name: 'Bangladesh',
    },
    homeLocation: {
      '@type': 'Place',
      name: SITE.location,
    },
    hasOccupation: {
      '@type': 'Occupation',
      name: 'Full-Stack Web and Interactive Software Developer',
      occupationLocation: {
        '@type': 'Country',
        name: 'Bangladesh',
      },
      skills:
        'Next.js, Astro, React, TypeScript, Tailwind CSS, WebGL2, Three.js, GLSL shaders, Blender geometry export, Prisma, PostgreSQL, C#, .NET 8, WinUI 3, Python, PyTorch, technical SEO',
    },
    worksFor: { '@id': BOILABIN_ID },
    owns: { '@id': BOILABIN_ID },
    brand: [
      { '@type': 'Brand', name: 'ANIK', url: ORIGIN },
      { '@type': 'Brand', name: 'Boilabin', url: `${SITE.origin}/work/boilabin/` },
    ],
    hasOfferCatalog: { '@id': `${SITE.origin}/services/#catalog` },
    mainEntityOfPage: { '@id': `${SITE.origin}/about/#profile` },
    knowsAbout: [
      'Interactive 3D web design',
      'Creative front-end engineering',
      'WebGL2',
      'Three.js',
      'Custom GLSL shader programming',
      'Full-stack web development',
      'Next.js',
      'React',
      'Tailwind CSS',
      'Prisma',
      'PostgreSQL',
      'Ecommerce marketplace engineering',
      'Custom software development',
      'Native Windows desktop software',
      'C#',
      '.NET 8',
      'WinUI 3',
      'Windows App SDK',
      'Python automation',
      'discord.py',
      'Astro',
      'TypeScript',
      'Local AI software and language models',
      'PyTorch',
      'GGUF local inference',
      'Technical SEO and structured data',
      'Web performance optimization',
      'Motion graphics design',
    ],
    knowsLanguage: ['en', 'bn'],
    sameAs: [...SOCIAL_PROFILES.map((profile) => profile.href), SITE.discord],
  };
}

export function boilabinOrganizationSchema(): SchemaNode {
  return {
    '@type': ['Organization', 'OnlineStore'],
    '@id': BOILABIN_ID,
    name: 'Boilabin',
    url: `${SITE.origin}/work/boilabin/`,
    description:
      'An online ecommerce marketplace in Bangladesh founded, built, and operated by MD Anik Hasan.',
    image: `${SITE.origin}/media/og/boilabin.jpg`,
    founder: { '@id': PERSON_ID },
    areaServed: {
      '@type': 'Country',
      name: 'Bangladesh',
    },
    address: {
      '@type': 'PostalAddress',
      addressCountry: 'BD',
    },
  };
}

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export function breadcrumbSchema(items: BreadcrumbItem[]): SchemaNode {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.label,
      ...(item.href ? { item: new URL(item.href, ORIGIN).href } : {}),
    })),
  };
}

export function websiteSchema(): SchemaNode {
  return {
    '@type': 'WebSite',
    '@id': WEBSITE_ID,
    name: SITE.name,
    alternateName: ['ANIK Portfolio', 'Sawlper'],
    url: ORIGIN,
    description: SITE.description,
    inLanguage: ['en', 'bn'],
    about: { '@id': PERSON_ID },
    creator: { '@id': PERSON_ID },
    publisher: { '@id': PERSON_ID },
    copyrightHolder: { '@id': PERSON_ID },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${SITE.origin}/search/?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };
}

export function profilePageSchema(route = '/about/', name = `About ${SITE.name}`): SchemaNode {
  const url = new URL(route, ORIGIN).href;
  return {
    '@type': 'ProfilePage',
    '@id': `${url}#profile`,
    name,
    url,
    description: SITE.description,
    dateCreated: '2026-07-27T00:00:00.000Z',
    dateModified: '2026-12-07T00:00:00.000Z',
    inLanguage: 'en',
    isPartOf: { '@id': WEBSITE_ID },
    mainEntity: { '@id': PERSON_ID },
  };
}

export function contactPageSchema(): SchemaNode {
  return {
    '@type': 'ContactPage',
    '@id': `${SITE.origin}/contact/#contactpage`,
    name: `Contact ${SITE.name}`,
    url: `${SITE.origin}/contact/`,
    description:
      'Direct email and Discord contact details for MD Anik Hasan for web development, custom software, Windows applications, or collaboration.',
    isPartOf: { '@id': WEBSITE_ID },
    mainEntity: {
      '@id': PERSON_ID,
    },
  };
}

export function collectionPageSchema(input: {
  name: string;
  description: string;
  route: string;
  items: Array<{ name: string; route: string; description?: string }>;
  dateModified?: string;
}): SchemaNode {
  const url = new URL(input.route, ORIGIN).href;
  return {
    '@type': 'CollectionPage',
    '@id': `${url}#collection`,
    name: input.name,
    description: input.description,
    url,
    inLanguage: ['en', 'bn'],
    ...(input.dateModified ? { dateModified: input.dateModified } : {}),
    primaryImageOfPage: {
      '@type': 'ImageObject',
      url: DEFAULT_IMAGE,
      width: 1200,
      height: 630,
    },
    speakable: {
      '@type': 'SpeakableSpecification',
      cssSelector: ['h1', '.about-lead', '.page-intro'],
    },
    isPartOf: { '@id': WEBSITE_ID },
    about: { '@id': PERSON_ID },
    author: { '@id': PERSON_ID },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: input.items.length,
      itemListElement: input.items.map((item, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        name: item.name,
        url: new URL(item.route, ORIGIN).href,
        ...(item.description ? { description: item.description } : {}),
      })),
    },
  };
}

export function serviceSchema(
  title: string,
  description: string,
  route: string,
  serviceType = title,
): SchemaNode {
  const url = new URL(route, ORIGIN).href;
  return {
    '@type': 'Service',
    '@id': `${url}#service`,
    name: title,
    serviceType,
    description,
    url,
    image: DEFAULT_IMAGE,
    areaServed: [
      { '@type': 'Country', name: 'Bangladesh' },
      'Worldwide',
    ],
    availableChannel: {
      '@type': 'ServiceChannel',
      serviceUrl: `${SITE.origin}/hire/`,
      availableLanguage: ['English', 'Bengali'],
    },
    provider: { '@id': PERSON_ID },
  };
}

export function offerCatalogSchema(
  services: Array<{ title: string; description: string; route: string }>,
): SchemaNode {
  return {
    '@type': 'OfferCatalog',
    '@id': `${SITE.origin}/services/#catalog`,
    name: `Development Services by ${SITE.name}`,
    url: `${SITE.origin}/services/`,
    itemListElement: services.map((service) => ({
      '@type': 'Offer',
      itemOffered: serviceSchema(service.title, service.description, service.route),
    })),
  };
}

export function articleSchema(input: {
  title: string;
  description: string;
  route: string;
  publishedAt: Date;
  updatedAt?: Date;
  topics?: readonly string[];
  image?: string;
  wordCount?: number;
  aboutRoute?: string;
  aboutName?: string;
}): SchemaNode {
  const url = new URL(input.route, ORIGIN).href;
  return {
    '@type': 'BlogPosting',
    '@id': `${url}#article`,
    headline: input.title,
    description: input.description,
    url,
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': url,
    },
    image: new URL(input.image ?? '/media/og/default.png', ORIGIN).href,
    datePublished: input.publishedAt.toISOString(),
    dateModified: (input.updatedAt ?? input.publishedAt).toISOString(),
    inLanguage: 'en',
    ...(input.topics?.length ? { keywords: input.topics.join(', ') } : {}),
    ...(input.wordCount ? { wordCount: input.wordCount } : {}),
    ...(input.aboutRoute && input.aboutName
      ? {
          about: {
            '@type': 'SoftwareApplication',
            name: input.aboutName,
            url: new URL(input.aboutRoute, ORIGIN).href,
          },
        }
      : {}),
    author: { '@id': PERSON_ID },
    publisher: { '@id': PERSON_ID },
    isPartOf: { '@id': WEBSITE_ID },
  };
}

export function softwareApplicationSchema(input: {
  name: string;
  description: string;
  route: string;
  applicationCategory?: string;
  operatingSystem?: string;
  image?: string;
  codeRepository?: string;
  programmingLanguage?: string[];
  dateCreated?: Date;
  dateModified?: Date;
  officialUrl?: string;
  isFreeOpenSource?: boolean;
}): SchemaNode {
  const url = new URL(input.route, ORIGIN).href;
  const types = input.codeRepository
    ? ['SoftwareApplication', 'SoftwareSourceCode']
    : ['SoftwareApplication'];
  return {
    '@type': types,
    '@id': `${url}#software`,
    name: input.name,
    description: input.description,
    url,
    applicationCategory: input.applicationCategory ?? 'UtilitiesApplication',
    ...(input.operatingSystem ? { operatingSystem: input.operatingSystem } : {}),
    ...(input.image ? { image: new URL(input.image, ORIGIN).href } : {}),
    ...(input.codeRepository ? { codeRepository: input.codeRepository } : {}),
    ...(input.programmingLanguage?.length
      ? { programmingLanguage: input.programmingLanguage }
      : {}),
    ...(input.dateCreated ? { dateCreated: input.dateCreated.toISOString() } : {}),
    ...(input.dateModified ? { dateModified: input.dateModified.toISOString() } : {}),
    ...(input.officialUrl ? { sameAs: [input.officialUrl] } : {}),
    ...(input.isFreeOpenSource
      ? {
          offers: {
            '@type': 'Offer',
            price: '0',
            priceCurrency: 'USD',
            availability: 'https://schema.org/OnlineOnly',
          },
        }
      : {}),
    author: { '@id': PERSON_ID },
    creator: { '@id': PERSON_ID },
  };
}

export interface FaqItem {
  question: string;
  answer: string;
}

export function faqSchema(items: readonly FaqItem[], route: string): SchemaNode {
  const url = new URL(route, ORIGIN).href;
  return {
    '@type': 'FAQPage',
    '@id': `${url}#faq`,
    url,
    inLanguage: 'en',
    isPartOf: { '@id': WEBSITE_ID },
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  };
}
