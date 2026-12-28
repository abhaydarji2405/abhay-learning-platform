# Learning Lab

A course website for learning step by step: plain-words lessons, code you can run beside every example, practice questions, and flashcards that bring back what you missed.

Live at **https://learninglab.abhaydarji.com**.

## What's inside

| Part | Where | What it does |
| --- | --- | --- |
| Courses | `/javascript`, `/react`, `/typescript`, `/databases`, `/python`, `/fastapi`, `/api-and-database-standards`, `/nodejs`, `/aws-ec2` | Tracks → courses → chapters, built from the markdown in `content/` |
| Lessons | `/[track]/[course]/[chapter]` | Every code block has **Run**, **Edit**, **Copy** and **Open in playground**; TypeScript lessons also have **Check types**. Questions hide their answers; challenges hide their solutions |
| Playground | `/playground` | JavaScript, TypeScript, Python, React (JSX/TSX), HTML/CSS/JS and SQL (PostgreSQL with the sample shop database). Has Redux Toolkit, RTK Query, react-redux, React Router, Zustand and TanStack Query built in. Share links, autosave |
| TypeScript playground | `/playground/typescript` | The same playground, opened in TypeScript: live type errors, types on hover, autocomplete, `// ^?` queries, JavaScript output and `.d.ts` |
| Python playground | `/playground/python` | The same playground, opened in Python: real CPython in the browser, with its standard library and starter examples |
| Review | `/review` | Spaced-repetition flashcards made from every chapter's questions |
| Progress | `/progress` | Chapters done, streak, mastered cards, backup and restore |
| Search | `⌘K` or `/` anywhere | Searches every chapter and section |

Progress is kept in the browser's `localStorage`. There are no accounts and no database. To move progress to another device, use **Progress → Download backup**.

## Run it locally

Needs Node.js 20.9 or newer.

```bash
npm install
npm run dev        # http://localhost:3000
```

Other commands:

```bash
npm run build      # production build (prerenders every chapter)
npm run start      # serve the production build
npm run lint
```

## Deploy on Vercel with learninglab.abhaydarji.com

1. Push this folder to a GitHub repository.
2. In Vercel, choose **Add New → Project**, import the repository, and keep the defaults. Vercel detects Next.js. No environment variables are required (see *Analytics* below for the one optional variable).
3. After the first deploy, open **Project → Settings → Domains** and add `learninglab.abhaydarji.com`.
4. At your DNS provider for `abhaydarji.com`, add the record Vercel shows. It is usually:

   | Type | Name | Value |
   | --- | --- | --- |
   | CNAME | `learninglab` | `cname.vercel-dns.com` |

   Vercel issues the HTTPS certificate on its own once DNS resolves.

Every push to the main branch redeploys. Pull requests get preview URLs.

### Moving from learning.abhaydarji.com

The site used to live at `learning.abhaydarji.com`. Progress is stored in the browser per address, so a plain redirect would lose it. A small script in `<head>` (`src/lib/domainMove.ts`) takes care of it: a visitor on the old address is sent to the same page on the new one together with their progress, but only once the new address really answers.

- Keep **both** domains connected to the project in Vercel, and do **not** set the old one to redirect there, or the script cannot run and readers lose their progress.
- In Search Console, add the new address, submit its sitemap and use **Settings → Change of address** for the old one if it was registered as its own property. Every page already names the new address as its canonical URL.
- When the old address has no visitors any more, remove `domainMove.ts`, its line in `src/app/layout.tsx`, and then the old domain.

If the domain ever changes again, update `url` in `src/config/site.ts`. Metadata, the sitemap and `robots.txt` use it.

### Analytics (optional)

Analytics runs through Google Tag Manager (container `GTM-MKK8WG9D`, production builds only). GA4 and the event tags are set up inside the container; see [docs/analytics.md](docs/analytics.md) for the one-time setup and the list of events. To use another container, set `NEXT_PUBLIC_GTM_ID` under **Project → Settings → Environment Variables**; set it to `off` to turn analytics off.

### After the first deploy

- In [Google Search Console](https://search.google.com/search-console), add `learninglab.abhaydarji.com` (or the whole `abhaydarji.com` domain) and submit `https://learninglab.abhaydarji.com/sitemap.xml`.
- Paste a chapter URL into the [Rich Results Test](https://search.google.com/test/rich-results) and a social card validator to check the structured data and share image.

## Branding and SEO

The site follows the same family branding as the other tools on abhaydarji.com (for example JSONWorks): a lime bracket mark, the product name, then the "AD · by Abhay Darji" link back to the main site.

| What | Where |
| --- | --- |
| Product mark (bracket frame with a flask) and the AD monogram | `src/components/layout/Brand.tsx` |
| Favicon and app icons (192, 512, maskable 512, Apple 180) | `public/brand/` |
| Site name, description, keywords, author and URL | `src/config/site.ts` |
| Default metadata: title template, robots, icons, Twitter labels | `src/app/layout.tsx` |
| Per-page title, description, canonical URL and Open Graph | `pageMetadata()` in `src/lib/seo.ts` |
| Share images (1200×630, prerendered at build time) | `opengraph-image.tsx` in each route, drawn by `src/lib/og.tsx` |
| Structured data (schema.org JSON-LD) | `src/lib/seo.ts`, rendered by `src/components/seo/JsonLd.tsx` |
| Web app manifest, sitemap, robots.txt | `src/app/manifest.ts`, `sitemap.ts`, `robots.ts` |

Structured data per page:

- **Every page:** `WebSite` with a site search action (`/?q=term` opens the search palette with that term), the `Organization` and the author `Person`.
- **Track:** `BreadcrumbList` and an `ItemList` of its courses.
- **Course:** `BreadcrumbList` and `Course`, marked free, with workload and chapter list.
- **Chapter:** `BreadcrumbList`, `TechArticle`/`LearningResource` with the last-edited date, and a `Quiz` built from its practice questions.
- **Playground**, **TypeScript playground** and **Python playground:** `SoftwareApplication`.

Chapter descriptions are written from each chapter's `:::goals` list, so good goals give good search snippets. `/progress` is marked `noindex` because it only shows data from the visitor's own browser.

The share images use [Departure Mono](https://departuremono.com/) (SIL Open Font License); the font and its licence are in `src/assets/fonts/`.

## How code runs

Code runs only in the visitor's browser. Nothing is sent to a server.

- **Plain JavaScript and TypeScript** run in a Web Worker. TypeScript is compiled in the browser with Sucrase. A watchdog stops code that never gives control back, such as an infinite loop, after 3 seconds.
- **Type checking** uses the real TypeScript compiler, in its own Web Worker (`public/runner/ts-worker.js`, called through `src/lib/runner/typescript.ts`). It loads on the first **Check types** or when a TypeScript editor opens (about 2 MB compressed, once). `scripts/copy-typescript.mjs` copies the compiler and the type files of the standard library and React into `public/runner/typescript/` (git-ignored) before `npm run dev` and `npm run build`. It must stay on **TypeScript 6.x**: from version 7 the compiler is a native program that cannot run in a browser this way. Code that Sucrase cannot compile (decorators, `using`) goes through the same compiler before it runs.
- **React, DOM and HTML** run in a sandboxed `<iframe>` with no access to the site.
- **Packages** (`react`, `@reduxjs/toolkit`, `react-router`, `zustand`, `@tanstack/react-query` …) load from the esm.sh CDN through an import map. To add a package or change a version, edit `VERSIONS` in `src/lib/runner/importmap.ts`.
- **SQL** (` ```sql ` blocks and the playground's SQL mode) runs on a real PostgreSQL compiled to WebAssembly ([PGlite](https://pglite.dev)) inside a module worker. Each run gets a fresh copy of the sample "shop" database (`public/downloads/shop.sql`, also the public download for readers), or an empty database when the script starts with `-- db: empty`. Statements run one by one like psql, so an error does not stop the rest. The first run downloads about 5 MB; later runs take a fraction of a second. A watchdog stops a query that runs for more than 15 seconds.
- **Python** (` ```python ` blocks and the playground's Python mode) runs in [Pyodide](https://pyodide.org), which is CPython compiled to WebAssembly, inside a module worker (`public/runner/py-worker.js`, called through `src/lib/runner/python.ts`). It loads on the first Run (about 6 MB, once). Only the standard library is there: code that imports FastAPI, SQLAlchemy, threads, sockets and so on is shown with its real output but has no Run button (`PY_LOCAL` in `src/lib/content/markdown.ts`). `public/runner/py-engine.js` holds the script runner; the books' `qa.mjs --browser` uses the same file. `scripts/copy-pyodide.mjs` copies the files into `public/runner/pyodide/` (git-ignored) before `npm run dev` and `npm run build`.

The runner helper scripts live in `public/runner/`. The PGlite files are copied from `node_modules` into `public/runner/pglite/` by `scripts/copy-pglite.mjs`, which runs automatically before `npm run dev` and `npm run build` (that folder is git-ignored). `public/runner/sql-engine.js` and `public/downloads/shop.sql` are shared with the Database Mastery books (`~/Documents/Abhay/Database-Learning-Guides/build`); keep both copies the same.

Code fences that are shown but never run: anything not JavaScript/TypeScript/Python/HTML/SQL, JavaScript that needs Node.js (`node:` imports, `process`, `Buffer`) or imports a database driver, ORM or server library (`pg`, `@prisma/client`, `mongodb`, `ioredis` …), and any block written as ` ```js norun ` or ` ```python local `.

## Add a new subject

Everything comes from the `content/` folder, so a new subject is just new files. No code changes are needed.

The **TypeScript** track (`content/typescript/`) is copied from the TypeScript Mastery books in the same way: edit `~/Documents/Abhay/TypeScript-Learning-Guides/content/`, check with `node qa.mjs`, then run `node sync-site.mjs`, all in that `build/` folder. `public/runner/ts-check.js` is shared with the books; keep both copies the same.

The **Databases** track (`content/databases/`) is copied from the Database Mastery books: edit the chapters in `~/Documents/Abhay/Database-Learning-Guides/content/`, check them with `node qa.mjs` there, then run `node sync-site.mjs` in its `build/` folder.

The **Python**, **FastAPI**, **API & Database Standards**, **Node.js** and **AWS EC2** tracks are copied from the backend books: edit the chapters in `~/Documents/Abhay/Backend-Learning-Guides/content/`, check them with `node qa.mjs`, then run `node sync-site.mjs`, in its `build/` folder.

```
content/
  git/                        ← track slug (the URL is /git)
    track.json
    basics/                   ← course slug (/git/basics)
      course.json
      01-why-git.md           ← chapter (/git/basics/why-git)
      02-commits.md
```

`track.json`:

```json
{
  "title": "Git",
  "tagline": "From your first commit to clean history.",
  "description": "One or two sentences shown on the home page and the track page.",
  "accent": "#f97316",
  "accentInk": "#c2410c",
  "glyph": "GIT",
  "order": 5,
  "runtime": "js",
  "keywords": ["learn Git", "Git tutorial"],
  "courses": ["basics"]
}
```

- `courses` sets the course order. Leave it out to include every course folder.
- `accent` colours the track in dark mode and `accentInk` in light mode.
- `glyph` is a 1–3 character badge.
- `keywords` (optional, also in `course.json`) fills the page keywords and structured data.
- `"typecheck": true` adds **Check types** to every TypeScript block of the track.

`course.json`:

```json
{
  "title": "Git Basics",
  "subtitle": "What the course covers, in one line.",
  "level": "Beginner → Intermediate",
  "accent": "#f97316",
  "accentInk": "#c2410c",
  "glyph": "GIT",
  "order": 1,
  "volume": "Git 1"
}
```

**Chapters** are markdown files named `NN-slug.md`. The number sets the order and is dropped from the URL. Write them in the same format as the existing chapters:

- One `# Title` at the top. Each `## Section` becomes a numbered entry in "On this page".
- Callout boxes:

  ```
  :::box goals
  - Goal one
  :::
  ```

  The box types are `goals`, `eli10`, `concept`, `tip`, `warning`, `note`, `question`, `exercise` and `remember`. The first `goals` box becomes the "What you'll learn" card.
- Fenced code blocks tagged `js`, `ts`, `jsx`, `tsx`, `html`, `python` or `sql` get a **Run** button when the code can run in a browser (Node-only code stays read-only). React code gets a live preview.
- ` ```mermaid ` blocks render as diagrams.
- Practice questions and challenges follow the pattern in the existing chapters: a `## Practice` section, `**Answer:**` inside question boxes, and `**Solution**` inside exercise boxes. Review cards are built from these questions.

Run `npm run build` to check that everything parses.

## Project layout

```
content/                     lesson markdown (the source of truth)
public/brand/                favicon and app icons
public/runner/               workers, type checker, iframe bridge and console formatting for the code runner
src/app/                     routes (home, track, course, chapter, playground, review, progress, privacy),
                             share images, manifest, sitemap, robots
src/assets/fonts/            Departure Mono for share images (OFL)
src/components/lesson/       code blocks, callouts, questions, sidebar, table of contents
src/components/playground/   editor, playground, starter templates, console and preview
src/lib/content/             markdown → blocks parser and content loader (build time)
src/lib/runner/              compile, import map, sandbox documents, runner hook
src/lib/progress/            localStorage progress store and flashcard scheduling
src/lib/seo.ts, src/lib/og.tsx  page metadata, structured data, share-image renderer
```

Built with Next.js 16, React 19, Tailwind CSS 4, CodeMirror 6, Motion, MiniSearch, Mermaid, Sucrase, PGlite and Pyodide.
