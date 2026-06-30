import { Actor, log } from 'apify';
import { load as cheerioLoad } from 'cheerio';
import { Dataset } from 'crawlee';
import { gotScraping } from 'got-scraping';

const BASE_URL = 'https://www.freshersworld.com';
const JOBS_PER_PAGE = 20;

const CATEGORY_BY_KEYWORD = {
    software: 'it-software',
    it: 'it-software',
    developer: 'it-software',
    engineer: 'it-software',
    tech: 'it-software',
    java: 'it-software',
    python: 'it-software',
    analyst: 'analyst-analytics',
    mba: 'mba',
    admin: 'others',
    bpo: 'bpo',
    core: 'core-technical',
    mechanical: 'core-technical',
    electrical: 'core-technical',
    civil: 'core-technical',
    internship: 'internship',
    intern: 'internship',
    diploma: 'diploma',
    teaching: 'teaching',
    pharma: 'pharma',
    bank: 'bank',
    walkin: 'walkin',
    'walk-in': 'walkin',
    'part time': 'part-time',
    health: 'health-care',
    retail: 'retail',
    hr: 'mba',
    marketing: 'mba',
    sales: 'mba',
    finance: 'finance',
    startup: 'startup',
};

await Actor.init();

const normalizeText = (value) => String(value || '').replace(/\s+/g, ' ').trim();

const toAbs = (href, base = BASE_URL) => {
    if (!href) return '';
    try {
        return new URL(href, base).href;
    } catch {
        return '';
    }
};

const cleanRecord = (record) => Object.fromEntries(
    Object.entries(record)
        .map(([key, value]) => [key, typeof value === 'string' ? normalizeText(value) : value])
        .filter(([, value]) => value !== null && value !== undefined && value !== ''),
);

const numberFromInput = (value, fallback, min = 1) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(min, Math.floor(parsed)) : fallback;
};

const slugify = (value) => normalizeText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const buildStartUrl = ({ keyword, location, category, startUrl, url }) => {
    if (startUrl) return startUrl;
    if (url) return url;

    if (category) {
        return `${BASE_URL}/jobs/category/${slugify(category)}-job-vacancies`;
    }

    if (keyword) {
        const lowerKeyword = normalizeText(keyword).toLowerCase();
        const match = Object.entries(CATEGORY_BY_KEYWORD)
            .find(([term]) => lowerKeyword.includes(term));
        const categorySlug = match?.[1] || 'it-software';
        return `${BASE_URL}/jobs/category/${categorySlug}-job-vacancies`;
    }

    if (location) {
        return `${BASE_URL}/jobs-in-${slugify(location)}`;
    }

    return `${BASE_URL}/jobs/category/it-software-job-vacancies`;
};

const buildListingUrl = (baseUrl, pageNo) => {
    const parsed = new URL(baseUrl, BASE_URL);
    parsed.searchParams.set('limit', String(JOBS_PER_PAGE));
    parsed.searchParams.set('offset', String((pageNo - 1) * JOBS_PER_PAGE));
    parsed.searchParams.set('sort-by-order', 'true');
    return parsed.href;
};

const extractIconLabel = ($card, iconName) => {
    const icon = $card.find(`img[src*="${iconName}"]`).first();
    if (!icon.length) return '';
    return normalizeText(icon.closest('div, span').parent().text());
};

const extractQualification = ($card) => {
    const educationIcon = $card.find('img[src*="qualification-job.svg"]').first();
    if (educationIcon.length) {
        return normalizeText(educationIcon.closest('.qualification-block').find('.qualifications').text());
    }

    const qualificationBlocks = $card.find('.qualifications').toArray();
    if (qualificationBlocks.length > 1) {
        return normalizeText($card.find('.qualifications').eq(1).text());
    }

    const onlyQualification = normalizeText($card.find('.qualifications').first().text());
    return /\b(monthly|lpa|salary|ctc|rs\.?|₹|\d+\s*-\s*\d+)\b/i.test(onlyQualification)
        ? ''
        : onlyQualification;
};

const extractJobCard = ($, card, context) => {
    const $card = $(card);
    const titleNode = $card.find('.seo_title, .job-new-title').first().clone();
    titleNode.find('.title_more, .title_less, [style*="display:none"]').remove();

    const title = normalizeText(titleNode.text());
    const url = toAbs($card.attr('job_display_url') || $card.find('a[href*="/jobs/"]').first().attr('href'));
    const jobId = normalizeText($card.attr('job_id')) || url.match(/-(\d+)(?:[/?#]|$)/)?.[1] || '';
    const badge = normalizeText($card.find('.job-type-icon').first().text());
    const descriptionText = normalizeText($card.find('.desc').first().text());
    const location = normalizeText($card.find('.job-location').first().text());
    const qualification = extractQualification($card);
    const experience = normalizeText($card.find('.experience').first().text());
    const salary = extractIconLabel($card, 'salary-new.svg')
        .replace(/^salary\s*range\s*:/i, '')
        .replace(/\bLast Date\b.*$/i, '')
        .trim();
    const lastDate = extractIconLabel($card, 'date')
        .replace(/^last date/i, '')
        .trim();
    const postedText = normalizeText($card.find('.job_posted_on').parent().text());
    const datePosted = postedText.replace(/^posted:\s*/i, '').trim();

    return cleanRecord({
        job_id: jobId,
        title,
        company: $card.find('.company-name').first().text(),
        company_logo: toAbs($card.find('img.company-logo').first().attr('src')),
        location,
        salary,
        experience,
        qualification,
        job_type: badge,
        is_featured: /featured/i.test(badge),
        is_hot_job: /hot/i.test(badge),
        description_text: descriptionText,
        date_posted: datePosted,
        valid_through: lastDate,
        apply_link: url,
        url,
        source_page: context.pageNo,
        source_offset: context.offset,
        source_url: context.sourceUrl,
        _source: 'freshersworld.com',
    });
};

const extractJobs = (html, context) => {
    const $ = cheerioLoad(html);
    return $('.job-container')
        .toArray()
        .map((card) => extractJobCard($, card, context))
        .filter((item) => item.title && item.url);
};

const fetchListingPage = async (url, proxyUrl) => {
    const response = await gotScraping.get(url, {
        proxyUrl,
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            Referer: BASE_URL,
            'X-Requested-With': 'XMLHttpRequest',
        },
        timeout: { request: 30000 },
        retry: { limit: 2 },
    });

    return response.body;
};

async function main() {
    try {
        const input = (await Actor.getInput()) || {};
        const {
            keyword = '',
            location = '',
            category = '',
            experience = '',
            qualification = '',
            startUrl = '',
            url = '',
            proxyConfiguration,
        } = input;

        const resultsWanted = numberFromInput(input.results_wanted, 20);
        const maxPages = numberFromInput(input.max_pages, 10);
        const baseSearchUrl = buildStartUrl({ keyword, location, category, experience, qualification, startUrl, url });
        const proxyConf = proxyConfiguration
            ? await Actor.createProxyConfiguration({ ...proxyConfiguration })
            : undefined;

        const seen = new Set();
        let totalSaved = 0;
        let totalDuplicates = 0;
        const collectedItems = [];

        log.info(`Starting Freshersworld extraction. Target: ${resultsWanted} results, max ${maxPages} pages.`);

        for (let pageNo = 1; pageNo <= maxPages && totalSaved < resultsWanted; pageNo++) {
            const listingUrl = buildListingUrl(baseSearchUrl, pageNo);
            const proxyUrl = proxyConf ? await proxyConf.newUrl() : undefined;

            const html = await fetchListingPage(listingUrl, proxyUrl);
            const pageItems = extractJobs(html, {
                pageNo,
                offset: (pageNo - 1) * JOBS_PER_PAGE,
                sourceUrl: listingUrl,
            });

            if (!pageItems.length) {
                log.info(`No jobs found on page ${pageNo}. Stopping.`);
                break;
            }

            const uniqueItems = [];
            for (const item of pageItems) {
                const dedupeKey = item.job_id || item.url || `${item.title}|${item.company}|${item.location}`;
                if (seen.has(dedupeKey)) continue;
                seen.add(dedupeKey);
                uniqueItems.push(item);
            }
            totalDuplicates += pageItems.length - uniqueItems.length;

            const remaining = resultsWanted - totalSaved;
            const batch = uniqueItems.slice(0, remaining);

            if (batch.length) {
                collectedItems.push(...batch);
                totalSaved += batch.length;
            }

            if (pageItems.length < JOBS_PER_PAGE) break;
        }

        if (collectedItems.length) {
            await Dataset.pushData(collectedItems);
        }

        log.info(`Finished. Saved ${totalSaved} unique job listings. Duplicates skipped: ${totalDuplicates}.`);
    } finally {
        await Actor.exit();
    }
}

main().catch((error) => {
    log.error(`Fatal error: ${error.message}`);
    process.exit(1);
});
