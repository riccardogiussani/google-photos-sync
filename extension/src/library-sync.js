"use strict";

async function syncLibrary(tab, state, publish) {
    const url = new URL(tab.url);
    if (url.origin !== "https://photos.google.com") throw new Error("Apri Google Foto per scegliere l’account.");
    const account = url.pathname.match(/^\/u\/(\d+)(?:\/|$)/)?.[1] || "";
    const setStatus = text => {
        if (state.status === text) return;
        state.status = text;
        void publish().catch(() => {});
    };
    const library = createAlbumLibrary({account, getStoreId:() => tab.cookieStoreId,
        getWindowId:() => tab.windowId, check:() => {}, onProgress:setStatus});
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
        setStatus("Album " + (index + 1) + " di " + albums.length);
        let item;
        try {
            const album = await library.readAlbum(entry);
            if (!album.title || album.title === "Untitled") throw new Error("Titolo album sconosciuto.");
            const titleKey = album.title.toLowerCase();
            if (usedTitles.has(titleKey)) throw new Error("Un altro album usa lo stesso nome locale.");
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
                if (library.accountPath(current).split("/").pop() !== entry.id) throw new Error("Collegamento album cambiato.");
                if (!absent) {
                    const files = [...(first.files || [])];
                    for (let page = first, offset = 256; page.more; offset += 256) {
                        page = await library.native({op:"list",...target,offset});
                        if (page.status !== "directory") throw new Error("Cartella album cambiata.");
                        files.push(...(page.files || []));
                    }
                    const history = receipts.get(JSON.stringify([entry.id, album.title])) || new Map();
                    const comparison = await comparePreview(album.media, files, history,
                        filename => library.native({op:"probe",...target,filename}));
                    const pending = comparison.rows.filter(row => row.state !== "Presente" && !row.conflict);
                    for (let offset = 0; offset < pending.length; offset += 32) {
                        const batch = pending.slice(offset, offset + 32);
                        const [reply] = await api.scripting.executeScript({target:{tabId},world:"MAIN",
                            func:lookupAlbumFilenames,args:[batch.map(row => row.id),current.href,"names"]});
                        if (!reply?.result || reply.result.error) {
                            throw new Error(reply?.result?.error || "Nomi originali non disponibili.");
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
                item = {title:album.title, phase:"Preparazione ZIP…", fraction:null, status:"running"};
                state.albums.push(item);
                await publish();
                let imported = 0;
                const retained = [];
                const batchSize = 500;
                for (let offset = 0; offset < (absent ? 1 : rows.length); offset += batchSize) {
                    const batch = rows.slice(offset, offset + batchSize);
                    const expected = absent ? total : batch.length;
                    const reply = await downloadAlbumZIP(tabId, current.href,
                        {...target, expected, names:batch.map(row => row.name)}, async (phase, fraction) => {
                            item.phase = phase;
                            item.fraction = Math.min(0.99, (imported + fraction * expected) / total);
                            await publish();
                        }, batch.map(row => row.id));
                    if (reply.imported !== expected) throw new Error("Estrazione non confermata dall’host.");
                    if (reply.archive) retained.push(reply.archive);
                    const saved = {};
                    for (const row of batch) {
                        const digest = reply.digests?.[row.name];
                        if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error("Verifica del file estratto non confermata.");
                        saved["receipt:" + JSON.stringify([root, entry.id, row.id, album.title, row.name])] = digest;
                    }
                    if (batch.length) await api.storage.local.set(saved);
                    imported += expected;
                }
                item.phase = imported + " file · " + (retained.length ? "ZIP conservato in " + retained.join(" · ") : "ZIP rimosso");
                item.fraction = 1;
                item.status = "done";
                completed++;
                await publish();
            });
        } catch (error) {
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
    const summary = [completed ? "Album sincronizzati: " + completed : "Nessun album sincronizzato"];
    if (review) summary.push("Da verificare: " + review);
    if (failed) summary.push("Errori: " + failed);
    state.status = summary.join(" · ");
}
