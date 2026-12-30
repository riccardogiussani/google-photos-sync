(() => {
    "use strict";

    // Read literal callback data without executing page code. Accept only the
    // album page layout already handled by the RPC decoder.
    function inspect(script, albumId, stats, ingest) {
        const match = /^\s*AF_initDataCallback\s*\(\s*\{[^{}]*?\bdata\s*:\s*([\s\S]*)\}\s*\)\s*;?\s*$/.exec(script);
        if (!match) return;
        stats.callbacks++;
        let data;
        try {
            data = JSON.parse(match[1].replace(/,\s*(?:sideChannel|'sideChannel'|"sideChannel")\s*:\s*\{\s*\}\s*$/, ""));
        } catch {
            stats.unsupportedLiterals++;
            return;
        }
        const pending = [data];
        while (pending.length) {
            const node = pending.pop();
            if (!Array.isArray(node)) continue;
            const rows = node[1];
            if (node[3]?.[0] === albumId && Array.isArray(rows) &&
                (rows.length || (node[3][21] === 0 && node[2] === "")) &&
                rows.every(row => Array.isArray(row) && typeof row[0] === "string" &&
                    row[0] && Array.isArray(row[1]) && Number.isFinite(row[1][1]) &&
                    Number.isFinite(row[1][2]))) {
                const page = GPSMetadataNormalizer.normalizeAlbumPage(node);
                ingest(page);
                stats.matchedPages++;
                stats.matchedRows += rows.length;
            } else {
                for (const child of node) if (Array.isArray(child)) pending.push(child);
            }
        }
    }

    function observe(doc, ingest) {
        const stats = { callbacks: 0, unsupportedLiterals: 0, matchedPages: 0, matchedRows: 0 };
        const currentId = () => location.pathname.match(/^(?:\/u\/\d+)?\/(?:album|share)\/([^/]+)\/?$/)?.[1];
        const seen = new WeakMap();
        function read(script) {
            const id = currentId();
            if (!id || script.src) return;
            const source = script.textContent;
            if (!source.trimStart().startsWith("AF_initDataCallback")) return;
            const previous = seen.get(script);
            if (previous?.id === id && previous.source === source) return;
            seen.set(script, { id, source });
            inspect(source, id, stats, ingest);
        }
        function sweep() {
            for (const script of doc.scripts) read(script);
        }
        if (!currentId()) return { stats, sweep };
        const observer = new MutationObserver(records => {
            for (const record of records) {
                if (record.target.nodeName === "SCRIPT") read(record.target);
                for (const node of record.addedNodes) {
                    if (node.nodeName === "SCRIPT") read(node);
                }
            }
        });
        observer.observe(doc, { childList: true, subtree: true });
        sweep();
        doc.addEventListener("DOMContentLoaded", () => {
            sweep();
            observer.disconnect();
        }, { once: true });
        return { stats, sweep };
    }

    globalThis.GPSBootstrap = { inspect, observe };
})();
