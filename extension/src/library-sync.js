"use strict";

async function syncLibrary(tab, state, publish, signal) {
    const check = () => signal.throwIfAborted();
    check();
    const url = new URL(tab.url);
    if (url.origin !== "https://photos.google.com") throw new Error(ui("Apri Google Foto per scegliere l’account.", "Open Google Photos to choose the account."));
    const account = url.pathname.match(/^\/u\/(\d+)(?:\/|$)/)?.[1] || "";
    const setStatus = text => {
        if (signal.aborted || state.status === text) return;
        state.status = text;
        void publish().catch(() => {});
    };
    const library = createAlbumLibrary({account, getStoreId:() => tab.cookieStoreId,
        getWindowId:() => tab.windowId, check, onProgress:setStatus});
    const {root} = await library.native({op:"settings"});
    const albums = await library.discover();
    const stored = await api.storage.local.get(null);
    const receipts = new Map();
    for (const [key, digest] of Object.entries(stored)) {
        if (!key.startsWith("receipt:")) continue;
        const [dir, albumId, id, title, filename] = JSON.parse(key.slice(8));
        if (dir !== root) continue;
        const albumKey = JSON.stringify([albumId, title]);
        if (!receipts.has(albumKey)) receipts.set(albumKey, new Map());
        const albumReceipts = receipts.get(albumKey);
        if (!albumReceipts.has(id)) albumReceipts.set(id, []);
        albumReceipts.get(id).push({filename,digest});
    }

    const usedTitles = new Set();
    let completed = 0, review = 0, failed = 0;
    for (const [index, entry] of albums.entries()) {
        check();
        setStatus("Album " + (index + 1) + ui(" di ", " of ") + albums.length);
        let item;
        try {
            const album = await library.readAlbum(entry);
            if (!album.title || album.title === "Untitled") throw new Error(ui("Titolo album sconosciuto.", "Unknown album title."));
            const titleKey = album.title.toLowerCase();
            if (usedTitles.has(titleKey)) throw new Error(ui("Un altro album usa lo stesso nome locale.", "Another album uses the same local name."));
            usedTitles.add(titleKey);
            if (album.state !== "complete" || !album.expectedCount) {
                if (album.state !== "complete") review++;
                continue;
            }

            const target = {root, album:album.title};
            const first = await library.native({op:"list",...target});
            const absent = first.status === "missing";
            let rows = [];
            await library.openPage(entry.url, async (current, tabId) => {
                if (library.accountPath(current).split("/").pop() !== entry.id) throw new Error(ui("Collegamento album cambiato.", "The album link changed."));
                if (!absent) {
                    const files = [...(first.files || [])];
                    for (let page = first, offset = 256; page.more; offset += 256) {
                        page = await library.native({op:"list",...target,offset});
                        if (page.status !== "directory") throw new Error(ui("Cartella album cambiata.", "The album folder changed."));
                        files.push(...(page.files || []));
                    }
                    const history = receipts.get(JSON.stringify([entry.id, album.title])) || new Map();
                    const comparison = await comparePreview(album.media, files, history,
                        filename => library.native({op:"probe",...target,filename}));
                    const pending = comparison.rows.filter(row => row.state !== "Presente" && !row.conflict);
                    for (let offset = 0; offset < pending.length; offset += 32) {
                        check();
                        const batch = pending.slice(offset, offset + 32);
                        const [reply] = await api.scripting.executeScript({target:{tabId},world:"MAIN",
                            func:lookupAlbumFilenames,args:[batch.map(row => row.id),current.href,"names"]});
                        if (!reply?.result || reply.result.error) {
                            throw new Error(uiDetail(reply?.result?.error) || ui("Nomi originali non disponibili.", "Original filenames unavailable."));
                        }
                        const names = new Map(reply.result.names);
                        for (const row of batch) {
                            if (!names.has(row.id)) continue;
                            row.name = names.get(row.id);
                            row.originalName = true;
                        }
                    }
                    comparison.reconcile();
                    const remaining = comparison.rows.filter(row => row.state !== "Presente");
                    rows = remaining.filter(row => row.state === "Mancante" && row.originalName && !row.conflict);
                    if (remaining.length > rows.length) review++;
                    if (!rows.length) return;
                }

                const total = absent ? album.expectedCount : rows.length;
                item = {title:album.title, phase:ui("Preparazione ZIP…", "Preparing ZIP…"), fraction:null, status:"running"};
                state.albums.push(item);
                await publish();
                let imported = 0;
                const retained = [];
                const batchSize = 500;
                for (let offset = 0; offset < (absent ? 1 : rows.length); offset += batchSize) {
                    check();
                    const batch = rows.slice(offset, offset + batchSize);
                    const expected = absent ? total : batch.length;
                    const reply = await downloadAlbumZIP(tabId, current.href,
                        {...target, expected, names:batch.map(row => row.name)}, async (phase, fraction) => {
                            item.phase = phase;
                            item.fraction = Math.min(0.99, (imported + fraction * expected) / total);
                            await publish();
                        }, batch.map(row => row.id), check, signal);
                    if (reply.imported !== expected) throw new Error(ui("Estrazione non confermata dall’host.", "The host did not confirm extraction."));
                    if (reply.archive) retained.push(reply.archive);
                    const saved = {};
                    for (const row of batch) {
                        const digest = reply.digests?.[row.name];
                        if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error(ui("Verifica del file estratto non confermata.", "The extracted file could not be verified."));
                        saved["receipt:" + JSON.stringify([root, entry.id, row.id, album.title, row.name])] = digest;
                    }
                    if (batch.length) await api.storage.local.set(saved);
                    imported += expected;
                }
                const archiveStatus = retained.length
                    ? ui("ZIP conservato in ", "ZIP kept at ") + retained.join(" · ")
                    : ui("ZIP rimosso", "ZIP removed");
                item.phase = imported + ui(" file · ", " files · ") + archiveStatus;
                item.fraction = 1;
                item.status = "done";
                completed++;
                await publish();
            });
        } catch (error) {
            if (signal.aborted) {
                if (item) {
                    item.status = "stopped";
                    item.fraction ??= 0;
                    item.phase = ui("Fermato", "Stopped");
                    if (error.archive) item.phase += ui(" · Archivio temporaneo: ", " · Temporary archive: ") + error.archive;
                }
                check();
            }
            failed++;
            if (!item) {
                item = {title:entry.title, fraction:0};
                state.albums.push(item);
            }
            item.status = "error";
            item.fraction ??= 0;
            item.phase = error.message;
            await publish();
        }
    }
    check();
    const summary = [completed ? ui("Album sincronizzati: ", "Albums synced: ") + completed : ui("Nessun album sincronizzato", "No albums synced")];
    if (review) summary.push(ui("Da verificare: ", "Needs review: ") + review);
    if (failed) summary.push(ui("Errori: ", "Errors: ") + failed);
    state.status = summary.join(" · ");
}
