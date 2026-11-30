(() => {
    const result = new URLSearchParams(window.location.hash.slice(1));
    const state = result.get("state");
    const error = result.get("error");
    if (state && error && state.length <= 256 && error.length <= 256) {
        window.location.replace("/auth/okru/callback?" + new URLSearchParams({ state, error }));
    } else {
        window.location.replace("/?okru_login=error");
    }
})();
