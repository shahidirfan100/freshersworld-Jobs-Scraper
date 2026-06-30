## Selected API

- Endpoint: `https://www.freshersworld.com/jobs/category/<category>-job-vacancies?limit=20&offset=<offset>&sort-by-order=true`
- Method: GET
- Auth: None
- Pagination: `limit` and `offset` query parameters
- Fields available: job_id, job_display_url, title, company, company logo, location, salary, experience, qualification, job badge/type, description excerpt, posted text, valid-through/last-date text when present
- Detail fields available when `collectDetails` is true: full description HTML/text, structured date posted, valid-through date, employment type, industry, skills, and about-company text
- Fields currently missing in actor: stable `job_id`, `source_page`, `source_offset`, `source_url`, `is_featured`, `is_hot_job`, `description_snippet`, `about_company`
- Field count: 23 output fields vs 14 documented legacy fields

## Discovery Notes

- URLScan search found public Freshersworld scans. The latest 2026 scan returned a 403 page. Older successful scans were listed but full result access was gated anonymously in this environment.
- Live page inspection found no `__NEXT_DATA__` payload and no job-search JSON endpoint.
- `script[type="application/ld+json"]` on listing pages contains page/breadcrumb metadata, not job records.
- Freshersworld JavaScript exposes suggestion/user endpoints such as `/site/keyword`, `/site/cities`, `/site/svgcreation`, and `/site/Ajax_DigitalKitesV1`; these do not return job listing records.
- `https://api.freshersworld.com` exists but returns `401 Unauthorized` for tested public job/search paths, including app-like headers.
- The AJAX listing URL is replayable with plain HTTP requests through `gotScraping`. Page 1 returns the full listing page, and later offsets return compact listing fragments with the same job card structure.
- Detail-page script inspection found apply/login/save/status endpoints only (`/Get_Job_Apply_Status`, `/site/ajax_check_applied_jobs`, `/user/LoggedInJobApplyAjax`, and related user routes). No public description-only endpoint was confirmed.
- Tested likely description/detail routes such as `/jobs/detail/<id>`, `/site/jobdetails/<id>`, `/site/jobDetails?job_id=<id>`, and `/site/jobDescription?job_id=<id>`; they returned 404. `/user/job_application/<id>` returned 500 without an authenticated application flow.

## Rejected Candidates

- `https://api.freshersworld.com/*`: rejected because public requests returned 401 and no stable anonymous job path was confirmed.
- `/site/keyword` and `/site/cities`: rejected because they return autocomplete arrays only, not jobs.
- `/site/svgcreation` and `/site/Ajax_DigitalKitesV1`: rejected because they return UI assets or empty/irrelevant content.
- Detail-page JSON-LD: rejected as the primary source because it requires one request per job and falls back into page-level extraction. The selected listing endpoint is faster and supports offset pagination.
- Public detail endpoints: rejected because no replayable anonymous endpoint returned complete job descriptions.

## Implementation Notes

- The actor stays fully HTTP-based and does not use Playwright.
- The code removes empty/null values before pushing records.
- Duplicate records are skipped using `job_id`, then URL, then a title/company/location fallback.
- When `collectDetails` is true, the actor enriches saved records from each job detail page because full descriptions are not present in the listing endpoint and no separate public detail API was found.
