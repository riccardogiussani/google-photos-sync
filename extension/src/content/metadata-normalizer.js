(() => {
    "use strict";

    // Transient, per-document associations; resource URLs stay outside diagnostics.
    const photoResources = new Map();

    function photoDownloadUrl(source) {
        if (typeof source !== "string") return null;
        let url;
        try {
            url = new URL(source);
        } catch {
            return null;
        }
        const supported = url.origin === "https://lh3.googleusercontent.com" ||
            url.origin === "https://photos.fife.usercontent.google.com";
        if (!supported ||
            url.username || url.password || url.pathname === "/") return null;
        const slash = url.pathname.lastIndexOf("/");
        const suffix = url.pathname.indexOf("=", slash);
        const base = suffix < 0 ? url.pathname : url.pathname.slice(0, suffix);
        if (base.endsWith("/")) return null;
        url.pathname = base + "=s0-d-ip";
        return url.href;
    }

    function toISOString(value) {
        if (!Number.isFinite(value)) return null;

        const date = new Date(value);

        return Number.isNaN(date.getTime())
            ? null
            : date.toISOString();
    }

    // Undocumented rows may contain a display filename. Keep it only as a hint.
    function filenameHint(row) {
        const names = new Set();
        const pending = [row];
        while (pending.length) {
            const value = pending.pop();
            if (Array.isArray(value)) {
                for (const child of value) pending.push(child);
            } else if (typeof value === "string" && value.length <= 255 &&
                /^[^<>:"/\\|?*\x00-\x1f]+\.(?:jpe?g|png|heic|heif|webp|gif|avif|dng|tiff?|mov|mp4|m4v|avi|mkv|webm)$/i.test(value)) {
                names.add(value);
            }
        }
        return names.size === 1 ? [...names][0] : null;
    }

    function normalizeMedia(row) {
        if (!Array.isArray(row)) return null;
        if (typeof row[0] !== "string" || !row[0].trim()) return null;

        const resource = row[1] || [];

        const extensions = row.find(
            value =>
                value &&
                typeof value === "object" &&
                !Array.isArray(value) &&
                Object.hasOwn(value, "76647426")
        );

        const video = extensions?.["76647426"];
        if (video) {
            photoResources.set(row[0], null);
        } else if (photoResources.get(row[0]) !== null) {
            const url = photoDownloadUrl(resource[0]);
            if (url) photoResources.set(row[0], url);
        }
        const camera = resource[8]?.[4];

        return {
            id: row[0],
            filenameHint: filenameHint(row),

            type: video ? "video" : "unknown",

            width: resource[1] ?? null,
            height: resource[2] ?? null,

            sizeBytes: resource[9]?.[0] ?? null,

            capturedAt: toISOString(row[2]),
            timezoneOffsetMs: row[4] ?? null,

            durationMs: video?.[0] ?? null,

            availableResolutions: Array.isArray(video?.[7])
                ? video[7].map(item => ({
                    formatCode: item[0],
                    width: item[1],
                    height: item[2]
                }))
                : [],

            camera: Array.isArray(camera)
                ? {
                    manufacturer: camera[0] ?? null,
                    model: camera[1] ?? null
                }
                : null
        };
    }

    function normalizeAlbumPage(payload) {
        if (!Array.isArray(payload)) return null;
        if (!Array.isArray(payload[1])) return null;

        const album = payload[3];
        const media = payload[1].map(normalizeMedia).filter(Boolean);

        return {
            albumId: album?.[0] ?? null,
            albumTitle: album?.[1] ?? null,
            declaredCount: Number.isSafeInteger(album?.[21]) && album[21] >= 0 ? album[21] : null,

            continuationToken: typeof payload[2] === "string"
                ? payload[2]
                : null,

            rejectedRows: payload[1].length - media.length,
            media
        };
    }

    function normalizeMediaDetails(payload) {
        return normalizeMedia(payload?.[0]);
    }

    globalThis.GPSMetadataNormalizer = {
        getPhotoDownloadUrl: id => photoResources.get(id),
        clearPhotoResources: () => photoResources.clear(),
        normalizeMedia,
        normalizeAlbumPage,
        normalizeMediaDetails
    };
})();
