(function () {
    function OkRuController({ auth, fetcher, t, onConnectionChange }) {
        let translate = t;
        let configured = false;
        let connected = false;
        let busy = false;
        let name = "";
        let statusKey = "okruOauthLoading";
        const loginButton = document.getElementById("okruLoginBtn");
        const disconnectButton = document.getElementById("okruDisconnectBtn");
        const status = document.getElementById("okruStatus");
        const accountName = document.getElementById("okruAccountName");
        const accountMenu = document.getElementById("okruAccountMenu");
        const accountToggle = document.getElementById("okruAccountToggle");

        document.addEventListener("click", event => {
            if (!accountMenu.contains(event.target)) accountMenu.open = false;
        });
        accountMenu.addEventListener("keydown", event => {
            if (event.key === "Escape") {
                accountMenu.open = false;
                accountToggle.focus();
            }
        });

        const errors = {
            okru_oauth_not_configured: "okruOauthNotConfigured",
            okru_oauth_invalid_config: "okruOauthNotConfigured",
            okru_oauth_wrong_origin: "okruOauthWrongOrigin",
            okru_oauth_timeout: "okruOauthTimeout",
            csrf_invalid: "authSessionInvalid"
        };

        function render() {
            loginButton.disabled = busy || !configured;
            loginButton.hidden = connected;
            disconnectButton.disabled = busy;
            disconnectButton.hidden = !connected;
            status.textContent = translate(statusKey);
            status.dataset.state = statusKey === "okruOauthConnected" ? "success" : "";
            accountName.textContent = name;
            accountName.hidden = !connected;
            accountMenu.dataset.connected = String(connected);
        }

        async function request(url, options = {}) {
            const response = await fetcher(url, { credentials: "same-origin", ...options });
            const data = await response.json();
            if (!response.ok) {
                const error = new Error("OAuth OK request failed");
                error.code = data.code;
                throw error;
            }
            return data;
        }

        async function refresh() {
            const data = await request("/auth/okru/status");
            configured = data.configured;
            const changed = connected !== data.connected;
            connected = data.connected;
            name = connected ? data.user.name : "";
            statusKey = !configured ? errors[data.code] || "okruOauthNotConfigured" :
                connected ? "okruOauthConnected" : "okruOauthReady";
            if (changed) onConnectionChange();
        }

        async function action(callback) {
            if (busy) return;
            busy = true;
            render();
            try {
                await auth.refreshStatus();
                await callback();
            } catch (error) {
                statusKey = errors[error.code] || "okruOauthError";
                accountMenu.open = true;
            } finally {
                busy = false;
                render();
            }
        }

        loginButton.addEventListener("click", () => action(async () => {
            const data = await request("/auth/okru/start", {
                method: "POST", headers: { "X-CSRF-Token": auth.getCsrfToken() }
            });
            const destination = new URL(data.authorization_url);
            if (destination.origin !== "https://connect.ok.ru" || destination.pathname !== "/oauth/authorize") {
                throw new Error("Unexpected authorization destination");
            }
            window.location.assign(destination.href);
        }));

        disconnectButton.addEventListener("click", () => action(async () => {
            await request("/auth/okru/disconnect", {
                method: "POST", headers: { "X-CSRF-Token": auth.getCsrfToken() }
            });
            await refresh();
        }));

        busy = true;
        render();
        refresh().then(() => {
            const url = new URL(window.location.href);
            const outcome = url.searchParams.get("okru_login");
            if (outcome && outcome !== "success") {
                accountMenu.open = true;
                statusKey = outcome === "cancelled" ? "okruOauthCancelled" :
                    outcome === "expired" ? "okruOauthExpired" : "okruOauthError";
            }
            if (outcome) {
                url.searchParams.delete("okru_login");
                window.history.replaceState(null, "", url.pathname + url.search + url.hash);
            }
        }).catch(() => { statusKey = "okruOauthError"; })
            .finally(() => { busy = false; render(); });

        return { refreshLanguage(newT) { translate = newT; render(); } };
    }
    window.OkRuController = OkRuController;
})();
