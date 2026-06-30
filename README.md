# Freshersworld Jobs Scraper

Extract job listings from Freshersworld.com for fresher hiring research and career data analysis. Collect structured data including titles, companies, locations, salary ranges, qualifications, experience, posting age, job IDs, and source URLs.

## Features

- **Job extraction** - Collect freshers and graduate job openings.
- **Flexible inputs** - Use keywords, cities, categories, or a direct URL.
- **Clean records** - Empty values and duplicate jobs are skipped.
- **Pagination support** - Gather more listings by setting result and page limits.
- **Rich fields** - Get job IDs, company details, badges, salaries, and source tracking.

## Use Cases

### Recruitment Research
Track active fresher hiring across companies, cities, and job categories.

### Job Market Analysis
Compare salaries, experience requirements, and qualification trends across Indian fresher roles.

---

## Input Parameters

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `startUrl` | String | No | - | Direct page URL. |
| `keyword` | String | No | `software` | Job keyword. |
| `location` | String | No | - | City or region. |
| `results_wanted` | Integer | No | `20` | Jobs to save. |
| `max_pages` | Integer | No | `10` | Pages to check. |
| `proxyConfiguration` | Object | No | Apify Proxy | Proxy settings. |

---

## Output Data

| Field | Type | Description |
|-------|------|-------------|
| `job_id` | String | Job identifier. |
| `title` | String | Job title. |
| `company` | String | Company name. |
| `company_logo` | String | Company logo URL. |
| `location` | String | Job location. |
| `salary` | String | Salary range or pay information. |
| `experience` | String | Required experience. |
| `qualification` | String | Education requirement. |
| `job_type` | String | Listing badge. |
| `is_featured` | Boolean | Whether the listing is featured. |
| `is_hot_job` | Boolean | Whether the listing is marked hot. |
| `description_text` | String | Listing description excerpt. |
| `date_posted` | String | Posted age. |
| `apply_link` | String | Application URL. |
| `url` | String | Original job URL. |
| `source_page` | Integer | Page number. |
| `source_offset` | Integer | Listing offset. |
| `source_url` | String | Source listing URL. |

---

## Usage Examples

### Collect Software Jobs

```json
{
    "keyword": "software",
    "results_wanted": 20
}
```

### Collect Jobs in a City

```json
{
    "location": "Bangalore",
    "results_wanted": 50,
    "max_pages": 5
}
```

### Direct Category URL

```json
{
    "startUrl": "https://www.freshersworld.com/jobs/category/it-software-job-vacancies",
    "results_wanted": 100
}
```

---

## Sample Output

```json
{
    "job_id": "2908222",
    "title": "Internship Jobs Opening in Lumins Smart Lighting Solutions LLP at Vasai, Mumbai, Mumbai Suburbs",
    "company": "Lumins Smart Lighting Solutions LLP",
    "location": "Mumbai, Mumbai Suburbs",
    "salary": "5000 - 10000 Monthly",
    "experience": "0 Years",
    "qualification": "BE/B.Tech Electrical, IoT",
    "job_type": "HOT JOB",
    "is_hot_job": true,
    "description_text": "Apply to Internship Jobs in Lumins Smart Lighting Soluti...",
    "date_posted": "14 days ago",
    "url": "https://www.freshersworld.com/jobs/internship-jobs-opening-in-lumins-smart-lighting-solutions-llp-at-vasai-mumbai-mumbai-suburbs-2908222"
}
```

---

## Frequently Asked Questions

### Can I collect multiple pages?
Yes, set `results_wanted` and `max_pages` to control collection size.

### Can I use a specific Freshersworld URL?
Yes, pass a category or location page in `startUrl`.

### Are duplicates removed?
Yes, records are deduplicated by job ID, URL, and fallback job details.

---

## Legal Notice

This actor is designed for legitimate data collection purposes. Users are responsible for complying with Freshersworld.com's terms of service and applicable laws.
