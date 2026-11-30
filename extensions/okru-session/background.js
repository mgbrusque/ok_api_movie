/* Cookies stay in the extension's isolated context until uploaded to the local portal. */
const PORTAL_ORIGINS = new Set(['http://127.0.0.1:5000', 'http://localhost:5000']);

function allowedSender(sender) {
    try {
        return sender.id === chrome.runtime.id && sender.frameId === 0 &&
            PORTAL_ORIGINS.has(new URL(sender.url).origin) &&
            new URL(sender.tab.url).origin === new URL(sender.url).origin;
    } catch (_) {
        return false;
    }
}

async function readSession(sender) {
    const stores = await chrome.cookies.getAllCookieStores();
    const store = stores.find(item => item.tabIds.includes(sender.tab.id));
    if (!store) return { ok: false, code: 'okru_chrome_not_logged_in' };
    const entries = await chrome.cookies.getAll({ domain: 'ok.ru', storeId: store.id });
    const cookies = entries.filter(cookie => {
        const domain = cookie.domain.toLowerCase().replace(/^\./, '');
        return (domain === 'ok.ru' || domain.endsWith('.ok.ru')) &&
            (!cookie.expirationDate || cookie.expirationDate > Date.now() / 1000);
    }).map(cookie => ({
        name: cookie.name, value: cookie.value, domain: cookie.domain,
        path: cookie.path, secure: cookie.secure, expiry: cookie.expirationDate || null
    }));
    if (!cookies.some(cookie => cookie.name === 'AUTHCODE' && cookie.value)) {
        return { ok: false, code: 'okru_chrome_not_logged_in' };
    }
    return { ok: true, cookies };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== 'cooframe-read-okru-session' || !allowedSender(sender)) {
        respond({ ok: false, code: 'okru_extension_denied' });
        return false;
    }
    readSession(sender).then(respond).catch(() => respond({ ok: false, code: 'okru_extension_failed' }));
    return true;
});
