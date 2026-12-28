@AGENTS.md

# Learning Lab

Course website at https://learninglab.abhaydarji.com: lessons with runnable code, practice questions, spaced-repetition review and a playground. Next.js 16 (App Router), React 19, Tailwind CSS 4, TypeScript. There is no backend and no database: pages are prerendered from markdown, and progress lives in `localStorage`. `README.md` has the long version of everything below.

## Commands

```bash
npm run dev          # http://localhost:3000 (first copies PGlite, the TypeScript compiler and Pyodide into public/runner/)
npm run build        # production build, prerenders every chapter; fails if a chapter does not parse
npm run lint
npx tsc --noEmit     # type check
```

There is no test suite. Before calling a change finished, run lint, `tsc` and build, and look at the affected pages in both themes and at phone width.

## Where things are

| Path | What |
| --- | --- |
| `content/<track>/<course>/NN-slug.md` | Lessons. `track.json` and `course.json` hold titles, order, colours, keywords |
| `src/lib/content/` | Markdown → blocks parser (`markdown.ts`), loader (`loader.ts`), types |
| `src/app/[track]/[course]/[chapter]/` | Track, course and chapter pages with their share images |
| `src/components/lesson/` | Code blocks, callouts, questions, sidebar |
| `src/components/home/SubjectMap.tsx`, `metro.ts` | Home page subject map: each track is a line, each course a stop |
| `src/components/layout/CoursesMenu.tsx` | Courses menu: departure board on desktop, unfolding list on phones |
| `src/components/playground/` | Editor, playground, templates (`templates.ts`, `templates.typescript.ts`, `templates.python.ts`), type results |
| `src/lib/runner/` | Compiling and running code; `typescript.ts` is the client of the type checker, `python.ts` of the Python worker |
| `public/runner/` | Plain browser scripts: workers, console bridge, SQL engine, Python engine, type checker |
| `src/config/site.ts`, `src/lib/seo.ts`, `src/lib/og.tsx` | Site identity, metadata and JSON-LD, share images |
| `src/lib/analytics.ts`, `docs/analytics.md` | Events and their documentation |

## Content: edit the source, not the copy

Seven tracks are generated from sibling folders. Their sync script **deletes and rewrites** the course folders here, so edits made in this repo are lost.

| Track | Source | After editing (in the source's `build/` folder) |
| --- | --- | --- |
| `content/typescript/` | `../TypeScript-Learning-Guides/content/` | `node qa.mjs`, `node sync-site.mjs`, `node build.mjs` (PDFs) |
| `content/databases/` | `../Database-Learning-Guides/content/` | `node qa.mjs`, `node sync-site.mjs` |
| `content/python/`, `fastapi/`, `api-and-database-standards/`, `nodejs/`, `aws-ec2/` | `../Backend-Learning-Guides/content/` (volumes `py-*`, `fa-*`, `st-*`, `nd-*`, `ec2-*`) | `node qa.mjs`, `node sync-site.mjs`, `node build.mjs` (PDFs); see its README for the test databases |

`content/javascript/` and `content/react/` have no sync script; edit them here. Their PDF books come from `../Frontend-Learning-Guides/`, which has its own copy of the text.

`public/runner/py-engine.js` has one copy, here; `qa.mjs --browser` of the backend books reads it.

Files shared with the books; change both copies together:

- `public/runner/ts-check.js` ↔ `../TypeScript-Learning-Guides/build/ts-check.js`
- `public/runner/sql-engine.js` and `public/downloads/shop.sql` ↔ `../Database-Learning-Guides/build/`

Writing style: plain words and short sentences. Each chapter opens with a `:::box goals` list (it also becomes the search description) and an `eli10` box, and ends with `## Practice` (questions with `**Answer:**`, exercises with `**Solution**`), which feeds the review cards. In TypeScript chapters, announce every intended compile error with a `// Error: …` comment on its line or just above it; `qa.mjs` fails on any other error.

## Rules that are easy to break

- **Keep `typescript` on 6.x.** The site ships the compiler to the browser. TypeScript 7 is a native program without the JavaScript API that `ts-check.js` uses. The course itself teaches version 7.
- `public/runner/pglite/`, `public/runner/typescript/` and `public/runner/pyodide/` are generated and git-ignored. Change the scripts in `scripts/`, not the output.
- User code runs only in a Web Worker or the sandboxed iframe, never in the page itself.
- Which code gets a Run button is decided in `src/lib/content/markdown.ts` (`NODE_ONLY`, `SERVER_LIBS`, `PY_LOCAL`). A button that cannot work in a browser is a bug.
- `src/lib/domainMove.ts` carries readers and their progress from the old address `learning.abhaydarji.com` to the new one. It runs in `<head>` as text, so it must not use imports. Do not change the `localStorage` keys without it.
- Lesson pages must stay light: load the editor, compiler, PGlite, Pyodide and Mermaid only when they are needed.
- Metadata goes through `pageMetadata()`. A new public route needs a canonical path, an `opengraph-image.tsx` and an entry in `src/app/sitemap.ts`.
- Adding or renaming a track also touches hand-written lists: `src/config/site.ts`, `src/app/page.tsx` (topics, typed phrases), `src/components/home/metro.ts` (its line on the subject map), `src/components/home/HeroDemo.tsx`, `src/app/opengraph-image.tsx`, `src/app/review/page.tsx`. The header, footer, home cards and sitemap read `content/`.
- A new analytics event goes in `EVENTS` (`src/lib/analytics.ts`), the table in `docs/analytics.md` and the trigger in `docs/gtm-container.json`.
- Colours come from the CSS variables in `src/app/globals.css`; check light and dark. `accent` is for dark mode and `accentInk` for text in light mode.
- Do not rename chapter files without a reason: the file name is the URL and the key of the reader's saved progress.
