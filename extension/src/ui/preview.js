"use strict";
const api = globalThis.browser ?? globalThis.chrome;
const progress = document.getElementById("progress");
const totals = document.getElementById("totals");
const report = document.getElementById("report");
const stop = document.getElementById("stop");
const account = new URLSearchParams(location.search).get("account") || "";
const prefix = /^\d+$/.test(account) ? "/u/" + account : "";
const site = "https://photos.google.com";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const counts = {Presente:0, Mancante:0, "Da verificare":0};
let stopped = false;
let worker;
let checked = 0;
let storeId;

function line(parent, tag, text) {
    const element = document.createElement(tag);
    element.textContent = text;
    parent.append(element);
    return element;
}
function check() {
    if (stopped) throw new Error("Anteprima interrotta");
}
async function closeWorker() {
    const id = worker;
    worker = undefined;
    if (id !== undefined) await api.tabs.remove(id).catch(() => {});
}
stop.onclick = () => {stopped = true; stop.disabled = true; void closeWorker();};
window.addEventListener("pagehide", () => {stopped = true; void closeWorker();});

async function message(type, extra = {}) {
    check();
    const reply = await api.tabs.sendMessage(worker, {type,...extra});
    if (!reply?.success) throw new Error(reply?.error || "Scheda Google Foto non disponibile");
    return reply.data;
}
async function openPage(url, task) {
    check();
    const options = {url,active:false};
    if (storeId && storeId !== "firefox-default") options.cookieStoreId = storeId;
    worker = (await api.tabs.create(options)).id;
    try {
        for (let i=0; i<60; i++) {
            check();
            const tab = await api.tabs.get(worker);
            if (tab.status === "complete") {
                const info = await message("PING").catch(() => null);
                if (info?.isGooglePhotos) return await task(new URL(info.url));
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
        progress.textContent = "Ricerca album · " + route;
        try {
            await openPage(site + prefix + route, async current => {
                const actual = accountPath(current);
                if (!/^\/(albums|sharing|sharedalbum|updates)$/.test(actual)) throw new Error("Indice non riconosciuto");
                if (visited.has(actual)) return;
                visited.add(actual);
                let last = "", stable = 0;
                for (let i=0;i<1000;i++) {
                    const page = await message("PREVIEW_INDEX",{advance:true});
                    for (const entry of page.albums) {
                        const url = new URL(entry.url);
                        if (url.origin !== site) continue;
                        const path = accountPath(url);
                        if (!/^\/(album|share)\/[^/]+$/.test(path)) continue;
                        if (prefix) url.pathname = prefix + path;
                        const old = albums.get(entry.id);
                        if (!old || (old.title === "Untitled" && entry.title !== "Untitled") ||
                            (old.expectedCount == null && entry.expectedCount != null)) {
                            albums.set(entry.id,{...entry,url:url.href});
                        }
                    }
                    for (const link of page.links) {
                        const path = accountPath(new URL(link));
                        if (/^\/(albums|sharing|sharedalbum|updates)$/.test(path)) pages.add(path);
                    }
                    const signature = [albums.size,page.position,page.height].join("/");
                    stable = signature === last ? stable+1 : 0;
                    if (stable >= 6) return;
                    last = signature;
                    await sleep(750);
                }
                line(report,"p","Elenco parziale: limite di scorrimento raggiunto in " + route);
            });
        } catch (error) {
            check();
            line(report,"p","Elenco parziale · " + route + " · " + error.message);
        }
    }
    return [...albums.values()];
}
async function readAlbum(entry) {
    return openPage(entry.url, async url => {
        if (accountPath(url).split("/").pop() !== entry.id) throw new Error("Collegamento album cambiato");
        let p = await message("START_SCAN",{expectedCount:entry.expectedCount});
        while (p.state === "running") {
            progress.textContent = entry.title + " · " + p.mediaCount + " media rilevati";
            await sleep(1000);
            p = await message("SCAN_PROGRESS");
        }
        const inventory = await message("PREVIEW_ALBUM_MEDIA");
        if (!inventory && entry.expectedCount !== 0) throw new Error("Inventario cloud non disponibile");
        return {title:inventory?.title || entry.title,media:inventory?.media || [],state:p.state};
    });
}
function refreshTotals() {
    totals.textContent = checked + " album confrontati · Presenti: " + counts.Presente +
        " · Mancanti: " + counts.Mancante + " · Da verificare: " + counts["Da verificare"];
}
function displayAlbum(title, state, rows, unmatched, albumUrl, albumId, root, urls) {
    const details = document.createElement("details");
    const stats = {Presente:0,Mancante:0,"Da verificare":0};
    for (const r of rows) {stats[r.state]++; counts[r.state]++;}
    line(details,"summary",title + " · " + rows.length + " media · " + state);
    const videos = rows.filter(r => r.type === "video").length;
    line(details,"p","Video identificati: " + videos + " · Altri media: " + (rows.length - videos));
    const summary = line(details,"p","");
    function refreshStats() {
        summary.textContent = "Presenti: " + stats.Presente + " · Mancanti: " + stats.Mancante + " · Da verificare: " + stats["Da verificare"];
    }
    refreshStats();
    const pending = rows.filter(row => row.state === "Mancante");
    let loading = false;
    const elements = new Map();
    const label = row => [row.state,row.name || row.id,row.date,row.note].filter(Boolean).join(" · ");
    const status = line(details,"p","");
    status.setAttribute("aria-live","polite");
    const eligible = () => rows.filter(r => r.state === "Mancante" && r.originalName &&
        /\.(?:jpe?g|hei[cf]|png|gif|webp|avif|tiff?)$/i.test(r.name) && r.type !== "video" && urls.get(r.id));
    const sync = line(details,"button","");
    function refreshButton() {
        const n = eligible().length;
        sync.textContent = "Sincronizza foto mancanti (" + n + ")";
        sync.disabled = !n || loading;
    }
    refreshButton();
    const result = line(details,"p","");
    result.setAttribute("aria-live","polite");
    let transferring = false;
    sync.onclick = async () => {
        if (transferring) return;
        transferring = true;
        sync.disabled = true;
        const queue = eligible();
        let done = 0;
        try {
            const origins = api.runtime.getManifest().host_permissions.filter(o => o !== site + "/*");
            if (!await api.permissions.request({origins})) throw new Error("Permesso foto mancante.");
            for (const r of queue) {
                result.textContent = "Sincronizzazione " + (done+1) + "/" + queue.length + " · " + r.name;
                let downloadUrl = urls.get(r.id);
                if (!/\.jpe?g$/i.test(r.name)) {
                    const tabId = Number(new URLSearchParams(location.search).get("sourceTab"));
                    const [reply] = await api.scripting.executeScript({target:{tabId},world:"MAIN",
                        func:lookupAlbumFilenames,args:[[r.id],albumUrl,"original"]});
                    if (reply?.result?.url) downloadUrl = reply.result.url;
                }
                const answer = await api.runtime.sendMessage({type:"SYNC_ALBUM_ITEM",root,
                    item:{url:downloadUrl, album:title, albumId,id:r.id,filename:r.name}});
                if (!answer?.ok) throw new Error((answer?.text || "Errore di sincronizzazione") + " · " + r.name);
                r.state = "Presente"; done++;
                stats.Mancante--; stats.Presente++; counts.Mancante--; counts.Presente++;
                elements.get(r.id).textContent = label(r);
                refreshStats(); refreshTotals();
            }
            result.textContent = "Foto verificate in Pictures: " + done + "/" + queue.length;
        } catch (error) {
            result.textContent = "Interrotto dopo " + done + "/" + queue.length + " · " + error.message;
        } finally {transferring = false; refreshButton();}
    };
    details.addEventListener("toggle", async () => {
        if (!details.open) return;
        if (!details.querySelector("ul")) {
            const list = document.createElement("ul");
            for (const row of rows) elements.set(row.id,line(list,"li",label(row)));
            for (const file of unmatched) line(list,"li","Locale senza associazione verificata · " + file.name);
            details.append(list);
        }
        if (loading || transferring || !pending.length || stopped) return;
        loading = true; refreshButton();
        const total = rows.filter(row => row.state === "Mancante").length;
        try {
            for (const batch of Array.from({length:Math.ceil(pending.length/32)}, (_,i) => pending.slice(i*32,i*32+32))) {
                if (!details.open || stopped) break;
                status.textContent = "Lettura nomi originali · " + (total-pending.length) + "/" + total;
                const tabId = Number(new URLSearchParams(location.search).get("sourceTab"));
                const [reply] = await api.scripting.executeScript({target:{tabId},world:"MAIN",
                    func:lookupAlbumFilenames,args:[batch.map(r => r.id),albumUrl]});
                const names = new Map(reply?.result?.names || []);
                for (const row of batch) {
                    if (!names.has(row.id)) continue;
                    row.name = names.get(row.id);
                    row.originalName = true;
                    elements.get(row.id).textContent = label(row);
                    pending.splice(pending.indexOf(row),1);
                }
                if (!reply?.result || reply.result.error) throw new Error(reply?.result?.error || "Risposta assente.");
            }
            status.textContent = "Nomi originali · " + (total-pending.length) + "/" + total +
                (pending.length ? " · Richiudi e riapri per riprovare." : "");
        } catch (error) {
            status.textContent = "Nomi originali · " + (total-pending.length) + "/" + total +
                " · " + error.message + " Tieni aperta la scheda Google Foto e riapri l’album.";
        } finally {loading = false; refreshButton();}
    });
    report.append(details);
    checked++; refreshTotals();
}
async function run() {
    storeId = (await api.tabs.getCurrent())?.cookieStoreId;
    const {root} = await native({op:"settings"});
    const albums = await discover();
    line(report,"p",albums.length + " album individuati negli elenchi web. La copertura dipende dagli album esposti da Google Foto.");
    const stored = await api.storage.local.get(null);
    const receipts = new Map();
    for (const [key,digest] of Object.entries(stored)) {
        if (!key.startsWith("receipt:")) continue;
        const [dir,albumId,id,title,filename] = JSON.parse(key.slice(8));
        if (dir !== root) continue;
        const group = JSON.stringify([albumId,title]);
        if (!receipts.has(group)) receipts.set(group,new Map());
        receipts.get(group).set(id,{filename,digest});
    }
    const names = new Map();
    for (const entry of albums) {
        check();
        try {
            const album = await readAlbum(entry);
            if (!album.title || album.title === "Untitled") throw new Error("Titolo album sconosciuto");
            const folded = album.title.toLowerCase();
            if (names.has(folded)) line(report,"p","Cartella condivisa da due album omonimi · " + album.title);
            names.set(folded,entry.id);
            const target = {root,album:album.title}, files = [];
            for (let offset=0;;offset+=256) {
                check();
                const page = await native({op:"list",...target,offset});
                files.push(...(page.files || []));
                if (!page.more) break;
            }
            const group = receipts.get(JSON.stringify([entry.id,album.title])) || new Map();
            const result = await comparePreview(album.media,files,group,filename => {
                check();
                return native({op:"probe",...target,filename});
            });
            displayAlbum(album.title,album.state === "complete" ? "conteggio verificato" : "conteggio non verificato",
                result.rows,result.unmatched,entry.url,entry.id,root,new Map(album.media.map(m => [m.id,m.downloadUrl])));
        } catch (error) {
            check();
            line(report,"p",entry.title + " · confronto incompleto · " + error.message);
        }
    }
    progress.textContent = "Anteprima terminata · " + checked + " di " + albums.length + " album individuati confrontati";
}
run().catch(error => {progress.textContent=error.message;}).finally(() => {stop.disabled=true;});
