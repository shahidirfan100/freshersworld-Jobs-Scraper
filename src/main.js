import { Actor, log } from 'apify';
import { load as cheerioLoad } from 'cheerio';
import { Dataset } from 'crawlee';
import { Impit } from 'impit';

const BASE_URL = 'https://www.freshersworld.com';
const JOBS_PER_PAGE = 20;
const REQUEST_TIMEOUT_MS = 90000;
const MAX_ATTEMPTS_PER_PAGE = 5;
const SESSION_ROTATE_AFTER_FAILURES = 2;
const RETRY_BASE_DELAY_MS = 2000;
const RETRY_MAX_DELAY_MS = 20000;
const INTER_PAGE_DELAY_MS = 1500;
const MIN_LISTING_BODY_LENGTH = 5000;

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

const sleep = (ms) => new Promise((resolve) => {
    setTimeout(resolve, ms);
});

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
    if (pageNo <= 1) return parsed.href;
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

const describeUnexpectedPage = (html) => {
    const body = typeof html === 'string' ? html : String(html || '');
    const title = /<title[^>]*>([^<]{0,120})/i.exec(body)?.[1]?.trim() || 'n/a';
    const markers = [];
    if (/captcha/i.test(body)) markers.push('captcha');
    if (/access denied/i.test(body)) markers.push('access-denied');
    if (/just a moment/i.test(body)) markers.push('challenge');
    if (/internal server error/i.test(body)) markers.push('internal-server-error');
    return `length=${body.length}, title="${title}"${markers.length ? `, markers=${markers.join(',')}` : ''}`;
};

const looksLikeListingPage = (body) => body.includes('job-container')
    || /class="[^"]*jobs-list|id="desktop-job-list"/.test(body);

const createCookieJar = () => {
    const store = new Map();
    return {
        setCookie(cookie, url, cb) {
            try {
                const [pair] = String(cookie || '').split(';');
                const separator = pair.indexOf('=');
                if (separator > 0) {
                    const name = pair.slice(0, separator).trim();
                    const value = pair.slice(separator + 1).trim();
                    if (/max-age=0|expires=thu, 01 jan 1970/i.test(cookie)) {
                        store.delete(name);
                    } else if (name) {
                        store.set(name, value);
                    }
                }
            } catch {
                // Ignore malformed cookies.
            }
            if (cb) cb(null);
        },
        getCookieString() {
            return [...store.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
        },
    };
};

const fetchListingPage = async (url, proxyUrl, cookieJar) => {
    const client = new Impit({
        browser: 'chrome',
        ...(proxyUrl && { proxyUrl }),
        ...(cookieJar && { cookieJar }),
        timeout: REQUEST_TIMEOUT_MS,
    });

    const isPaginated = new URL(url).searchParams.has('offset');
    const response = await client.fetch(url, {
        ...(isPaginated && { headers: { 'x-requested-with': 'XMLHttpRequest' } }),
    });
    const body = await response.text();

    if (!response.ok) {
        const error = new Error(`HTTP ${response.status}`);
        error.statusCode = response.status;
        throw error;
    }

    if (body.length < MIN_LISTING_BODY_LENGTH && !looksLikeListingPage(body)) {
        const error = new Error(`Server error page delivered with HTTP 200 ${describeUnexpectedPage(body)}`);
        error.statusCode = 502;
        throw error;
    }

    return body;
};

const TEMPORARY_ERROR_CODES = new Set([
    'ETIMEDOUT',
    'ECONNRESET',
    'ECONNREFUSED',
    'EPIPE',
    'EAI_AGAIN',
    'ERR_SOCKET_CONNECTION_TIMEOUT',
]);

const isTemporaryFailure = (error) => {
    const status = error?.statusCode || error?.response?.statusCode;
    if (status) return status === 429 || status >= 500;
    const code = error?.code || error?.cause?.code;
    if (TEMPORARY_ERROR_CODES.has(code)) return true;
    const message = `${error?.cause?.message || ''} ${error?.message || ''}`;
    return /timeout|socket hang up|network|connection|unexpected.?eof|close_notify|tls|reset by peer/i.test(message);
};

const retryDelayMs = (error, attempt) => {
    const retryAfter = Number(error?.response?.headers?.['retry-after']);
    if (Number.isFinite(retryAfter) && retryAfter > 0) {
        return Math.min(retryAfter * 1000, RETRY_MAX_DELAY_MS);
    }
    const backoff = RETRY_BASE_DELAY_MS * 2 ** (attempt - 1);
    const jitter = Math.random() * 1000;
    return Math.min(backoff + jitter, RETRY_MAX_DELAY_MS);
};

const failureReason = (error) => {
    const status = error?.statusCode || error?.response?.statusCode;
    if (status) return `HTTP ${status}`;
    const code = error?.code || error?.cause?.code;
    const message = error?.cause?.message || error?.message;
    return code ? `${code}: ${message}` : message;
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

        const cookieJar = createCookieJar();
        const runId = Math.random().toString(36).slice(2, 10);
        let sessionSlot = 0;
        let failuresOnSlot = 0;

        const resolveProxyUrl = async () => {
            if (!proxyConf) return undefined;
            const sessionId = `fw-${runId}-${sessionSlot}`;
            try {
                return await proxyConf.newUrl(sessionId);
            } catch {
                return proxyConf.newUrl();
            }
        };

        const registerProxyFailure = () => {
            failuresOnSlot += 1;
            if (failuresOnSlot >= SESSION_ROTATE_AFTER_FAILURES) {
                sessionSlot += 1;
                failuresOnSlot = 0;
            }
        };

        const fetchPageWithRetry = async (listingUrl, pageNo) => {
            for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_PAGE; attempt++) {
                const proxyUrl = await resolveProxyUrl();
                try {
                    return await fetchListingPage(listingUrl, proxyUrl, cookieJar);
                } catch (error) {
                    if (attempt >= MAX_ATTEMPTS_PER_PAGE || !isTemporaryFailure(error)) throw error;
                    registerProxyFailure();
                    const delay = retryDelayMs(error, attempt);
                    log.warning(`Page ${pageNo} request failed (attempt ${attempt}/${MAX_ATTEMPTS_PER_PAGE}): ${failureReason(error)}. Retrying in ${Math.round(delay / 1000)}s.`);
                    await sleep(delay);
                }
            }
            throw new Error(`Page ${pageNo} exhausted retries`);
        };

        const seen = new Set();
        let totalSaved = 0;
        let totalDuplicates = 0;

        log.info(`Starting Freshersworld extraction. Target: ${resultsWanted} results, max ${maxPages} pages.`);

        for (let pageNo = 1; pageNo <= maxPages && totalSaved < resultsWanted; pageNo++) {
            const listingUrl = buildListingUrl(baseSearchUrl, pageNo);

            let html;
            try {
                html = await fetchPageWithRetry(listingUrl, pageNo);
            } catch (error) {
                log.warning(`Page ${pageNo} could not be fetched after retries (${failureReason(error)}). Continuing with ${totalSaved} saved jobs.`);
                break;
            }

            const pageItems = extractJobs(html, {
                pageNo,
                offset: (pageNo - 1) * JOBS_PER_PAGE,
                sourceUrl: listingUrl,
            });

            if (!pageItems.length) {
                if (pageNo === 1) {
                    log.warning(`Page 1 returned no job cards (${describeUnexpectedPage(html)}).`);
                } else {
                    log.info(`No jobs found on page ${pageNo}. Stopping.`);
                }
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
                await Dataset.pushData(batch);
                totalSaved += batch.length;
                log.info(`Saved ${batch.length} jobs from page ${pageNo}. Total: ${totalSaved}/${resultsWanted}.`);
            }

            if (pageItems.length < JOBS_PER_PAGE) break;
            if (pageNo < maxPages && totalSaved < resultsWanted) {
                await sleep(INTER_PAGE_DELAY_MS);
            }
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
