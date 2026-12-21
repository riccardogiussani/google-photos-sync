(() => {
    "use strict";

    const albums = new Map();
    const mediaDetails = new Map();

    function mergeMetadata(previous, incoming) {
        const result = { ...previous };

        for (const [key, value] of Object.entries(incoming)) {
            if (value === null || value === undefined) continue;
            if (value === "unknown" && result[key]) continue;

            if (
                Array.isArray(value) &&
                value.length === 0 &&
                result[key]?.length
            ) {
                continue;
            }

            result[key] = value;
        }

        return result;
    }

    function ingestPage(page, source = "rpc") {
        if (!page?.albumId) return false;

        if (!albums.has(page.albumId)) {
            albums.set(page.albumId, {
                id: page.albumId,
                title: page.albumTitle,
                pagesReceived: 0,
                bootstrapPages: 0,
                terminalPageObserved: false,
                media: new Map()
            });
        }

        const album = albums.get(page.albumId);

        if (source === "bootstrap") album.bootstrapPages++;
        else album.pagesReceived++;

        if (page.albumTitle) {
            album.title = page.albumTitle;
        }

        if (page.continuationToken === "") {
            album.terminalPageObserved = true;
        }

        for (const media of page.media) {
            const previous = album.media.get(media.id) || {};
            const details = mediaDetails.get(media.id) || {};

            album.media.set(
                media.id,
                mergeMetadata(
                    mergeMetadata(previous, media),
                    details
                )
            );
        }

        return true;
    }

    function ingestDetails(media) {
        if (!media?.id) return;

        mediaDetails.set(
            media.id,
            mergeMetadata(
                mediaDetails.get(media.id) || {},
                media
            )
        );

        for (const album of albums.values()) {
            if (album.media.has(media.id)) {
                album.media.set(
                    media.id,
                    mergeMetadata(
                        album.media.get(media.id),
                        media
                    )
                );
            }
        }
    }

    function snapshot() {
        return Array.from(albums.values()).map(album => ({
            id: album.id,
            title: album.title,
            pagesReceived: album.pagesReceived,
            bootstrapPages: album.bootstrapPages,
            terminalPageObserved: album.terminalPageObserved,
            mediaCount: album.media.size,
            media: Array.from(album.media.values())
        }));
    }

    function clear() {
        albums.clear();
        mediaDetails.clear();
    }

    globalThis.GPSAlbumInventory = {
        ingestPage,
        ingestDetails,
        snapshot,
        clear
    };
})();