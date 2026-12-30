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
        if (!reply?.success) throw new Error(uiDetail(reply?.error) || ui("Scheda Google Foto non disponibile", "Google Photos tab unavailable"));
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
            throw new Error(ui("Pagina non disponibile per questo account", "Page unavailable for this account"));
        } finally {await closeWorker();}
    }
    async function native(payload) {
        check();
        const reply = await api.runtime.sendNativeMessage("it.googlephotos.sync", payload);
        check();
        if (!reply?.ok) throw new Error(uiDetail(reply?.error) || ui("Host locale non disponibile.", "Native host unavailable."));
        return reply;
    }
    function accountPath(url) {
        const actual = url.pathname.match(/^\/u\/(\d+)(?:\/|$)/)?.[1];
        if (actual && account && actual !== account) throw new Error(ui("Cambio account rilevato", "Google account changed"));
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
            const source = route === "/albums" ? ui("Personali", "Personal") : ui("Condivisi", "Shared");
            const status = {textContent:source + " · " + route};
            const outcomes = {
                stable:ui("Fondo stabile, copertura non garantita", "Reached a stable end of the list; coverage unconfirmed"),
                loading:ui("Elenco parziale, caricamento ancora in corso", "Partial list, still loading"),
                stalled:ui("Elenco parziale, scorrimento bloccato prima del fondo", "Partial list, scrolling stalled"),
                empty:ui("Nessun album visibile, copertura non verificabile", "No albums visible; coverage unconfirmed"),
                limit:ui("Elenco parziale, limite di scorrimento raggiunto", "Partial list, scroll limit reached")
            };
            onProgress(ui("Ricerca album…", "Finding albums…"));
            try {
                await openPage(site + prefix + route, async current => {
                    const actual = accountPath(current);
                    if (!/^\/(albums|sharing|sharedalbum|updates)$/.test(actual)) throw new Error(ui("Indice non riconosciuto", "Unrecognized album index"));
                    if (actual !== route) status.textContent += " → " + actual;
                    if (visited.has(actual)) {
                        status.textContent += ui(" · Indice già esaminato", " · Index already checked");
                        return;
                    }
                    let observation;
                    for (let i=0;i<1000;i++) {
                        const page = await message("PREVIEW_INDEX",{advance:true});
                        if (accountPath(new URL(page.path,site)) !== actual) throw new Error(ui("Indice cambiato", "The album index changed"));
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
                        onProgress(ui("Ricerca album · ", "Finding albums · ") + albums.size + ui(" trovati", " found"));
                        if (observation.state !== "running" || i === 999) {
                            const outcome = observation.state === "running" ? "limit" : observation.state;
                            visited.add(actual);
                            status.textContent += " · " + outcomes[outcome] + " · " + (i+1) + ui(" rilevazioni", " observations");
                            break;
                        }
                        await sleep(750);
                    }
                });
            } catch (error) {
                check();
                status.textContent += ui(" · Elenco parziale · ", " · Partial list · ") + error.message;
            } finally {
                status.textContent += ui(" · Album distinti: ", " · Unique albums: ") + found.size + ui(" · Nuovi: ", " · New: ") + (albums.size-initialSize);
                onDiagnostic(status.textContent);
            }
        }
        return [...albums.values()];
    }
    async function readAlbum(entry) {
        return openPage(entry.url, async url => {
            if (accountPath(url).split("/").pop() !== entry.id) throw new Error(ui("Collegamento album cambiato", "The album link changed"));
            let p = await message("START_SCAN",{expectedCount:entry.expectedCount, countConflict:entry.countConflict});
            let pageError;
            while (p.state === "running") {
                onProgress(ui("Controllo album · ", "Checking album · ") + entry.title);
                if (!pageError && !p.terminalPageObserved) {
                    const token = await message("NEXT_ALBUM_PAGE",{albumId:entry.id});
                    if (token) {
                        try {
                            const [reply] = await api.scripting.executeScript({target:{tabId:worker},world:"MAIN",
                                func:lookupAlbumFilenames,args:[[token],url.href,"page"]});
                            if (!reply?.result?.received) pageError = uiDetail(reply?.result?.error) || ui("Risposta di paginazione assente.", "No response for the next page.");
                        } catch (error) {
                            check();
                            pageError = ui("Richiesta della pagina successiva interrotta.", "The next page request was interrupted.");
                        }
                    }
                }
                await sleep(1000);
                p = await message("SCAN_PROGRESS");
            }
            const inventory = await message("PREVIEW_ALBUM_MEDIA", {albumId:entry.id});
            if (inventory?.albumId !== entry.id || inventory.media.length !== inventory.mediaCount) {
                throw new Error(ui("Inventario cloud non coerente", "Inconsistent online inventory"));
            }
            return {...inventory, pageError, title:inventory.title || entry.title};
        });
    }

    return {accountPath, closeWorker, discover, native, openPage, readAlbum};
}
