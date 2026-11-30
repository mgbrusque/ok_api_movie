(function () {
    function SearchController(options) {
        const {
            elements,
            fetcher,
            modalController,
            fallbackThumb,
            t
        } = options;

        let translate = t;
        let offset = 0;
        let loading = false;
        let totalCount = 0;
        let hasMore = false;
        let failed = false;
        let generation = 0;
        let pendingRequest = null;
        let activeQuery = "";
        let activeFilters = {};
        let statusKey = "";
        let loggedIn = false;
        const idsExibidos = (window.AppUtils && window.AppUtils.createIdStore) ? window.AppUtils.createIdStore() : new Set();

        const {
            searchForm,
            videoResults,
            totalResults,
            fonteSelect,
            durationSelectApi,
            hdCheckbox,
            durationSelectBd,
            orderSelectBd,
            scrollTopBtn,
            searchStatus,
            retrySearchBtn,
            okruAccountCheckbox
        } = elements;

        const errorKeys = {
            authentication_required: "authSessionInvalid",
            okru_not_connected: "okruNotConnected",
            okru_session_expired: "okruSessionExpired",
            okru_session_unavailable: "okruUnavailable",
            okru_session_unverified: "okruUnverified",
            okru_timeout: "searchTimeout",
            okru_network_error: "searchNetworkError",
            okru_rate_limited: "searchRateLimited",
            okru_invalid_response: "searchInvalidResponse",
            okru_access_denied: "searchAccessDenied"
        };

        function showStatus(key, isError = false) {
            statusKey = key;
            if (searchStatus) {
                searchStatus.textContent = key ? translate(key) : "";
                searchStatus.dataset.state = isError ? "error" : "";
            }
            if (retrySearchBtn) retrySearchBtn.hidden = !isError;
        }

        function clear() {
            generation += 1;
            if (pendingRequest) pendingRequest.abort();
            pendingRequest = null;
            loading = false;
            failed = false;
            hasMore = false;
            offset = 0;
            activeQuery = "";
            activeFilters = {};
            idsExibidos.clear();
            videoResults.innerHTML = "";
            updateTotalResults(0);
            showStatus("");
        }

        function setAuthState(state) {
            if (loggedIn && !state.authenticated && activeFilters.okru_authenticated === "1") clear();
            loggedIn = state.authenticated;
        }

        function updateTotalResults(newCount) {
            if (typeof newCount === "number") {
                totalCount = newCount;
            }
            if (totalResults) {
                totalResults.innerHTML = `${translate("totalLabel")}: <b>${totalCount}</b>`;
            }
        }

        function refreshVideoCardsLanguage() {
            const durationLabel = translate("durationLabel");
            document.querySelectorAll(".video-duration").forEach(el => {
                const durationValue = el.getAttribute("data-duration-value") || "";
                el.textContent = durationValue ? `${durationLabel}: ${durationValue}` : durationLabel;
            });
            document.querySelectorAll(".watch-btn").forEach(btn => {
                btn.textContent = translate("watchButton");
            });
        }

        function coletarFiltros() {
            const fonte = fonteSelect.value;
            if (fonte === "API") {
                return {
                    fonte,
                    duration: durationSelectApi.value,
                    hd: hdCheckbox.checked ? "ON" : "",
                    okru_authenticated: okruAccountCheckbox && okruAccountCheckbox.checked && loggedIn ? "1" : ""
                };
            }
            return {
                fonte,
                duration_bd: durationSelectBd.value,
                order_bd: orderSelectBd.value
            };
        }

        function alternarFiltros() {
            const fonte = fonteSelect.value;
            document.getElementById("filters-api").style.display = fonte === "API" ? "flex" : "none";
            document.getElementById("filters-bd").style.display = fonte === "BD" ? "flex" : "none";
        }

        function adicionarVideoCard(video) {
            if (idsExibidos.has(video.id)) return;
            const videoCard = document.createElement("div");
            videoCard.classList.add("video-card");
            const durationText = translate("durationLabel");
            const watchText = translate("watchButton");
            const thumb = video.thumbnail || fallbackThumb;
            const thumbImg = document.createElement("img");
            thumbImg.src = thumb;
            thumbImg.alt = video.title || "";
            thumbImg.className = "video-thumbnail";

            const title = document.createElement("h3");
            title.className = "video-title";
            title.textContent = video.title || "";

            const duration = document.createElement("p");
            duration.className = "video-duration";
            duration.dataset.durationValue = video.duration || "";
            duration.textContent = `${durationText}: ${video.duration || ""}`;

            const metadata = document.createElement("p");
            metadata.className = "video-api-meta";
            // Database cards keep their existing fields and presentation.
            if (Object.prototype.hasOwnProperty.call(video, "durationMs")) {
                const details = [];
                if (video.width > 0 && video.height > 0) details.push(`${video.width} × ${video.height}`);
                if (typeof video.totalViews === "number") details.push(`${translate("viewsLabel")}: ${video.totalViews.toLocaleString()}`);
                if (typeof video.likesCount === "number") details.push(`${translate("likesLabel")}: ${video.likesCount.toLocaleString()}`);
                metadata.textContent = details.join(" · ");
                metadata.dataset.views = video.totalViews == null ? "" : video.totalViews;
                metadata.dataset.likes = video.likesCount == null ? "" : video.likesCount;
                metadata.dataset.resolution = video.width > 0 && video.height > 0 ? `${video.width} × ${video.height}` : "";
            }

            const cardActions = document.createElement("div");
            cardActions.className = "card-actions";
            const watchBtn = document.createElement("button");
            watchBtn.type = "button";
            watchBtn.className = "watch-btn";
            watchBtn.textContent = watchText;
            cardActions.appendChild(watchBtn);

            videoCard.append(thumbImg, title, duration, cardActions);
            if (metadata.textContent) videoCard.insertBefore(metadata, cardActions);
            if (window.AppUtils && window.AppUtils.applyImgFallback) {
                window.AppUtils.applyImgFallback(thumbImg, fallbackThumb);
            }
            watchBtn.addEventListener("click", () => modalController.open(video.id, video.title, thumb));
            videoResults.appendChild(videoCard);
            idsExibidos.add(video.id);
        }

        async function buscarVideos(queryText, novaBusca = false, filtros = {}) {
            if (!queryText) return;
            if (novaBusca) {
                clear();
                activeQuery = queryText;
                activeFilters = Object.assign({}, filtros);
            }
            if (loading || (!novaBusca && (!hasMore || failed || !activeQuery))) return;
            loading = true;
            const requestGeneration = generation;
            pendingRequest = new AbortController();
            showStatus("searchLoading");

            const paramsObj = { query: activeQuery, offset, fonte: activeFilters.fonte };
            Object.entries(activeFilters).forEach(([k, v]) => {
                if (k !== "fonte" && v !== "") {
                    paramsObj[k] = v;
                }
            });
            let body = "";
            if (window.AppUtils && window.AppUtils.buildFormBody) {
                body = window.AppUtils.buildFormBody(paramsObj);
            } else {
                const params = new URLSearchParams();
                Object.keys(paramsObj).forEach(key => params.append(key, paramsObj[key]));
                body = params.toString();
            }

            try {
                const response = await fetcher("/buscar", {
                    method: "POST", body, signal: pendingRequest.signal,
                    headers: { "Content-Type": "application/x-www-form-urlencoded" }
                });
                const data = await response.json();
                if (requestGeneration !== generation) return;
                if (!response.ok) {
                    failed = true;
                    showStatus(errorKeys[data.code] || "searchError", true);
                    return;
                }
                if (!Array.isArray(data.videos) || !Number.isInteger(data.nextOffset) ||
                    data.nextOffset < offset || typeof data.hasMore !== "boolean") throw new Error("invalid response");
                updateTotalResults(data.totalCount);
                data.videos.forEach(adicionarVideoCard);
                hasMore = data.hasMore && data.nextOffset > offset;
                offset = data.nextOffset;
                showStatus(!idsExibidos.size ? "searchEmpty" : hasMore ? "" : "searchEnd");
            } catch (error) {
                if (requestGeneration !== generation || error.name === "AbortError") return;
                failed = true;
                showStatus("searchError", true);
            } finally {
                if (requestGeneration === generation) {
                    loading = false;
                    pendingRequest = null;
                }
            }
        }

        function bindEvents() {
            if (retrySearchBtn) retrySearchBtn.addEventListener("click", () => {
                failed = false;
                // A first-page error also needs to remain retryable.
                hasMore = true;
                buscarVideos(activeQuery);
            });
            if (okruAccountCheckbox) okruAccountCheckbox.addEventListener("change", () => {
                const query = document.getElementById("query").value.trim();
                if (query) buscarVideos(query, true, coletarFiltros());
                else clear();
            });
            searchForm.addEventListener("submit", function (event) {
                event.preventDefault();
                const queryInput = document.getElementById("query").value.trim();
                const filtros = coletarFiltros();
                buscarVideos(queryInput, true, filtros);
            });

            durationSelectApi.addEventListener("change", () => {
                const queryInput = document.getElementById("query").value.trim();
                const filtros = coletarFiltros();
                buscarVideos(queryInput, true, filtros);
            });

            hdCheckbox.addEventListener("change", () => {
                const queryInput = document.getElementById("query").value.trim();
                const filtros = coletarFiltros();
                buscarVideos(queryInput, true, filtros);
            });

            ["duration_bd", "order_bd"].forEach(id => {
                document.getElementById(id).addEventListener("change", () => {
                    const queryInput = document.getElementById("query").value.trim();
                    const filtros = coletarFiltros();
                    buscarVideos(queryInput, true, filtros);
                });
            });

            fonteSelect.addEventListener("change", () => {
                alternarFiltros();
                const queryInput = document.getElementById("query").value.trim();
                const filtros = coletarFiltros();
                buscarVideos(queryInput, true, filtros);
            });

            window.addEventListener("scroll", function () {
                if (scrollTopBtn) {
                    if (window.scrollY > 280) {
                        scrollTopBtn.classList.add("visible");
                    } else {
                        scrollTopBtn.classList.remove("visible");
                    }
                }
                if (window.innerHeight + window.scrollY >= document.body.offsetHeight - 200 && !loading && hasMore && !failed) {
                    buscarVideos(activeQuery);
                }
            });

            if (scrollTopBtn) {
                scrollTopBtn.addEventListener("click", () => {
                    if ("scrollTo" in window) {
                        window.scrollTo({ top: 0, behavior: "smooth" });
                        return;
                    }
                    document.documentElement.scrollTop = 0;
                    document.body.scrollTop = 0;
                });
            }

            alternarFiltros();
        }

        function updateLanguage(newT) {
            translate = newT;
            refreshVideoCardsLanguage();
            updateTotalResults();
            if (searchStatus && statusKey) searchStatus.textContent = translate(statusKey);
            document.querySelectorAll(".video-api-meta").forEach(el => {
                const details = [];
                if (el.dataset.resolution) details.push(el.dataset.resolution);
                if (el.dataset.views !== "") details.push(`${translate("viewsLabel")}: ${Number(el.dataset.views).toLocaleString()}`);
                if (el.dataset.likes !== "") details.push(`${translate("likesLabel")}: ${Number(el.dataset.likes).toLocaleString()}`);
                el.textContent = details.join(" · ");
            });
        }

        bindEvents();

        return {
            buscarVideos,
            updateLanguage,
            clear,
            setAuthState
        };
    }

    window.SearchController = SearchController;
})();
