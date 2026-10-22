import { Actor, log } from 'apify';
import { load as cheerioLoad } from 'cheerio';
import { Impit } from 'impit';

const BASE_URL = 'https://www.freshersworld.com';
const PAGE_SIZE = 20;
const DEFAULT_KEYWORD = 'software';
const REQUEST_TIMEOUT_MS = 90000;
const MAX_ATTEMPTS = 3;
const DETAIL_ATTEMPTS = 3;
const DETAIL_CONCURRENCY = 4;
const SESSION_ROTATE_AFTER_FAILURES = 2;
const RETRY_BASE_DELAY_MS = 1500;
const RETRY_MAX_DELAY_MS = 15000;
const INTER_PAGE_DELAY_MS = 1000;
const MAX_DESCRIPTION_LENGTH = 20000;
const MAX_DESCRIPTION_HTML_LENGTH = 200000;
const MAX_DETAIL_HTML_LENGTH = 4000000;
const PROFILES = ['chrome', 'chrome142', 'chrome131', 'firefox', 'firefox144', 'ios18'];

const LOCATION_ALIASES = new Map([
    ['bengaluru', 'bangalore'],
    ['bombay', 'mumbai'],
    ['madras', 'chennai'],
    ['calcutta', 'kolkata'],
    ['gurugram', 'gurgaon'],
    ['mysuru', 'mysore'],
    ['mangaluru', 'mangalore'],
    ['vizag', 'visakhapatnam'],
    ['cochin', 'kochi'],
    ['ernakulam', 'kochi'],
    ['new-delhi', 'delhi'],
    ['delhi-ncr', 'delhi'],
    ['navi-mumbai', 'mumbai'],
]);

const TEMPORARY_ERROR_CODES = new Set([
    'ETIMEDOUT',
    'ECONNRESET',
    'ECONNREFUSED',
    'EPIPE',
    'EAI_AGAIN',
    'ERR_SOCKET_CONNECTION_TIMEOUT',
]);

const BLOCK_MARKERS = [
    [/<title>\s*403 Forbidden/i, 'edge 403 block'],
    [/awselb/i, 'edge load balancer block'],
    [/Access Denied/i, 'access denied page'],
    [/Just a moment\.\.\./i, 'javascript challenge'],
    [/Attention Required! \| Cloudflare/i, 'cloudflare challenge'],
    [/Pardon Our Interruption/i, 'bot challenge'],
    [/Please verify you are a human/i, 'human verification'],
    [/Request unsuccessful\. Incapsula/i, 'incapsula block'],
];

const normalizeText = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

const cleanString = (value) => (typeof value === 'string' ? value.trim() : '');

const positiveInt = (value, fallback) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : fallback;
};

const sleep = (ms) => new Promise((resolve) => {
    setTimeout(resolve, ms);
});

const slugify = (value) => normalizeText(value)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const toAbsoluteUrl = (href, base = BASE_URL) => {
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

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const asArray = (value) => {
    if (Array.isArray(value)) return value;
    return value === null || value === undefined ? [] : [value];
};

const formatSalary = (baseSalary) => {
    if (!baseSalary) return '';
    const value = baseSalary.value ?? baseSalary;
    if (typeof value === 'number') return normalizeText(`${baseSalary.currency || ''} ${value}`);
    if (typeof value === 'string') return normalizeText(value);
    if (!isPlainObject(value)) return '';

    const { minValue, maxValue, value: single, unitText } = value;
    const amount = minValue && maxValue
        ? `${minValue} - ${maxValue}`
        : String(single ?? minValue ?? maxValue ?? '');
    return normalizeText([baseSalary.currency, amount, unitText].filter(Boolean).join(' '));
};

const formatExperience = (months) => {
    if (!Number.isFinite(months)) return '';
    return months === 0 ? 'Fresher' : `${months} months`;
};

const describeMode = ({ startUrl, keyword, location }) => {
    if (startUrl) return 'start URL';
    if (keyword && location) return 'keyword and location';
    if (keyword) return 'keyword';
    return 'location';
};

const stripTags = (value) => String(value).replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ');

const htmlToText = (html) => {
    if (!html) return '';

    const raw = String(html);
    if (raw.length > MAX_DESCRIPTION_HTML_LENGTH) {
        return normalizeText(stripTags(raw)).slice(0, MAX_DESCRIPTION_LENGTH);
    }

    try {
        return normalizeText(cheerioLoad(raw).text());
    } catch {
        return normalizeText(stripTags(raw));
    }
};

const createCookieJar = () => {
    const store = new Map();
    return {
        setCookie(cookie, url, callback) {
            const [pair] = String(cookie || '').split(';');
            const separator = pair.indexOf('=');
            if (separator > 0) {
                const name = pair.slice(0, separator).trim();
                const value = pair.slice(separator + 1).trim();
                if (/max-age=0|expires=thu, 01 jan 1970/i.test(cookie) || !value) {
                    store.delete(name);
                } else {
                    store.set(name, value);
                }
            }
            if (typeof callback === 'function') callback(null);
        },
        getCookieString() {
            return [...store.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
        },
    };
};

const createSession = ({ proxyConfiguration, runId }) => {
    const cookieJar = createCookieJar();
    const clients = new Map();
    const proxyUrls = new Map();
    let profileIndex = 0;
    let slot = 0;
    let failuresOnSlot = 0;

    const currentProfile = () => PROFILES[profileIndex % PROFILES.length];

    const resolveProxyUrl = async () => {
        if (!proxyConfiguration) return undefined;
        if (proxyUrls.has(slot)) return proxyUrls.get(slot);

        let proxyUrl;
        try {
            proxyUrl = await proxyConfiguration.newUrl(`fw-${runId}-${slot}`);
        } catch {
            try {
                proxyUrl = await proxyConfiguration.newUrl();
            } catch (error) {
                log.warning(`Proxy unavailable, continuing without it: ${error.message}`);
                proxyUrl = undefined;
            }
        }
        proxyUrls.set(slot, proxyUrl);
        return proxyUrl;
    };

    const getClient = async () => {
        const profile = currentProfile();
        const key = `${profile}|${slot}`;

        if (!clients.has(key)) {
            const proxyUrl = await resolveProxyUrl();
            clients.set(key, new Impit({
                browser: profile,
                timeout: REQUEST_TIMEOUT_MS,
                cookieJar,
                ...(proxyUrl ? { proxyUrl } : {}),
            }));
        }

        return { client: clients.get(key), profile };
    };

    const noteFailure = (error) => {
        failuresOnSlot += 1;
        const blocked = error?.blocked === true;
        if (blocked || failuresOnSlot >= SESSION_ROTATE_AFTER_FAILURES) {
            slot += 1;
            failuresOnSlot = 0;
            if (blocked) profileIndex += 1;
        }
    };

    return {
        getClient,
        noteFailure,
        describe: () => `${currentProfile()} profile, session ${slot}`,
    };
};

const detectBlock = (body) => {
    for (const [pattern, reason] of BLOCK_MARKERS) {
        if (pattern.test(body)) return reason;
    }
    if (body.length < 5000 && /500 Internal Server Error/i.test(body)) return 'origin 500 page';
    return '';
};

const isTemporaryError = (error) => {
    if (error?.retryable === false) return false;
    if (error?.retryable === true || error?.blocked) return true;

    const status = error?.statusCode;
    if (status) return status === 403 || status === 408 || status === 425 || status === 429 || status >= 500;

    const code = error?.code || error?.cause?.code;
    if (TEMPORARY_ERROR_CODES.has(code)) return true;

    const message = `${error?.cause?.message || ''} ${error?.message || ''}`;
    return /timeout|timed out|socket hang up|network|connection|unexpected.?eof|close_notify|tls|reset by peer|dns/i.test(message);
};

const parseRetryAfter = (value) => {
    if (!value) return 0;
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
    const date = Date.parse(value);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
    return 0;
};

const retryDelayMs = (error, attempt) => {
    const retryAfter = parseRetryAfter(error?.retryAfter);
    if (retryAfter > 0) return Math.min(retryAfter, RETRY_MAX_DELAY_MS);

    const backoff = RETRY_BASE_DELAY_MS * 2 ** (attempt - 1);
    const jitter = Math.floor(Math.random() * 750);
    return Math.min(backoff + jitter, RETRY_MAX_DELAY_MS);
};

const failureReason = (error) => {
    const code = error?.code || error?.cause?.code;
    const message = error?.cause?.message || error?.message || 'unknown error';
    const status = error?.statusCode;

    if (status && status !== 200) return `HTTP ${status}`;
    if (message && !/^HTTP \d+$/.test(message)) {
        return code ? `${code}: ${message}` : String(message).slice(0, 180);
    }
    if (status) return `HTTP ${status}`;
    return code ? `${code}: ${message}` : String(message).slice(0, 180);
};

const validateListing = (response, body) => {
    if (!response.ok) {
        const retryable = response.status === 403 || response.status === 408 || response.status === 425
            || response.status === 429 || response.status >= 500;
        return {
            ok: false,
            retryable,
            blocked: response.status === 403,
            reason: `HTTP ${response.status}`,
        };
    }

    const block = detectBlock(body);
    if (block) return { ok: false, retryable: true, blocked: true, reason: block };

    if (!/job_id="|job_display_url=|"@type"\s*:\s*"ItemList"/i.test(body)) {
        return { ok: false, retryable: true, reason: 'listing content not found' };
    }

    return { ok: true };
};

const validateDetail = (response, body) => {
    if (!response.ok) {
        const retryable = response.status === 403 || response.status === 408 || response.status === 425
            || response.status === 429 || response.status >= 500;
        return {
            ok: false,
            retryable,
            blocked: response.status === 403,
            reason: `HTTP ${response.status}`,
        };
    }

    const block = detectBlock(body);
    if (block) return { ok: false, retryable: true, blocked: true, reason: block };

    if (/JobPosting|job-part-head|job-detail-section|job-desc/i.test(body)) return { ok: true };

    return { ok: false, retryable: false, reason: 'detail content not found' };
};

const fetchWithRecovery = async (session, url, { headers, validate, label, maxAttempts, quiet = false }) => {
    let lastError;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            const { client, profile } = await session.getClient();
            const response = await client.fetch(url, headers ? { headers } : undefined);
            const body = await response.text();
            const verdict = validate(response, body);

            if (verdict.ok) return { body, response, profile };

            const error = new Error(verdict.reason || `HTTP ${response.status}`);
            error.statusCode = response.status;
            error.blocked = verdict.blocked === true;
            error.retryable = verdict.retryable !== false;
            error.retryAfter = response.headers.get('retry-after');
            lastError = error;
        } catch (error) {
            lastError = error;
        }

        const canRetry = isTemporaryError(lastError);
        if (!canRetry || attempt >= maxAttempts) break;

        session.noteFailure(lastError);
        const delay = retryDelayMs(lastError, attempt);
        const message = `${label} failed (attempt ${attempt}/${maxAttempts}): ${failureReason(lastError)}. `
            + `Next try with ${session.describe()} in ${(delay / 1000).toFixed(1)}s.`;
        if (quiet) log.debug(message);
        else log.warning(message);
        await sleep(delay);
    }

    throw lastError;
};

const collectJsonLd = ($) => {
    const objects = [];

    $('script[type="application/ld+json"]').each((_, element) => {
        const raw = $(element).text();
        if (!raw) return;
        try {
            const parsed = JSON.parse(raw);
            const entries = Array.isArray(parsed) ? parsed : asArray(parsed['@graph'] || parsed);
            objects.push(...entries.filter(isPlainObject));
        } catch (error) {
            log.debug(`Skipping malformed JSON-LD block: ${error.message}`);
        }
    });

    return objects;
};

const hasType = (object, type) => asArray(object?.['@type'])
    .some((entry) => String(entry).toLowerCase() === type.toLowerCase());

const findJobPosting = ($) => collectJsonLd($).find((object) => hasType(object, 'JobPosting'));

const findItemList = ($) => collectJsonLd($).find((object) => hasType(object, 'ItemList'));

const parseRecordTotal = ($) => {
    const bodyText = normalizeText($('body').text());
    const range = bodyText.match(/Showing\s+[\d,]+\s*-\s*[\d,]+\s+of\s+([\d,]+)/i);
    if (range) return Number(range[1].replace(/,/g, ''));

    const title = normalizeText($('title').text());
    const titleTotal = title.match(/^([\d,]+)\s+/);
    if (titleTotal) return Number(titleTotal[1].replace(/,/g, ''));

    return null;
};

const idFromUrl = (url) => {
    const match = String(url || '').match(/-(\d+)(?:[/?#]|$)/);
    return match?.[1] || '';
};

const extractCardTitle = ($card) => {
    const node = $card.find('.seo_title, .job-new-title').first().clone();
    node.find('.title_more, .title_less, [style*="display:none"]').remove();
    return normalizeText(node.text());
};

const extractCardFieldByIcon = ($, $card, iconName) => {
    const block = $card.find('.qualification-block')
        .filter((_, element) => $(element).find(`img[src*="${iconName}"]`).length > 0)
        .first();
    if (!block.length) return '';
    return normalizeText(block.find('.qualifications').text());
};

const extractCard = ($, element) => {
    const $card = $(element);
    const url = toAbsoluteUrl($card.attr('job_display_url') || $card.find('a[href*="/jobs/"]').first().attr('href'));
    const jobId = normalizeText($card.attr('job_id')) || idFromUrl(url);
    const badge = normalizeText($card.find('.job-type-icon').first().text());
    const salary = extractCardFieldByIcon($, $card, 'salary-new.svg');
    const qualification = extractCardFieldByIcon($, $card, 'qualification-job.svg');
    const posted = normalizeText($card.find('.ago-text').first().text())
        || normalizeText($card.find('.job_posted_on').parent().text()).replace(/^posted:\s*/i, '');

    return cleanRecord({
        job_id: jobId,
        title: extractCardTitle($card),
        company: $card.find('.company-name').first().text(),
        company_logo: toAbsoluteUrl($card.find('img.company-logo').first().attr('src')),
        location: $card.find('.job-location').first().text(),
        salary,
        experience: $card.find('.experience').first().text(),
        qualification,
        job_type: badge,
        is_featured: /featured/i.test(badge),
        is_hot_job: /hot/i.test(badge),
        description_text: $card.find('.desc').first().text(),
        date_posted: posted,
        apply_link: url,
        url,
    });
};

const extractItemList = ($) => {
    const list = findItemList($);
    if (!list) return [];

    return asArray(list.itemListElement)
        .map((entry) => {
            const url = toAbsoluteUrl(entry?.url || entry?.item?.url);
            return cleanRecord({
                job_id: idFromUrl(url),
                title: entry?.name || entry?.item?.name,
                url,
                apply_link: url,
            });
        })
        .filter((item) => item.url);
};

const extractJobLinks = ($) => {
    const items = [];
    const seen = new Set();

    $('a[href*="/jobs/"]').each((_, element) => {
        const url = toAbsoluteUrl($(element).attr('href'));
        if (!url || !/-\d+(?:[/?#]|$)/.test(url) || seen.has(url)) return;
        seen.add(url);
        items.push(cleanRecord({
            job_id: idFromUrl(url),
            title: $(element).text(),
            url,
            apply_link: url,
        }));
    });

    return items;
};

const parseListingPage = (html) => {
    const $ = cheerioLoad(html);
    const total = parseRecordTotal($);

    let items = $('.job-container[job_id], .job-container[job_display_url]')
        .toArray()
        .map((element) => extractCard($, element))
        .filter((item) => item.title && item.url);

    if (!items.length) items = extractItemList($);
    if (!items.length) items = extractJobLinks($);

    return { items: items.filter((item) => item.title && item.url), total };
};

const readDetailPairs = ($) => {
    const pairs = new Map();

    $('.job-part-head').each((_, element) => {
        const key = normalizeText($(element).text()).toLowerCase().replace(/[^a-z0-9]+/g, '');
        const value = normalizeText($(element).next('.job-part-detail').text());
        if (key && value) pairs.set(key, value);
    });

    return pairs;
};

const parseJobDetail = (html) => {
    const $ = cheerioLoad(html);
    const posting = findJobPosting($);
    const pairs = readDetailPairs($);
    const skills = $('.skills-detail .elig_pos a')
        .toArray()
        .map((element) => normalizeText($(element).text()))
        .filter(Boolean);
    const aboutCompany = normalizeText(
        $('.about-company-block .about-section').first().text()
        || $('.about-company-block').first().text(),
    ).replace(/^About Company\s*/i, '');
    const description = htmlToText(posting?.description || $('.job-desc').first().html())
        .slice(0, MAX_DESCRIPTION_LENGTH);
    const organization = posting?.hiringOrganization || {};
    const identifier = posting?.identifier || {};
    const locations = asArray(posting?.jobLocation);
    const address = locations[0]?.address || {};
    const months = Number(posting?.experienceRequirements?.monthsOfExperience);

    const detail = cleanRecord({
        job_id: identifier?.value,
        title: posting?.title,
        company: organization?.name,
        location: address?.addressLocality,
        salary: formatSalary(posting?.baseSalary),
        experience: formatExperience(months),
        qualification: pairs.get('education') || posting?.qualifications,
        job_category: pairs.get('jobcategory'),
        employment_type: pairs.get('employmenttype') || posting?.employmentType,
        skills: skills.join(', ') || pairs.get('skills'),
        industry: posting?.industry || pairs.get('industry'),
        description_text: description,
        company_description: aboutCompany,
        hiring_process: pairs.get('hiringprocess'),
        who_can_apply: pairs.get('whocanapply'),
        locality: pairs.get('localityaddress'),
        state: pairs.get('state') || address?.addressRegion,
        country: pairs.get('country') || address?.addressCountry,
        date_posted_iso: posting?.datePosted,
        valid_through: posting?.validThrough,
    });

    return Object.keys(detail).length ? detail : null;
};

const mergeJob = (card, detail) => {
    if (!detail) return { ...card, detail_enriched: false };

    const merged = { ...card };
    const cardPreferred = new Set(['job_id', 'location', 'salary', 'experience', 'date_posted', 'company_logo']);

    for (const [key, value] of Object.entries(detail)) {
        if (value === null || value === undefined || value === '') continue;
        if (cardPreferred.has(key) && merged[key]) continue;
        merged[key] = value;
    }

    return { ...merged, detail_enriched: true };
};

const buildSearchUrl = ({ startUrl, keyword, location }) => {
    if (startUrl) {
        const parsed = new URL(startUrl, BASE_URL);
        if (!/(^|\.)freshersworld\.com$/i.test(parsed.hostname)) {
            throw new Error('startUrl must point to freshersworld.com');
        }
        return parsed.href;
    }

    const keywordSlug = keyword ? slugify(keyword) : '';
    const locationSlug = location ? (LOCATION_ALIASES.get(slugify(location)) || slugify(location)) : '';

    if (keywordSlug && locationSlug) return `${BASE_URL}/jobs/jobsearch/${keywordSlug}-jobs-in-${locationSlug}`;
    if (keyword) return `${BASE_URL}/jobs/jobsearch?${new URLSearchParams({ keyword })}`;
    if (locationSlug) return `${BASE_URL}/jobs/jobsearch/jobs-in-${locationSlug}`;

    throw new Error('Provide startUrl, keyword, or location');
};

const buildListingUrl = (searchUrl, pageNo) => {
    const url = new URL(searchUrl, BASE_URL);
    url.searchParams.set('limit', String(PAGE_SIZE));
    url.searchParams.set('offset', String((pageNo - 1) * PAGE_SIZE));
    url.searchParams.set('sort-by-order', 'true');
    return url.href;
};

const fetchListingPage = async (session, url, { searchUrl, pageNo }) => {
    const patterns = pageNo > 1
        ? [
            { headers: { 'x-requested-with': 'XMLHttpRequest', referer: searchUrl } },
            { headers: { referer: searchUrl } },
        ]
        : [{ headers: { referer: BASE_URL } }];

    let lastError;

    for (const pattern of patterns) {
        try {
            const { body } = await fetchWithRecovery(session, url, {
                headers: pattern.headers,
                validate: validateListing,
                label: `Listing page ${pageNo}`,
                maxAttempts: MAX_ATTEMPTS,
            });
            const page = parseListingPage(body);
            if (page.items.length) return page;
            lastError = new Error('listing parsed to zero items');
        } catch (error) {
            lastError = error;
        }
    }

    throw lastError;
};

const fetchJobDetail = async (session, item, referer) => {
    if (!item.url) return null;

    try {
        const { body } = await fetchWithRecovery(session, item.url, {
            headers: { referer },
            validate: validateDetail,
            label: `Job detail ${item.job_id || ''}`.trim(),
            maxAttempts: DETAIL_ATTEMPTS,
            quiet: true,
        });
        if (body.length > MAX_DETAIL_HTML_LENGTH) {
            log.warning(`Skipping oversized detail page for ${item.job_id || item.url} (${body.length} characters).`);
            return null;
        }
        return parseJobDetail(body);
    } catch (error) {
        log.debug(`Detail request failed for ${item.job_id || item.url}: ${failureReason(error)}`);
        return null;
    }
};

const mapWithConcurrency = async (items, limit, worker) => {
    const results = new Array(items.length);
    let cursor = 0;

    const run = async () => {
        while (cursor < items.length) {
            const index = cursor;
            cursor += 1;
            results[index] = await worker(items[index], index);
        }
    };

    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
    return results;
};

const createProxyConfiguration = async (config) => {
    if (!config) return undefined;

    const hasCustomProxyUrls = Array.isArray(config.proxyUrls) && config.proxyUrls.length > 0;
    if (hasCustomProxyUrls) return Actor.createProxyConfiguration(config);
    if (config.useApifyProxy === true && Actor.isAtHome()) return Actor.createProxyConfiguration(config);

    return undefined;
};

const run = async () => {
    const input = (await Actor.getInput()) || {};
    const startUrl = cleanString(input.startUrl) || cleanString(input.url);
    let keyword = cleanString(input.keyword);
    const location = cleanString(input.location);
    const resultsWanted = positiveInt(input.results_wanted, 20);
    const maxPages = positiveInt(input.max_pages, 10);

    if (!startUrl && !keyword && !location) {
        keyword = DEFAULT_KEYWORD;
        log.info(`No search provided. Using the documented default keyword "${DEFAULT_KEYWORD}".`);
    }

    const searchUrl = buildSearchUrl({ startUrl, keyword, location });
    const proxyConfiguration = await createProxyConfiguration(input.proxyConfiguration);
    const session = createSession({
        proxyConfiguration,
        runId: Math.random().toString(36).slice(2, 10),
    });

    const mode = describeMode({ startUrl, keyword, location });
    log.info(`Search mode: ${mode}. Target: ${resultsWanted} listings, up to ${maxPages} pages.`);

    if (resultsWanted > maxPages * PAGE_SIZE) {
        log.warning(`max_pages=${maxPages} limits this run to ${maxPages * PAGE_SIZE} listings.`);
    }

    const seen = new Set();
    let totalSaved = 0;
    let duplicates = 0;
    let totalRecords = null;

    for (let pageNo = 1; pageNo <= maxPages && totalSaved < resultsWanted; pageNo++) {
        const listingUrl = buildListingUrl(searchUrl, pageNo);

        let page;
        try {
            page = await fetchListingPage(session, listingUrl, { searchUrl, pageNo });
        } catch (error) {
            log.warning(`Page ${pageNo} unavailable (${failureReason(error)}). Stopping with ${totalSaved} listings.`);
            break;
        }

        if (page.total !== null) totalRecords = page.total;

        if (!page.items.length) {
            log.info(`No listings found on page ${pageNo}. Stopping.`);
            break;
        }

        const unique = [];
        for (const item of page.items) {
            const key = item.job_id || item.url;
            if (!key || seen.has(key)) continue;
            seen.add(key);
            unique.push(item);
        }
        duplicates += page.items.length - unique.length;

        if (!unique.length) {
            log.info(`Page ${pageNo} contained only duplicates. Stopping.`);
            break;
        }

        const remaining = resultsWanted - totalSaved;
        const candidates = unique.slice(0, remaining);
        let enrichedCount = 0;

        const enriched = await mapWithConcurrency(candidates, DETAIL_CONCURRENCY, async (item) => {
            const detail = await fetchJobDetail(session, item, listingUrl);
            if (detail) enrichedCount += 1;
            return mergeJob(item, detail);
        });

        await Actor.pushData(enriched);
        totalSaved += enriched.length;
        log.info(`Page ${pageNo}: saved ${enriched.length} listings, ${enrichedCount} with full details. `
            + `Total: ${totalSaved}/${resultsWanted}.`);

        if (page.items.length < PAGE_SIZE && page.total === null) {
            log.debug(`Page ${pageNo} returned ${page.items.length} usable listings and no total count.`);
        }
        if (totalRecords !== null && pageNo * PAGE_SIZE >= totalRecords) break;
        if (totalSaved < resultsWanted) await sleep(INTER_PAGE_DELAY_MS);
    }

    if (totalSaved === 0) {
        throw new Error('No job listings were saved. Check the search input or try again later.');
    }

    log.info(`Finished. Saved ${totalSaved} unique listings. Duplicates skipped: ${duplicates}.`);
};

await Actor.init();

try {
    await run();
} catch (error) {
    log.error(`Fatal error: ${error.message}`);
    await Actor.exit({ exitCode: 1 });
    process.exit(1);
}

await Actor.exit();
