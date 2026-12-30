"use strict";

function createAlbumLibrary({account, getStoreId, getWindowId = () => undefined, check, onProgress, onDiagnostic = () => {}}) {
    const site = "https://photos.google.com";
    const prefix = /^\d+$/.test(account) ? "/u/" + account : "";
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    let worker;

    async function closeWorker() {
        const id = worker;
        worker = undefined;
        if (id !== undefined) await api.tabs.remove(id).catch(() => {});
    }

    async function message(type, extra = {}) {
        check();
        const reply = await api.tabs.sendMessage(worker, {type,...extra});
        if (!reply?.success) throw new Error(reply?.error || "Scheda Google Foto non disponibile");
        return reply.data;
    }
    async function openPage(url, task) {
        check();
        const options = {url,active:false};
        const storeId = getStoreId();
        const windowId = getWindowId();
        if (windowId !== undefined) options.windowId = windowId;
        if (storeId && storeId !== "firefox-default") options.cookieStoreId = storeId;
        worker = (await api.tabs.create(options)).id;
        try {
            for (let i=0; i<60; i++) {
                check();
                const tab = await api.tabs.get(worker);
                if (tab.status === "complete") {
                    const info = await message("PING").catch(() => null);
                    if (info?.isGooglePhotos) return await task(new URL(info.url), worker);
                }
                await sleep(500);
            }
            throw new Error("Pagina non disponibile per questo account");
        } finally {await closeWorker();}
    }
    async function native(payload) {
        const reply = await api.runtime.sendNativeMessage("it.googlephotos.sync", payload);
        if (!reply.ok) throw new Error(reply.error);
        return reply;
    }
    function accountPath(url) {
        const actual = url.pathname.match(/^\/u\/(\d+)(?:\/|$)/)?.[1];
        if (actual && account && actual !== account) throw new Error("Cambio account rilevato");
        return url.pathname.replace(/^\/u\/\d+(?=\/)/,"").replace(/\/$/,"");
    }
    async function discover() {
        const albums = new Map(), visited = new Set();
        const pages = new Set(["/albums","/sharing"]);
        for (const route of pages) {
            check();
            if (visited.has(route)) continue;
            const found = new Set();
            const initialSize = albums.size;
            const source = route === "/albums" ? "Personali" : "Condivisi";
            const status = {textContent:source + " · " + route};
            const outcomes = {
                stable:"Fondo stabile, copertura non garantita",
                loading:"Elenco parziale, caricamento ancora in corso",
                stalled:"Elenco parziale, scorrimento bloccato prima del fondo",
                empty:"Nessun album visibile, copertura non verificabile",
                limit:"Elenco parziale, limite di scorrimento raggiunto"
            };
            onProgress("Ricerca album…");
            try {
                await openPage(site + prefix + route, async current => {
                    const actual = accountPath(current);
                    if (!/^\/(albums|sharing|sharedalbum|updates)$/.test(actual)) throw new Error("Indice non riconosciuto");
                    if (actual !== route) status.textContent += " → " + actual;
                    if (visited.has(actual)) {
                        status.textContent += " · Indice già esaminato";
                        return;
                    }
                    let observation;
                    for (let i=0;i<1000;i++) {
                        const page = await message("PREVIEW_INDEX",{advance:true});
                        if (accountPath(new URL(page.path,site)) !== actual) throw new Error("Indice cambiato");
                        for (const entry of page.albums) {
                            const url = new URL(entry.url);
                            if (url.origin !== site) continue;
                            const path = accountPath(url);
                            if (!/^\/(album|share)\/[^/]+$/.test(path)) continue;
                            if (prefix) url.pathname = prefix + path;
                            found.add(entry.id);
                            albums.set(entry.id,GPSAlbumIndex.merge(albums.get(entry.id),{...entry,url:url.href}));
                        }
                        for (const link of page.links) {
                            const path = accountPath(new URL(link));
                            if (/^\/(albums|sharing|sharedalbum|updates)$/.test(path)) pages.add(path);
                        }
                        observation = GPSAlbumIndex.observe(observation,page,found.size);
                        onProgress("Ricerca album · " + albums.size + " trovati");
                        if (observation.state !== "running" || i === 999) {
                            const outcome = observation.state === "running" ? "limit" : observation.state;
                            visited.add(actual);
                            status.textContent += " · " + outcomes[outcome] + " · " + (i+1) + " rilevazioni";
                            break;
                        }
                        await sleep(750);
                    }
                });
            } catch (error) {
                check();
                status.textContent += " · Elenco parziale · " + error.message;
            } finally {
                status.textContent += " · Album distinti: " + found.size + " · Nuovi: " + (albums.size-initialSize);
                onDiagnostic(status.textContent);
            }
        }
        return [...albums.values()];
    }
    async function readAlbum(entry) {
        return openPage(entry.url, async url => {
            if (accountPath(url).split("/").pop() !== entry.id) throw new Error("Collegamento album cambiato");
            let p = await message("START_SCAN",{expectedCount:entry.expectedCount, countConflict:entry.countConflict});
            let pageError;
            while (p.state === "running") {
                onProgress("Controllo album · " + entry.title);
                if (!pageError && !p.terminalPageObserved) {
                    const token = await message("NEXT_ALBUM_PAGE",{albumId:entry.id});
                    if (token) {
                        try {
                            const [reply] = await api.scripting.executeScript({target:{tabId:worker},world:"MAIN",
                                func:lookupAlbumFilenames,args:[[token],url.href,"page"]});
                            if (!reply?.result?.received) pageError = reply?.result?.error || "Risposta di paginazione assente.";
                        } catch (error) {
                            check();
                            pageError = "Richiesta della pagina successiva interrotta.";
                        }
                    }
                }
                await sleep(1000);
                p = await message("SCAN_PROGRESS");
            }
            const inventory = await message("PREVIEW_ALBUM_MEDIA", {albumId:entry.id});
            if (inventory?.albumId !== entry.id || inventory.media.length !== inventory.mediaCount) {
                throw new Error("Inventario cloud non coerente");
            }
            return {...inventory, pageError, title:inventory.title || entry.title};
        });
    }

    return {accountPath, closeWorker, discover, native, openPage, readAlbum};
}
