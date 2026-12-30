const COMPANY_FIELDS = ['legal', 'capital', 'phone', 'email'];
const AICHA_ORIGIN = 'https://www.aichaicp.com';

function readCreditCode(value) {
    const code = String(value || '').trim().toUpperCase();
    return /^[0-9A-HJ-NPQRTUWXY]{18}$/.test(code) ? code : '';
}

function publicFields(record) {
    const fields = { company: record.company, creditCode: readCreditCode(record.creditCode) };
    for (const key of COMPANY_FIELDS) {
        const value = readAiqichaValue(record[key]);
        if (!value || /[*＊•●…]|[xX]{3,}|登录|查看|未公开|未公布|不公示|暂无|保密/.test(value)) continue;
        if (key === 'phone' && (!/^\+?[\d ()（）-]+$/.test(value) || !/^\d{7,18}$/.test(value.replace(/\D/g, '')))) continue;
        if (key === 'email' && !/^[^\s@<>;，,]+@[\w.-]+\.[a-z]{2,}$/i.test(value)) continue;
        if (key === 'capital' && !/\d/.test(value)) continue;
        fields[key] = value;
    }
    return fields;
}

function fetchGuest(url, body) {
    return safeFetch(url, {
        method: body ? 'POST' : 'GET',
        body,
        credentials: 'omit',
        redirect: 'manual',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(5500)
    });
}

function publicHtml(html) {
    return html.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
}

function parseAichaProfile(html, name) {
    // Only the company's 工商信息 table is authoritative, not investments or annual reports.
    const section = publicHtml(html).match(/<h3\b[^>]*>\s*工商信息\s*<font\b[^>]*>([^<]+)<\/font>\s*<\/h3>\s*<table\b[^>]*>([\s\S]*?)<\/table>/i);
    if (!section || exactCompanyKey(decodeHtml(section[1])) !== exactCompanyKey(name)) return null;
    const data = readTableFields(section[2]);
    return publicFields({
        company: name,
        creditCode: readIcpCell(data.get('统一社会信用代码')),
        legal: readIcpCell(data.get('法定代表人')),
        capital: readIcpCell(data.get('注册资本')),
        phone: readIcpCell(data.get('企业联系电话')),
        email: readIcpCell(data.get('企业电子邮箱'))
    });
}

async function queryAichaCompany(name) {
    const body = new URLSearchParams({ search_type: '1', search_keyword: name });
    const search = await fetchGuest(AICHA_ORIGIN + '/api/search?action=get_search_association', body);
    const debug = { searchStatus: search.status };
    if (!search.ok) return { debug, error: 'search_failed' };
    let json;
    try {
        json = JSON.parse(search.text);
    } catch {
        return { debug, error: 'no_public_data' };
    }
    if (json?.status !== 0 || !Array.isArray(json.data)) return { debug, error: 'no_public_data' };
    const ids = new Set();
    for (const row of json.data) {
        if (!row || row.is_history || exactCompanyKey(row.company_name) !== exactCompanyKey(name)) continue;
        if (/^[a-f0-9]{32}$/i.test(row.company_name_digest)) ids.add(row.company_name_digest);
    }
    if (!ids.size) return { debug, error: 'not_found' };
    if (ids.size !== 1) return { debug, error: 'ambiguous_company' };
    const [id] = ids;
    debug.detailUrl = AICHA_ORIGIN + '/cd-' + id + '.html';
    const detail = await fetchGuest(debug.detailUrl);
    debug.detailStatus = detail.status;
    const fields = detail.ok && parseAichaProfile(detail.text, name);
    return fields ? { ...fields, debug } : { debug, error: 'detail_unavailable' };
}

function maigooLink(url) {
    const match = String(url || '').trim().match(/^https?:\/\/(?:www|m)\.maigoo\.com\/(company|brand)\/(\d{1,12})\.html(?:[?#].*)?$/i);
    return match ? { type: match[1].toLowerCase(), id: match[2] } : null;
}

function parseMaigooProfile(html) {
    const page = publicHtml(html);
    const contacts = page.match(/<ul class="content\b[^"]*"[^>]*>([\s\S]*?)<\/ul>/i)?.[1];
    const info = page.match(/<div class="blockinfo companytopinfo\b[^"]*"[^>]*>[\s\S]*?<div class="itembox">([\s\S]*?<\/div>)\s*<\/div>/i)?.[1];
    if (!contacts || !info) return null;
    const name = contacts.match(/<li class="title"[^>]*>\s*<span[^>]*>([^<]+)<\/span>/i)?.[1];
    const items = new Map();
    for (const [, item] of info.matchAll(/<div class="item\b[^"]*"[^>]*>([\s\S]*?)<\/div>/gi)) {
        const [key, value] = stripTags(item).split(/[：:]\s*/, 2);
        items.set(key, value);
    }
    if (!name || exactCompanyKey(decodeHtml(name)) !== exactCompanyKey(items.get('企业名称'))) return null;
    for (const [, item] of contacts.matchAll(/<li>\s*((?:联系电话|邮箱)[：:][\s\S]*?)<\/li>/gi)) {
        const [key, value] = stripTags(item).split(/[：:]\s*/, 2);
        items.set(key, value);
    }
    return publicFields({
        company: items.get('企业名称'),
        creditCode: items.get('统一社会信用代码'),
        phone: items.get('联系电话'),
        email: items.get('邮箱')
    });
}

function maigooSearchError(response) {
    if (response.responseType === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
        return 'search_redirect';
    }
    if ([401, 403, 429].includes(response.status) ||
        /<title\b[^>]*>[^<]*(?:安全验证|验证码|访问异常|访问受限|请登录|人机验证)/i.test(response.text)) {
        return 'search_restricted';
    }
    return response.ok ? '' : 'search_failed';
}

function findMaigooPage(html, name, fromBrand = false) {
    // A brand can link to several related companies. Prefer a link labelled with the full name.
    const page = publicHtml(html);
    const named = new Set();
    const companies = new Set();
    const brands = new Set();
    for (const [, attrs, label] of page.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
        const url = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
        const link = maigooLink(url);
        if (link?.type === 'company' && exactCompanyKey(readIcpCell(label)) === exactCompanyKey(name)) {
            named.add(link.id);
        }
    }
    for (const [, url] of page.matchAll(/\s(?:data-(?:md|res|land|pc|s)?url|href)\s*=\s*["']([^"']+)["']/gi)) {
        const link = maigooLink(url);
        if (link?.type === 'company') companies.add(link.id);
        if (link?.type === 'brand' && !fromBrand) brands.add(link.id);
    }
    if (named.size === 1) return { type: 'company', id: [...named][0] };
    if (companies.size === 1) return { type: 'company', id: [...companies][0] };
    if (!companies.size && brands.size === 1) return { type: 'brand', id: [...brands][0] };
    return { error: companies.size || brands.size ? 'multiple_profiles' : 'profile_unavailable' };
}

let searchPausedUntil = 0;

async function queryPublicContacts(name, code, profileUrl) {
    const creditCode = readCreditCode(code);
    if (!creditCode || !validCompanyQuery(name)) return { error: 'identity_missing' };
    const debug = {};
    const key = 'maigoo:' + creditCode;
    let link = maigooLink(profileUrl);
    if (profileUrl && !link) return { error: 'invalid_profile' };
    if (!link) {
        const saved = (await chrome.storage.local.get(key).catch(() => ({})))[key];
        const id = /^\d{1,12}$/.test(saved) ? saved : MAIGOO_PAGES[creditCode];
        if (id) {
            debug.via = id === saved ? 'saved' : 'directory';
            return readMaigooContacts(name, creditCode, id, debug);
        }

        debug.via = 'search';
        if (Date.now() < searchPausedUntil) return { debug, error: 'search_restricted' };
        // Do not follow search redirects, retry challenges, or import search snippets.
        const url = 'https://www.so.com/s?q=' + encodeURIComponent(name + ' site:maigoo.com');
        const search = await fetchGuest(url);
        debug.searchStatus = search.status;
        const error = maigooSearchError(search);
        if (error === 'search_restricted' || error === 'search_redirect') {
            searchPausedUntil = Date.now() + 5 * 60 * 1000;
        }
        if (error) return { debug, error };
        link = findMaigooPage(search.text, name);
    } else {
        debug.via = 'manual';
    }
    if (link.type === 'brand') {
        debug.brandUrl = 'https://www.maigoo.com/brand/' + link.id + '.html';
        const brand = await fetchGuest(debug.brandUrl);
        debug.brandStatus = brand.status;
        if (!brand.ok) return { debug, error: 'brand_unavailable' };
        link = findMaigooPage(brand.text, name, true);
    }
    if (link.error) return { debug, error: link.error };
    const id = link.id;
    const result = await readMaigooContacts(name, creditCode, id, debug);
    if (!result.error) {
        // Store the verified page ID, not the company's contact details.
        await chrome.storage.local.set({ [key]: id }).catch(() => {});
    }
    return result;
}

async function readMaigooContacts(name, creditCode, id, debug) {
    const key = 'contacts:' + creditCode + ':' + id + ':' + exactCompanyKey(name);
    const profile = await publicLookup(key, () => fetchMaigooProfile(name, creditCode, id),
        result => result.phone || result.email, debug.via === 'manual');
    return { ...profile, debug: { ...debug, ...profile.debug } };
}

async function fetchMaigooProfile(name, creditCode, id) {
    const detailUrl = 'https://www.maigoo.com/company/' + id + '.html';
    const detail = await fetchGuest(detailUrl);
    const debug = { detailUrl, detailStatus: detail.status };
    const profile = detail.ok && parseMaigooProfile(detail.text);
    if (!profile) return { debug, error: 'detail_unavailable' };
    if (profile.creditCode !== creditCode || exactCompanyKey(profile.company) !== exactCompanyKey(name)) {
        return { debug, error: 'identity_conflict' };
    }
    if (!profile.phone && !profile.email) return { debug, error: 'no_public_contacts' };
    return { ...profile, debug };
}

function fillCompanyFields(result, fields, source) {
    for (const key of COMPANY_FIELDS) {
        if (result[key] || !fields[key]) continue;
        result[key] = fields[key];
        result.debug.sources[key] = source;
    }
}

function validCompanyQuery(name) {
    return typeof name === 'string' && name.trim() && name.length <= 160 &&
        !/[/:\\@?#*＊\u0000-\u001f]/.test(name) && !getDomainTarget(name);
}

async function queryPublicCompany(query) {
    const name = String(query || '').trim();
    if (!validCompanyQuery(name)) return { error: 'invalid_query' };
    return publicLookup('company:' + exactCompanyKey(name), () => fetchPublicCompany(name),
        result => result.creditCode && result.legal && result.capital);
}

// A slow provider must not hold back the first exact match. Previews are never cached or merged.
const pendingCompanyPreviews = new Map();

async function readCompanyPreview(name) {
    const first = await pendingCompanyPreviews.get(exactCompanyKey(name));
    if (!first?.creditCode || !first.legal || !first.capital || first.error ||
        exactCompanyKey(first.company) !== exactCompanyKey(name)) return null;
    return { legal: first.legal, capital: first.capital };
}

async function fetchPublicCompany(name) {
    const key = exactCompanyKey(name);
    const providers = [queryAiqichaCompany(name), queryAichaCompany(name)];
    pendingCompanyPreviews.set(key, Promise.race(providers).catch(() => null));
    const [aiqicha, aicha] = await Promise.all(providers).finally(() => pendingCompanyPreviews.delete(key));
    const debug = {
        aiqicha: { ...aiqicha.debug, error: aiqicha.error, restriction: aiqicha.restrictionReason },
        aicha: { ...aicha.debug, error: aicha.error },
        sources: {}
    };
    const result = { debug };
    if (aiqicha.error === 'identity_conflict' ||
        (aiqicha.creditCode && aicha.creditCode && aiqicha.creditCode !== aicha.creditCode)) {
        return { debug, error: 'identity_conflict' };
    }
    if (!aiqicha.company && !aicha.company) {
        const errors = [aiqicha.error, aicha.error];
        const error = errors.includes('ambiguous_company') ? 'ambiguous_company'
            : errors.every(value => value === 'not_found') ? 'not_found' : 'no_public_data';
        return { error, debug };
    }
    // Without a shared code use one record; identical display names alone are insufficient.
    const usePrimary = !aicha.company || (aiqicha.company && (
        aiqicha.creditCode || COMPANY_FIELDS.every(key => aiqicha[key]) || !hasAiqichaDetailData(aicha)
    ));
    const selected = usePrimary ? aiqicha : aicha;
    result.company = name;
    result.creditCode = selected.creditCode;
    fillCompanyFields(result, selected, usePrimary ? 'aiqicha' : 'aicha');
    if (usePrimary && result.creditCode && aicha.creditCode === result.creditCode) {
        fillCompanyFields(result, aicha, 'aicha');
    }
    return result;
}
