(() => {
    "use strict";

    const SUPPORTED_METHODS = new Set([
        "snAcKc",
        "VrseUb"
    ]);

    function parse(raw) {
        if (typeof raw !== "string") return [];

        const text = raw.replace(/^\)\]\}'\s*/, "");

        const results = [];

        for (const line of text.split(/\r?\n/)) {
            const trimmed = line.trim();

            if (!trimmed.startsWith("[")) continue;

            let frame;

            try {
                frame = JSON.parse(trimmed);
            } catch {
                continue;
            }

            if (!Array.isArray(frame)) continue;

            for (const record of frame) {
                if (!Array.isArray(record)) continue;
                if (record[0] !== "wrb.fr") continue;

                const method = record[1];

                if (!SUPPORTED_METHODS.has(method)) continue;
                if (typeof record[2] !== "string") continue;

                try {
                    results.push({
                        method,
                        payload: JSON.parse(record[2])
                    });
                } catch {
                    // Invalid nested JSON.
                }
            }
        }

        return results;
    }

    globalThis.GPSRpcParser = { parse };
})();