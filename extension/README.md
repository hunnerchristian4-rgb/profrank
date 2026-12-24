# ProfRank — Chrome extension

Shows a small Rate My Professors score badge (`★ 4.2 (123)`) next to
instructor names on course-catalog pages, so you can sanity-check a section
while you are looking at it instead of opening twenty tabs.

Part of the ProfRank suite (extension + agent skill + MCP plugin). The
extension is the in-browser surface; the skill/plugin cover asking an AI
assistant the same questions.

## Install (developer mode)

1. Open `chrome://extensions`, enable **Developer mode**.
2. **Load unpacked** → select this `extension/` folder.
3. Click the ProfRank toolbar icon and set **your school** — it is used to
   disambiguate common names. (Optional: an RMP school ID if you know it.)
4. Open a course catalog page. Badges appear next to detected instructors;
   hover for rating / difficulty / would-take-again, click to open the
   professor's Rate My Professors profile.

## Try it without a real catalog

```sh
cd extension
python3 -m http.server 8000
# open http://localhost:8000/mock-catalog.html
```

`mock-catalog.html` exercises both detection paths, duplicate names,
negative controls (`Staff`, `To Be Announced` — no badge), and a
late-rendered row. Swap the placeholder names for real instructors at your
school to see live scores.

## How detection works

1. **Data attributes (reliable):** elements with `data-professor`,
   `data-instructor`, or `data-faculty-name`. A `data-course-code` on the
   element or an ancestor is shown in the badge tooltip. Sites/catalogs can
   opt in with these attributes and get exact matches.
2. **Heuristic (best effort):** leaf elements whose class/id mentions
   `instructor`, `professor`, `faculty`, or `teacher` and whose text looks
   like a person's name (`Jane Smith`, `Dr. Jane A. Smith`, `Smith, Jane`),
   with a course code (`PSCI 0300`, `CS-101`) in the same row used as
   supporting evidence.

## How lookups work (and what they don't do)

- The content script never calls Rate My Professors directly. It messages
  the background service worker, which POSTs a single-teacher search to
  `https://www.ratemyprofessors.com/graphql` using the same public client
  credential the RMP web app sends.
- **Lazy:** a lookup fires only when its badge scrolls into view
  (`IntersectionObserver`).
- **Deduplicated:** one lookup per unique name per page, however many
  sections that instructor teaches.
- **Capped:** at most 50 badges per page.
- **Cached:** results live in `chrome.storage.local` for 7 days; repeat
  visits make no network call. Clear them any time from the popup.
- **Rate-limited:** network calls are serialized, at least 600 ms apart,
  at most 20 per minute.
- **Fail-soft:** no match or a failed request leaves a neutral
  `ProfRank —` placeholder badge. The catalog page is never blocked and
  failures are never retried in a loop.

There is no crawling, pagination, prefetching, or bulk harvesting of
professor data. This extension answers "what is this one instructor's
score?" for instructors already on the page in front of you — nothing more.

## Attribution and terms

- All ratings, difficulty scores, and would-take-again percentages are
  **student-submitted data from [Rate My Professors](https://www.ratemyprofessors.com)**,
  shown with attribution and a link back to the source profile. They are
  not official university evaluations and skew toward students motivated
  enough to post; treat small rating counts accordingly.
- ProfRank is an independent, unofficial project. It is not affiliated
  with, endorsed by, or sponsored by Rate My Professors or Cheddar, Inc.
- Use of the Rate My Professors site and its data is subject to Rate My
  Professors' own Terms of Use. This extension is provided for personal,
  non-commercial use while browsing catalogs. Do not use it (or modify it)
  to scrape, mirror, or redistribute Rate My Professors data at scale, and
  check the current RMP terms before any other use — if those terms
  conflict with this tool, the terms win and you should stop using it.
- No personal data is collected or sent anywhere by this extension. The
  only outbound request is the instructor-name search described above;
  your school setting and cached scores stay in your browser's local
  extension storage.

## Files

| File | Purpose |
| --- | --- |
| `manifest.json` | Chrome MV3 manifest (storage permission + RMP host permission only) |
| `content.js` | Name/course detection, badge injection, lazy lookup triggering |
| `background.js` | Service worker: GraphQL lookup, cache, rate limiting |
| `popup.html` / `popup.js` | Enable toggle, school setting, cache clear |
| `mock-catalog.html` | Local test page for both detection paths |

## Known limits

- Heuristic detection will miss catalogs that render names as images,
  canvas, or inside closed shadow DOM, and can occasionally badge a
  non-instructor name in an `instructor`-classed element. Data attributes
  fix both.
- Name matching is best-effort: common names without a school set may
  resolve to the wrong campus. The tooltip always shows the matched
  school so you can spot a bad match.
- Content scripts run on `http(s)` pages; `file://` pages need "Allow
  access to file URLs" enabled for the extension.
