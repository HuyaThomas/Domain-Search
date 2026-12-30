const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const name = '示例科技（北京）有限公司';
const code = '91110000123456789A';
const other = '91110000123456789B';
const id = 'a'.repeat(32);
const link = 'https://www.maigoo.com/company/123.html';
const item = { company_name: name, company_name_digest: id, is_history: false };

function business(company, credit) {
    return '<h3>工商信息 <font>' + company + '</font></h3><table>' +
        '<tr><td>注册资本</td><td>38000.00万人民币</td><td>实缴资本</td><td>100万元</td></tr>' +
        '<tr><td>法定代表人</td><td>张三</td><td>统一社会信用代码</td><td>' + credit + '</td></tr></table>' +
        '<table><tr><td>法定代表人</td><td>其他人</td></tr></table>';
}

function profile(company, credit) {
    return '<ul class="content c666"><li class="title"><span>' + company + '</span></li>' +
        '<li>联系电话：<i></i> 010-12345678</li><li>邮箱： contact@example.com</li></ul>' +
        '<div class="blockinfo companytopinfo font16"><div class="itembox">' +
        '<div class="item ">企业名称： ' + company + '</div>' +
        '<div class="item ">统一社会信用代码： ' + credit + '</div></div></div>' +
        '<li>邮箱： webmaster@example.com</li>';
}

function setup(options = {}) {
    const requests = [];
    const storage = {};
    const cache = options.cache || {};
    let now = Date.now();
    let onMessage;
    const context = vm.createContext({
        URL, URLSearchParams, AbortSignal, setTimeout, clearTimeout,
        Date: class extends Date { static now() { return now; } },
        chrome: {
            runtime: { onMessage: { addListener(callback) { onMessage = callback; } } },
            storage: { local: {
                async get(key) { return { [key]: storage[key] }; },
                async set(patch) { Object.assign(storage, patch); }
            }, session: {
                async get(key) { return { [key]: structuredClone(cache[key]) }; },
                async set(patch) { Object.assign(cache, structuredClone(patch)); }
            } }
        },
        importScripts(...files) {
            for (const file of files) {
                const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
                vm.runInContext(src, context, { filename: file });
            }
        },
        async fetch(url, init) {
            requests.push({ url, init });
            if (url.startsWith('https://223.5.5.5/') && options.dns) return options.dns();
            if (url.startsWith('https://beian.tianyancha.com/') && options.icp) return options.icp(url);
            if (url.startsWith('https://aiqicha.baidu.com/')) {
                if (init.credentials === 'include' && options.session) return options.session(url);
                if (options.guest) return options.guest();
                if (!options.ai) return new Response('验证', { status: 403 });
                return new Response('window.pageData = ' + JSON.stringify({ list: [options.ai] }));
            }
            if (url.startsWith('https://www.aichaicp.com/api/search?')) {
                return new Response(JSON.stringify({ status: 0, data: options.items || [item] }));
            }
            if (url === 'https://www.aichaicp.com/cd-' + id + '.html') {
                return new Response(options.business || business(name, code));
            }
            if (url.startsWith('https://www.so.com/s?')) {
                if (options.searchResponse) return options.searchResponse;
                return new Response(options.search || '<a data-mdurl="https://m.maigoo.com/company/123.html">wrong@example.com</a>');
            }
            if (url === 'https://www.maigoo.com/brand/456.html') return new Response(options.brand || '');
            if (url === link) return new Response(options.page || profile(name.normalize('NFKC'), code));
            return new Response('', { status: 404 });
        }
    });
    context.importScripts('background.js');
    // Chrome passes a separate copy to the popup, which can later add authenticated results.
    const send = msg => new Promise(resolve => onMessage(msg, {}, value => resolve(structuredClone(value))));
    // Run the popup's actual Enter handler, without clicking any contact controls.
    async function search(query = name) {
        const elements = new Map();
        function element(id) {
            if (!elements.has(id)) elements.set(id, {
                style: {}, classList: { remove() {}, toggle() {} },
                append(...nodes) { this.children = nodes; },
                replaceChildren() {}, addEventListener(event, fn) { this[event] = fn; }
            });
            return elements.get(id);
        }
        context.chrome.runtime.sendMessage = send;
        context.chrome.tabs = { query() {} };
        context.document = {
            createElement: tagName => ({ tagName }),
            getElementById: element, querySelectorAll: () => [],
            addEventListener(event, fn) { if (event === 'DOMContentLoaded') fn(); }
        };
        context.importScripts('popup.js');
        element('top-query').value = query;
        element('top-query').keydown({ key: 'Enter' });
        await new Promise(resolve => setImmediate(resolve));
        return {
            phone: element('card-phone').textContent, email: element('card-email').textContent,
            owner: element('card-company').textContent, status: element('card-icp-status').textContent,
            legal: element('card-legal').textContent, statusHidden: element('company-status').hidden,
            capital: element('card-capital').textContent, login: element('company-status').children?.[0],
            debug: JSON.parse(element('debug').textContent).company
        };
    }
    return {
        requests, storage, search,
        advance(ms) { now += ms; },
        resolve: target => send({ type: 'resolveTarget', target }),
        preview: () => send({ type: 'queryCompanyPreview', query: name }),
        company: () => send({ type: 'queryCompany', query: name }),
        contacts: profileUrl => send({ type: 'queryContacts', query: name, creditCode: code, profileUrl })
    };
}

test('automatic contact search on first lookup and verified reuse without storing contact details', async () => {
    const ext = setup({ items: [{ ...item, company_name: name + '分公司' }, item] });
    const result = await ext.search();
    assert.equal(result.legal, '张三');
    assert.equal(result.phone, '010-12345678');
    assert.equal(result.email, 'contact@example.com');
    assert.equal(result.statusHidden, true);
    assert.equal(result.debug.maigoo.via, 'search');
    assert.deepEqual(ext.storage, { ['maigoo:' + code]: '123' });
    const again = await ext.search();
    assert.equal(again.phone, result.phone);
    assert.equal(again.debug.maigoo.via, 'saved');
    assert.equal(again.debug.maigoo.cacheHit, true);
    assert.equal(again.debug.cacheHit, true);
    assert.equal(ext.requests.filter(req => req.url === link).length, 1);
    assert.equal(again.debug.sources.email, 'maigoo');
    assert.equal(ext.requests.filter(req => req.url.startsWith('https://www.so.com/')).length, 1);
    assert.ok(ext.requests.every(req => req.init.credentials === 'omit' && req.init.redirect !== 'follow'));
});

test('a verified session with no email keeps the placeholder without another login prompt', async () => {
    const page = profile(name, code).replace('<li>邮箱： contact@example.com</li>', '');
    const result = await setup({ page, session: () => sessionPage({ entName: name, regNo: code }) }).search();
    assert.equal(result.phone, '010-12345678');
    assert.equal(result.email, '-');
    assert.equal(result.statusHidden, true);
    assert.equal(result.debug.sources.phone, 'maigoo');
});

function sessionPage(record) {
    return new Response('window.loginStatus = 1; window.pageData = ' + JSON.stringify({ list: [record] }));
}

test('Aiqicha session runs last, only on the fixed origin and fills only missing fields', async () => {
    const page = profile(name, code).replace('<li>邮箱： contact@example.com</li>', '');
    const ext = setup({ page, session: url => {
        if (url.includes('/company_detail_')) {
            return new Response('window.pageData = ' + JSON.stringify({
                data: { pid: '12345', entName: name, regNo: code, email: 'mail@example.com' }
            }));
        }
        return sessionPage({ pid: '12345', entName: name, regNo: code, legalPerson: '其他人',
            regCap: '9万元', telephone: '010-88888888', email: 'm***@example.com' });
    } });
    const result = await ext.search();
    assert.equal(result.phone, '010-12345678');
    assert.equal(result.email, 'mail@example.com');
    assert.equal(result.legal, '张三');
    assert.equal(result.capital, '38,000 万元');
    assert.equal(result.debug.sources.email, 'aiqicha_session');
    assert.equal(result.debug.sources.phone, 'maigoo');
    assert.equal(result.statusHidden, true);
    assert.equal(ext.requests.at(-3).url, link);
    assert.ok(ext.requests.slice(0, -2).every(r => r.init.credentials === 'omit'));
    assert.ok(ext.requests.slice(-2).every(r => r.init.credentials === 'include' &&
        new URL(r.url).origin === 'https://aiqicha.baidu.com' && r.init.redirect === 'manual'));
    assert.ok(!JSON.stringify(ext.storage).includes('mail@example.com'));
});

test('a missing public company can be recovered by an exact full-name session match', async () => {
    const ext = setup({ items: [], session: () => sessionPage({
        entName: name, regNo: code, legalPerson: '张三', regCap: '30万元',
        telephone: '010-88888888', email: 'mail@example.com'
    }) });
    const result = await ext.search();
    assert.equal(result.capital, '30 万元');
    assert.equal(result.email, 'mail@example.com');
    assert.equal(result.statusHidden, true);
    assert.equal(result.debug.sources.legal, 'aiqicha_session');
});

test('login / verification prompt points to the requested company and never follows redirects', async () => {
    for (const session of [
        () => Response.redirect('https://example.org/verify'),
        () => new Response('window.loginStatus = 0; window.pageData = {"list":[]}'),
        () => new Response('<title>百度安全验证</title>')
    ]) {
        const ext = setup({ session, search: '<title>安全验证</title>' });
        const result = await ext.search();
        assert.equal(result.statusHidden, false);
        assert.equal(result.login.href, 'https://aiqicha.baidu.com/s?q=' + encodeURIComponent(name));
        assert.equal(result.login.rel, 'noopener noreferrer');
        assert.equal(result.legal, '张三');
        assert.equal(result.phone, '-');
        assert.equal(ext.requests.filter(r => r.init.credentials === 'include').length, 1);
    }
});

test('the session cannot merge unrelated, masked or unverified contacts', async () => {
    for (const record of [
        { entName: name, regNo: other, email: 'other@example.com' },
        { entName: name + '分公司', regNo: code, email: 'other@example.com' },
        { entName: name, regNo: '123456789012345', email: 'other@example.com' },
        { entName: name, regNo: code, email: 'ab***@example.com' }
    ]) {
        const ext = setup({ session: () => sessionPage(record), search: '<title>安全验证</title>' });
        const result = await ext.search();
        assert.equal(result.email, '-');
        assert.equal(result.legal, '张三');
        assert.equal(result.debug.sources.email, undefined);
    }
});

test('fill only missing fields; skip contact lookup if complete or the code is unavailable', async () => {
    const ai = { entName: name, unifiedCode: code, telephone: '010-88888888' };
    const result = await setup({ ai }).search();
    assert.equal(result.phone, ai.telephone);
    assert.equal(result.email, 'contact@example.com');
    assert.equal(result.debug.sources.phone, 'aiqicha');
    assert.equal(result.debug.sources.email, 'maigoo');
    const complete = setup({ ai: { ...ai, email: 'direct@example.com' } });
    assert.equal((await complete.search()).email, 'direct@example.com');
    const noCode = setup({ business: business(name, '-') });
    assert.equal((await noCode.search()).legal, '张三');
    for (const ext of [complete, noCode]) {
        assert.ok(!ext.requests.some(req => /www\.(so|maigoo)\.com/.test(req.url)));
    }
});

test('a blocked search preserves available fields and does not immediately retry', async () => {
    const ai = { entName: name, unifiedCode: code, email: 'direct@example.com' };
    const ext = setup({ ai, search: '<title>安全验证</title>' });
    for (let i = 0; i < 2; i++) {
        const result = await ext.search();
        assert.equal(result.email, ai.email);
        assert.equal(result.phone, '-');
        assert.equal(result.debug.maigoo.error, 'search_restricted');
    }
    assert.equal(ext.requests.filter(req => req.url.startsWith('https://www.so.com/')).length, 1);
});

test('never fall back to historical names, conflicting exact matches or a different detail page', async () => {
    for (const items of [[{ ...item, is_history: true }], [item, { ...item, company_name_digest: 'b'.repeat(32) }]]) {
        const ext = setup({ items });
        assert.ok((await ext.company()).error);
        assert.equal(ext.requests.length, 2);
    }
    const ext = setup({ business: business('同名分公司', code) });
    assert.equal((await ext.company()).legal, undefined);
});

test('only merge on matching codes, keeping existing public fields and dropping masks', async () => {
    const ai = { entName: name, unifiedCode: code, regCap: '10万美元', telephone: '010-****5678', email: 'a***@example.com' };
    const ext = setup({ ai });
    const result = await ext.company();
    assert.equal(result.capital, '10万美元');
    assert.equal(result.legal, '张三');
    assert.equal(result.phone, undefined);
    assert.equal(result.email, undefined);
    assert.equal((await setup({ ai: { ...ai, unifiedCode: other } }).company()).error, 'identity_conflict');
    const noCode = await setup({ ai: { ...ai, unifiedCode: '', email: 'other@example.com' } }).company();
    assert.equal(noCode.email, undefined);
});

test('search failure does not open tabs or import snippets; only allow a canonical company link', async () => {
    const ext = setup({ search: '<title>安全验证</title> 客服：010-12345678' });
    assert.equal((await ext.contacts()).error, 'search_restricted');
    assert.equal((await ext.contacts('https://www.maigoo.com.evil.example/company/123.html')).error, 'invalid_profile');
    assert.equal(ext.requests.length, 1);
    assert.equal((await ext.contacts(link + '?other=1')).email, 'contact@example.com');
    assert.equal(ext.requests[1].url, link);
    assert.equal(ext.storage['maigoo:' + code], '123');
});

test('redirects, rate limits, empty and ambiguous results stop without requesting any profile', async () => {
    const cases = [
        [Response.redirect('https://example.org/verify'), 'search_redirect'],
        [{ type: 'opaqueredirect', status: 0, headers: new Headers(), text: async () => '' }, 'search_redirect'],
        [new Response('', { status: 429 }), 'search_restricted'],
        [new Response('', { status: 503 }), 'search_failed'],
        [new Response('<title>搜索结果</title>'), 'profile_unavailable'],
        [new Response('<a href="' + link + '">A</a><a href="https://m.maigoo.com/company/999.html">B</a>'), 'multiple_profiles']
    ];
    for (const [searchResponse, error] of cases) {
        const ext = setup({ searchResponse });
        assert.equal((await ext.contacts()).error, error);
        assert.equal(ext.requests.length, 1);
        assert.equal(ext.requests[0].init.redirect, 'manual');
        assert.deepEqual(ext.storage, {});
    }
});

test('resolve a brand via the full company name, verify the profile and remember only its id', async () => {
    const url = 'https://m.maigoo.com/brand/456.html?from=site';
    const brand = '<a href="https://www.maigoo.com/company/999.html">关联公司</a>' +
        '<a href="' + link + '?dynamic=1">' + name + '</a><li>邮箱：other@example.com</li>';
    const ext = setup({ search: '<a data-mdurl="' + url + '">品牌</a>', brand });
    assert.equal((await ext.contacts()).email, 'contact@example.com');
    assert.deepEqual(ext.requests.slice(1).map(r => r.url), ['https://www.maigoo.com/brand/456.html', link]);
    assert.equal(ext.storage['maigoo:' + code], '123');
    const mismatch = setup({ brand, page: profile(name, other) });
    assert.equal((await mismatch.contacts(url)).error, 'identity_conflict');
    assert.equal(mismatch.requests.length, 2);
    assert.deepEqual(mismatch.storage, {});
    const loop = setup({ brand: '<a href="' + url + '">品牌</a>' });
    assert.equal((await loop.contacts(url)).error, 'profile_unavailable');
    assert.equal(loop.requests.length, 1);
});

test('recheck saved pages by full name and credit code on every use', async () => {
    for (const page of [profile(name, other), profile('其他企业', code)]) {
        const ext = setup({ page });
        assert.equal((await ext.contacts(link)).error, 'identity_conflict');
        assert.deepEqual(ext.storage, {});
        ext.storage['maigoo:' + code] = '123';
        const result = await ext.search();
        assert.equal(result.legal, '张三');
        assert.equal(result.phone, '-');
        assert.equal(result.debug.maigoo.error, 'identity_conflict');
    }
});

test('concurrent requests share a lookup, successful public data expires and errors are not cached', async () => {
    const ext = setup();
    const [first, second] = await Promise.all([ext.company(), ext.company()]);
    assert.deepEqual(first, second);
    assert.equal(ext.requests.length, 3);
    assert.equal((await ext.company()).debug.cacheHit, true);
    ext.advance(120001);
    assert.equal((await ext.company()).debug.cacheHit, undefined);
    assert.equal(ext.requests.length, 6);
    const failed = setup({ items: [] });
    await failed.company();
    await failed.company();
    assert.equal(failed.requests.length, 4);
});

test('a fresh worker can reuse public records but must never reuse a signed-in response', async () => {
    const cache = {};
    const page = profile(name, code).replace('<li>邮箱： contact@example.com</li>', '');
    const first = setup({ cache, page, session: () => sessionPage({ entName: name, regNo: code, email: 'account@example.com' }) });
    assert.equal((await first.search()).email, 'account@example.com');
    assert.ok(!JSON.stringify(cache).includes('account@example.com'));
    const next = setup({ cache, page });
    const result = await next.search();
    assert.equal(result.debug.cacheHit, true);
    assert.equal(result.email, '-');
    assert.equal(result.login.textContent, '登录爱企查');
    assert.equal(next.requests.filter(req => req.init.credentials === 'include').length, 1);
});

function icpList(owner) {
    return new Response('<table><tr><th>网站备案/许可证号</th><th>主办单位名称</th><th>网站域名</th></tr>' +
        '<tr><td><a href="/iab123">京ICP备12345678号-1</a></td><td>' + owner + '</td><td>example.com</td></tr></table>');
}

function icpDetail(status) {
    return new Response('<table><tr><td>网站备案/许可号</td><td>京ICP备12345678号-1</td>' +
        '<td>网站域名</td><td>example.com</td></tr><tr><td>主办单位性质</td><td>' + status + '</td></tr></table>');
}

test('subdomains share a resolved corporate filing; DNS remains host-specific', async () => {
    const ext = setup({ icp: url => url.includes('/search/')
        ? icpList('<a href="https://www.tianyancha.com/company/12345">' + name + '</a>')
        : icpDetail('企业') });
    const first = await ext.search('www.example.com');
    assert.equal(first.owner, name);
    assert.equal(first.status, '企业');
    assert.equal(first.phone, '010-12345678');
    const count = ext.requests.length;
    const second = await ext.search('app.example.com');
    assert.equal(second.email, 'contact@example.com');
    assert.equal(ext.requests.length, count + 1);
    assert.match(ext.requests.at(-1).url, /name=app\.example\.com/);
});

test('personal filings do not trigger enterprise queries or enter the corporate cache', async () => {
    const ext = setup({ icp: url => url.includes('/search/') ? icpList('李某') : icpDetail('个人') });
    assert.equal((await ext.search('www.example.com')).status, '个人');
    assert.equal((await ext.search('app.example.com')).phone, '-');
    assert.equal(ext.requests.filter(req => req.url.includes('beian.tianyancha.com')).length, 4);
    assert.equal(ext.requests.length, 6);
});

test('DNS reuse is host-specific and respects alias TTL and upstream age', async () => {
    const ext = setup({ dns: () => Response.json({ Answer: [
        { type: 5, data: 'cdn.example.com.', TTL: 8 },
        { type: 1, data: '192.0.2.7', TTL: 120 }
    ] }, { headers: { Age: '3' } }) });
    const resolve = () => ext.resolve('www.example.com');
    const [a, b] = await Promise.all([resolve(), resolve()]);
    assert.equal(a.ip, '192.0.2.7');
    assert.equal(a.ip, b.ip);
    ext.advance(4999);
    await resolve();
    assert.equal(ext.requests.length, 1);
    await ext.resolve('cdn.example.com');
    assert.equal(ext.requests.length, 2);
    ext.advance(1);
    await resolve();
    assert.equal(ext.requests.length, 3);
});

test('DNS cache is capped at 60 seconds and ignores invalid, expired or missing TTLs', async () => {
    for (const TTL of [0, -1, undefined, '120', 900]) {
        const ext = setup({ dns: () => Response.json({ Answer: [{ type: 1, data: '192.0.2.9', TTL }] }) });
        await ext.resolve('example.com');
        ext.advance(59999);
        assert.equal((await ext.resolve('example.com')).ip, '192.0.2.9');
        assert.equal(ext.requests.length, TTL === 900 ? 1 : 2);
        ext.advance(1);
        await ext.resolve('example.com');
        assert.equal(ext.requests.length, TTL === 900 ? 2 : 3);
    }
    const bad = setup({ dns: () => Response.json({ Answer: [{ type: 1, data: '300.0.0.1', TTL: 100 }] }) });
    assert.equal((await bad.resolve('example.com')).ip, '');
    await bad.resolve('example.com');
    assert.equal(bad.requests.length, 2);
});

test('preview reuses in-flight data, and a later credit-code conflict still rejects the result', async () => {
    let finish;
    const ext = setup({ guest: () => new Promise(resolve => { finish = resolve; }) });
    const pending = ext.company();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(await ext.preview(), { legal: '张三', capital: '38000.00万人民币' });
    assert.equal(ext.requests.length, 3);
    finish(sessionPage({ entName: name, regNo: other, legalPerson: '李四' }));
    assert.equal((await pending).error, 'identity_conflict');
    assert.equal(await ext.preview(), null);
    assert.equal(ext.requests.length, 3);
});
