const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const folder = 'extensions/okru-session/';
function worker(entries = []) {
    let receive;
    const calls = [];
    const chrome = {
        runtime: { id: 'test-extension', onMessage: { addListener(fn) { receive = fn; } } },
        cookies: {
            async getAllCookieStores() { calls.push('stores'); return [{ id: 'profile-store', tabIds: [1] }]; },
            async getAll(options) { calls.push(options); return entries; }
        }
    };
    vm.runInNewContext(fs.readFileSync(folder + 'background.js', 'utf8'), { chrome, Set, URL, Date });
    const sender = { id: 'test-extension', frameId: 0, url: 'http://127.0.0.1:5000/', tab: { id: 1, url: 'http://127.0.0.1:5000/' } };
    return {
        calls, sender,
        request(origin = sender) { return new Promise(resolve => receive({ type: 'cooframe-read-okru-session' }, origin, resolve)); }
    };
}

test('extension permission is limited to OK.ru cookies and local content scripts', () => {
    const manifest = JSON.parse(fs.readFileSync(folder + 'manifest.json', 'utf8'));
    assert.deepEqual(manifest.permissions, ['cookies']);
    assert.deepEqual(manifest.host_permissions, ['https://*.ok.ru/*']);
    assert.equal(manifest.content_scripts[0].all_frames, false);
    assert.equal(manifest.incognito, 'not_allowed');
});

test('worker rejects other websites, ports, extensions and subframes before reading cookies', async () => {
    const state = worker();
    for (const sender of [
        { ...state.sender, url: 'https://evil.invalid/' },
        { ...state.sender, url: 'http://localhost:8000/' },
        { ...state.sender, id: 'other-extension' },
        { ...state.sender, frameId: 1 },
        { ...state.sender, tab: { id: 1, url: 'https://evil.invalid/' } }
    ]) {
        assert.equal((await state.request(sender)).ok, false);
    }
    assert.equal(state.calls.length, 0);
});

test('worker reads the sender profile and returns only unexpired OK.ru cookies', async () => {
    const cookie = { name: 'AUTHCODE', value: 'test-only', domain: '.ok.ru', path: '/', secure: true };
    const state = worker([cookie, { ...cookie, domain: 'notok.ru' },
        { ...cookie, domain: 'ok.ru.evil.invalid' }, { ...cookie, expirationDate: 1 }]);
    const result = await state.request();
    assert.equal(result.ok, true);
    assert.equal(result.cookies.length, 1);
    assert.equal(result.cookies[0].domain, '.ok.ru');
    assert.equal(state.calls[1].storeId, 'profile-store');
    assert.equal(state.calls[1].domain, 'ok.ru');
});

test('missing account session produces a clear error', async () => {
    const state = worker([]);
    assert.equal((await state.request()).code, 'okru_chrome_not_logged_in');
});

function content({ origin = 'http://127.0.0.1:5000', authenticated = true } = {}) {
    let click;
    const emitted = [], requests = [];
    const button = { dataset: {}, disabled: false };
    const window = { dispatchEvent(event) { emitted.push(event); } };
    window.top = window;
    const document = { getElementById: () => button, addEventListener(type, fn) { if (type === 'click') click = fn; } };
    let reads = 0;
    const chrome = { runtime: { async sendMessage() {
        reads++;
        return { ok: true, cookies: [{ name: 'AUTHCODE', value: 'test-only', domain: '.ok.ru' }] };
    } } };
    const fetch = async (url, options) => {
        requests.push({ url, options });
        return { ok: true, async json() {
            return url === '/auth/status' ? { authenticated, csrf_token: 'test-csrf' } : { connected: true };
        } };
    };
    class CustomEvent { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } }
    vm.runInNewContext(fs.readFileSync(folder + 'content.js', 'utf8'), {
        window, document, location: { origin }, chrome, fetch, CustomEvent, Set, JSON, Blob, FormData, AbortSignal
    });
    return { emitted, requests, button, get reads() { return reads; },
        async click(trusted = true) {
            await click?.({ target: { closest: () => button }, isTrusted: trusted,
                preventDefault() {}, stopImmediatePropagation() {} });
        } };
}

test('content script ignores synthetic clicks and pages on other ports', async () => {
    const state = content();
    await state.click(false);
    assert.equal(state.reads, 0);
    assert.equal(state.requests.length, 0);
    const other = content({ origin: 'http://localhost:8000' });
    await other.click();
    assert.equal(other.reads, 0);
    assert.equal(other.emitted.length, 0);
});

test('trusted click sends cookies only to local authenticated upload; page events carry no secrets', async () => {
    const state = content();
    await state.click();
    assert.equal(state.reads, 1);
    assert.equal(state.requests[1].url, '/admin/okru/session');
    assert.equal(state.requests[1].options.headers['X-CSRF-Token'], 'test-csrf');
    const file = state.requests[1].options.body.get('cookies');
    assert.equal(JSON.parse(await file.text())[0].value, 'test-only');
    assert.equal(JSON.stringify(state.emitted).includes('test-only'), false);
    assert.equal(JSON.parse(state.emitted.at(-1).detail).ok, true);
});

test('portal admin authentication is checked before any cookies are read', async () => {
    const state = content({ authenticated: false });
    await state.click();
    assert.equal(state.reads, 0);
    assert.equal(JSON.parse(state.emitted.at(-1).detail).code, 'authentication_required');
});
