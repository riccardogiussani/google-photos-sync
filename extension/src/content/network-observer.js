(() => {
    "use strict";

    if (window.__GPS_NETWORK_OBSERVER__) return;
    window.__GPS_NETWORK_OBSERVER__ = true;

    const EVENT_NAME = "gps:rpc-response";

    const isRelevant = (url) => {
        try {
            const parsed = new URL(url, location.href);

            if (parsed.origin !== location.origin) return false;
            if (!parsed.pathname.endsWith("/data/batchexecute")) {
                return false;
            }

            const methods = (
                parsed.searchParams.get("rpcids") || ""
            ).split(",");

            return methods.some(
                method => ["snAcKc", "VrseUb"].includes(method)
            );
        } catch {
            return false;
        }
    };

    function publish(body) {
        window.dispatchEvent(
            new CustomEvent(EVENT_NAME, {
                detail: JSON.stringify({ body })
            })
        );
    }

    // Fetch interception

    const originalFetch = window.fetch;

    window.fetch = async function (...args) {
        const input = args[0];

        const url = input instanceof Request
            ? input.url
            : String(input);

        const response = await originalFetch.apply(this, args);

        if (response.ok && isRelevant(url)) {
            response.clone().text()
                .then(publish)
                .catch(() => {});
        }

        return response;
    };

    // XMLHttpRequest interception

    const requestUrls = new WeakMap();

    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (method, url, ...args) {
        requestUrls.set(this, String(url));

        return originalOpen.call(
            this, method, url, ...args
        );
    };

    XMLHttpRequest.prototype.send = function (...args) {
        if (isRelevant(requestUrls.get(this))) {
            this.addEventListener("load", () => {
                try {
                    if (
                        this.status >= 200 &&
                        this.status < 300 &&
                        ["", "text"].includes(this.responseType)
                    ) {
                        publish(this.responseText);
                    }
                } catch {
                    // Unsupported response type.
                }
            }, { once: true });
        }

        return originalSend.apply(this, args);
    };

    console.info("[GooglePhotos Sync] Network observer loaded");
})();