importScripts('vendor/tldts.min.js', 'domain.js', 'company-pages.js', 'company.js');

// Only parsed, anonymous results may enter this cache. Never store HTML or session lookups.
const publicResults = new Map();
const pendingLookups = new Map();
const PUBLIC_TTL = 120000;
const cacheReady = chrome.storage.session?.get('publicLookups').then(({ publicLookups }) => {
    for (const [key, entry] of publicLookups || []) {
        if (entry.expires > Date.now()) publicResults.set(key, entry);
    }
}).catch(() => {});

function sharedLookup(key, lookup) {
    if (!pendingLookups.has(key)) {
        const task = Promise.resolve().then(lookup).finally(() => pendingLookups.delete(key));
        pendingLookups.set(key, task);
    }
    return pendingLookups.get(key);
}

async function publicLookup(key, lookup, cacheable, refresh = false) {
    await cacheReady;
    const saved = publicResults.get(key);
    if (!refresh && saved?.expires > Date.now()) {
        return { ...saved.value, debug: { ...saved.value.debug, cacheHit: true } };
    }
    return sharedLookup(key, async () => {
        const value = await lookup();
        const ttl = Math.min(value.ttlMs ?? PUBLIC_TTL, PUBLIC_TTL);
        if (!value.error && ttl > 0 && cacheable(value)) {
            const now = Date.now();
            for (const [id, entry] of publicResults) {
                if (entry.expires <= now) publicResults.delete(id);
            }
            publicResults.delete(key);
            publicResults.set(key, { expires: now + ttl, value });
            if (publicResults.size > 100) publicResults.delete(publicResults.keys().next().value);
            chrome.storage.session?.set({ publicLookups: [...publicResults] }).catch(() => {});
        }
        return value;
    });
}

async function safeFetch(input, init) {
    try {
        const res = await fetch(input, init);
        const text = await res.text();
        return {
            ok: res.ok,
            status: res.status,
            ageSeconds: Number(res.headers.get('age') || 0),
            text: text,
            url: res.url || String(input || ''),
            redirected: res.redirected,
            contentType: res.headers.get('content-type') || '',
            responseType: res.type || ''
        };
    } catch(e) {
        return {
            ok: false,
            status: 0,
            text: String(e),
            url: String(input || ''),
            redirected: false,
            contentType: '',
            responseType: ''
        };
    }
}

function decodeHtml(text) {
    return String(text || '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>');
}

function stripTags(text) {
    return decodeHtml(text).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function exactCompanyKey(name) {
    return String(name || '').replace(/\\u([\da-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
        .normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function readAiqichaValue(...values) {
    for (const value of values) {
        if (typeof value !== 'string' && typeof value !== 'number') continue;
        const text = decodeHtml(String(value).replace(/<[^>]*>/g, '')).trim();
        if (text && !/^(?:[-\u2013\u2014]+|N\/A|null|undefined|\u6682\u65e0|\u65e0|\u672a\u77e5)$/i.test(text)) return text;
    }
    return '';
}

function readAiqichaCompany(record) {
    return {
        company: readAiqichaValue(record.entName, record.companyName, record.titleName),
        legal: readAiqichaValue(record.legalPerson, record.legalPersonName, record.titleLegal),
        capital: readAiqichaValue(record.regCap, record.regCapital, record.registeredCapital),
        creditCode: readCreditCode(record.unifiedCode) || readCreditCode(record.creditCode)
            || readCreditCode(record.unifiedSocialCreditCode) || readCreditCode(record.regNo),
        phone: readAiqichaValue(record.telephone, record.phoneinfo?.[0]?.phone, record.contactPhone),
        email: readAiqichaValue(record.email, record.emailinfo?.[0]?.email, record.contactEmail)
    };
}

function hasAiqichaDetailData(fields) {
    if (!fields) return false;
    return !!(fields.legal || fields.capital || fields.phone || fields.email);
}

function mergeAiqichaFields(primary, fallback, companyName) {
    primary = primary || {};
    fallback = fallback || {};
    return {
        company: primary.company || fallback.company || companyName || '',
        legal: primary.legal || fallback.legal || '',
        capital: primary.capital || fallback.capital || '',
        creditCode: primary.creditCode || fallback.creditCode || '',
        phone: primary.phone || fallback.phone || '',
        email: primary.email || fallback.email || ''
    };
}

function getAiqichaRestrictionReason(response) {
    if (!response) return 'empty_response';
    if (response.responseType === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) return 'redirect_challenge';
    if (response.status === 401 || response.status === 403 || response.status === 429) {
        return 'http_' + response.status;
    }

    const source = String(response.text || '');
    if (!source.trim()) return 'empty_response';

    const responseUrl = String(response.url || '');
    if (responseUrl && !/^https:\/\/aiqicha\.baidu\.com(?:\/|$)/i.test(responseUrl)) {
        if (/captcha|verify|wappass\.baidu\.com|passport\.baidu\.com/i.test(responseUrl)) {
            return 'captcha_redirect';
        }
        return 'unexpected_redirect';
    }

    const titleMatch = source.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? stripTags(titleMatch[1]) : '';
    if (/\u5b89\u5168\u9a8c\u8bc1|\u767e\u5ea6\u5b89\u5168\u9a8c\u8bc1|\u8bbf\u95ee\u5f02\u5e38|\u8bbf\u95ee\u53d7\u9650|\u9a8c\u8bc1\u7801|\u8bf7\u6c42\u5f02\u5e38|\u8bbf\u95ee\u8fc7\u4e8e\u9891\u7e41/.test(title)) {
        return 'challenge_page';
    }
    if (/wappass\.baidu\.com\/static\/captcha|\u767e\u5ea6\u5b89\u5168\u9a8c\u8bc1|\u8bf7\u5b8c\u6210(?:\u5b89\u5168)?\u9a8c\u8bc1/.test(source)) {
        return 'challenge_page';
    }

    return '';
}

function readAiqichaLoginState(html) {
    const state = html.match(/\bwindow\.loginStatus\s*=\s*["']?(true|false|[01])\b/i)
        || html.match(/["'](?:isLogin|loginStatus)["']\s*:\s*["']?(true|false|[01])\b/i);
    if (state) return /^(true|1)$/i.test(state[1]);
    if (/<title\b[^>]*>[^<]*登录|请先登录|登录后查看/.test(html)) return false;
    return null;
}

async function fetchAiqichaPage(url, useSession) {
    if (new URL(url).origin !== AIQICHA_ORIGIN) throw new Error('Invalid Aiqicha origin');
    return await safeFetch(url, {
        credentials: useSession ? 'include' : 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
        headers: {
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
        }
    });
}

function extractAiqichaPageData(html) {
    const source = String(html || '');
    const marker = /\bwindow\.pageData\s*=\s*/.exec(source);
    if (!marker) return null;

    let i = marker.index + marker[0].length;
    if (i >= source.length || (source[i] !== '{' && source[i] !== '[')) return null;

    const start = i;
    let depth = 0;
    let inString = false;
    let stringQuote = '';
    let escaped = false;

    for (; i < source.length; i++) {
        const ch = source[i];
        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (ch === '\\') {
                escaped = true;
            } else if (ch === stringQuote) {
                inString = false;
                stringQuote = '';
            }
            continue;
        }

        if (ch === '"' || ch === "'") {
            inString = true;
            stringQuote = ch;
            continue;
        }

        if (ch === '{' || ch === '[') {
            depth++;
        } else if (ch === '}' || ch === ']') {
            depth--;
            if (depth === 0) {
                const jsonText = source.slice(start, i + 1);
                try {
                    return JSON.parse(jsonText);
                } catch (e) {
                    return null;
                }
            }
        }
    }

    return null;
}

function findAiqichaResultList(value, depth) {
    if (depth > 6 || value == null) return [];
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') {
        const text = value.trim();
        if (!text) return [];
        try {
            return findAiqichaResultList(JSON.parse(text), depth + 1);
        } catch (e) {
            return [];
        }
    }
    if (typeof value === 'object') {
        const keys = ['resultList', 'list', 'items', 'data', 'result'];
        for (const key of keys) {
            if (value[key] == null) continue;
            const found = findAiqichaResultList(value[key], depth + 1);
            if (found.length) return found;
        }
    }
    return [];
}

const AIQICHA_ORIGIN = 'https://aiqicha.baidu.com';

function getAiqichaDetailId(value) {
    const id = String(value ?? '');
    return /^[a-z0-9_-]{5,}$/i.test(id) ? id : '';
}

function findAiqichaSearchMatches(html, queryKey) {
    const list = findAiqichaResultList(extractAiqichaPageData(html), 0);
    const matches = new Map();
    const unmatchedIds = [];
    for (const record of list) {
        if (!record || typeof record !== 'object') continue;
        const fields = readAiqichaCompany(record);
        if (exactCompanyKey(fields.company) !== queryKey) continue;
        const id = getAiqichaDetailId(record.pid);
        if (!id) unmatchedIds.push({ id, fields });
        else if (!matches.has(id)) matches.set(id, { id, fields });
    }
    if (matches.size || unmatchedIds.length) {
        return { matches: [...matches.values(), ...unmatchedIds], hasResults: true };
    }

    // Fall back to an explicitly named company link if structured results are missing.
    for (const [, attributes, label] of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
        const path = attributes.match(/(?:^|\s)href\s*=\s*["']([^"']+)["']/i)?.[1] || '';
        const id = path.match(/^(?:https:\/\/aiqicha\.baidu\.com)?\/company_detail_([a-z0-9_-]{5,})(?:[?#][^\s]*)?$/i)?.[1];
        const title = attributes.match(/(?:^|\s)title\s*=\s*["']([^"']+)["']/i)?.[1];
        const name = readAiqichaValue(title, label);
        if (id && exactCompanyKey(name) === queryKey) matches.set(id, { id, fields: { company: name } });
    }
    return { matches: [...matches.values()], hasResults: list.length > 0 };
}

function findAiqichaDetailFields(html, id, queryKey) {
    const data = extractAiqichaPageData(html);
    const pending = [data];
    while (pending.length) {
        const record = pending.pop();
        if (!record || typeof record !== 'object') continue;
        // Related companies are commonly listed in arrays. Only use the profile's own objects.
        if (Array.isArray(record)) continue;

        const rawId = record.pid ?? record.companyId;
        const fields = readAiqichaCompany(record);
        if (String(rawId ?? '') === id && (!fields.company || exactCompanyKey(fields.company) === queryKey)
            && hasAiqichaDetailData(fields)) return fields;
        pending.push(...Object.values(record).filter(value => value && typeof value === 'object'));
    }
    return null;
}

async function queryAiqichaCompany(query, { useSession = false, expectedCode = '' } = {}) {
    const result = { source: 'aiqicha' };
    const name = String(query || '').trim();
    if (!name) return { ...result, error: 'invalid_query' };
    result.url = AIQICHA_ORIGIN + '/s?q=' + encodeURIComponent(name);
    const search = await fetchAiqichaPage(result.url, useSession);
    const searchRestriction = getAiqichaRestrictionReason(search);
    result.debug = { searchStatus: search.status };
    if (searchRestriction) return { ...result, error: 'aiqicha_restricted', restrictionReason: searchRestriction };
    if (!search.ok) return { ...result, error: 'search_failed' };
    if (useSession) result.loggedIn = readAiqichaLoginState(search.text);

    const queryKey = exactCompanyKey(name);
    const { matches, hasResults } = findAiqichaSearchMatches(search.text, queryKey);
    if (matches.length > 1) return { ...result, error: 'ambiguous_company' };
    if (!matches.length) return { ...result, error: hasResults ? 'not_found' : 'no_public_data' };
    const { id, fields: searchFields } = matches[0];
    let fields = publicFields(searchFields);
    if (expectedCode && fields.creditCode && fields.creditCode !== expectedCode) {
        return { ...result, error: 'identity_conflict' };
    }
    if (id && (COMPANY_FIELDS.some(key => !fields[key]) || (expectedCode && !fields.creditCode))) {
        const detail = await fetchAiqichaPage(AIQICHA_ORIGIN + '/company_detail_' + id, useSession);
        result.debug.detailStatus = detail.status;
        result.restrictionReason = getAiqichaRestrictionReason(detail);
        if (detail.ok && !result.restrictionReason) {
            if (useSession) result.loggedIn = readAiqichaLoginState(detail.text) ?? result.loggedIn;
            const profile = findAiqichaDetailFields(detail.text, id, queryKey);
            if (profile) {
                if (fields.creditCode && profile.creditCode && fields.creditCode !== profile.creditCode) {
                    return { ...result, error: 'identity_conflict' };
                }
                fields = mergeAiqichaFields(publicFields(profile), fields, name);
            }
        }
    }
    return { ...result, ...fields };
}

async function queryAiqichaSession(name, creditCode) {
    if (!validCompanyQuery(name)) return { error: 'invalid_query' };
    const expectedCode = readCreditCode(creditCode);
    if (creditCode && !expectedCode) return { error: 'identity_conflict' };
    const match = await queryAiqichaCompany(name, { useSession: true, expectedCode });
    const debug = { ...match.debug, restriction: match.restrictionReason };
    if (match.error === 'identity_conflict' || match.error === 'ambiguous_company') {
        return { debug, error: match.error };
    }
    const suggestLogin = match.restrictionReason
        ? match.restrictionReason !== 'http_429'
        : match.loggedIn === false || (match.loggedIn !== true && (!match.error || match.error === 'no_public_data'));
    if (match.error) return { debug, error: match.error, suggestLogin };
    if (expectedCode && match.creditCode !== expectedCode) {
        return { debug, error: match.creditCode ? 'identity_conflict' : 'unverified_company',
            suggestLogin: !match.creditCode && suggestLogin };
    }
    return { ...publicFields(match), debug, suggestLogin };
}

const TIAN_YAN_CHA_ICP_ORIGIN = 'https://beian.tianyancha.com';

function readIcpCell(html) {
    return decodeHtml(String(html || '').replace(/<[^>]*>/g, '')).trim();
}

function icpDomainMatches(cell, domain) {
    return readIcpCell(cell.replace(/<br\b[^>]*>/gi, ' '))
        .toLowerCase().split(/[\s,\u3001\uff0c;]+/).includes(domain);
}

function findTianyanchaIcpRecord(html, domain) {
    const tables = html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi);
    for (const [, table] of tables) {
        const headings = Array.from(table.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi), match => readIcpCell(match[1]));
        const numberIndex = headings.indexOf('\u7f51\u7ad9\u5907\u6848/\u8bb8\u53ef\u8bc1\u53f7');
        const ownerIndex = headings.indexOf('\u4e3b\u529e\u5355\u4f4d\u540d\u79f0');
        const domainIndex = headings.indexOf('\u7f51\u7ad9\u57df\u540d');
        if ([numberIndex, ownerIndex, domainIndex].includes(-1)) continue;

        for (const [, row] of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
            const cells = Array.from(row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi), match => match[1]);
            if (cells.length <= Math.max(numberIndex, ownerIndex, domainIndex)) continue;
            if (!icpDomainMatches(cells[domainIndex], domain)) continue;

            const numberCell = cells[numberIndex];
            const icpNumber = readIcpCell(numberCell);
            if (!icpNumber || icpNumber === '-') continue;
            const ownerCell = cells[ownerIndex];
            const owner = readIcpCell(ownerCell);
            const companyProfile = ownerCell.match(/<a\b[^>]*\shref\s*=\s*["']https:\/\/www\.tianyancha\.com\/company\/\d+\/?["'][^>]*>([\s\S]*?)<\/a>/i);
            const detailLink = numberCell.match(/\bhref\s*=\s*["']([^"']+)["']/i);
            const path = detailLink?.[1].match(/^(?:https:\/\/beian\.tianyancha\.com)?(\/i[a-z0-9]+)\/?$/i)?.[1];
            return {
                icpNumber,
                company: owner === '-' ? '' : owner,
                hasCompanyProfile: !!companyProfile && readIcpCell(companyProfile[1]) === owner,
                detailUrl: path ? TIAN_YAN_CHA_ICP_ORIGIN + path : ''
            };
        }
    }
    return null;
}

function readTableFields(table) {
    const fields = new Map();
    for (const [, row] of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
        const cells = Array.from(row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi), match => match[1]);
        for (let i = 0; i + 1 < cells.length; i += 2) {
            fields.set(readIcpCell(cells[i]), cells[i + 1]);
        }
    }
    return fields;
}

function readTianyanchaIcpStatus(html, domain, icpNumber) {
    for (const [, table] of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
        const fields = readTableFields(table);
        if (readIcpCell(fields.get('\u7f51\u7ad9\u5907\u6848/\u8bb8\u53ef\u53f7')) !== icpNumber) continue;
        if (!icpDomainMatches(fields.get('\u7f51\u7ad9\u57df\u540d') || '', domain)) continue;

        const status = readIcpCell(fields.get('\u4e3b\u529e\u5355\u4f4d\u6027\u8d28'));
        return status === '-' ? '' : status;
    }
    return '';
}

function fetchTianyanchaIcpPage(url) {
    return safeFetch(url, {
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(6500),
        headers: { 'Accept': 'text/html', 'Accept-Language': 'zh-CN,zh;q=0.9' }
    });
}

async function fetchIcpRecord(domain) {
    const result = { source: 'tianyancha', company: '', icpNumber: '', icpStatus: '' };
    result.url = TIAN_YAN_CHA_ICP_ORIGIN + '/search/' + encodeURIComponent(domain);
    const search = await fetchTianyanchaIcpPage(result.url);
    result.debug = { domain, searchUrl: result.url, searchStatus: search.status };
    if (!search.ok) return { ...result, error: 'fetch_failed' };

    const record = findTianyanchaIcpRecord(search.text, domain);
    if (!record) {
        const noResults = /\u6ca1\u6709\u627e\u5230\u76f8\u5173\u7ed3\u679c/.test(search.text);
        return { ...result, error: noResults ? 'not_found' : 'no_matching_record' };
    }

    return { ...result, ...record };
}

function linkedCompany(record) {
    return record.hasCompanyProfile && /(?:有限公司|有限责任公司)$/.test(record.company);
}

async function queryTianyanchaIcp(query, preview = false) {
    const domain = getDomainTarget(query)?.registeredDomain;
    if (!domain) return { source: 'tianyancha', error: 'invalid_domain' };
    const record = await publicLookup('icp:' + domain, () => fetchIcpRecord(domain), linkedCompany);
    if (record.error) return record;

    const result = { ...record, debug: { ...record.debug } };
    if (record.detailUrl) {
        if (preview && linkedCompany(record)) return { ...result, pendingDetail: true };
        const detail = await publicLookup('status:' + domain + ':' + record.icpNumber + ':' + record.detailUrl, async () => {
            const page = await fetchTianyanchaIcpPage(record.detailUrl);
            return {
                status: page.ok ? readTianyanchaIcpStatus(page.text, domain, record.icpNumber) : '',
                debug: { detailStatus: page.status }
            };
        }, value => value.status === '企业' && linkedCompany(record));
        result.debug.detailUrl = record.detailUrl;
        result.debug.detailStatus = detail.debug.detailStatus;
        result.debug.detailCacheHit = !!detail.debug.cacheHit;
        result.icpStatus = detail.status;
    }
    if (result.icpStatus) {
        result.icpStatusSource = 'detail';
    } else if (linkedCompany(record)) {
        result.icpStatus = '企业';
        result.icpStatusSource = 'company_profile';
    }
    result.debug.icpStatusSource = result.icpStatusSource || 'unavailable';
    result.canLookupCompany = result.icpStatus !== '个人'
        && (result.icpStatus === '企业' || record.hasCompanyProfile);
    return result;
}

const VIRUSTOTAL_CATEGORIES = ['malicious', 'suspicious', 'harmless', 'undetected', 'timeout',
    'confirmed-timeout', 'failure', 'type-unsupported'];

function normalizeVirusTotalReport(attributes) {
    const stats = attributes?.last_analysis_stats;
    if (!stats || typeof stats !== 'object' || Array.isArray(stats)) return null;

    const counts = Object.fromEntries(VIRUSTOTAL_CATEGORIES.map(category => {
        const count = stats[category];
        return [category, Number.isSafeInteger(count) && count > 0 ? count : 0];
    }));
    const { malicious, suspicious, harmless, undetected } = counts;
    const ratedEngines = malicious + suspicious + harmless + undetected;
    const totalEngines = Object.values(counts).reduce((total, count) => total + count, 0);
    const status = malicious ? 'Malicious' : suspicious ? 'Suspicious' : harmless ? 'Clean' : 'Undetected';
    const priority = { malicious: 0, suspicious: 1, harmless: 2, undetected: 3 };
    const vendors = Object.entries(attributes.last_analysis_results || {}).map(([name, verdict]) => ({
        name,
        category: VIRUSTOTAL_CATEGORIES.includes(verdict?.category) ? verdict.category : 'unknown',
        result: typeof verdict?.result === 'string' ? verdict.result.trim() : ''
    })).sort((a, b) => (priority[a.category] ?? 4) - (priority[b.category] ?? 4));

    return { maliciousCount: malicious, totalEngines, ratedEngines, suspiciousCount: suspicious, status, vendors };
}

async function queryVirusTotalDomain(domain, apiKey) {
    const result = { source: 'virustotal' };
    if (getDomainTarget(domain)?.hostname !== domain || !domain) {
        return { ...result, error: 'invalid_domain' };
    }
    if (typeof apiKey !== 'string' || !apiKey.trim()) return { ...result, error: 'missing_key' };

    const url = 'https://www.virustotal.com/api/v3/domains/' + encodeURIComponent(domain);
    const response = await safeFetch(url, {
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: { 'x-apikey': apiKey.trim(), Accept: 'application/json' }
    });
    result.debug = { domain, apiStatus: response.status };

    if (!response.ok) {
        const errors = { 401: 'invalid_key', 403: 'access_denied', 404: 'no_data', 429: 'rate_limited' };
        return { ...result, error: errors[response.status] || 'request_failed' };
    }

    let report;
    try {
        report = normalizeVirusTotalReport(JSON.parse(response.text)?.data?.attributes);
    } catch {
        return { ...result, error: 'invalid_response' };
    }
    if (!report || !report.ratedEngines) return { ...result, ...report, error: 'no_data' };
    return { ...result, ...report };
}

async function resolveIPv4(target) {
    if (!target || getDomainTarget(target)?.hostname !== target) return { ip: '' };
    return publicLookup('dns:' + target, async () => {
        const url = 'https://223.5.5.5/resolve?name=' + encodeURIComponent(target) + '&type=A';
        const started = Date.now();
        const response = await safeFetch(url, {
            cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(6500)
        });
        if (!response.ok) return { ip: '' };
        let dns;
        try {
            dns = JSON.parse(response.text);
        } catch {
            return { ip: '' };
        }
        if ((dns?.Status != null && dns.Status !== 0) || !Array.isArray(dns?.Answer)) return { ip: '' };
        const record = dns.Answer.find(answer => answer?.type === 1 && typeof answer.data === 'string'
            && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(answer.data)
            && answer.data.split('.').every(octet => Number(octet) <= 255));
        if (!record) return { ip: '' };

        // Never reuse an address longer than its CNAME chain or the remaining DNS TTL.
        let ttl = Infinity;
        for (const answer of dns.Answer) {
            if (answer?.type !== 1 && answer?.type !== 5) continue;
            if (!Number.isSafeInteger(answer.TTL) || answer.TTL <= 0) return { ip: record.data, ttlMs: 0 };
            ttl = Math.min(ttl, answer.TTL);
        }
        const age = response.ageSeconds;
        const remaining = Number.isSafeInteger(age) && age >= 0 ? Math.min(60, ttl - age) : 0;
        return { ip: record.data, ttlMs: Math.max(0, remaining * 1000 - (Date.now() - started)) };
    }, result => !!result.ip);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    (async () => {
        if (msg && msg.type === 'resolveTarget') {
            const result = await resolveIPv4(msg.target).catch(() => ({ ip: '' }));
            sendResponse({ ip: result.ip });
            return;
        }

        if (msg && msg.type === 'queryVirusTotal') {
            try {
                sendResponse(await queryVirusTotalDomain(msg.domain, msg.apiKey));
            } catch {
                sendResponse({ source: 'virustotal', error: 'request_failed' });
            }
            return;
        }

        if (msg && msg.type === 'queryTianyanchaIcp') {
            try {
                sendResponse(await queryTianyanchaIcp(msg.query, msg.preview === true));
            } catch (error) {
                sendResponse({ source: 'tianyancha', error: 'lookup_failed', debug: { error: String(error) } });
            }
            return;
        }

        if (msg && msg.type === 'queryCompanyPreview') {
            sendResponse(await readCompanyPreview(msg.query));
            return;
        }

        if (msg && msg.type === 'queryAiqichaSession') {
            try {
                sendResponse(await queryAiqichaSession(msg.query, msg.creditCode));
            } catch {
                sendResponse({ error: 'request_failed' });
            }
            return;
        }

        if (msg && (msg.type === 'queryCompany' || msg.type === 'queryContacts')) {
            try {
                const contacts = () => queryPublicContacts(msg.query, msg.creditCode, msg.profileUrl);
                const result = msg.type === 'queryCompany' ? await queryPublicCompany(msg.query)
                    : msg.profileUrl ? await contacts()
                    : await sharedLookup('lookup:' + msg.creditCode + ':' + exactCompanyKey(msg.query), contacts);
                sendResponse(result);
            } catch {
                sendResponse({ error: 'request_failed' });
            }
            return;
        }
        sendResponse({});
    })();
    return true;
});

