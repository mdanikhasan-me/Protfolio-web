# Architecture Overview

`mdanikhasan.com` is built as a **100% static website** using **Astro** and **TypeScript**, designed so every page renders complete, readable HTML even with JavaScript turned off while progressively enhancing desktop and mobile browsers with interactive WebGL2 visuals.

## Core design principles

1. **Static-first HTML delivery:** Every route compiles to static HTML at build time with zero runtime server, zero database, and zero third-party analytics or ad scripts.
2. **Typed content collections:** Projects, services, articles, and active status notes are authored in validated MDX content collections so frontmatter dates, routes, drafts, and metadata are checked at compile time.
3. **Progressive enhancement:** All core navigation, case studies, writing, résumé details, and contact links live in semantic HTML. WebGL scenes, smooth scrolling, and ambient sound only enhance browsers that support them and respect `prefers-reduced-motion`.
4. **Browser-local search:** Site search on `/search/` is powered by a pre-built **Pagefind** WebAssembly index generated during build time, keeping search instant and private without calling an external search API.
5. **Privacy by default:** The site ships zero tracking scripts, zero advertising cookies, and zero third-party font CDNs (all fonts are self-hosted and bundled on the same origin).

## Stack summary

- **Framework:** Astro (static output mode, trailing-slash canonical routing) + MDX
- **Language:** TypeScript (strict typechecking via `astro check` + ESLint)
- **3D & Shaders:** Three.js (homepage only), standalone WebGL2 shaders (interior pages), Blender GLB geometry exports
- **Search:** Pagefind static index
- **Hosting:** GitHub Pages with custom domain `https://mdanikhasan.com`
