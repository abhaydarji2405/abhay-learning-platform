# Analytics

The site loads Google Tag Manager container **GTM-MKK8WG9D** ([src/components/seo/Analytics.tsx](../src/components/seo/Analytics.tsx)).
The code pushes events to `window.dataLayer`, and GTM forwards them to GA4.

- GTM loads only in production builds (`next build`). In `next dev`, events are still pushed to the dataLayer and logged
  to the browser console as `[analytics] {...}`, so you can check them without polluting reports.
- Set `NEXT_PUBLIC_GTM_ID` to use another container, or to `off` to turn GTM off.
- All tracking goes through `track()` in [src/lib/analytics.ts](../src/lib/analytics.ts). Adding an event means adding its
  name to `EVENTS` there, and then re-importing the container (step 2) so the GTM trigger includes it.

## One-time setup

1. **GA4:** in Google Analytics, create a property and a Web data stream for `https://learninglab.abhaydarji.com`. Copy the
   Measurement ID (`G-…`). In the stream's *Enhanced measurement* settings, keep *Page changes based on browser history
   events* on. That setting counts page views when users move between pages in the app.
2. **GTM:** in Tag Manager, open *Admin > Import container*, choose [docs/gtm-container.json](gtm-container.json), pick
   your workspace, and choose **Merge > Rename conflicting tags, triggers and variables**. The import adds:
   - Variable `GA4 Measurement ID`. Open it and replace `G-XXXXXXXXXX` with your Measurement ID.
   - Tag `Google tag - GA4`, which fires on *Initialization - All Pages* and sends page views.
   - Tag `GA4 event - Learning Lab events`. It sends every site event under its own name, with all its parameters.
   - Trigger `CE - Learning Lab events`, and one Data Layer Variable per parameter.
3. Use **Preview** (Tag Assistant) on the live site to check that the events arrive, then **Submit/Publish** the container.
4. **GA4 custom definitions:** parameters only show up in reports after you register them in *Admin > Custom
   definitions*. Register the ones in the table below. Data from before registration is not filled in later, so do this
   on day one.

   | Register as | Scope | Parameters |
   |---|---|---|
   | Custom dimension | Event | `page_type`, `content_track`, `content_course`, `content_chapter`, `content_title`, `content_name`, `method`, `surface`, `runtime`, `mode`, `grade`, `success`, `edited`, `theme`, `scope`, `metric_name`, `metric_rating` |
   | Custom metric (Standard) | Event | `percent`, `result_count`, `position`, `completed_count`, `total_count`, `session_size`, `metric_value` |
   | Already built in | | `search_term`, `link_url`, `link_text` |

5. Optional: in *Admin > Events*, mark `chapter_complete`, `course_complete` and `review_session_complete` as **Key
   events** (conversions).

## Parameters on every event

Each event carries these parameters, taken from the URL:

| Parameter | Values |
|---|---|
| `page_type` | `home`, `track`, `course`, `chapter`, `playground`, `review`, `progress`, `privacy` |
| `content_track` / `content_course` / `content_chapter` | URL slugs, e.g. `javascript` / `foundations` / `closures` |

## Events

| Event | Fires when | Parameters |
|---|---|---|
| `chapter_view` | A chapter page opens | `content_title` |
| `chapter_read_progress` | The reader scrolls past 25/50/75/100% of the chapter (once each per visit) | `percent` |
| `chapter_complete` / `chapter_uncomplete` | "Mark as complete" is toggled | `completed_count`, `total_count` (chapters done in the course) |
| `course_complete` | The last chapter of a course is marked complete | `content_title`, `total_count` |
| `question_reveal` | A practice question's answer is revealed | `position` (question number) |
| `question_self_grade` | "Yes" / "Review again" after a question | `grade` (`good`/`again`), `surface`, `position` |
| `exercise_try` | "Try it in the playground" on a coding challenge | `content_name`, `position`, `mode` |
| `exercise_solution_reveal` | "Show solution" | `content_name`, `position` |
| `code_run` | Run is pressed on a lesson example or in the playground (the playground's automatic live re-runs are not counted) | `surface`, `runtime` (lesson), `mode` (language), `edited` (lesson), `method` (playground: `button`/`keyboard`) |
| `code_check_types` | Check types on a TypeScript code block | `surface`, `mode`, `edited` |
| `code_copy` | Copy on a code block | `surface`, `runtime`, `mode` |
| `code_edit` | Edit on a lesson example | `surface`, `runtime`, `mode` |
| `code_open_playground` | "Open in playground" on a lesson example | `surface`, `runtime`, `mode` |
| `playground_mode_change` | Language tab changed | `mode` |
| `playground_template_load` | An example is picked from "Examples" | `content_name`, `mode` |
| `playground_share` | Share link created | `mode`, `method` (`clipboard`/`prompt`) |
| `playground_reset` | Reset to starter code | `mode` |
| `review_session_start` | A flashcard session starts | `session_size`, `total_count` (cards due), `scope` (`read`/`all`), `content_name` (subject filter) |
| `review_card_grade` | A card is graded | `grade` (`again`/`hard`/`good`/`easy`), `surface`, `content_name` (course) |
| `review_session_complete` | The last card of a session is graded | `session_size` (cards graded), `completed_count` (good + easy), `percent` (share known) |
| `review_session_end` | "End session" before finishing | `completed_count` (cards done), `session_size` |
| `progress_export` / `progress_reset` | Backup downloaded / progress erased | `completed_count` |
| `progress_import` | Backup restored | `success` |
| `search_open` | Search palette opened | `method` (`shortcut`/`slash`/`button`/`deeplink`) |
| `search` | Typing in search pauses for 1.2 s | `search_term`, `result_count` |
| `search_select` | A search result or quick link is chosen | `search_term`, `content_name`, `link_url`, `position`, `method` (`result`/`quick_link`) |
| `theme_change` | Light/dark switched | `theme`, `method` (`toggle`/`palette`) |
| `cta_click` | Any element with `data-track="…"` is clicked | `link_text` (the data-track name), `link_url` |
| `page_not_found` | The 404 page is shown | `link_url` (the broken path) |
| `web_vitals` | Core Web Vitals are measured | `metric_name` (`LCP`/`INP`/`CLS`/`FCP`/`TTFB`), `metric_value` (ms; CLS × 1000), `metric_rating` |

Tracked CTAs (`data-track`): `home_hero_start`, `home_hero_playground`, `home_hero_review`, `home_footer_start`,
`home_footer_playground`, `header_start`, `mobile_menu_start`, `menu_open_track`, `menu_subject_map`, `track_card_start`, `track_card_continue`,
`course_card_start`, `course_card_continue`, `new_visitor_begin`, `resume_last_chapter`, `next_course`, `lesson_prev`,
`lesson_next`, `404_home`, `404_playground`. To track another link or button, add `data-track="name"` to it. No other
code change is needed.

## Useful reports (GA4 > Explore)

- **Course funnel:** a funnel exploration with the steps `chapter_view` > `chapter_read_progress` (percent = 100) >
  `chapter_complete`, broken down by `content_course`.
- **Where readers drop off:** `chapter_read_progress`, with rows `content_chapter` and columns `percent`.
- **Hardest questions:** `question_self_grade` and `review_card_grade` where grade = `again`, by `content_chapter`.
- **Content gaps:** `search` where `result_count` = 0, by `search_term`.
- **Is the playground used:** `code_run` by `surface` and `mode`.
- **Slow pages:** `web_vitals`, average `metric_value` by `metric_name` and `page_type`.

## Privacy

No code, answers or progress data is sent. The only free text sent is the search term. The privacy page
([src/app/privacy/page.tsx](../src/app/privacy/page.tsx)) describes this. If you get visitors from the EU or UK, add a
cookie consent banner with Google Consent Mode before relying on this in those regions.
