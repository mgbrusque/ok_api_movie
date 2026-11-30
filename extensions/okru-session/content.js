(() => {
    // Chrome match patterns do not restrict ports; check the exact origin here.
    const origins = new Set(['http://127.0.0.1:5000', 'http://localhost:5000']);
    if (!origins.has(location.origin) || window.top !== window) return;
    const button = document.getElementById('okruChromeBtn');
    if (!button) return;
    let busy = false;
    button.dataset.okruExtension = '1';
    window.dispatchEvent(new CustomEvent('cooframe:okru-extension-ready'));

    async function importSession() {
        const signal = AbortSignal.timeout(40000);
        const authResponse = await fetch('/auth/status', { credentials: 'same-origin', signal });
        const auth = await authResponse.json();
        if (!authResponse.ok || !auth.authenticated || !auth.csrf_token) {
            throw { code: 'authentication_required' };
        }
        const result = await chrome.runtime.sendMessage({ type: 'cooframe-read-okru-session' });
        if (!result?.ok || !Array.isArray(result.cookies)) {
            throw { code: result?.code || 'okru_extension_failed' };
        }
        const body = new FormData();
        body.append('cookies', new Blob([JSON.stringify(result.cookies)], { type: 'application/json' }), 'okru-session.json');
        // No file is downloaded. Only OK.ru cookies go to this exact local origin.
        const response = await fetch('/admin/okru/session', {
            method: 'POST', credentials: 'same-origin', signal,
            headers: { 'X-CSRF-Token': auth.csrf_token }, body
        });
        const data = await response.json();
        if (!response.ok || !data.connected) throw { code: data.code || 'okru_extension_failed' };
    }

    document.addEventListener('click', async event => {
        const target = event.target.closest?.('#okruChromeBtn');
        // A page script cannot initiate cookie export by calling .click() or postMessage().
        if (target !== button || !event.isTrusted || button.disabled || busy) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        busy = true;
        window.dispatchEvent(new CustomEvent('cooframe:okru-extension-start'));
        try {
            await importSession();
            window.dispatchEvent(new CustomEvent('cooframe:okru-extension-done', {
                detail: JSON.stringify({ ok: true })
            }));
        } catch (error) {
            // Never put cookie values, exception text, or browser diagnostics into the DOM.
            const code = error?.code || (error?.name === 'TimeoutError' ? 'okru_timeout' : 'okru_extension_failed');
            window.dispatchEvent(new CustomEvent('cooframe:okru-extension-done', {
                detail: JSON.stringify({ ok: false, code })
            }));
        } finally {
            busy = false;
        }
    }, true);
})();
