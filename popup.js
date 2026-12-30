document.addEventListener('DOMContentLoaded', function() {
    // DOM元素引用
    var queryInput = document.getElementById('query');
    var searchBtn = document.getElementById('btn-search');
    var topInput = document.getElementById('top-query');
    var companyEl = document.getElementById('card-company');
    var hostKvEl = document.getElementById('kv-host');
    var ipKvEl = document.getElementById('kv-ip');
    var legalEl = document.getElementById('card-legal');
    var capitalEl = document.getElementById('card-capital');
    var phoneEl = document.getElementById('card-phone');
    var emailEl = document.getElementById('card-email');
    const companyFields = { legal: legalEl, capital: capitalEl, phone: phoneEl, email: emailEl };
    var companyStatusEl = document.getElementById('company-status');
    var contactForm = document.getElementById('contact-lookup');
    var contactUrl = document.getElementById('contact-url');
    var contactSubmit = document.getElementById('contact-submit');
    var currentCompany = null;
    var icpLookupStatusEl = document.getElementById('icp-lookup-status');
    var icpCompanyEl = document.getElementById('card-icp-company');
    var icpNumberEl = document.getElementById('card-icp-number');
    var icpStatusEl = document.getElementById('card-icp-status');
    var debugBox = document.getElementById('debug');
    var debugToggle = document.getElementById('debug-toggle');
    var themeBtn = document.getElementById('btn-theme');
    var settingsBtn = document.getElementById('btn-settings');
    
    // VT 页面的元素
    var vtScoreEl = document.getElementById('vt-score');
    var vtTotalEnginesEl = document.getElementById('vt-total-engines');
    var vtMaliciousCountEl = document.getElementById('vt-malicious-count');
    var vtStatusEl = document.getElementById('vt-status');
    var vtVendorsEl = document.getElementById('vt-vendors');
    var vtDebugBox = document.getElementById('vt-debug');
    var vtDebugToggle = document.getElementById('vt-debug-toggle');
    
    
    // 设置弹窗元素
    var settingsModal = document.getElementById('settings-modal');
    var closeSettingsBtn = document.getElementById('btn-close-settings');
    var vtApiKeyInput = document.getElementById('vt-api-key');
    var saveVtKeyBtn = document.getElementById('btn-save-vt-key');
    var clearVtKeyBtn = document.getElementById('btn-clear-vt-key');
    var vtApiKeyStatus = document.getElementById('vt-api-key-status');

    // 工具函数
    function setText(el, text) { 
        el.textContent = text || '-'; 
        el.classList.toggle('muted', !text); 
    }

    function setLoading(el, text) {
        el.textContent = text || '正在获取中...';
        el.classList.remove('muted');
    }
    
    function decodeUnicode(str) {
        try {
            if (!str) return '';
            return str.replace(/\\u([0-9a-fA-F]{4})/g, function(_, g) {
                try { 
                    return String.fromCharCode(parseInt(g, 16)); 
                } catch(e) { 
                    return _; 
                }
            });
        } catch(e) { 
            return str || ''; 
        }
    }

    function normalizeFetchedValue(value) {
        var text = decodeUnicode(String(value || '')).trim();
        if (!text || /^(?:[-\u2013\u2014]+|\/+|N\/A|null|undefined|\u6682\u65e0|\u65e0|\u672a\u77e5)$/i.test(text)) {
            return '';
        }
        return text;
    }
    
    function formatCapital(raw) {
        var text = normalizeFetchedValue(raw);
        var match = text.match(/^(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*(万|亿)?\s*(?:元(?:人民币)?|人民币|\(元\))$/);
        if (!match) return text;

        var integer = match[1].replace(/,/g, '');
        var fraction = match[2] ? match[2].slice(1) : '';
        var digits = integer + fraction;
        var point = integer.length + (match[3] === '亿' ? 4 : match[3] === '万' ? 0 : -4);
        var whole = point > 0 ? digits.slice(0, point).padEnd(point, '0') : '0';
        var decimal = (point > 0 ? digits.slice(point) : '0'.repeat(-point) + digits).replace(/0+$/, '');
        whole = whole.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        return whole + (decimal ? '.' + decimal : '') + ' 万元';
    }

    function setCompanyStatus(message, muted = false) {
        companyStatusEl.hidden = !message;
        companyStatusEl.textContent = message;
        companyStatusEl.classList.toggle('muted', muted);
    }

    function showAiqichaLogin(name) {
        setCompanyStatus('部分信息未获取，可', true);
        const link = document.createElement('a');
        link.className = 'icp-query-link';
        link.href = 'https://aiqicha.baidu.com/s?q=' + encodeURIComponent(name);
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = '登录爱企查';
        companyStatusEl.append(link, ' 后重新查询');
    }

    function resetContactLookup() {
        currentCompany = null;
        contactForm.hidden = true;
        contactUrl.value = '';
        contactSubmit.disabled = false;
        phoneEl.title = emailEl.title = '';
    }

    function setIcpLookupStatus(message, queryUrl) {
        if (!icpLookupStatusEl) return;
        icpLookupStatusEl.replaceChildren();
        icpLookupStatusEl.hidden = !message;
        if (!message) return;

        icpLookupStatusEl.appendChild(document.createTextNode(message + ' '));
        var queryLink = document.createElement('a');
        queryLink.className = 'icp-query-link';
        queryLink.href = /^https:\/\/beian\.tianyancha\.com\/(?:search\/[a-z0-9.-]+|i[a-z0-9]+)$/i.test(queryUrl || '')
            ? queryUrl
            : 'https://beian.tianyancha.com/';
        queryLink.target = '_blank';
        queryLink.rel = 'noopener noreferrer';
        queryLink.textContent = '天眼查备案查询';
        icpLookupStatusEl.appendChild(queryLink);
    }

    function renderCompanyResult(result) {
        result = result || {};
        if (result.company) setText(companyEl, decodeUnicode(result.company));
        setText(legalEl, result.legal ? decodeUnicode(result.legal) : '');
        setText(capitalEl, result.capital ? formatCapital(result.capital) : '');
        setText(phoneEl, result.phone || '');
        setText(emailEl, result.email || '');

        const messages = {
            invalid_query: '请输入有效域名或企业全称',
            not_found: '未查到全称一致的企业',
            ambiguous_company: '查到多家同名企业，无法确认主体',
            identity_conflict: '企业身份信息不一致，未合并数据',
            no_public_data: '暂时无法获取公开企业信息'
        };
        if (result.error) {
            setCompanyStatus(messages[result.error] || '企业信息查询失败，请稍后重试');
            return;
        }
        if (!result.company) return;
        currentCompany = result;
        const sources = result.debug.sources;
        if (sources.phone === 'maigoo') phoneEl.title = '买购网公开联系电话';
        if (sources.email === 'maigoo') emailEl.title = '买购网公开邮箱';
        const missingContact = !result.phone || !result.email;
        contactForm.hidden = !result.creditCode || !missingContact || !result.debug.maigoo;
        const error = result.debug.maigoo?.error;
        if (missingContact && error && error !== 'no_public_contacts') {
            const reasons = {
                search_redirect: '搜索发生跳转，暂未补齐公开联系方式',
                search_restricted: '搜索受限，暂未补齐公开联系方式',
                multiple_profiles: '匹配到多个买购页面，未合并联系方式',
                identity_conflict: '企业身份信息不一致，未合并联系方式',
                invalid_profile: '请输入买购网企业页或品牌页链接'
            };
            setCompanyStatus(reasons[error] || '暂未获取到可核验的公开联系方式', true);
        } else {
            setCompanyStatus('');
        }
    }

    async function completeContacts(company, profileUrl) {
        contactSubmit.disabled = true;
        if (!company.phone) setLoading(phoneEl);
        if (!company.email) setLoading(emailEl);
        setCompanyStatus('');
        const contacts = await chrome.runtime.sendMessage({
            type: 'queryContacts', query: company.company, creditCode: company.creditCode, profileUrl
        }).catch(() => null);
        if (company !== currentCompany) return;
        contactSubmit.disabled = false;
        const error = contacts ? contacts.error : 'request_failed';
        company.debug.maigoo = { ...contacts?.debug, error };
        if (!error) {
            for (const key of ['phone', 'email']) {
                if (company[key] || !contacts[key]) continue;
                company[key] = contacts[key];
                company.debug.sources[key] = 'maigoo';
            }
        }
        renderCompanyResult(company);
        showDebugPatch({ company: company.debug });
    }

    contactForm.addEventListener('submit', function(event) {
        event.preventDefault();
        const url = contactUrl.value.trim();
        if (url && currentCompany?.creditCode && !contactSubmit.disabled) {
            completeContacts(currentCompany, url);
        }
    });

    function getActiveHost(cb) {
        chrome.tabs.query({active: true, currentWindow: true}, function(tabs) {
            try {
                var url = new URL((tabs[0] && tabs[0].url) || "");
                cb(url.hostname || '');
            } catch(e) { 
                cb(''); 
            }
        });
    }

    async function resolveTarget(host) {
        return await chrome.runtime.sendMessage({ type: 'resolveTarget', target: host });
    }

    async function queryCompany(q) {
        return await chrome.runtime.sendMessage({ type: 'queryCompany', query: q });
    }

    async function queryDomainIcp(q, preview) {
        return chrome.runtime.sendMessage({ type: 'queryTianyanchaIcp', query: q, preview }).catch(function(error) {
            return { error: 'request_failed', debug: { error: String(error) } };
        });
    }

    async function queryVirusTotal(domain, apiKey) {
        return await chrome.runtime.sendMessage({ type: 'queryVirusTotal', domain: domain, apiKey });
    }

    function mergeDebugText(existingText, patch) {
        if (existingText && existingText.trim()) {
            try {
                return JSON.stringify({ ...JSON.parse(existingText), ...patch }, null, 2);
            } catch (e) {}
        }
        return JSON.stringify(patch, null, 2);
    }

    function showDebugPatch(patch) {
        if (!debugBox || !debugToggle) return;
        debugToggle.style.display = 'flex';
        debugBox.textContent = mergeDebugText(debugBox.textContent, patch);
    }


    var refreshId = 0;
    var currentDomain = '';
    var activeView = 'domain-info';
    var virusTotalRequestId = 0;

    async function loadCompanyDetails(name, requestId, isManualCompanySearch = false, pending = null) {
        const lookup = pending || queryCompany(name);
        let finished = false;
        // Fast cache hits need no extra message. Only preview after confirming the filing owner.
        const timer = setTimeout(async () => {
            if (requestId !== refreshId) return;
            const preview = await chrome.runtime.sendMessage({ type: 'queryCompanyPreview', query: name }).catch(() => null);
            if (!preview || finished || requestId !== refreshId) return;
            setText(companyEl, name);
            setText(legalEl, decodeUnicode(preview.legal));
            setText(capitalEl, formatCapital(preview.capital));
        }, 100);
        const result = await lookup.catch(() => null) || { error: 'request_failed' };
        finished = true;
        clearTimeout(timer);
        if (requestId !== refreshId) return;
        if (isManualCompanySearch && !result.company) setText(companyEl, '');
        renderCompanyResult(result);
        if (result.debug) showDebugPatch({ company: result.debug });
        if (result.error && !['no_public_data', 'not_found'].includes(result.error)) return;

        if (result.creditCode && (!result.phone || !result.email)) {
            await completeContacts(result);
            if (requestId !== refreshId) return;
        }

        // The session is the last source, never a replacement for verified public fields.
        const missing = Object.keys(companyFields).filter(key => !result[key]);
        if (!missing.length || result.debug.aiqicha?.restriction === 'http_429') return;
        if (!result.creditCode && Object.values(result.debug.sources).includes('aicha')) return;
        for (const key of missing) setLoading(companyFields[key]);
        setCompanyStatus('');
        contactSubmit.disabled = true;
        const extra = await chrome.runtime.sendMessage({
            type: 'queryAiqichaSession', query: name, creditCode: result.creditCode
        }).catch(() => null);
        if (requestId !== refreshId) return;
        contactSubmit.disabled = false;
        result.debug.aiqichaSession = { ...extra?.debug, error: extra ? extra.error : 'request_failed' };
        if (extra?.company && !extra.error) {
            result.company = name;
            result.creditCode ||= extra.creditCode;
            delete result.error;
            for (const key of missing) {
                if (!extra[key]) continue;
                result[key] = extra[key];
                result.debug.sources[key] = 'aiqicha_session';
            }
        }
        renderCompanyResult(result);
        if (extra?.suggestLogin && missing.some(key => !result[key])) {
            showAiqichaLogin(name);
        } else if (extra?.error === 'identity_conflict' || extra?.error === 'ambiguous_company') {
            setCompanyStatus('无法确认爱企查返回的企业身份，已保留原查询结果', true);
        }
        showDebugPatch({ company: result.debug });
    }

    function refresh(allowCompanySearch) {
        var requestId = ++refreshId;
        var q = queryInput.value.trim();
        var target = getDomainTarget(q);
        currentDomain = target ? target.hostname : '';
        
        // 清空显示
        setText(hostKvEl, currentDomain);
        setLoading(ipKvEl);
        setLoading(companyEl);
        setLoading(legalEl);
        setLoading(capitalEl);
        setLoading(phoneEl);
        setLoading(emailEl);
        setLoading(icpCompanyEl);
        resetContactLookup();
        setCompanyStatus('');
        setIcpLookupStatus('');
        setLoading(icpNumberEl);
        setLoading(icpStatusEl);
        
        if (debugBox) { 
            debugBox.style.display = 'none'; 
            debugBox.textContent = ''; 
        }
        if (debugToggle) {
            debugToggle.style.display = 'none';
            debugToggle.classList.remove('expanded');
        }

        if (activeView === 'security-check') loadVirusTotalData(currentDomain);
        if (!target) {
            setText(ipKvEl, '');
            setText(icpCompanyEl, '');
            setText(icpNumberEl, '');
            setText(icpStatusEl, '');

            // A manual free-text search can be a company name.
            if (allowCompanySearch && q && !/[/:\\@?#]/.test(q) && !/\.[a-z0-9-]+\.?$/i.test(q)) {
                loadCompanyDetails(q, requestId, true);
            } else {
                setText(companyEl, '');
                renderCompanyResult(null);
                if (allowCompanySearch) setCompanyStatus('请输入有效域名或企业全称');
            }
            return;
        }

        // 获取IP地址
        resolveTarget(currentDomain).then(function(r) {
            if (requestId !== refreshId) return;
            setText(ipKvEl, (r && r.ip) || '未获取到');
        }).catch(function() {
            if (requestId !== refreshId) return;
            setText(ipKvEl, '未获取到');
        });

        queryDomainIcp(target.hostname, true).then(async function(r) {
            if (requestId !== refreshId) return;
            let pending = null;
            if (r?.pendingDetail) {
                // Only a matching corporate profile qualifies for this early public lookup.
                const owner = r.company;
                setText(icpCompanyEl, owner);
                setText(companyEl, owner);
                setText(icpNumberEl, r.icpNumber);
                pending = queryCompany(owner).catch(() => null);
                r = await queryDomainIcp(target.hostname, false);
                if (requestId !== refreshId) return;
                if (r?.company !== owner) pending = null;
            }
            r = r || {};
            var company = normalizeFetchedValue(r.company);
            var icpNumber = normalizeFetchedValue(r.icpNumber);
            var icpStatus = normalizeFetchedValue(r.icpStatus);
            setText(icpCompanyEl, company);
            setText(companyEl, company);
            setText(icpNumberEl, icpNumber);
            setText(icpStatusEl, icpStatus);

            if (r.debug) showDebugPatch({ tianyancha: r.debug });

            if (r.error || !company) {
                renderCompanyResult(null);
                if (r.error === 'invalid_domain') return;

                var message = '备案查询暂不可用，可直接搜索企业全称或手动核对';
                if (r.error === 'not_found') message = '天眼查未查到备案记录，可手动核对';
                if (icpNumber && !company) message = '未获取到备案主办单位，请手动核对';
                setIcpLookupStatus(message, r.url);
                return;
            }

            if (icpNumber && !icpStatus) {
                setIcpLookupStatus('未获取到备案主体性质，可手动核对', r.detailUrl || r.url);
            }

            if (!r.canLookupCompany) {
                renderCompanyResult(null);
                return;
            }

            loadCompanyDetails(company, requestId, false, pending);
        });
    }

    // ???
    getActiveHost(function(host) {
        queryInput.value = host || '';
        if (queryInput && queryInput.style.display !== 'none') { 
        queryInput.select();
        }
        if (host) { 
            refresh(); 
        }
    });
    
    // 搜索按钮事件
    if (searchBtn) {
        searchBtn.addEventListener('click', function() {
            if (topInput && topInput.style.display === 'none') {
                topInput.style.display = 'block';
                searchBtn.style.display = 'none';
                topInput.value = queryInput.value;
                topInput.focus();
                topInput.select();
                return;
            }
            if (topInput) { 
                queryInput.value = topInput.value.trim(); 
            }
            refresh(true);
        });
    }
    
    // 顶部搜索输入框事件
    if (topInput) {
        topInput.addEventListener('keydown', function(e) {
            if (e.key === 'Enter' && !e.isComposing) {
                queryInput.value = topInput.value.trim();
                refresh(true);
            } else if (e.key === 'Escape') {
                topInput.style.display = 'none';
                searchBtn.style.display = '';
            }
        });
        
        topInput.addEventListener('blur', function() {
            topInput.style.display = 'none';
            searchBtn.style.display = '';
        });
    }
    
    // 主输入框事件
    if (queryInput) { 
        queryInput.addEventListener('keydown', function(e) { 
            if (e.key === 'Enter' && !e.isComposing) {
                refresh(true);
            } 
        }); 
    }
    
    // 主题切换功能
    const themes = ['default', 'dark', 'tech', 'nature', 'dream', 'vibrant'];
    let currentThemeIndex = 0;
    
    // 从存储中恢复主题
    chrome.storage.local.get(['theme'], function(result) {
        if (result.theme) {
            const savedIndex = themes.indexOf(result.theme);
            if (savedIndex !== -1) {
                currentThemeIndex = savedIndex;
                applyTheme(result.theme);
            }
        }
    });
    
    function applyTheme(themeName) {
        // 移除所有主题类
        document.body.classList.remove('theme-dark', 'theme-tech', 'theme-nature', 'theme-dream', 'theme-vibrant');
        
        // 添加新主题类
        if (themeName !== 'default') {
            document.body.classList.add('theme-' + themeName);
        }
        
        // 保存到存储
        chrome.storage.local.set({theme: themeName});
    }
    
    // 主题切换按钮事件
    if (themeBtn) {
        themeBtn.addEventListener('click', function() {
            currentThemeIndex = (currentThemeIndex + 1) % themes.length;
            const newTheme = themes[currentThemeIndex];
            applyTheme(newTheme);
            
            // 更新按钮图标
            const icons = ['🎨', '🌙', '💻', '🌿', '✨', '🔥'];
            themeBtn.textContent = icons[currentThemeIndex];
        });
    }
    
    // 调试信息切换事件
    if (debugToggle) {
        debugToggle.addEventListener('click', function() {
            const isExpanded = debugToggle.classList.contains('expanded');
            if (isExpanded) {
                debugToggle.classList.remove('expanded');
                debugBox.style.display = 'none';
            } else {
                debugToggle.classList.add('expanded');
                debugBox.style.display = 'block';
            }
        });
    }

    // 标签页切换
    const tabButtons = document.querySelectorAll('.tab-btn');
    const tabContents = document.querySelectorAll('.tab-content');
    tabButtons.forEach(function(button){
        button.addEventListener('click', function(){
            const target = this.getAttribute('data-tab');
            const previousView = activeView;
            activeView = target;
            tabButtons.forEach(b=>b.classList.remove('active'));
            tabContents.forEach(c=>c.classList.remove('active'));
            this.classList.add('active');
            document.getElementById('tab-' + target).classList.add('active');
            
            
            if (target === 'security-check' && previousView !== target) {
                loadVirusTotalData(currentDomain);
            } else if (target !== 'security-check') {
                virusTotalRequestId++;
            }
        });
    });

    function setVirusTotalMessage(className, text) {
        var message = document.createElement('div');
        message.className = className;
        message.textContent = text;
        vtVendorsEl.replaceChildren(message);
    }

    function resetVirusTotal() {
        setText(vtScoreEl, '');
        setText(vtTotalEnginesEl, '');
        setText(vtMaliciousCountEl, '');
        setText(vtStatusEl, '');
        vtScoreEl.closest('.score-circle').style.background = '';
        vtMaliciousCountEl.style.color = '';
        vtStatusEl.style.color = '';
        vtDebugToggle.style.display = 'none';
        vtDebugToggle.classList.remove('expanded');
        vtDebugBox.style.display = 'none';
        vtDebugBox.textContent = '';
    }

    const virusTotalVendorStyles = {
        malicious: ['malicious', 'Malicious'],
        suspicious: ['suspicious', 'Suspicious'],
        harmless: ['clean', 'Clean'],
        undetected: ['unrated', 'Unrated'],
        timeout: ['unrated', 'Timeout'],
        'confirmed-timeout': ['unrated', 'Timeout'],
        failure: ['unrated', 'Failed'],
        'type-unsupported': ['unrated', 'Unsupported']
    };

    function renderVirusTotalVendors(vendors) {
        if (!vendors.length) {
            setVirusTotalMessage('no-data', '暂无检测结果');
            return;
        }
        const rows = vendors.map(vendor => {
            const [style, label] = virusTotalVendorStyles[vendor.category] || ['unrated', 'Unrated'];
            const item = document.createElement('div');
            const name = document.createElement('span');
            const verdict = document.createElement('span');
            item.className = 'vendor-item';
            name.className = 'vendor-name';
            name.textContent = vendor.name;
            verdict.className = 'vendor-result ' + style;
            verdict.textContent = vendor.result && (style === 'malicious' || style === 'suspicious')
                ? label + ' · ' + vendor.result
                : label;
            item.append(name, verdict);
            return item;
        });
        vtVendorsEl.replaceChildren(...rows);
    }

    const virusTotalMessages = {
        missing_key: ['error vt-api-key-warning', '您还未配置VirusTotal API Key', '未配置'],
        invalid_key: ['error', 'VirusTotal API Key 无效，请检查设置', '查询失败'],
        access_denied: ['error', 'VirusTotal 拒绝访问，请检查 API Key 权限', '查询失败'],
        rate_limited: ['error', 'VirusTotal 查询次数已达上限，请稍后再试', '已限流'],
        no_data: ['no-data', 'VirusTotal 暂无可用的检测数据', '无检测数据'],
        request_failed: ['error', '未能获取VirusTotal数据，请稍后再试', '查询失败']
    };

    function showVirusTotalError(error) {
        const [className, message, status] = virusTotalMessages[error] || virusTotalMessages.request_failed;
        setVirusTotalMessage(className, message);
        setText(vtStatusEl, status);
    }

    function renderVirusTotalReport(result) {
        const score = Math.round((1 - (result.maliciousCount + result.suspiciousCount) / result.ratedEngines) * 100);
        const statusColors = {
            Malicious: ['var(--error-color)', '#dc3545'],
            Suspicious: ['var(--warning-color)', '#ffc107'],
            Clean: ['var(--success-color)', '#28a745']
        };
        const color = statusColors[result.status];

        setText(vtTotalEnginesEl, String(result.totalEngines));
        setText(vtMaliciousCountEl, String(result.maliciousCount));
        setText(vtStatusEl, result.status);
        // Undetected reports have no engine confirming the domain as harmless.
        if (result.status !== 'Undetected') setText(vtScoreEl, score + '%');
        if (color) {
            vtScoreEl.closest('.score-circle').style.background = 'linear-gradient(135deg, ' + color.join(', ') + ')';
            vtStatusEl.style.color = color[0];
        }
        if (result.maliciousCount > 0) vtMaliciousCountEl.style.color = 'var(--error-color)';
        renderVirusTotalVendors(result.vendors || []);
    }

    function loadVirusTotalData(domain) {
        const requestId = ++virusTotalRequestId;
        resetVirusTotal();
        if (!domain) {
            setVirusTotalMessage('no-data', '请输入有效域名以查看安全检测');
            return;
        }

        setLoading(vtStatusEl, '正在查询...');
        setVirusTotalMessage('loading', '正在加载检测结果...');
        chrome.storage.local.get(['vtApiKey'], function(result) {
            if (requestId !== virusTotalRequestId) return;
            const apiKey = (result && result.vtApiKey) || '';
            if (!apiKey) {
                showVirusTotalError('missing_key');
                return;
            }

            queryVirusTotal(domain, apiKey).then(function(report) {
                if (requestId !== virusTotalRequestId) return;
                if (report && report.debug) {
                    vtDebugToggle.style.display = 'flex';
                    vtDebugBox.textContent = JSON.stringify({ virustotal: report.debug }, null, 2);
                }
                if (!report || report.source !== 'virustotal' || report.error) {
                    if (report?.error === 'no_data' && report.totalEngines) {
                        setText(vtTotalEnginesEl, String(report.totalEngines));
                        renderVirusTotalVendors(report.vendors || []);
                        setText(vtStatusEl, '无检测数据');
                    } else {
                        showVirusTotalError(report?.error);
                    }
                    return;
                }
                if (!Number.isFinite(report.ratedEngines) || report.ratedEngines <= 0) {
                    showVirusTotalError('no_data');
                    return;
                }
                renderVirusTotalReport(report);
            }).catch(function() {
                if (requestId !== virusTotalRequestId) return;
                resetVirusTotal();
                showVirusTotalError('request_failed');
            });
        });
    }


    // VT 调试信息收起展开
    if (vtDebugToggle) {
        vtDebugToggle.addEventListener('click', function(){
            const open = vtDebugToggle.classList.contains('expanded');
            if (open) { vtDebugToggle.classList.remove('expanded'); vtDebugBox.style.display='none'; }
            else { vtDebugToggle.classList.add('expanded'); vtDebugBox.style.display='block'; }
        });
    }


    // 设置弹窗相关功能
    if (settingsBtn) {
        settingsBtn.addEventListener('click', function(){
            settingsModal.style.display = 'block';
            loadApiKey();
        });
    }

    if (closeSettingsBtn) {
        closeSettingsBtn.addEventListener('click', function(){
            settingsModal.style.display = 'none';
        });
    }

    // 点击弹窗外部关闭
    if (settingsModal) {
        settingsModal.addEventListener('click', function(e){
            if (e.target === settingsModal) {
                settingsModal.style.display = 'none';
            }
        });
    }

    // 保存API Key
    if (saveVtKeyBtn) {
        saveVtKeyBtn.addEventListener('click', function(){
            const apiKey = vtApiKeyInput.value.trim();
            if (apiKey) {
                chrome.storage.local.set({vtApiKey: apiKey}, function(){
                    if (chrome.runtime.lastError) {
                        vtApiKeyStatus.textContent = 'API Key 保存失败';
                        vtApiKeyStatus.className = 'api-key-status error';
                        return;
                    }
                    vtApiKeyStatus.textContent = 'API Key 保存成功！';
                    vtApiKeyStatus.className = 'api-key-status set';
                    if (activeView === 'security-check') loadVirusTotalData(currentDomain);
                });
            } else {
                vtApiKeyStatus.textContent = '请输入有效的API Key';
                vtApiKeyStatus.className = 'api-key-status error';
            }
        });
    }

    // 清除API Key
    if (clearVtKeyBtn) {
        clearVtKeyBtn.addEventListener('click', function(){
            chrome.storage.local.remove(['vtApiKey'], function(){
                if (chrome.runtime.lastError) {
                    vtApiKeyStatus.textContent = 'API Key 清除失败';
                    vtApiKeyStatus.className = 'api-key-status error';
                    return;
                }
                vtApiKeyInput.value = '';
                vtApiKeyStatus.textContent = 'API Key 已清除';
                vtApiKeyStatus.className = 'api-key-status';
                if (activeView === 'security-check') loadVirusTotalData(currentDomain);
            });
        });
    }

    // 加载API Key
    function loadApiKey() {
        chrome.storage.local.get(['vtApiKey'], function(result){
            if (result.vtApiKey) {
                vtApiKeyInput.value = result.vtApiKey;
                vtApiKeyStatus.textContent = 'API Key 已设置';
                vtApiKeyStatus.className = 'api-key-status set';
            } else {
                vtApiKeyInput.value = '';
                vtApiKeyStatus.textContent = '未设置API Key';
                vtApiKeyStatus.className = 'api-key-status';
            }
        });
    }
});
