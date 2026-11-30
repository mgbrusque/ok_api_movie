const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

class Element {
    constructor() { this.children = []; this.dataset = {}; this.listeners = {}; this.classList = { add() {}, remove() {} }; this.value = ''; this.style = {}; }
    set innerHTML(value) { this.children = []; this.html = value; }
    get innerHTML() { return this.html || ''; }
    append(...elements) { this.children.push(...elements); }
    appendChild(element) { this.append(element); }
    insertBefore(element, reference) { this.children.splice(this.children.indexOf(reference), 0, element); }
    addEventListener(type, callback) { this.listeners[type] = callback; }
    getAttribute() { return ''; }
}

function setup() {
    const ids = {};
    const get = id => ids[id] ||= new Element();
    const window = { addEventListener(type, listener) { this[type] = listener; }, scrollY: 0, innerHeight: 1000, scrollTo() {} };
    const document = { getElementById: get, createElement: () => new Element(), querySelectorAll: () => [], body: { offsetHeight: 1000 } };
    const queue = [], requests = [];
    const fetcher = (url, options) => {
        requests.push(new URLSearchParams(options.body));
        return new Promise(resolve => queue.push(data => resolve({ ok: !data.code, json: async () => data })));
    };
    vm.runInNewContext(fs.readFileSync('static/js/search.js', 'utf8'), { window, document, Set, URLSearchParams, AbortController, console });
    const elements = Object.fromEntries(['searchForm', 'videoResults', 'totalResults', 'fonteSelect', 'durationSelectApi', 'hdCheckbox', 'durationSelectBd', 'orderSelectBd', 'scrollTopBtn', 'searchStatus', 'retrySearchBtn', 'okruAccountCheckbox'].map(key => [key, get(key)]));
    elements.fonteSelect.value = 'API';
    const controller = window.SearchController({ elements, fetcher, modalController: { open() {} }, fallbackThumb: '', t: key => key });
    return { controller, elements, requests, queue, window, get };
}

const video = id => ({ id, title: 'Video', duration: '00:01:00', durationMs: 60000, width: 1280, height: 720, totalViews: 20, likesCount: 1 });
const tick = () => new Promise(resolve => setImmediate(resolve));

test('uses upstream offset even when a page was deduplicated; stops at hasMore=false', async () => {
    const { controller, queue, requests, window, elements } = setup();
    const first = controller.buscarVideos('nature', true, { fonte: 'API' });
    queue.shift()({ videos: [video('1')], totalCount: 100, nextOffset: 20, hasMore: true });
    await first;
    const second = controller.buscarVideos('nature');
    assert.equal(requests[1].get('offset'), '20');
    queue.shift()({ videos: [video('1'), video('2')], totalCount: 100, nextOffset: 40, hasMore: false });
    await second;
    assert.equal(elements.videoResults.children.length, 2);
    window.scroll();
    await tick();
    assert.equal(requests.length, 2);
    assert.equal(elements.searchStatus.textContent, 'searchEnd');
});

test('late responses cannot replace a newer query', async () => {
    const { controller, queue, elements } = setup();
    const old = controller.buscarVideos('old', true, { fonte: 'API' });
    const fresh = controller.buscarVideos('new', true, { fonte: 'API' });
    queue[1]({ videos: [video('2')], totalCount: 1, nextOffset: 1, hasMore: false });
    await fresh;
    queue[0]({ videos: [video('1')], totalCount: 1, nextOffset: 1, hasMore: false });
    await old;
    assert.equal(elements.videoResults.children.length, 1);
    assert.match(elements.totalResults.innerHTML, /1/);
});

test('error pauses infinite scroll and explicit retry repeats the same page', async () => {
    const { controller, queue, requests, elements, window } = setup();
    const first = controller.buscarVideos('nature', true, { fonte: 'API' });
    queue.shift()({ code: 'okru_timeout' });
    await first;
    assert.equal(elements.searchStatus.textContent, 'searchTimeout');
    assert.equal(elements.retrySearchBtn.hidden, false);
    window.scroll();
    assert.equal(requests.length, 1);
    elements.retrySearchBtn.listeners.click();
    assert.equal(requests[1].get('offset'), '0');
    queue.shift()({ videos: [], totalCount: 0, nextOffset: 0, hasMore: false });
    await tick();
    assert.equal(elements.searchStatus.textContent, 'searchEmpty');
    assert.equal(elements.retrySearchBtn.hidden, true);
});

test('typing without submitting does not change the query used for pagination', async () => {
    const { controller, queue, requests, get, window } = setup();
    const first = controller.buscarVideos('submitted', true, { fonte: 'API' });
    queue.shift()({ videos: [video('1')], totalCount: 100, nextOffset: 20, hasMore: true });
    await first;
    get('query').value = 'unsubmitted';
    window.scroll();
    assert.equal(requests[1].get('query'), 'submitted');
    queue.shift()({ videos: [], totalCount: 100, nextOffset: 20, hasMore: false });
    await tick();
});

test('logout clears private results and ignores in-flight private responses', async () => {
    const { controller, queue, elements } = setup();
    controller.setAuthState({ authenticated: true });
    const pending = controller.buscarVideos('private', true, { fonte: 'API', okru_authenticated: '1' });
    controller.setAuthState({ authenticated: false });
    queue.shift()({ videos: [video('secret')], totalCount: 1, nextOffset: 1, hasMore: false });
    await pending;
    assert.equal(elements.videoResults.children.length, 0);
});

test('empty page with hasMore=true still cannot cause an endless loop', async () => {
    const { controller, queue, requests, window } = setup();
    const first = controller.buscarVideos('nature', true, { fonte: 'API' });
    queue.shift()({ videos: [], totalCount: 100, nextOffset: 0, hasMore: true });
    await first;
    window.scroll();
    assert.equal(requests.length, 1);
});
