const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup(href = 'https://miseriaflix.vercel.app/') {
    const elements = {}, requests = [], queue = [], redirects = [], history = [];
    const document = { addEventListener() {}, getElementById(id) {
        return elements[id] ||= { listeners: {}, dataset: {}, addEventListener(type, callback) { this.listeners[type] = callback; } };
    } };
    let csrfRefreshes = 0;
    const auth = { async refreshStatus() { csrfRefreshes++; }, getCsrfToken: () => 'fresh-csrf' };
    const window = { location: { href, assign(url) { redirects.push(url); } },
        history: { replaceState(_, title, url) { history.push(url); } } };
    const fetcher = (url, options) => {
        requests.push({ url, options });
        return new Promise(resolve => queue.push(data => resolve({ ok: !data.httpError, json: async () => data })));
    };
    vm.runInNewContext(fs.readFileSync('static/js/okru.js', 'utf8'), { window, document, URL, console });
    let changes = 0;
    const controller = window.OkRuController({ auth, fetcher, t: key => key, onConnectionChange: () => changes++ });
    return { elements, requests, queue, redirects, history, controller,
        get csrfRefreshes() { return csrfRefreshes; }, get changes() { return changes; } };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('public account panel shows configuration state without local Chrome endpoints', async () => {
    const state = setup();
    assert.equal(state.requests[0].url, '/auth/okru/status');
    state.queue.shift()({ configured: false, connected: false, code: 'okru_oauth_not_configured' });
    await tick();
    assert.equal(state.elements.okruLoginBtn.disabled, true);
    assert.equal(state.elements.okruStatus.textContent, 'okruOauthNotConfigured');
    assert.ok(state.requests.every(item => !item.url.includes('/admin/')));
});

test('visitor can start official OAuth without an administrative login', async () => {
    const state = setup();
    state.queue.shift()({ configured: true, connected: false });
    await tick();
    state.elements.okruLoginBtn.listeners.click();
    await tick();
    assert.equal(state.csrfRefreshes, 1);
    assert.equal(state.requests[1].url, '/auth/okru/start');
    assert.equal(state.requests[1].options.headers['X-CSRF-Token'], 'fresh-csrf');
    state.queue.shift()({ authorization_url: 'https://connect.ok.ru/oauth/authorize?state=test' });
    await tick();
    assert.equal(state.redirects[0], 'https://connect.ok.ru/oauth/authorize?state=test');
});

test('unexpected authorization destinations are not followed', async () => {
    const state = setup();
    state.queue.shift()({ configured: true, connected: false });
    await tick();
    state.elements.okruLoginBtn.listeners.click();
    await tick();
    state.queue.shift()({ authorization_url: 'https://evil.invalid/steal' });
    await tick();
    assert.equal(state.redirects.length, 0);
    assert.equal(state.elements.okruStatus.textContent, 'okruOauthError');
});

test('connected account is identified without pretending private search is available', async () => {
    const state = setup();
    state.queue.shift()({ configured: true, connected: true, user: { name: '<Conta>' }, capabilities: { authenticatedSearch: false } });
    await tick();
    assert.equal(state.elements.okruAccountName.textContent, '<Conta>');
    assert.equal(state.elements.okruStatus.textContent, 'okruOauthConnected');
    assert.equal(state.elements.okruLoginBtn.hidden, true);
    assert.equal(state.elements.okruDisconnectBtn.hidden, false);
    assert.equal(state.changes, 1);
});

test('disconnect uses the personal endpoint with CSRF and refreshes account state', async () => {
    const state = setup();
    state.queue.shift()({ configured: true, connected: true, user: { name: 'Conta' } });
    await tick();
    state.elements.okruDisconnectBtn.listeners.click();
    await tick();
    assert.equal(state.requests[1].url, '/auth/okru/disconnect');
    state.queue.shift()({ connected: false });
    await tick();
    state.queue.shift()({ configured: true, connected: false });
    await tick();
    assert.equal(state.elements.okruLoginBtn.hidden, false);
    assert.equal(state.elements.okruAccountName.hidden, true);
});

test('cancelled callback is explained and its result is removed from the URL', async () => {
    const state = setup('https://miseriaflix.vercel.app/?okru_login=cancelled');
    state.queue.shift()({ configured: true, connected: false });
    await tick();
    assert.equal(state.elements.okruStatus.textContent, 'okruOauthCancelled');
    assert.equal(state.history[0], '/');
});
