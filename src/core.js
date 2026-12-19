/**
 * DevToolsGuard — Client-side DevTools Detection & DOM Integrity Protection.
 * Author: halcyon1902 (https://github.com/halcyon1902)
 *
 * Tính năng chính:
 * - Phát hiện mở DevTools / Console qua nhiều tầng tín hiệu (D1–D12), có thể bật/tắt các detector nhạy cảm.
 * - Bảo vệ toàn vẹn DOM chống sửa đổi trực tiếp qua DevTools (DomProtector: attr | text | full, vùng loại trừ [dg-ignore]).
 * - Chặn phím tắt DevTools (F12, Ctrl+Shift+I/J/C, Ctrl+U/S) và tùy chọn chặn copy/cut/paste/select/chuột phải.
 * - Khóa tạm thời Console, fetch/XHR/sendBeacon và làm mờ giao diện khi phát hiện vi phạm.
 * - Ghi nhận lịch sử vi phạm phía client (localStorage có obfuscation + FNV-1a checksum chống sửa tay cơ bản).
 * - Hỗ trợ cấu hình qua thuộc tính thẻ <script dg-*> hoặc API JavaScript (DevToolsGuard).
 *
 * Lưu ý bảo mật:
 * Các cơ chế phía client chỉ mang tính cảnh báo và làm khó can thiệp (deterrent),
 * không thể thay thế xác thực và kiểm tra phân quyền ở phía server.
 *
 * License: MIT
 */
function createNoopGuard() {
    function noop() {}
    noop.stop = function() {};
    noop.status = function() { return { active: false, strikes: 0, history: [] }; };
    noop.protect = function() { return null; };
    noop.safeUpdate = function() {};
    try { Object.freeze(noop); } catch (e) {}
    return noop;
}

export function createDevToolsGuard(global) {
    'use strict';

    if (!global || !global.document || !global.location) {
        return createNoopGuard();
    }

    const document = global.document;
    const navigator = global.navigator;
    const console = global.console;

    // Lưu tham chiếu hàm gốc từ sớm (Early Reference Caching) để hạn chế bị hook/override
    const _setTimeout    = global.setTimeout.bind(global);
    const _clearTimeout  = global.clearTimeout.bind(global);
    const _setInterval   = global.setInterval.bind(global);
    const _clearInterval = global.clearInterval.bind(global);
    const _perfNow       = (global.performance && global.performance.now) ? global.performance.now.bind(global.performance) : Date.now;
    const _fnToString    = Function.prototype.toString;
    const _defineProp    = Object.defineProperty;
    const _rawFetch      = (global.fetch && typeof global.fetch === 'function') ? global.fetch.bind(global) : null;
    const _rawXHR        = global.XMLHttpRequest;
    const _rawXHRSend    = (_rawXHR && _rawXHR.prototype) ? _rawXHR.prototype.send : null;
    const _rawSendBeacon = (global.navigator && typeof global.navigator.sendBeacon === 'function')
        ? global.navigator.sendBeacon.bind(global.navigator)
        : null;

    const _rawConsole = {
        log:   console.log ? console.log.bind(console) : function() {},
        clear: console.clear ? console.clear.bind(console) : function() {}
    };

    const SCRIPT_SELECTOR = 'script[src*="devtools-guard"]';

    const DEFAULT_CONFIG = {
        ignore:               null,          // () => bool — trả về true để bỏ qua kiểm tra (VD: tài khoản admin)
        clearLog:             true,          // tự động console.clear() sau mỗi chu kỳ kiểm tra
        disableSelect:        false,         // chặn bôi đen văn bản
        disableCopy:          false,         // chặn Ctrl+C / copy
        disableCut:           false,         // chặn Ctrl+X / cut
        disablePaste:         false,         // chặn Ctrl+V / paste
        disableContextMenu:   false,         // chặn menu chuột phải
        countdown:            30,            // số giây đếm ngược trước khi tự động chuyển hướng
        redirectUrl:          null,          // URL chuyển hướng khi hết thời gian (mặc định: origin trang hiện tại)
        ignoreLocalhost:      false,         // bỏ qua kiểm tra trên localhost / 127.0.0.1
        threshold:            100,           // ngưỡng thời gian (ms) cho debugger timing (D1)
        initialDelay:         500,           // thời gian chờ (ms) trước chu kỳ kiểm tra đầu tiên
        requiredViolations:   2,             // số lần lặp cần thiết để xác nhận các tín hiệu console/size/emulation
        protectElements:      '[dg-protect]', // CSS selector các phần tử cần bảo vệ chống sửa đổi DOM
        protectTargets:       'body',        // CSS selector các phần tử cần làm mờ và khóa tương tác khi cảnh báo
        disableConsole:       true,          // khóa tạm thời console khi phát hiện DevTools
        disableNetwork:       true,          // khóa tạm thời fetch/XHR/sendBeacon khi phát hiện DevTools
        enableDebuggerCheck:  false,         // bật D1 (debugger timing — mặc định tắt để tránh pause luồng JS)
        enableSizeCheck:      false,         // bật D2 (window size delta — mặc định tắt để tránh false positive khi zoom)
        enableEmulationCheck: false,         // bật D11 (phát hiện giả lập mobile User-Agent trên desktop)
        storageSeed:          null,          // seed tùy chỉnh cho obfuscation localStorage
        reportUrl:            null,          // URL POST tùy chọn để gửi sự kiện phát hiện về server
        reportHeaders:        null,          // object headers tùy chọn đi kèm reportUrl
        onDetect:             null,          // callback(reason) tùy chỉnh thay cho giao diện cảnh báo mặc định
        onTamper:             null           // callback(element) khi phát hiện can thiệp DOM trái phép
    };

    function getBrowser() {
        if (navigator.userAgentData !== undefined) return 'Chrome';
        if (navigator.userAgent.indexOf('Edg') !== -1) return 'Edge';
        return navigator.userAgent.indexOf('Firefox') !== -1 ? 'Firefox' : 'Chrome';
    }

    function readScriptAttrs() {
        const scripts = document.querySelectorAll(SCRIPT_SELECTOR);
        const tag = scripts[scripts.length - 1];
        if (!tag) return {};
        const cfg = {};

        function boolAttr(attr) { return tag.getAttribute(attr) !== 'false'; }
        function intAttr(attr, def) {
            const val = parseInt(tag.getAttribute(attr), 10);
            return Number.isFinite(val) && val >= 0 ? val : def;
        }

        if (tag.hasAttribute('dg-clear-log'))           cfg.clearLog             = boolAttr('dg-clear-log');
        if (tag.hasAttribute('dg-disable-select'))      cfg.disableSelect        = boolAttr('dg-disable-select');
        if (tag.hasAttribute('dg-disable-copy'))        cfg.disableCopy          = boolAttr('dg-disable-copy');
        if (tag.hasAttribute('dg-disable-cut'))         cfg.disableCut           = boolAttr('dg-disable-cut');
        if (tag.hasAttribute('dg-disable-paste'))       cfg.disablePaste         = boolAttr('dg-disable-paste');
        if (tag.hasAttribute('dg-disable-contextmenu')) cfg.disableContextMenu   = boolAttr('dg-disable-contextmenu');
        if (tag.hasAttribute('dg-countdown'))           cfg.countdown            = intAttr('dg-countdown', 30);
        if (tag.hasAttribute('dg-threshold'))           cfg.threshold            = intAttr('dg-threshold', 100);
        if (tag.hasAttribute('dg-ignore-localhost'))    cfg.ignoreLocalhost      = boolAttr('dg-ignore-localhost');
        if (tag.hasAttribute('dg-protect'))             cfg.protectElements      = tag.getAttribute('dg-protect') || '[dg-protect]';
        if (tag.hasAttribute('dg-protect-targets'))     cfg.protectTargets       = tag.getAttribute('dg-protect-targets') || 'body';
        if (tag.hasAttribute('dg-disable-console'))     cfg.disableConsole       = boolAttr('dg-disable-console');
        if (tag.hasAttribute('dg-disable-network'))     cfg.disableNetwork       = boolAttr('dg-disable-network');
        if (tag.hasAttribute('dg-enable-debugger'))     cfg.enableDebuggerCheck  = boolAttr('dg-enable-debugger');
        if (tag.hasAttribute('dg-enable-size'))         cfg.enableSizeCheck      = boolAttr('dg-enable-size');
        if (tag.hasAttribute('dg-enable-emulation'))    cfg.enableEmulationCheck = boolAttr('dg-enable-emulation');
        if (tag.hasAttribute('dg-redirect-url'))        cfg.redirectUrl          = tag.getAttribute('dg-redirect-url') || null;
        return cfg;
    }

    function mergeConfig(userCfg) {
        return Object.assign({}, DEFAULT_CONFIG, readScriptAttrs(), userCfg || {});
    }

    function reportEvent(cfg, reason) {
        if (!cfg || !cfg.reportUrl || !_rawFetch) return;
        try {
            const headers = Object.assign({ 'Content-Type': 'application/json' }, cfg.reportHeaders || {});
            _rawFetch(cfg.reportUrl, {
                method: 'POST',
                headers: headers,
                body: JSON.stringify({
                    reason: reason,
                    page: global.location.href,
                    timestamp: Date.now()
                })
            }).catch(function() {});
        } catch (e) {}
    }

    /**
     * SecurityTracker — Lưu trạng thái vi phạm trong localStorage với XOR + FNV-1a checksum.
     * Chỉ nhằm hạn chế đọc/sửa tay cơ bản phía client, không phải mã hóa mật mã học.
     */
    const SecurityTracker = (function() {
        let secretSeed = (global.location.host || 'local') + '#devtools-guard';
        let _storageKey = '';

        function fnv1a(str) {
            let h = 0x811c9dc5;
            for (let i = 0; i < str.length; i++) {
                h ^= str.charCodeAt(i);
                h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
            }
            return h.toString(36);
        }

        function init(customSeed) {
            secretSeed = customSeed ? String(customSeed) : ((global.location.host || 'local') + '#devtools-guard');
            _storageKey = '_dg_s_' + fnv1a(secretSeed);
        }

        init(null);

        function xorCipher(text) {
            let out = '';
            for (let i = 0; i < text.length; i++) {
                const k1 = secretSeed.charCodeAt(i % secretSeed.length);
                const k2 = (i * 31 + 17) & 0xFF;
                out += String.fromCharCode(text.charCodeAt(i) ^ k1 ^ k2);
            }
            return out;
        }

        function encryptData(obj) {
            try {
                const raw = encodeURIComponent(JSON.stringify(obj));
                const xored = xorCipher(raw);
                const b64 = btoa(xored).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
                const sig = fnv1a(b64 + secretSeed);
                return 'v1.' + sig + '.' + b64;
            } catch (e) {
                return '';
            }
        }

        function decryptData(cipher) {
            const fallback = { c: 0, h: [] };
            if (!cipher || typeof cipher !== 'string') return fallback;
            try {
                const parts = cipher.split('.');
                if (parts.length !== 3 || parts[0] !== 'v1') return fallback;
                const sig = parts[1];
                const b64 = parts[2];

                if (fnv1a(b64 + secretSeed) !== sig) {
                    return { c: 99, h: [{ t: Date.now(), r: 'STORAGE_TAMPERED', u: global.location.pathname }] };
                }

                const stdB64 = b64.replace(/-/g, '+').replace(/_/g, '/');
                const raw = xorCipher(atob(stdB64));
                const parsed = JSON.parse(decodeURIComponent(raw));
                return (parsed && typeof parsed.c === 'number' && Array.isArray(parsed.h)) ? parsed : fallback;
            } catch (e) {
                return fallback;
            }
        }

        function loadState() {
            try { return decryptData(localStorage.getItem(_storageKey)); } catch (e) { return { c: 0, h: [] }; }
        }

        function saveState(state) {
            try { localStorage.setItem(_storageKey, encryptData(state)); } catch (e) {}
        }

        return {
            init: init,
            record: function(reason) {
                const state = loadState();
                state.c = (state.c || 0) + 1;
                state.h.push({ t: Date.now(), r: reason, u: global.location.pathname });
                if (state.h.length > 15) state.h.shift();
                saveState(state);
            },
            getHistory: function() { return loadState().h; },
            getCount: function() { return loadState().c; },
            clear: function() {
                try { localStorage.removeItem(_storageKey); } catch (e) {}
            }
        };
    })();

    /** D1: Debugger timing trap (chỉ chạy khi cfg.enableDebuggerCheck = true) */
    function d1_debuggerTiming(cfg) {
        if (!cfg.enableDebuggerCheck) return false;
        const t = _perfNow();
        try {
            (new Function('debugger'))();
        } catch (e) {
            /* eslint-disable no-debugger */
            (function() { debugger; })();
            /* eslint-enable no-debugger */
        }
        const elapsed = _perfNow() - t;
        if (elapsed > cfg.threshold) {
            const t2 = _perfNow();
            /* eslint-disable no-debugger */
            (function() { debugger; })();
            /* eslint-enable no-debugger */
            const elapsed2 = _perfNow() - t2;
            if (elapsed2 > cfg.threshold) {
                SecurityTracker.record('D1:Debugger ' + elapsed.toFixed(0) + 'ms');
                return true;
            }
        }
        return false;
    }

    /** D2: Window size delta (chỉ chạy khi cfg.enableSizeCheck = true) */
    function d2_sizeDelta(cfg) {
        if (!cfg.enableSizeCheck) return false;
        try {
            if (getBrowser() === 'Edge') return false;
            let topWin = global;
            try {
                if (global.top && global.top.outerWidth) topWin = global.top;
            } catch (ignore) {}

            const threshold = 160;
            const wDelta = topWin.outerWidth - topWin.innerWidth;
            const hDelta = topWin.outerHeight - topWin.innerHeight;

            if (wDelta > threshold || hDelta > threshold) {
                SecurityTracker.record('D2:Size w=' + wDelta + ' h=' + hDelta);
                return true;
            }
        } catch (e) {}
        return false;
    }

    /** D3: Image.id getter trap */
    function d3_defineProperty() {
        let triggered = false;
        const imgTrap = new Image();
        _defineProp(imgTrap, 'id', {
            get: function() {
                const stack = (new Error().stack) || '';
                if (stack.indexOf('extension') !== -1 || stack.indexOf('content_script') !== -1) {
                    return 'asset';
                }
                triggered = true;
                return 'asset';
            },
            configurable: true
        });
        _rawConsole.log('%c ', imgTrap);
        try { delete imgTrap.id; } catch (e) {}
        return triggered;
    }

    /** D4: Date.toString override trap */
    function d4_dateToString() {
        let triggered = false;
        const d = new Date();
        d.toString = function() {
            triggered = true;
            return '';
        };
        _rawConsole.log(d);
        try { delete d.toString; } catch (e) {}
        return triggered;
    }

    /** D5: Function.toString override trap */
    function d5_funcToString() {
        let triggered = false;
        const fn = function() {};
        fn.toString = function() {
            triggered = true;
            return 'function(){}';
        };
        _rawConsole.log(fn);
        try { delete fn.toString; } catch (e) {}
        return triggered;
    }

    /** D6: RegExp.toString override trap (Firefox / QQBrowser) */
    function d6_regToString() {
        const applicable = getBrowser() === 'Firefox' || /QQBrowser/i.test(navigator.userAgent);
        if (!applicable) return false;
        let triggered = false;
        const reg = /./;
        reg.toString = function() {
            triggered = true;
            return '/./';
        };
        _rawConsole.log(reg);
        try { delete reg.toString; } catch (e) {}
        return triggered;
    }

    /** D7: Kiểm tra tính toàn vẹn hàm native & in-page DevTools (Eruda / vConsole) */
    function d7_nativeIntegrity() {
        try {
            if (global.eruda || global.VConsole || document.getElementById('__vconsole')) {
                SecurityTracker.record('D7:InPageDevTools');
                return true;
            }
            if (!/\[native code\]/.test(_fnToString.call(_fnToString))) {
                SecurityTracker.record('D7:toStringTampered');
                return true;
            }
            const fns = [console.log, console.clear, Object.defineProperty, JSON.parse];
            for (let i = 0; i < fns.length; i++) {
                if (fns[i] && !/\[native code\]/.test(_fnToString.call(fns[i]))) {
                    SecurityTracker.record('D7:NativeTampered[' + (fns[i].name || i) + ']');
                    return true;
                }
            }
        } catch (e) {
            return true;
        }
        return false;
    }

    /** D8: CDP / WebDriver automation fingerprint */
    function d8_automation() {
        const nav = navigator;
        if (nav.webdriver) { SecurityTracker.record('D8:webdriver'); return true; }
        if (!nav.languages || nav.languages.length === 0) { SecurityTracker.record('D8:noLanguages'); return true; }
        const markers = [
            global.cdc_adoQpoasnfa76pfcZLmcfl_Array,
            global._phantom,
            global.__nightmare,
            global.callPhantom,
            document.$cdc_asdjflasutopfhvcZLmcfl_
        ];
        if (markers.some(Boolean)) { SecurityTracker.record('D8:CDP/Bot'); return true; }
        return false;
    }

    /** D9: Inspect Element DOM getter trap */
    function d9_inspectElement() {
        let inspected = false;
        const div = document.createElement('div');
        _defineProp(div, 'id', {
            get: function() {
                inspected = true;
                return 'detect-inspect';
            },
            configurable: true
        });
        _rawConsole.log(div);
        try { delete div.id; } catch (e) {}
        return inspected;
    }

    /** D10: Error.stack getter trap */
    function d10_errorStackGetter() {
        let triggered = false;
        const err = new Error();
        _defineProp(err, 'stack', {
            get: function() {
                triggered = true;
                return '';
            },
            configurable: true
        });
        _rawConsole.log(err);
        return triggered;
    }

    /** D11: Phát hiện giả lập mobile UA trên desktop (chỉ chạy khi cfg.enableEmulationCheck = true) */
    function d11_deviceEmulation(cfg) {
        if (!cfg.enableEmulationCheck) return false;
        const ua = navigator.userAgent || '';
        const platform = navigator.platform || '';
        const isMobileUA = /Android|iPhone|iPad|iPod/i.test(ua);
        const isDesktopPlatform = /^(Win|Mac|Linux)/i.test(platform) && !/armv|aarch64/i.test(platform);
        if (isMobileUA && isDesktopPlatform) {
            SecurityTracker.record('D11:Emulation[' + platform + ']');
            return true;
        }
        return false;
    }

    /** D12: Error.message getter trap (hỗ trợ cả Docked và Undocked DevTools) */
    let _d12Triggered = false;
    class DevToolsTrap extends Error {
        toString() { return ''; }
        get message() {
            const stack = (new Error().stack) || '';
            if (stack.indexOf('extension') !== -1 || stack.indexOf('content_script') !== -1) {
                return '';
            }
            _d12Triggered = true;
            return '';
        }
    }

    function d12_errorMessageGetter() {
        _d12Triggered = false;
        try {
            _rawConsole.log(new DevToolsTrap());
        } catch (e) {}
        if (_d12Triggered) {
            SecurityTracker.record('D12:ErrorMessage');
            return true;
        }
        return false;
    }

    /**
     * DomProtector — Giám sát và tự động hoàn tác các phần tử DOM bị chỉnh sửa trái phép qua DevTools.
     * Hỗ trợ mode: attr | text | full và vùng loại trừ [dg-ignore].
     */
    const DomProtector = (function() {
        const _protectedList = [];
        const _attrNamesFull = ['disabled', 'readonly', 'style', 'class'];
        const _attrNamesAttr = ['disabled', 'readonly', 'hidden', 'style'];

        function findEntry(el) {
            for (let i = 0; i < _protectedList.length; i++) {
                if (_protectedList[i].el === el) return _protectedList[i];
            }
            return null;
        }

        function resolveTargets(target) {
            if (!target) return [];
            if (target.nodeType === 1) return [target];
            if (typeof target === 'string') {
                const s = target.trim();
                if (!s) return [];
                if (/^[A-Za-z_][\w-]*$/.test(s)) {
                    const byId = document.getElementById(s);
                    return byId ? [byId] : [];
                }
                return Array.prototype.slice.call(document.querySelectorAll(s));
            }
            if (Array.isArray(target)) {
                const out = [];
                for (let i = 0; i < target.length; i++) {
                    const found = resolveTargets(target[i]);
                    for (let j = 0; j < found.length; j++) {
                        if (out.indexOf(found[j]) === -1) out.push(found[j]);
                    }
                }
                return out;
            }
            return [];
        }

        function captureAttrs(el, names) {
            const snap = {};
            for (let i = 0; i < names.length; i++) {
                const name = names[i];
                if ((name === 'disabled' || name === 'readonly' || name === 'hidden') && name in el && typeof el[name] === 'boolean') {
                    snap[name] = { isBool: true, val: el[name] };
                } else {
                    snap[name] = { isBool: false, val: el.getAttribute(name) };
                }
            }
            return snap;
        }

        function restoreAttrs(el, snap) {
            const names = Object.keys(snap);
            for (let i = 0; i < names.length; i++) {
                const name = names[i];
                const entry = snap[name];
                if (entry.isBool) {
                    if (el[name] !== entry.val) el[name] = entry.val;
                } else {
                    const curr = el.getAttribute(name);
                    if (curr !== entry.val) {
                        if (entry.val === null) el.removeAttribute(name);
                        else el.setAttribute(name, entry.val);
                    }
                }
            }
        }

        function isIgnoredMutation(mutation, rootEl) {
            let node = mutation.target;
            if (node && node.nodeType !== 1) node = node.parentElement;
            if (!node || typeof node.closest !== 'function') return false;
            const ignored = node.closest('[dg-ignore]');
            return !!(ignored && ignored !== rootEl && rootEl.contains(ignored));
        }

        function getTopIgnored(rootEl) {
            const all = rootEl.querySelectorAll('[dg-ignore]');
            const top = [];
            for (let i = 0; i < all.length; i++) {
                const parentIgnored = all[i].parentElement ? all[i].parentElement.closest('[dg-ignore]') : null;
                if (!parentIgnored || !rootEl.contains(parentIgnored) || parentIgnored === rootEl) {
                    top.push(all[i]);
                }
            }
            return top;
        }

        function restoreHTMLPreservingIgnored(target, trustedHTML) {
            const liveIgnored = getTopIgnored(target);
            target.innerHTML = trustedHTML;
            if (liveIgnored.length === 0) return;
            const placeholders = getTopIgnored(target);
            for (let i = 0; i < placeholders.length && i < liveIgnored.length; i++) {
                if (placeholders[i].parentNode) {
                    placeholders[i].parentNode.replaceChild(liveIgnored[i], placeholders[i]);
                }
            }
        }

        function protect(target, cfg) {
            if (!target || typeof MutationObserver === 'undefined') return null;
            if (typeof target === 'string' || Array.isArray(target)) {
                const elements = resolveTargets(target);
                const results = [];
                for (let i = 0; i < elements.length; i++) {
                    const h = protect(elements[i], cfg);
                    if (h) results.push(h);
                }
                return results;
            }

            const existing = findEntry(target);
            if (existing) return existing.handle;

            const attrMode = (target.getAttribute('dg-protect') || '').trim().toLowerCase();
            const mode = (cfg && cfg.mode) || (attrMode === 'attr' || attrMode === 'text' || attrMode === 'full' ? attrMode : 'full');

            let trustedHTML = target.innerHTML;
            let trustedText = target.textContent;
            const trustedAttrs = captureAttrs(target, mode === 'attr' ? _attrNamesAttr : _attrNamesFull);
            let isAuthorized = false;
            let tamperWinStart = 0;
            let tamperCount = 0;
            let pausedUntil = 0;

            function withAuthorized(fn) {
                isAuthorized = true;
                try {
                    fn();
                } finally {
                    observer.takeRecords();
                    isAuthorized = false;
                }
            }

            const observer = new MutationObserver(function(mutations) {
                if (isAuthorized) return;
                const now = Date.now();
                if (now < pausedUntil) {
                    observer.takeRecords();
                    return;
                }

                const relevant = [];
                for (let i = 0; i < mutations.length; i++) {
                    if (!isIgnoredMutation(mutations[i], target)) {
                        relevant.push(mutations[i]);
                    }
                }
                if (relevant.length === 0) return;

                // Circuit breaker: tạm dừng nếu bị mutate quá nhanh (>10 lần/giây)
                if (now - tamperWinStart > 1000) {
                    tamperWinStart = now;
                    tamperCount = 0;
                }
                if (++tamperCount > 10) {
                    pausedUntil = now + 2000;
                    observer.takeRecords();
                    return;
                }

                withAuthorized(function() {
                    if (mode === 'attr') {
                        restoreAttrs(target, trustedAttrs);
                        return;
                    }
                    if (mode === 'text') {
                        target.textContent = trustedText;
                        return;
                    }

                    let hasStructureChange = false;
                    let hasTargetAttrChange = false;
                    let hasChildAttrChange = false;
                    for (let i = 0; i < relevant.length; i++) {
                        const m = relevant[i];
                        if (m.type === 'childList' || m.type === 'characterData') {
                            hasStructureChange = true;
                        } else if (m.type === 'attributes') {
                            if (m.target === target) hasTargetAttrChange = true;
                            else hasChildAttrChange = true;
                        }
                    }

                    if (hasTargetAttrChange) restoreAttrs(target, trustedAttrs);
                    if (hasStructureChange || hasChildAttrChange) {
                        restoreHTMLPreservingIgnored(target, trustedHTML);
                    }
                });

                SecurityTracker.record('DOM:Tampered[' + (target.id || target.tagName) + ']');
                if (cfg && typeof cfg.onTamper === 'function') {
                    cfg.onTamper(target);
                }
            });

            const observeCfg = mode === 'attr'
                ? { attributes: true, attributeFilter: _attrNamesAttr }
                : mode === 'text'
                    ? { childList: true, subtree: true, characterData: true }
                    : { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: _attrNamesFull };

            observer.observe(target, observeCfg);

            const handle = {
                el: target,
                mode: mode,
                update: function(newContent) {
                    withAuthorized(function() {
                        const val = String(newContent == null ? '' : newContent);
                        if (mode === 'text') {
                            trustedText = val;
                            target.textContent = trustedText;
                        } else {
                            trustedHTML = val;
                            restoreHTMLPreservingIgnored(target, trustedHTML);
                        }
                    });
                },
                setDisabled: function(val) {
                    withAuthorized(function() {
                        const disabled = !!val;
                        if (trustedAttrs.disabled) {
                            trustedAttrs.disabled.val = trustedAttrs.disabled.isBool ? disabled : (disabled ? '' : null);
                        }
                        if ('disabled' in target && typeof target.disabled === 'boolean') {
                            target.disabled = disabled;
                        } else if (disabled) {
                            target.setAttribute('disabled', '');
                        } else {
                            target.removeAttribute('disabled');
                        }
                    });
                },
                get: function() {
                    return mode === 'text' ? trustedText : trustedHTML;
                },
                stop: function() {
                    observer.disconnect();
                    for (let i = 0; i < _protectedList.length; i++) {
                        if (_protectedList[i].el === target) {
                            _protectedList.splice(i, 1);
                            break;
                        }
                    }
                }
            };

            _protectedList.push({ el: target, handle: handle, observer: observer });
            return handle;
        }

        function safeUpdate(target, newContent) {
            const els = resolveTargets(target);
            for (let i = 0; i < els.length; i++) {
                const el = els[i];
                const entry = findEntry(el);
                if (entry) entry.handle.update(newContent);
                else el.innerHTML = newContent;
            }
        }

        function scanAndProtect(cfg) {
            if (!cfg || !cfg.protectElements) return;
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', function() {
                    protect(cfg.protectElements, cfg);
                });
            } else {
                protect(cfg.protectElements, cfg);
            }
        }

        return {
            protect: protect,
            safeUpdate: safeUpdate,
            scanAndProtect: scanAndProtect
        };
    })();

    let _protectionsApplied = false;

    function applyProtections(cfg) {
        DomProtector.scanAndProtect(cfg);
        if (_protectionsApplied) return;
        _protectionsApplied = true;

        if (cfg.disableContextMenu) {
            document.addEventListener('contextmenu', function(e) { e.preventDefault(); }, true);
        }
        if (cfg.disableSelect) {
            document.addEventListener('selectstart', function(e) { e.preventDefault(); }, true);
            if (document.body) document.body.style.userSelect = 'none';
        }
        if (cfg.disableCopy) {
            document.addEventListener('copy', function(e) {
                if (e.clipboardData) e.clipboardData.setData('text/plain', '');
                e.preventDefault();
            }, true);
        }
        if (cfg.disableCut) {
            document.addEventListener('cut', function(e) {
                if (e.clipboardData) e.clipboardData.setData('text/plain', '');
                e.preventDefault();
            }, true);
        }
        if (cfg.disablePaste) {
            document.addEventListener('paste', function(e) { e.preventDefault(); }, true);
        }
        global.addEventListener('keydown', function(e) {
            const code = e.keyCode;
            const ctrl = e.ctrlKey || e.metaKey;
            const shift = e.shiftKey;
            if (code === 123) { e.preventDefault(); return false; }                          // F12
            if (ctrl && shift && (code === 73 || code === 74 || code === 67)) {              // Ctrl+Shift+I/J/C
                e.preventDefault(); return false;
            }
            if (ctrl && !shift && (code === 85 || code === 83)) {                            // Ctrl+U/S
                e.preventDefault(); return false;
            }
        }, true);
    }

    /** Khóa tạm thời console khi phát hiện mở DevTools */
    const ConsoleLock = (function() {
        const methods = ['log', 'debug', 'info', 'warn', 'error', 'table', 'dir', 'trace', 'clear'];
        const savedDescriptors = {};
        const savedValues = {};
        methods.forEach(function(m) {
            if (!global.console) return;
            try { savedDescriptors[m] = Object.getOwnPropertyDescriptor(global.console, m) || null; } catch (e) {}
            if (typeof global.console[m] === 'function') savedValues[m] = global.console[m];
        });

        const warningMsg = '%cTrang web không cho phép sử dụng công cụ DevTools / Console.';
        const styleWarning = 'color:#e74c3c;font-size:18px;font-weight:bold;line-height:1.6;';
        let locked = false;

        function printWarning() {
            _rawConsole.clear();
            _rawConsole.log(warningMsg, styleWarning);
        }

        function lock() {
            if (locked || !global.console) return;
            locked = true;
            printWarning();

            const noop = function() { printWarning(); };
            methods.forEach(function(m) {
                try {
                    _defineProp(global.console, m, {
                        get: function() { return noop; },
                        set: function() {},
                        configurable: true
                    });
                } catch (e) {
                    try { global.console[m] = noop; } catch (err) {}
                }
            });
        }

        function unlock() {
            if (!locked || !global.console) return;
            locked = false;
            methods.forEach(function(m) {
                try {
                    delete global.console[m];
                    if (savedDescriptors[m]) {
                        _defineProp(global.console, m, savedDescriptors[m]);
                    } else if (savedValues[m]) {
                        global.console[m] = savedValues[m];
                    }
                } catch (e) {}
            });
            _rawConsole.clear();
        }

        return { lock: lock, unlock: unlock, printWarning: printWarning };
    })();

    /** Khóa tạm thời fetch, XMLHttpRequest và sendBeacon khi DevTools đang mở */
    const NetworkLock = (function() {
        let locked = false;

        function lock() {
            if (locked) return;
            locked = true;

            if (global.fetch) {
                global.fetch = function() {
                    return Promise.reject(new Error('Blocked: Network requests are disabled while DevTools is open.'));
                };
            }
            if (_rawXHR && _rawXHR.prototype) {
                _rawXHR.prototype.send = function() {
                    throw new Error('Blocked: XMLHttpRequest is disabled while DevTools is open.');
                };
            }
            if (global.navigator && typeof global.navigator.sendBeacon === 'function') {
                try {
                    global.navigator.sendBeacon = function() { return false; };
                } catch (e) {}
            }
        }

        function unlock() {
            if (!locked) return;
            locked = false;

            if (_rawFetch) global.fetch = _rawFetch;
            if (_rawXHR && _rawXHR.prototype && _rawXHRSend) _rawXHR.prototype.send = _rawXHRSend;
            if (global.navigator && _rawSendBeacon) {
                try { global.navigator.sendBeacon = _rawSendBeacon; } catch (e) {}
            }
        }

        return { lock: lock, unlock: unlock };
    })();

    /** FrameProtector: làm mờ và khóa tương tác các phần tử mục tiêu khi hiện cảnh báo */
    const FrameProtector = (function() {
        const BLUR_STYLE = ';filter:blur(6px) brightness(.7);pointer-events:none;user-select:none;transition:filter .3s;';
        let _targets = [];
        let _locked = false;

        function lock(selector) {
            if (_locked) return;
            _locked = true;
            _targets = [];
            const els = document.querySelectorAll(selector || 'body');
            for (let i = 0; i < els.length; i++) {
                const el = els[i];
                const prev = el.getAttribute('style');
                _targets.push({ el: el, prev: prev });
                el.setAttribute('style', (prev || '') + BLUR_STYLE);
            }
        }

        function unlock() {
            if (!_locked) return;
            _locked = false;
            for (let i = 0; i < _targets.length; i++) {
                if (_targets[i].prev === null) _targets[i].el.removeAttribute('style');
                else _targets[i].el.setAttribute('style', _targets[i].prev);
            }
            _targets = [];
        }

        return { lock: lock, unlock: unlock };
    })();

    let _warningActive = false;

    function isLocalhost() {
        const host = global.location.hostname;
        return host === 'localhost' || host === '127.0.0.1';
    }

    function showWarning(cfg, detectorInfo, onClose) {
        if (_warningActive) return;
        if (cfg.ignoreLocalhost && isLocalhost()) {
            if (onClose) _setTimeout(onClose, 3000);
            return;
        }
        if (typeof cfg.ignore === 'function' && cfg.ignore()) {
            if (onClose) _setTimeout(onClose, 3000);
            return;
        }

        reportEvent(cfg, detectorInfo);

        if (typeof cfg.onDetect === 'function') {
            cfg.onDetect(detectorInfo);
            if (onClose) _setTimeout(onClose, 3000);
            return;
        }

        _warningActive = true;
        if (cfg.disableConsole) ConsoleLock.lock();
        if (cfg.disableNetwork) NetworkLock.lock();

        const redirectTarget = cfg.redirectUrl || (global.location.protocol + '//' + global.location.host);
        let timeLeft = cfg.countdown;

        if (!document.getElementById('_dg_style_')) {
            const style = document.createElement('style');
            style.id = '_dg_style_';
            style.textContent = [
                '@keyframes _dg_sk_{0%,100%{transform:translate(0)}',
                '25%{transform:translate(-2px,2px)}50%{transform:translate(-2px,-2px)}75%{transform:translate(2px,-2px)}}',
                '._dg_sh_{animation:_dg_sk_ .1s 10}',
                '#_dg_ov_{position:fixed;top:0;left:0;right:0;bottom:0;width:100%;height:100%;z-index:2147483647;',
                'display:flex;align-items:center;justify-content:center;',
                'backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);background:rgba(15,23,42,.45)}',
                '#_dg_bx_{background:#fff;padding:32px 36px;border-radius:16px;text-align:center;',
                'box-shadow:0 24px 64px rgba(0,0,0,.5);max-width:380px;width:90%;',
                'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}',
                '#_dg_ic_{width:64px;height:64px;line-height:60px;border-radius:50%;',
                'font-size:32px;font-weight:900;color:#e74c3c;border:3px solid #e74c3c;margin:0 auto 18px}',
                '#_dg_tt_{font-size:19px;font-weight:700;color:#2c3e50;margin-bottom:10px}',
                '#_dg_tx_{font-size:13px;color:#7f8c8d;line-height:1.7;margin-bottom:24px}',
                '#_dg_bt_{background:#e74c3c;color:#fff;border:none;padding:11px 32px;',
                'font-size:14px;font-weight:600;border-radius:8px;cursor:pointer;min-width:170px;',
                'transition:background .2s,transform .1s}',
                '#_dg_bt_:hover{background:#c0392b;transform:translateY(-1px)}',
                '#_dg_bt_:active{transform:translateY(0)}'
            ].join('');
            (document.head || document.body).appendChild(style);
        }

        const overlay = document.createElement('div');
        overlay.id = '_dg_ov_';
        overlay.innerHTML = '<div id="_dg_bx_">' +
            '<div id="_dg_ic_">!</div>' +
            '<div id="_dg_tt_">Cảnh báo bảo mật</div>' +
            '<div id="_dg_tx_">Vui lòng tắt công cụ DevTools (F12)<br>' +
            'hoặc khôi phục kích thước cửa sổ.<br><br>' +
            'Tự động quay về trang chủ sau <b id="_dg_cd_">' + timeLeft + '</b>s.</div>' +
            '<button id="_dg_bt_">Đã hiểu (' + timeLeft + 's)</button>' +
            '</div>';

        const mountEl = document.documentElement || document.body;
        mountEl.appendChild(overlay);
        FrameProtector.lock(cfg.protectTargets);
        overlay.classList.add('_dg_sh_');
        _setTimeout(function() { overlay.classList.remove('_dg_sh_'); }, 1100);

        let domObserver = null;
        if (typeof MutationObserver !== 'undefined') {
            domObserver = new MutationObserver(function() {
                if (!_warningActive) return;
                const el = document.getElementById('_dg_ov_');
                if (!el || el.style.display === 'none' || el.style.visibility === 'hidden' || el.style.opacity === '0') {
                    domObserver.disconnect();
                    document.body.innerHTML = '';
                    global.top.location.replace(redirectTarget);
                }
            });
            domObserver.observe(mountEl, { childList: true, subtree: true, attributes: true });
        }

        const cdEl  = overlay.querySelector('#_dg_cd_');
        const btnEl = overlay.querySelector('#_dg_bt_');

        const interval = _setInterval(function() {
            timeLeft--;
            if (cdEl)  cdEl.textContent  = timeLeft;
            if (btnEl) btnEl.textContent = 'Đã hiểu (' + timeLeft + 's)';
            if (cfg.disableConsole && timeLeft % 3 === 0) ConsoleLock.printWarning();
            if (timeLeft <= 0) {
                _clearInterval(interval);
                if (domObserver) domObserver.disconnect();
                global.top.location.replace(redirectTarget);
            }
        }, 1000);

        if (btnEl) {
            btnEl.onclick = function() {
                _clearInterval(interval);
                _warningActive = false;
                if (cfg.disableConsole) ConsoleLock.unlock();
                if (cfg.disableNetwork) NetworkLock.unlock();
                FrameProtector.unlock();
                if (domObserver) domObserver.disconnect();
                overlay.remove();
                SecurityTracker.clear();

                if (cfg.clearLog) _rawConsole.clear();
                if (onClose) _setTimeout(onClose, 3000);
            };
        }
    }

    function getDeviceType() {
        const ua = navigator.userAgent || '';
        const platform = navigator.platform || '';
        const maxTouch = navigator.maxTouchPoints || 0;

        if (/iPad/i.test(ua) || (platform === 'MacIntel' && maxTouch > 1)) return 'tablet';
        if (/Android|iPhone|iPod/i.test(ua)) return 'mobile';
        return 'desktop';
    }

    let _active = false;
    let _cleanupEngine = null;

    function startEngine(cfg) {
        if (_active) return;
        _active = true;

        SecurityTracker.init(cfg.storageSeed);
        applyProtections(cfg);

        const EVIDENCE_WINDOW = 3;
        const requiredHits = Math.max(1, cfg.requiredViolations || 2);
        const evidenceHistory = [];
        let _timerId = null;

        function collectEvidence(result) {
            evidenceHistory.push({ time: Date.now(), result: Object.assign({}, result) });
            while (evidenceHistory.length > EVIDENCE_WINDOW) evidenceHistory.shift();
        }

        function occurrences(detectorName) {
            return evidenceHistory.reduce(function(total, sample) {
                return total + (sample.result[detectorName] === true ? 1 : 0);
            }, 0);
        }

        function evaluateEvidence() {
            const consoleSignals = ['d3', 'd4', 'd5', 'd6', 'd9', 'd10', 'd12'];
            const hasConsoleSignal = consoleSignals.some(function(name) {
                return occurrences(name) >= requiredHits;
            });

            const debuggerSeen  = occurrences('d1') >= 1;
            const sizeSeen      = occurrences('d2') >= requiredHits;
            const integrityHit  = occurrences('d7') >= 1;
            const botHit        = occurrences('d8') >= 1;
            const emulationSeen = occurrences('d11') >= requiredHits;
            const d12Seen       = occurrences('d12') >= 1;

            // Các tín hiệu console (D3–D10) chỉ dùng kết hợp cùng sizeSeen (D2) để giảm false positive
            const consoleWithSize = cfg.enableSizeCheck && sizeSeen && hasConsoleSignal;
            const confirmed = debuggerSeen || emulationSeen || integrityHit || botHit || d12Seen || consoleWithSize;

            return {
                confirmed:              confirmed,
                repeatedConsoleSignals: consoleSignals.filter(function(n) { return occurrences(n) >= (n === 'd12' ? 1 : requiredHits); }),
                debuggerSeen:           debuggerSeen,
                sizeSeen:               sizeSeen,
                integrityHit:           integrityHit,
                botHit:                 botHit,
                emulationSeen:          emulationSeen,
                d12Seen:                d12Seen,
                samples:                evidenceHistory.length
            };
        }

        function scheduleNextCheck(delay) {
            if (!_active) return;
            if (_timerId !== null) {
                _clearTimeout(_timerId);
                _timerId = null;
            }
            _timerId = _setTimeout(function() {
                _timerId = null;
                runCheck();
            }, delay);
        }

        function runCheck() {
            if (!_active || _warningActive) return;

            if (cfg.ignoreLocalhost && isLocalhost()) {
                scheduleNextCheck(3000);
                return;
            }
            if (typeof cfg.ignore === 'function' && cfg.ignore()) {
                scheduleNextCheck(3000);
                return;
            }

            let result;
            try {
                const isDesktop = getDeviceType() === 'desktop';
                result = {
                    d1:  isDesktop ? !!d1_debuggerTiming(cfg) : false,
                    d2:  isDesktop ? !!d2_sizeDelta(cfg) : false,
                    d3:  isDesktop ? !!d3_defineProperty() : false,
                    d4:  isDesktop ? !!d4_dateToString() : false,
                    d5:  isDesktop ? !!d5_funcToString() : false,
                    d6:  isDesktop ? !!d6_regToString() : false,
                    d7:  isDesktop ? !!d7_nativeIntegrity() : false,
                    d8:  isDesktop ? !!d8_automation() : false,
                    d9:  isDesktop ? !!d9_inspectElement() : false,
                    d10: isDesktop ? !!d10_errorStackGetter() : false,
                    d11: isDesktop ? !!d11_deviceEmulation(cfg) : false,
                    d12: isDesktop ? !!d12_errorMessageGetter() : false
                };
            } catch (error) {
                scheduleNextCheck(3000);
                return;
            }

            if (cfg.clearLog) _rawConsole.clear();

            collectEvidence(result);
            const assessment = evaluateEvidence();

            if (assessment.confirmed) {
                const reasons = assessment.repeatedConsoleSignals.slice();
                if (assessment.debuggerSeen)  reasons.push('d1');
                if (assessment.sizeSeen)      reasons.push('d2');
                if (assessment.integrityHit)  reasons.push('d7');
                if (assessment.botHit)        reasons.push('d8');
                if (assessment.emulationSeen) reasons.push('d11');
                if (assessment.d12Seen && reasons.indexOf('d12') === -1) reasons.push('d12');

                const nonStandalone = assessment.repeatedConsoleSignals.filter(function(n) { return n !== 'd12'; });
                if (nonStandalone.length > 0) {
                    SecurityTracker.record('Console:' + nonStandalone.join(','));
                }

                evidenceHistory.length = 0;

                showWarning(cfg, reasons.join(','), function() {
                    scheduleNextCheck(2000);
                });
                return;
            }

            scheduleNextCheck(Math.floor(Math.random() * 300) + 400);
        }

        function triggerImmediate() {
            if (!_active || _warningActive) return;
            scheduleNextCheck(50);
        }

        function handleBeforeUnload() {
            ConsoleLock.unlock();
            NetworkLock.unlock();
        }

        global.addEventListener('resize', triggerImmediate);
        global.addEventListener('hashchange', triggerImmediate);
        global.addEventListener('popstate', triggerImmediate);
        global.addEventListener('beforeunload', handleBeforeUnload);
        global.addEventListener('blur', triggerImmediate);
        global.addEventListener('focus', triggerImmediate);

        _cleanupEngine = function() {
            if (_timerId !== null) {
                _clearTimeout(_timerId);
                _timerId = null;
            }
            global.removeEventListener('resize', triggerImmediate);
            global.removeEventListener('hashchange', triggerImmediate);
            global.removeEventListener('popstate', triggerImmediate);
            global.removeEventListener('beforeunload', handleBeforeUnload);
            global.removeEventListener('blur', triggerImmediate);
            global.removeEventListener('focus', triggerImmediate);
        };

        const initialDelay = Number.isFinite(cfg.initialDelay) ? Math.max(0, cfg.initialDelay) : 3000;
        scheduleNextCheck(initialDelay);
    }

    function DevToolsGuard(userCfg) {
        const cfg = mergeConfig(userCfg);
        startEngine(cfg);
    }

    DevToolsGuard.stop = function() {
        _active = false;
        if (_cleanupEngine) {
            _cleanupEngine();
            _cleanupEngine = null;
        }
        ConsoleLock.unlock();
        NetworkLock.unlock();
        FrameProtector.unlock();
    };

    DevToolsGuard.status = function() {
        return {
            active:  _active,
            strikes: SecurityTracker.getCount(),
            history: SecurityTracker.getHistory()
        };
    };

    DevToolsGuard.protect = function(selectorOrEl, opts) {
        return DomProtector.protect(selectorOrEl, opts);
    };

    DevToolsGuard.safeUpdate = function(selectorOrEl, newContent) {
        DomProtector.safeUpdate(selectorOrEl, newContent);
    };

    try { Object.freeze(DevToolsGuard); } catch (e) {}
    return DevToolsGuard;
}
