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
                rejectedRows: 0,
                repeatedIds: 0,
                continuations: new Set(),
                nextToken: null,
                repeatedTokens: 0,
                terminalPageObserved: false,
                media: new Map()
            });
        }

        const album = albums.get(page.albumId);
        if (page.declaredCount != null) {
            if (album.declaredCount != null && page.declaredCount !== album.declaredCount) album.countChanged = true;
            album.declaredCount = page.declaredCount;
        }
        album.rejectedRows += page.rejectedRows ?? 0;

        if (source === "bootstrap") album.bootstrapPages++;
        else album.pagesReceived++;

        if (page.albumTitle) {
            album.title = page.albumTitle;
        }

        if (page.continuationToken === "") {
            album.terminalPageObserved = true;
        } else if (page.continuationToken) {
            if (album.continuations.has(page.continuationToken)) album.repeatedTokens++;
            else album.nextToken = page.continuationToken;
            album.continuations.add(page.continuationToken);
        }

        for (const media of page.media) {
            if (album.media.has(media.id)) album.repeatedIds++;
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

    function assess({mediaCount, expectedCount, terminalPageObserved, rejectedRows, countConflict}) {
        if (countConflict) return {state:"inconsistent", reason:"Conteggi discordanti negli elenchi"};
        if (rejectedRows) return {state:"inconsistent", reason:"Righe non valide: " + rejectedRows};
        if (expectedCount != null && mediaCount > expectedCount) {
            return {state:"inconsistent", reason:"Più elementi del previsto"};
        }
        if (!terminalPageObserved) return {state:"incomplete", reason:"Pagina finale non rilevata"};
        if (expectedCount == null) return {state:"unverified", reason:"Conteggio atteso sconosciuto"};
        if (mediaCount < expectedCount) {
            return {state:"incomplete", reason:"Elementi non rilevati: " + (expectedCount - mediaCount)};
        }
        return {state:"complete"};
    }

    function takeContinuation(id) {
        const album = albums.get(id);
        if (!album || album.terminalPageObserved) return null;
        const token = album.nextToken;
        album.nextToken = null;
        return token;
    }

    function summary(id) {
        const album = albums.get(id);
        if (!album) return {mediaCount:0, pagesReceived:0, terminalPageObserved:false, rejectedRows:0};
        return {
            id: album.id,
            title: album.title,
            declaredCount: album.declaredCount,
            countChanged: !!album.countChanged,
            pagesReceived: album.pagesReceived,
            bootstrapPages: album.bootstrapPages,
            terminalPageObserved: album.terminalPageObserved,
            rejectedRows: album.rejectedRows,
            repeatedIds: album.repeatedIds,
            repeatedTokens: album.repeatedTokens,
            mediaCount: album.media.size
        };
    }

    function snapshot() {
        return Array.from(albums.values()).map(album => ({
            ...summary(album.id),
            media: Array.from(album.media.values())
        }));
    }

    function clear() {
        albums.clear();
        mediaDetails.clear();
    }

    globalThis.GPSAlbumInventory = {
        assess,
        takeContinuation,
        summary,
        ingestPage,
        ingestDetails,
        snapshot,
        clear
    };
})();
