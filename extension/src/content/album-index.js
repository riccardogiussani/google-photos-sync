(() => {
    "use strict";

    function parseCount(text) {
        const label = text.trim().replace(/\s+/g, " ");
        if (/^(nessun elemento|no items)$/i.test(label)) return 0;
        const match = /^(\d+|\d{1,3}([., ])\d{3}(?:\2\d{3})*) (?:element[oi]|items?|foto e video|photos and videos)$/i.exec(label);
        if (!match) return null;
        const count = Number(match[1].replace(/[., ]/g, ""));
        return Number.isSafeInteger(count) ? count : null;
    }

    function readLabels(...labels) {
        const counts = new Set();
        let title;
        for (const text of labels) {
            if (!text) continue;
            for (const raw of text.split("\n")) {
                let line = raw.trim();
                if (!line) continue;
                const separator = line.lastIndexOf(", ");
                if (separator >= 0) {
                    const count = parseCount(line.slice(separator + 1));
                    if (count !== null) {
                        counts.add(count);
                        line = line.slice(0, separator);
                    }
                }
                const count = parseCount(line);
                if (count !== null) counts.add(count);
                else if (!/^(more options|more actions|altre opzioni|altre azioni)$/i.test(line)) title ??= line;
            }
        }
        return {title:title || "Untitled", expectedCount:counts.size === 1 ? [...counts][0] : null,
            countConflict:counts.size > 1};
    }

    function merge(previous, entry) {
        if (!previous) return entry;
        const countConflict = previous.countConflict || entry.countConflict ||
            (previous.expectedCount != null && entry.expectedCount != null &&
                previous.expectedCount !== entry.expectedCount);
        return {
            ...previous,
            title: previous.title === "Untitled" ? entry.title : previous.title,
            expectedCount: countConflict ? null : previous.expectedCount ?? entry.expectedCount,
            countConflict
        };
    }

    function observe(previous, page, uniqueCount) {
        const signature = [uniqueCount, page.position, page.height, page.viewport,
            page.atBottom, page.ready, page.loading].join("/");
        const stable = previous?.signature === signature ? previous.stable + 1 : 0;
        let state = "running";
        if (page.ready && !page.loading && page.atBottom && stable >= 8 && uniqueCount > 0) {
            state = "stable";
        } else if (stable >= 24) {
            if (!page.ready || page.loading) state = "loading";
            else if (!page.atBottom) state = "stalled";
            else state = "empty";
        }
        return {signature, stable, state};
    }

    globalThis.GPSAlbumIndex = {readLabels, merge, observe};
})();
