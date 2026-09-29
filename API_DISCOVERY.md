# Freshersworld API Discovery

## Selected source

- **Source type:** server-rendered HTML listing pages (not a JSON API).
- **Endpoint (page 1):** `https://www.freshersworld.com/jobs/category/<category>-job-vacancies`
- **Endpoint (page 2+):** same URL + `?limit=20&offset=<n>&sort-by-order=true`
- **Method:** GET
- **Auth:** none
- **Pagination:** `limit` and `offset` query parameters. `offset = (page - 1) * 20`.
- **Record selector:** `.job-container` cards; each card carries `job_id` and `job_display_url` attributes.
- **Fields available:** job_id, job_display_url, title, company, company logo, location, salary, experience, qualification, job badge/type, description excerpt, posted text, valid-through/last-date text.
- **Client used:** `impit` Chrome profile (`http2` is not configurable; see below).
- **Decision:** HTML parsing with `cheerio` is the correct source. There is no stable public JSON job API.

## How the site's own pagination works

- The listing page's inline script (`job_listing_new_design_*.min.js`) handles `.ajax_pagination` clicks by GET-ing the link's `href` (the listing URL + offset params) with jQuery `$.ajax`, then injecting the response into `#sort-jobs`.
- That means the "AJAX" response is the same listing HTML fragment, not JSON. There is no separate JSON endpoint.
- jQuery's `$.ajax` adds `X-Requested-With: XMLHttpRequest`, so offset requests are sent with that header; the initial page-1 navigation is not.

## Endpoint probes (re-verified 2026-09-29, from scratch)

| Candidate | Result | Decision |
|---|---|---|
| `/jobs/category/<cat>-job-vacancies` (plain) | 200, 20 `.job-container` cards | **Selected** |
| `/jobs/category/<cat>-job-vacancies?limit=20&offset=20&sort-by-order=true` | 200, 20 cards, compact fragment (~124 KB) | **Selected for page 2+** |
| `/jobs/jobsearch/<keyword>-jobs` | 200, 20 cards | Valid keyword route, but category mapping is used instead for stable coverage |
| `/jobs/search-q-<keyword>` | 404 | Rejected |
| `/jobs-in-<city>` (no numeric id) | 404 | Rejected |
| `script#__NEXT_DATA__` | absent | n/a |
| `script[type="application/ld+json"]` | page/breadcrumb metadata only | Rejected |
| `api.freshersworld.com/*` | 401 Unauthorized for tested public paths | Rejected |
| `/site/Ajax_DigitalKitesV1`, `/site/keyword`, `/site/cities` | UI assets / autocomplete only | Rejected |
| `robots.txt` `Disallow: /jobs/getjobs` | no working public JSON response found on this route | Rejected |

- `sitemap-index.xml` → `sitemap-activejobs-1.xml` lists active job URLs, but it is unfiltered and needs one detail request per job, so the listing endpoint remains the primary source.

## Edge behavior (the source of the HTTP 500 failures)

- The origin is `nginx/1.18.0 (Ubuntu)`. On some requests it returns a small (588-byte) `500 Internal Server Error` page instead of the listing.
- The 500 is **not** caused by a specific query parameter or the `Referer`/`X-Requested-With` headers alone:
  - Requests with and without those headers both returned 200 once a session was warm.
  - The same listing URL and the same offset URL returned both 200 and 500 at different times on the same host.
- The 500 correlates with **cold/flagged sessions**: right after a fresh start, some requests are rejected with the small error page, while requests that do succeed can take ~30-55s on a cold cache and ~1-10s once warm/cached.
- A successful listing response sets a `prodfwforum=<id>; path=/; domain=.freshersworld.com` cookie and `cache-control: max-age=7200, public`.
- Not a universal IP block: the listing page returned 200 through multiple unrelated public HTTP proxies and from a direct connection; some proxies got the site's own 403/500, but many got the full 20-card page.
- Client/transport comparison showed no consistent winner: `impit` (HTTP/2) and `got-scraping` (`http2: false`/`true`) all returned 200 through the same cold proxies in testing. `firefox` and `okhttp` impit profiles were less reliable than `chrome`.

## Rejected candidates (why)

- JSON/API endpoints: none exist publicly; the site is server-rendered and its pagination re-requests the same HTML.
- Browser automation: unnecessary for a server-rendered source and does not address the transient edge 500s; adds heavy Docker/browser dependencies while the HTTP flow already returns complete cards.
- Detail JSON-LD/detail endpoints: require one request per job and displayed inconsistent availability.

## Implementation notes (current)

- The actor stays fully HTTP-based (`impit`, Chrome profile) with `cheerio` parsing. No Playwright/Patchright needed.
- **Persistent cookie jar**: the `prodfwforum` cookie returned by the listing is stored and sent on subsequent requests (browser-like session continuity).
- **Sticky proxy sessions**: pages and retries reuse one session id (`fw-<runId>-<slot>`) so the exit IP can warm up. The session slot is rotated only after 2 consecutive temporary failures, instead of switching IP on every attempt.
- **Headers**: no `Referer` is sent on the initial request; offset (AJAX-style) requests send `X-Requested-With: XMLHttpRequest`, matching the site's own jQuery pagination. Fingerprint headers are left to `impit`.
- **Timeouts**: 90s per request, because a cold listing response can take ~30-55s.
- **Bounded recovery**: up to 5 attempts per page with jittered exponential backoff (2-20s) on 429/5xx/timeouts/TLS-EOF. The 588-byte nginx 500 page and 200-wrapped error pages (body < 5 KB with no listing markup) are treated as temporary failures.
- **Graceful degradation**: if a page still fails, the run logs a warning and stops with the results already collected instead of failing the whole run.
- Output contract preserved: `job_id`, `title`, `company`, `company_logo`, `location`, `salary`, `experience`, `qualification`, `job_type`, `is_featured`, `is_hot_job`, `description_text`, `date_posted`, `valid_through`, `apply_link`, `url`, `source_page`, `source_offset`, `source_url`, `_source`.

## Local validation

- `results_wanted=20`, no proxy: 20 items saved, 0 duplicates.
- `results_wanted=60`, `max_pages=5`, no proxy: 60 items saved across 3 pages, 0 duplicates.
- `results_wanted=20` through a public HTTP proxy: 20 items saved (cookie-jar + sticky-session path exercised).
