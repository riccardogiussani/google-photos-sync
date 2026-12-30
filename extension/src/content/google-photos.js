(() => {
    "use strict";

    const api = globalThis.browser ?? globalThis.chrome;

    const diagnostics = {
        responsesReceived: 0,
        albumPagesReceived: 0,
        mediaDetailsReceived: 0,
        unidentifiedAlbumPages: 0,
        invalidFrames: 0,
        invalidPayloads: 0,
        errors: 0
    };

    function getPageInfo() {
        return {
            url: location.href,
            title: document.title,
            isGooglePhotos: location.hostname === "photos.google.com",
            isAlbumPage: /\/(?:album|share)\/[^/]+/.test(
                location.pathname
            )
        };
    }

    function selectedPhotoFilename(forSync) {
        // The visible file details row places the name just before the dimensions.
        const lines = document.body.innerText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        const names = new Set();
        for (const [i, line] of lines.entries()) {
            if (!(forSync ? /\.(?:jpe?g|hei[cf]|png|gif|webp|avif|tiff?)$/i : /\.jpe?g$/i).test(line)) continue;
            const details = lines.slice(i + 1, i + 5).join(" ");
            if (/\b\d+\s*[×x]\s*\d+\b/.test(details)) names.add(line);
        }
        if (names.size !== 1) throw new Error("Open the selected photo's Info panel so its filename and dimensions are visible.");
        const [name] = names;
        if (name.length > 255 || /^[.]/.test(name) ||
            /[<>:"/\\|?*\x00-\x1f]/.test(name) ||
            /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\s*\./i.test(name)) {
            throw new Error("The displayed filename cannot be used safely on Windows.");
        }
        return name;
    }

    function discoverAlbums(anchors) {
        const albums = new Map();

        for (const anchor of document.querySelectorAll("a[href]")) {
            const url = new URL(anchor.href);

            if (url.origin !== location.origin) continue;

            const match = url.pathname.match(
                /^(?:\/u\/\d+)?\/(?:album|share)\/([^/]+)\/?$/
            );

            if (!match) continue;

            anchors?.push(anchor);
            albums.set(match[1], GPSAlbumIndex.merge(albums.get(match[1]), {
                id: match[1],
                ...GPSAlbumIndex.readLabels(anchor.innerText, anchor.getAttribute("aria-label"), anchor.title),
                url: url.href
            }));
        }

        return Array.from(albums.values());
    }

    function discoverMedia() {
        const media = new Map();

        for (const anchor of document.querySelectorAll("a[href]")) {
            const url = new URL(anchor.href);

            if (url.origin !== location.origin) continue;

            const match = url.pathname.match(/\/photo\/([^/]+)/);

            if (!match) continue;

            media.set(match[1], {
                id: match[1],
                url: url.href,
                label: anchor.getAttribute("aria-label")
            });
        }

        return Array.from(media.values());
    }

    window.addEventListener("gps:rpc-response", event => {
        try {
            const { body } = JSON.parse(event.detail);

            diagnostics.responsesReceived++;

            for (const rpc of GPSRpcParser.parse(body, diagnostics)) {
                if (rpc.method === "snAcKc") {
                    const page =
                        GPSMetadataNormalizer.normalizeAlbumPage(
                            rpc.payload
                        );

                    if (GPSAlbumInventory.ingestPage(page)) {
                        diagnostics.albumPagesReceived++;
                    } else {
                        diagnostics.unidentifiedAlbumPages++;
                    }
                }

                if (rpc.method === "VrseUb") {
                    const media =
                        GPSMetadataNormalizer.normalizeMediaDetails(
                            rpc.payload
                        );

                    if (media) {
                        GPSAlbumInventory.ingestDetails(media);
                        diagnostics.mediaDetailsReceived++;
                    }
                }
            }
        } catch {
            diagnostics.errors++;
        }
    });

    let scan = { state: "idle" };
    let generation = 0;
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const albumId = () => location.pathname.match(/\/(?:album|share)\/([^/]+)/)?.[1];

    const bootstrap = GPSBootstrap.observe(document, page =>
        GPSAlbumInventory.ingestPage(page, "bootstrap"));
    
    function progress() {
        const current = {...scan, ...GPSAlbumInventory.summary(scan.albumId)};
        if (current.declaredCount != null) {
            current.countConflict ||= current.countChanged ||
                (current.expectedCount != null && current.expectedCount !== current.declaredCount);
            current.expectedCount ??= current.declaredCount;
        }
        // Late RPC replies can change the count between polling and export.
        if (scan.state === "finished") {
            return {...current, ...GPSAlbumInventory.assess(current)};
        }
        return current;
    }

    function scrollTarget(anchors = []) {
        // Prefer the nearest scrollable ancestor shared by the most album cards.
        const containers = new Map();
        for (const anchor of anchors) {
            for (let e = anchor.parentElement; e; e = e.parentElement) {
                if (e.clientHeight <= 100 || e.scrollHeight <= e.clientHeight + 1) continue;
                if (e !== document.scrollingElement && !/auto|scroll/.test(getComputedStyle(e).overflowY)) continue;
                containers.set(e, (containers.get(e) ?? 0) + 1);
                break;
            }
        }
        if (containers.size) return [...containers].sort((a,b) => b[1] - a[1])[0][0];
        const candidates = [document.scrollingElement, ...document.querySelectorAll("main, div")]
            .filter(e => e && e.clientHeight > 100 && e.scrollHeight > e.clientHeight + 10)
            .filter(e => e === document.scrollingElement || /auto|scroll/.test(getComputedStyle(e).overflowY));
        return candidates.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
    }

    async function runScan(id, token) {
        let last = "", stalled = 0;
        try {
            for (let i = 0; i < 300; i++) {
                if (token !== generation) return;
                if (albumId() !== id) throw new Error("Album changed");
                const p = progress();
                const verdict = GPSAlbumInventory.assess(p);
                if (verdict.state === "complete" || (verdict.state === "inconsistent" && p.terminalPageObserved)) {
                    scan.state = "finished"; return;
                }
                const target = scrollTarget(document.querySelectorAll('a[href*="/photo/"]'));
                const signature = `${p.mediaCount}:${p.pagesReceived}:${target?.scrollTop}:${target?.scrollHeight}`;
                stalled = signature === last ? stalled + 1 : 0;
                last = signature;
                if (stalled >= 12) {
                    scan.state = "finished";
                    scan.stopReason = "Scansione senza avanzamento";
                    return;
                }
                if (target) target.scrollTop = Math.min(target.scrollHeight, target.scrollTop + Math.max(200, target.clientHeight * 0.85));
                await sleep(1000);
            }
            if (token !== generation) return;
            scan.state = "finished";
            scan.stopReason = "Limite di tempo raggiunto";
        } catch (error) {
            if (token === generation) { scan.state = "error"; scan.reason = error.message; }
        }
    }

    function startScan(expectedCount, countConflict = false) {
        const id = albumId();
        if (!id) throw new Error("Open an album first");
        if (scan.state === "running") throw new Error("Scan already running");
        if (expectedCount !== null && expectedCount !== undefined && (!Number.isSafeInteger(expectedCount) || expectedCount < 0)) throw new Error("Invalid expected count");
        bootstrap.sweep();
        const local = discoverAlbums().find(a => a.id === id);
        scan = {state:"running", albumId:id, countConflict,
            expectedCount:countConflict ? null : expectedCount ?? local?.expectedCount ?? null};
        void runScan(id, ++generation);
        return progress();
    }

    api.runtime.onMessage.addListener(
        (message, sender, sendResponse) => {
            try {
                let data;

                switch (message.type) {
                    case "PING":
                        data = getPageInfo();
                        break;

                    case "PREVIEW_INDEX": {
                        const anchors = [];
                        const albums = discoverAlbums(anchors);
                        const scroller = scrollTarget(anchors) ?? document.scrollingElement;
                        const position = scroller?.scrollTop ?? 0;
                        const viewport = scroller?.clientHeight ?? 0;
                        const height = scroller?.scrollHeight ?? 0;
                        const links = Array.from(document.querySelectorAll("a[href]"), a => a.href)
                            .filter(h => /^https:\/\/photos\.google\.com\/(?:u\/\d+\/)?(?:albums|sharing|sharedalbum|updates)\/?(?:[?#]|$)/.test(h));
                        data = {albums, links, path: location.pathname,
                            ready: document.readyState === "complete",
                            loading: Array.from((scroller ?? document).querySelectorAll('[aria-busy="true"], [role="progressbar"]'))
                                .some(element => {
                                    const rect = element.getBoundingClientRect();
                                    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 &&
                                        rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth &&
                                        getComputedStyle(element).visibility === "visible";
                                }) || scroller?.getAttribute("aria-busy") === "true",
                            position, viewport, height, atBottom:viewport > 0 && position + viewport >= height - 2};
                        if (message.advance && scroller) scroller.scrollTop += Math.max(200, scroller.clientHeight * 0.8);
                        break;
                    }
                    case "SCAN_ALBUMS":
                        data = discoverAlbums();
                        break;

                    case "SCAN_MEDIA":
                        data = discoverMedia();
                        break;

                    case "SYNC_SELECTION":
                    case "SELECTED_PHOTO_URL": {
                        const id = location.pathname.match(/\/photo\/([^/]+)\/?$/)?.[1];
                        if (!id) throw new Error("Open one photo in the photo viewer first.");
                        const url = GPSMetadataNormalizer.getPhotoDownloadUrl(id);
                        if (!url) throw new Error("No supported photo resource for this item. Open the album grid, reload, then open the photo and its Info panel.");
                        data = { url, filename: selectedPhotoFilename(message.type === "SYNC_SELECTION") };
                        if (message.type === "SYNC_SELECTION") {
                            const route = albumId();
                            const albums = GPSAlbumInventory.snapshot().filter(a =>
                                (!route || a.id === route) && a.media.some(item => item.id === id));
                            if (albums.length !== 1 || !albums[0].title) throw new Error("Apri la foto dalla griglia dell'album dopo averne acquisito l'inventario.");
                            Object.assign(data, {id, albumId: albums[0].id, album: albums[0].title});
                        }
                        break;
                    }
                    case "NEXT_ALBUM_PAGE": {
                        if (scan.state !== "running" || message.albumId !== scan.albumId || albumId() !== scan.albumId) {
                            data = null;
                            break;
                        }
                        data = GPSAlbumInventory.takeContinuation(scan.albumId);
                        break;
                    }
                    case "PREVIEW_ALBUM_MEDIA": {
                        if (!message.albumId || message.albumId !== scan.albumId || albumId() !== scan.albumId) {
                            throw new Error("Album cambiato durante la scansione");
                        }
                        if (scan.state !== "finished") throw new Error(scan.reason || "Scansione interrotta");
                        const album = GPSAlbumInventory.snapshot().find(a => a.id === scan.albumId);
                        data = {...progress(), network:{...diagnostics}, media:(album?.media ?? []).map(item => ({
                            ...item,downloadUrl:GPSMetadataNormalizer.getPhotoDownloadUrl(item.id)
                        }))};
                        break;
                    }
                    case "NETWORK_INVENTORY":
                        data = GPSAlbumInventory.snapshot();
                        break;

                    case "START_SCAN":
                        data = startScan(message.expectedCount, message.countConflict);
                        break;
                    case "SCAN_PROGRESS":
                        data = progress();
                        break;
                    case "STOP_SCAN":
                        generation++;
                        if (scan.state === "running") scan.state = "cancelled";
                        data = progress();
                        break;
                    case "CLEAR_INVENTORY":
                        generation++;
                        scan = { state: "idle" };
                        GPSAlbumInventory.clear();
                        GPSMetadataNormalizer.clearPhotoResources();
                        data = true;
                        break;

                    case "DIAGNOSTICS":
                        data = {
                            page: getPageInfo(),
                            network: { ...diagnostics },
                            bootstrap: { ...bootstrap.stats },
                            albums: discoverAlbums(),
                            media: discoverMedia(),
                            inventory: GPSAlbumInventory.snapshot()
                                .map(({ media, ...album }) => album)
                        };
                        break;

                    default:
                        throw new Error("Unknown message type");
                }

                sendResponse({ success: true, data });

            } catch (error) {
                sendResponse({
                    success: false,
                    error: error.message
                });
            }
        }
    );

    console.info("[GooglePhotos Sync] Connector loaded");
})();
