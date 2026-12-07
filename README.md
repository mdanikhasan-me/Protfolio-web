<h1 align="center">mdanikhasan.com</h1>

<p align="center">
  <strong>Personal portfolio and project archive.</strong><br />
  Astro, TypeScript, WebGL2, Three.js, and Blender geometry exports.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Astro-orange?logo=astro&logoColor=white" alt="Astro" />
  <img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Blender-E87D0D?logo=blender&logoColor=white" alt="Blender" />
  <img src="https://img.shields.io/badge/WebGL-990000?logo=webgl&logoColor=white" alt="WebGL" />
  <img src="https://img.shields.io/badge/HTML5-E34F26?logo=html5&logoColor=white" alt="HTML5" />
  <img src="https://img.shields.io/badge/CSS3-1572B6?logo=css3&logoColor=white" alt="CSS3" />
  <img src="https://img.shields.io/badge/Node.js-339933?logo=nodedotjs&logoColor=white" alt="Node.js" />
  <img src="https://img.shields.io/badge/content-works_without_JavaScript-2ea44f" alt="Content works without JavaScript" />
</p>

<p align="center">
  <img src="https://media.giphy.com/media/L1R1tvI9svkIWwpVYr/giphy.gif" alt="A coder at night surrounded by floating code symbols" width="480" />
</p>

## What this repo is

The source for my personal site covering case studies, technical notes, development services, and contact links. The homepage runs an interactive 3D identity sculpture (`reference-a-desktop.glb`) over a curved LED quadtree grid, a beveled 3D Selected Work carousel (`thumbnail-screen.glb`), light About and Vision chapters, a side-screen glass portal into Services, a Salty Steak spotlight, and Contact.

## Featured projects

- **Boilabin** (`/work/boilabin/`): Online marketplace for Bangladesh built with Next.js 15 (App Router), TypeScript, Tailwind CSS, Prisma, and PostgreSQL (`49` models/enums). Published under a restricted viewing-only GitHub license; live store data, customer records, and supplier details stay private.
- **Salty Steak** (`/lab/salty-potato-ai/`): Local Windows AI desktop app (`.NET 8`, `WebView2`, `pythonnet`, React/Vite, Python backend) pairing a `95,177,472`-parameter from-scratch decoder-only Transformer (`SaltyPotato`, RoPE, GQA, SentencePiece, SafeTensors, `GrowableKVCache`) with an in-process GGUF runtime, Bonsai 27B-class experiments, identity LoRA adapters, and a 5-tier SHA-256-fingerprinted blocking approval broker.
- **SoctuKit** (`/work/soctukit/`): Native Windows desktop app in C#, `.NET 8`, and WinUI 3 for scheduled and user-directed social actions, packaged with Inno Setup (public release repository holds the installer only).
- **UIU Discord Bot** (`/work/uiu-discord-bot/`): Python + `discord.py` bot that polls UIU's public notice page every 5 minutes with atomic JSON seen-link tracking (`200` URLs per server), alongside `/calendar`, `/cgpa` (`Decimal` math), `/summary` (private text / `.txt` / `.md` / `.csv` up to 128 KB, local extractive by default or optional Groq), and `/poll`.
- **BanglaBolo** (`github.com/mdanikhasan-me/BanglaBolo`): Open-source writing skill and punctuation validator for contemporary Bangladeshi Bengali.

## Performance and fallback

The homepage caps DPR cleanly, pauses off-screen or hidden tabs via `IntersectionObserver` and `visibilitychange`, uses half-resolution bloom thresholding, and serves compressed WebP cubemap faces. Interior pages run standalone pure WebGL2 backdrops without loading Three.js, and every route outputs static HTML readable with JavaScript off.

## What's inside

```text
/writing    engineering notes grounded in repository source code
/work       case studies and repository links
/about      background, profile, and project gallery
/services   websites, Python automation, and Windows software
/resume     experience, projects, skills, and degree
/now        dated log of current work
/contact    email and Discord
```

## Run it

Requires Node 22 or newer.

```sh
npm ci
npm run dev
```

Build and validate locally:

```sh
npm run build
npm run preview -- --host 127.0.0.1 --port 4321
```

## Later plans

I want to add a small browser driving or racing game to the site later. Star the repo if you want to catch it when it lands.

<p align="center">
  <sub>Built and maintained by <strong>MD Anik Hasan (Sawlper)</strong>.<br />Visit <a href="https://www.mdanikhasan.com/">www.mdanikhasan.com</a> for live pages and contact links.</sub>
</p>
