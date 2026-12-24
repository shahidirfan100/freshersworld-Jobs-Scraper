# Freshersworld Source Notes

Verified on 2026-10-22 against the live site with `impit` 0.14.7. These notes describe the source behavior the Actor depends on, not a public API contract. Freshersworld can change markup or edge behavior without notice.

## Selected source

- Source type: server-rendered HTML with embedded JSON-LD on job detail pages.
- No stable public JSON job API was found.
- Listing method: HTTP GET, no authentication.
- Detail method: HTTP GET, one request per job.
- Parser: `cheerio`.
- Client: `impit` with browser impersonation profiles.

## Search routes

| Mode | URL shape | Result |
|---|---|---|
| Category | `/jobs/category/<category>-job-vacancies` | 200, 20 cards |
| Keyword | `/jobs/jobsearch?keyword=<keyword>` | 200, 20 cards, total count and pagination |
| Keyword SEO landing | `/jobs/jobsearch/<keyword-slug>-jobs` | Static page for some terms, 19 cards, no pagination |
| Keyword and location | `/jobs/jobsearch/<keyword-slug>-jobs-in-<location-slug>` | 200, 20 cards, paginated |
| Location | `/jobs/jobsearch/jobs-in-<location-slug>` | 200, 20 cards, paginated |
| Country-wide India | `/jobs/jobsearch/jobs-in-india` | Static page, 19 cards, no pagination |
| Verbose location | `/jobs-in-city/<numeric-id>` | 200, not needed for search |

The keyword query route is the primary keyword source. It returns the full result count and honors `offset`. The URL-slug keyword route is an SEO landing page and cannot be trusted to paginate. `admin` returns 19 cards and no pagination on the slug route, but 8031 results and normal pagination on the query route.

The keyword and location slug route paginates. Mumbai returned 499 total and software in Mumbai returned 149 total. The India country page is a static landing page with 19 cards, so the Actor returns those 19 and then stops on duplicates.

`startUrl` can point at any Freshersworld listing or category page. The Actor rejects hostnames that do not end in `freshersworld.com`.

## Pagination

Page 1 uses the normal listing URL. Page 2 and later use query parameters:

```text
?limit=20&offset=<n>&sort-by-order=true
```

- `offset = (page - 1) * 20`.
- `page=<n>` is ignored by the source.
- The Actor uses 20 listings per page.
- Page 1 returns the full page, about 1.5 MB in the tested runs.
- Offset pages return an HTML fragment, about 126 KB in the tested runs.
- Offset requests should send `x-requested-with: XMLHttpRequest` and a listing `referer`. The site's own jQuery pagination sends these headers.
- The first page does not need the AJAX header.

The listing response contains `.job-container` cards with `job_id` and `job_display_url` attributes. The total count comes from body text such as `Showing 1-20 of 3103`, with a title prefix as fallback.

The Actor stops paginating when any of these happens:

- The requested result count is reached.
- `max_pages` is reached.
- The parsed total says the current page is the last one.
- A page cannot be recovered after retries.
- A page returns no usable cards.
- A page contains only duplicate jobs.

A short page does not stop the run. Some listing pages return 19 usable cards because one card is missing a title or URL. The Actor requests the next offset and stops only on an empty or duplicate-only page when no total count is available.

## Detail pages

Job detail pages provide two useful sources.

### JSON-LD

A `JobPosting` object is present in `script[type="application/ld+json"]`. Tested fields:

- `datePosted`
- `validThrough`
- `title`
- `description` (HTML)
- `employmentType`
- `industry`
- `qualifications`
- `experienceRequirements.monthsOfExperience`
- `hiringOrganization.name`
- `identifier.value`
- `baseSalary`
- `jobLocation[0].address`

The description is converted to plain text and capped at 20,000 characters.

### DOM pairs

Detail labels use `.job-part-head`, followed by `.job-part-detail`:

- Role
- Education
- Who can apply
- Hiring Process
- Employment Type
- Job Id
- Job Category
- Locality Address
- State
- Country

Skills, when present, are in `.skills-detail .elig_pos a`. The company description is in `.about-company-block .about-section`, with the block itself as fallback.

Not every job publishes skills, locality, industry, salary, or a deadline. Missing values are omitted from the record.

## Request profile tests

Tested with `impit` 0.14.7 from a direct connection:

| Profile family | Tested range | Result |
|---|---|---|
| Chrome | 100 to 151 | 200 on listing and detail pages |
| Firefox | 128 to 144 | 200 on listing and detail pages |
| okhttp | Multiple versions | 403 from `awselb/2.0` |
| iOS 18 | `ios18` | Mobile layout; no cards on page 1, cards on offset pages, JSON-LD on detail |

Selected profile ladder:

```text
chrome, chrome142, chrome131, firefox, firefox144, ios18
```

`chrome` is the first choice. Later profiles are fallbacks. The iOS profile is last because its page-1 layout differs from desktop.

## Rejected candidates

| Candidate | Result |
|---|---|
| `api.freshersworld.com/*` | 401 Unauthorized on tested public paths |
| `m.freshersworld.com` | DNS failure |
| `/jobs/getjobs` | 404; listed as disallowed in `robots.txt` |
| `/jobs/search-q-<keyword>` | 404 |
| `/jobs-in-<city>` without a numeric id | 404 |
| `script#__NEXT_DATA__` | Not present |
| Sitemap job URLs | Available but unfiltered; one detail request per job is still needed |

The Actor does not use browser automation. The source is server-rendered, and HTTP requests return the complete cards and detail data.

## Resilience behavior

- 90-second request timeout.
- 3 attempts for listing pages and 3 for detail pages.
- Retry base delay 1.5 seconds, capped at 15 seconds, with jitter.
- Temporary failures include timeouts, connection resets, DNS errors, TLS errors, 403, 408, 425, 429, and 5xx responses.
- Block markers include the small nginx 403 page, `awselb`, Cloudflare challenges, Incapsula, and common human-verification pages.
- The session rotates its profile and proxy session after 2 consecutive temporary failures.
- A cookie jar stores cookies returned by the site and sends them on later requests.
- A listing response is accepted only when it contains `job_id="`, `job_display_url=`, or an `ItemList` JSON-LD block.
- A detail response is accepted only when it contains `JobPosting`, `job-part-head`, `job-detail-section`, or `job-desc`.
- Detail pages over 4,000,000 characters are skipped and the card record is kept.
- Raw HTML descriptions over 200,000 characters are stripped without a DOM parse.
- If a detail request still fails, the card record is saved with `detail_enriched: false`.
- If a listing page still fails, the run stops with the records already saved instead of failing the whole run.
- If the run saves 0 records, it exits with a failure and a clear message instead of reporting success with an empty dataset.
- Detail enrichment uses 4 concurrent requests. Listing pages run one at a time with a 1-second pause between pages.

## Search mode rules

The input contract has four search modes:

1. `startUrl` alone.
2. `keyword` alone.
3. `location` alone.
4. `keyword` plus `location`.

`startUrl` takes precedence and ignores keyword and location. Without `startUrl`, keyword and location are combined when both are present. If every search field is empty, the Actor logs a warning and uses the documented `software` fallback.

The input schema gives `keyword` a Console prefill but no runtime default. A keyword default would be injected into location-only and URL runs by `Actor.getInput()`, which would change the selected search mode. This is a deliberate contract exception to the single-prefill-plus-default convention. The Store health test still receives the keyword prefill, and the empty-input fallback is handled in code.

City aliases:

```text
bengaluru -> bangalore
bombay -> mumbai
madras -> chennai
calcutta -> kolkata
gurugram -> gurgaon
mysuru -> mysore
mangaluru -> mangalore
vizag -> visakhapatnam
cochin -> kochi
ernakulam -> kochi
new-delhi -> delhi
delhi-ncr -> delhi
navi-mumbai -> mumbai
```

## Output contract

Current fields:

```text
job_id
title
company
company_logo
location
salary
experience
qualification
job_type
is_featured
is_hot_job
description_text
date_posted
date_posted_iso
valid_through
apply_link
url
job_category
employment_type
skills
industry
company_description
hiring_process
who_can_apply
locality
state
country
detail_enriched
```

`job_type`, `skills`, `industry`, and `locality` are optional. Empty values are not written.

## Local validation

Final matrix, no proxy, direct connection:

| Case | Input | Result | Time |
|---|---|---|---|
| Keyword | `software`, 20 results, 2 pages | 20 unique, 20 enriched | 28s |
| Keyword pagination | `admin`, 40 results, 2 pages | 40 unique, 40 enriched | 32s |
| Keyword and location | `software` in Bangalore, 10 results | 10 unique, 10 enriched | 11s |
| Location | Mumbai, 10 results | 10 unique, 10 enriched | 24s |
| Start URL | IT software category, 10 results | 10 unique, 10 enriched | 22s |
| Page cap | `software`, 60 wanted, 2 pages | 40 unique, cap warning | 40s |
| Analyst | `data analyst`, 5 results | 5 unique, 5 enriched | 8s |
| Alias | `java` in Bengaluru, 5 results | 5 unique, 5 enriched | 13s |
| Single | `python`, 1 result | 1 unique, 1 enriched | 8s |
| Bad host | `example.com` start URL | Exit 1 with a clear error | 1s |
| No listings | Freshersworld homepage start URL | Exit 1 with a clear error | 6s |

An early location-only test hit a V8 zone allocation error after 7 records. The schema keyword default was still present at that point, so the run was actually executing a keyword plus location search. After removing the default and adding the oversized-response guards, location-only and the full matrix passed. We did not isolate the exact trigger of the early crash.

`npm run lint` passes with zero errors.

## Cloud validation

- Actor: https://console.apify.com/actors/bzpdmX0Dsy2cWOkS2
- Latest build: `1.0.4`, `SUCCEEDED`
- Runtime: 4096 MB, Node 22

The pagination regression used build `1.0.2`. Build `1.0.4` changes the default proxy setting to no proxy and updates the README.

| Run | Build | Input | Result | Time |
|---|---|---|---|---|
| Pagination regression | `1.0.2` | `admin`, 200 wanted, 10 pages, no proxy | 199 unique, 1 duplicate | 61s |
| Health test, residential proxy | `1.0.2` | `software`, default limits, residential proxy | 20 unique, 20 enriched | 78s |
| Location only | `1.0.2` | Mumbai, 5 results, no proxy | 5 unique, 5 enriched | 2s |
| Health test, default no proxy | `1.0.4` | `software`, default limits | 20 unique, 20 enriched | 3s |

The pagination run saved 20 listings on pages 1 to 8, 19 on page 9, and 20 on page 10. One duplicate reduced the final count from 200 to 199. Page 11 was not requested because `max_pages` was 10.

Pagination regression run: https://console.apify.com/actors/bzpdmX0Dsy2cWOkS2/runs/Oz110uT6JRKMIAF8O

Residential-proxy health run: https://console.apify.com/actors/bzpdmX0Dsy2cWOkS2/runs/T0UDeIYBF0HxtukfG

Location-only run: https://console.apify.com/actors/bzpdmX0Dsy2cWOkS2/runs/rJKaU97tfG2rljMQV

Default no-proxy health run: https://console.apify.com/actors/bzpdmX0Dsy2cWOkS2/runs/eUGyW4NXlXNOXs0ur

## Dependency update validation

Revalidated locally on 2026-12-24 after updating `apify` 3.8.0 to 4.0.0, `impit` 0.14.7 to 0.14.12, and dev tooling to the latest peer-compatible releases (`eslint` 9.39.5, `eslint-config-prettier` 10.2.0, `@apify/eslint-config` 2.0.6, `cheerio` 1.2.0). `eslint` 10 is not installed because `@apify/eslint-config` 2.0.6 requires `eslint ^9.19.0`.

- `npm run lint`: passes with zero errors.
- Keyword, 20 results, 3 pages, no proxy: 20 unique, 20 enriched.
- Keyword, 40 results, 2 pages, no proxy: 40 unique, 40 enriched.
- Keyword and location (`software` in Bangalore), 40 results, 2 pages, no proxy: 37 unique, 37 enriched, 3 duplicates skipped.
- Location (Mumbai), 30 results, 2 pages, no proxy: 30 unique, 30 enriched.
- Start URL (IT software category), 40 results, 2 pages, no proxy: 40 unique, 40 enriched.
- Bad host start URL: exit 1 with `startUrl must point to freshersworld.com`.
- Freshersworld homepage start URL: exit 1 with `No job listings were saved`, no records.

## Cloud validation after dependency update

Build `1.0.5` (Node 22.24.0 in the cloud image) was deployed on 2026-12-24 and tested with `apify call`. Each row is a separate cloud run on build `1.0.5`; times are total CLI call time including container startup.

| Run | Input | Result | Call time |
|---|---|---|---|
| `juife70vphbWGyf9i` | `software`, 5 results, 1 page, no proxy | 5 unique, 5 enriched | 7.8s |
| `iFblutGM2aRxyH1lY` | `{}` (empty input) | 20 unique, 20 enriched; used `software` fallback and defaults | 12.5s |
| `m0erAUqQ2RlP8ejNk` | `software`, 20 results, 3 pages, no proxy | 20 unique, 20 enriched | 9.3s |
| `ivE8jWnLWRwi28C9K` | `software`, 60 results, 3 pages, no proxy | 58 unique, 58 enriched; 2 duplicates skipped and `max_pages=3` reached | 16.4s |
| `9tcpkxdACVfWITUAH` | `admin`, 40 results, 2 pages, no proxy | 40 unique, 40 enriched | 14.5s |
| `8fMULTQkWNyliTsha` | `software` in Bangalore, 30 results, 2 pages, no proxy | 30 unique, 30 enriched; 5 duplicates skipped | 11.2s |
| `qzcZRCZwQn09SpJGg` | Mumbai, 30 results, 2 pages, no proxy | 30 unique, 30 enriched | 11.7s |
| `kJ9VyNGepS1W37yVK` | IT software category `startUrl`, 40 results, 2 pages, no proxy | 40 unique, 40 enriched | 13.8s |
| `unlb3jE3ZI6wpxs2w` | `software`, 30 results, 1 page, no proxy | 20 unique, 20 enriched; `max_pages=1` cap warning observed | 13.9s |
| `Vmxcgad6lQvgcHlkG` | `software`, 20 results, 3 pages, Apify Proxy (`useApifyProxy: true`) | FAILED, HTTP 403 on all 3 attempts, 0 records | 16.0s |
| `k8ezZePACyds4GKtR` | `software`, 20 results, 3 pages, Apify Proxy `RESIDENTIAL` group | 20 unique, 20 enriched | 14.9s |

The datacenter Apify Proxy run received HTTP 403 on listing page 1 for `chrome`, `chrome142`, and `chrome131`. Explicit `apifyProxyGroups: ["RESIDENTIAL"]` succeeded. Build `1.0.7` changed the input schema default to `{"useApifyProxy": true, "apifyProxyGroups": ["RESIDENTIAL"]}`. A cloud run with empty input `{}` on build `1.0.7` (`vuYUhgA800vmpTkPL`) succeeded with 20 unique, 20 enriched records in 12.8s, and its stored INPUT confirmed the residential proxy default was applied. Custom proxy URLs were not tested because no custom proxy endpoint was available.
