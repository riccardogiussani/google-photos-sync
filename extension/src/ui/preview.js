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
let checked = 0;
let storeId;
let activeTransfer = false;
let sourceTab = Number(new URLSearchParams(location.search).get("sourceTab"));
const reconnect = document.getElementById("reconnect");
const connection = document.getElementById("connection");

reconnect.onclick = async () => {
    reconnect.disabled = true;
    try {
        const options = {url:site + prefix + "/albums", active:false};
        if (storeId && storeId !== "firefox-default") options.cookieStoreId = storeId;
        const tab = await api.tabs.create(options);
        sourceTab = tab.id;
        const url = new URL(location.href);
        url.searchParams.set("sourceTab",sourceTab);
        history.replaceState(null,"",url);
        reconnect.hidden = true;
        connection.textContent = "Attendi il caricamento di Google Foto, poi richiudi e riapri l’album o riavvia la coda.";
    } catch (error) {
        connection.textContent = error.message;
    } finally { reconnect.disabled = false; }
};

async function lookup(ids, albumUrl, mode) {
    try {
        const [reply] = await api.scripting.executeScript({target:{tabId:sourceTab},world:"MAIN",
            func:lookupAlbumFilenames,args:[ids,albumUrl,mode]});
        if (reply?.result && !reply.result.fatal) {
            connection.textContent = "";
            reconnect.hidden = true;
            return reply.result;
        }
        if (reply?.result?.error) throw new Error(reply.result.error);
        throw new Error("Nessuna risposta dalla scheda Google Foto.");
    } catch (error) {
        reconnect.hidden = false;
        connection.textContent = "Controlla la scheda Google Foto e l’account prima di riprovare.";
        throw new Error(/No tab with id|Invalid tab ID/i.test(error.message) ?
            "Scheda Google Foto chiusa. Usa «Riapri Google Foto» in alto." : error.message);
    }
}

function line(parent, tag, text) {
    const element = document.createElement(tag);
    element.textContent = text;
    parent.append(element);
    return element;
}
function check() {
    if (stopped) throw new Error("Anteprima interrotta");
}
const {accountPath, closeWorker, discover, native, openPage, readAlbum} = createAlbumLibrary({
    account,
    getStoreId:() => storeId,
    check,
    onProgress:text => {progress.textContent = text;},
    onDiagnostic:text => {line(report,"p",text);}
});
stop.onclick = () => {stopped = true; stop.disabled = true; void closeWorker();};
window.addEventListener("pagehide", () => {stopped = true; void closeWorker();});

function refreshTotals() {
    totals.textContent = checked + " album confrontati · Presenti: " + counts.Presente +
        " · Mancanti: " + counts.Mancante + " · Da verificare: " + counts["Da verificare"];
}
function displayAlbum(album, comparison, albumUrl, albumId, root, urls, albumAbsent) {
    const {rows, unmatched, reconcile, recordMatch} = comparison;
    const {title, state, expectedCount, reason, stopReason} = album;
    const partial = state !== "complete";
    const labels = {complete:"Completo", incomplete:"Incompleto", unverified:"Non verificabile", inconsistent:"Incoerente"};
    const details = document.createElement("details");
    const stats = {Presente:0,Mancante:0,"Da verificare":0};
    for (const r of rows) {stats[r.state]++; counts[r.state]++;}
    line(details,"summary",title + " · " + rows.length + " / " + (expectedCount ?? "?") +
        " media · " + (labels[state] || "Errore"));
    if (partial) line(details,"p",[reason, stopReason, "Sincronizzazione ordinaria bloccata."].filter(Boolean).join(" · "));
    if (album.pageError) line(details,"p",album.pageError);
    if (album.declaredCount != null) line(details,"p","Elementi dichiarati dall’album: " + album.declaredCount);
    line(details,"p","Pagine iniziali: " + (album.bootstrapPages ?? 0) +
        " · Pagine RPC: " + album.pagesReceived + " · Pagina finale: " + (album.terminalPageObserved ? "sì" : "no") +
        " · ID ripetuti: " + (album.repeatedIds ?? 0) + " · Token ripetuti: " + (album.repeatedTokens ?? 0) +
        " · Righe scartate: " + album.rejectedRows + " · Pagine non attribuite: " +
        album.network.unidentifiedAlbumPages + " · Frame non validi: " + album.network.invalidFrames +
        " · Risposte RPC non valide: " + album.network.invalidPayloads +
        " · Errori di elaborazione: " + album.network.errors);
    const videos = rows.filter(r => r.type === "video").length;
    line(details,"p","Video identificati: " + videos + " · Altri media: " + (rows.length - videos));
    const summary = line(details,"p","");
    function refreshStats() {
        summary.textContent = "Presenti: " + stats.Presente + " · Mancanti: " + stats.Mancante + " · Da verificare: " + stats["Da verificare"];
    }
    refreshStats();
    const pending = rows.filter(row => row.state !== "Presente" && !row.conflict && (!albumAbsent || row.type !== "video"));
    const total = pending.length;
    let loading = false;
    let imported = false;
    const elements = new Map();
    const localElements = new Map();
    const label = row => [row.state,row.name || row.id,row.date,row.note].filter(Boolean).join(" · ");
    const status = line(details,"p","");
    status.setAttribute("aria-live","polite");
    function destination(row) {
        if (row.state === "Presente") return "present";
        if (row.type === "video") return "video";
        if (row.conflict) return "review";
        if (!row.originalName) return "pending";
        if (!canResolvePhoto(row, urls.get(row.id))) return "unavailable";
        if (row.candidates?.length) return "verify";
        return row.state === "Mancante" ? "sync" : "review";
    }
    const verifyButton = line(details,"button","");
    const sync = line(details,"button","");
    const outside = line(details,"p","");
    const selectedZIP = () => rows.filter(row => row.state === "Mancante" && row.originalName && !row.conflict);
    function refreshButton() {
        const groups = {present:0, video:0, pending:0, unavailable:0, review:0, verify:0, sync:0};
        for (const row of rows) groups[destination(row)]++;
        const checks = groups.verify;
        verifyButton.textContent = "Verifica foto locali con SHA-256 (" + checks + ")";
        verifyButton.disabled = !checks || loading || transferring;
        verifyButton.hidden = !checks;
        const n = groups.sync;
        if (albumAbsent) {
            sync.textContent = imported ? "Album estratto" : "Sincronizza album (ZIP)";
            sync.disabled = imported || partial || !expectedCount || transferring;
        } else if (!partial) {
            const selectedCount = selectedZIP().length;
            sync.textContent = "Sincronizza mancanti (ZIP) · " + selectedCount;
            sync.disabled = !selectedCount || loading || transferring;
            outside.textContent = "La selezione ZIP include solo i file identificati come mancanti.";
            return;
        } else {
            sync.textContent = "Sincronizzazione parziale (" + n + ")";
            sync.disabled = !n || loading || transferring;
        }
        outside.textContent = "Fuori coda · Video: " + groups.video + " · Nomi da risolvere: " + groups.pending +
            " · Formato o risorsa non disponibile: " + groups.unavailable + " · Da controllare manualmente: " + groups.review;
    }
    function refreshComparison() {
        reconcile();
        for (const state of Object.keys(stats)) {
            counts[state] -= stats[state];
            stats[state] = 0;
        }
        for (const row of rows) {
            stats[row.state]++;
            counts[row.state]++;
            elements.get(row.id).textContent = label(row);
        }
        refreshStats();
        refreshTotals();
    }
    const result = line(details,"p","");
    result.setAttribute("aria-live","polite");
    const issues = line(details,"div","");
    let transferring = false;
    refreshButton();
    async function transferZIP() {
        const selected = albumAbsent ? [] : selectedZIP();
        if (activeTransfer || imported || partial || !expectedCount || (!albumAbsent && (!selected.length || loading))) return;
        activeTransfer = transferring = true;
        refreshButton();
        let completed = 0;
        const retained = [];
        try {
            if (!await api.permissions.request({origins:[
                "https://*.googleusercontent.com/*", "https://takeout.google.com/*"
            ]})) throw new Error("Permessi per lo scaricamento ZIP non concessi.");
            result.textContent = "Preparazione del download ZIP…";
            await previewScan;
            const target = {root, album:title};
            const current = await native({op:"list",...target});
            if (current.status !== (albumAbsent ? "missing" : "directory")) {
                throw new Error("Cartella album cambiata. Riapri l’anteprima.");
            }
            await openPage(albumUrl, async (url, tabId) => {
                if (accountPath(url).split("/").pop() !== albumId) throw new Error("Collegamento album cambiato.");
                const batchSize = 500;
                const batches = albumAbsent ? [[]] :
                    Array.from({length:Math.ceil(selected.length/batchSize)}, (_, i) =>
                        selected.slice(i*batchSize, (i+1)*batchSize));
                for (const batch of batches) {
                    result.textContent = "Google Foto sta preparando lo ZIP…";
                    const expected = albumAbsent ? expectedCount : batch.length;
                    const reply = await downloadAlbumZIP(tabId, url.href,
                        {...target, expected, names:batch.map(row => row.name)},
                        (text, fraction) => { result.textContent = text + " · " + Math.floor(fraction*100) + "%"; },
                        batch.map(row => row.id), check);
                    if (reply.imported !== expected) throw new Error("Estrazione non confermata dall’host.");
                    completed += reply.imported;
                    if (reply.archive) retained.push(reply.archive);
                    if (!albumAbsent) {
                        const receipts = {};
                        for (const row of batch) {
                            const digest = reply.digests?.[row.name];
                            if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error("Verifica del file estratto non confermata.");
                            receipts["receipt:" + JSON.stringify([root, albumId, row.id, title, row.name])] = digest;
                        }
                        for (const row of batch) recordMatch(row, row.name);
                        refreshComparison();
                        await api.storage.local.set(receipts);
                    }
                }
            });
            imported = albumAbsent;
            result.textContent = (albumAbsent ? "Album estratto" : "Sincronizzazione ZIP completata") +
                " · " + completed + " file. " +
                (retained.length ? "ZIP conservati: " + retained.join(" · ") :
                    completed <= 500 || albumAbsent ? "ZIP rimosso." : "ZIP rimossi.");
        } catch (error) {
            result.textContent = (completed ? completed + " file estratti. " : "") + error.message;
        } finally {
            activeTransfer = transferring = false;
            refreshButton();
        }
    }
    async function transferItem(r, verify) {
        let downloadUrl = urls.get(r.id);
        if (!/\.jpe?g$/i.test(r.name)) {
            const resource = originalResource(await lookup([r.id],albumUrl,"original"));
            if (!resource.url) {
                return {ok:false, outcome:"failed", text:resource.error || "Originale non disponibile."};
            }
            downloadUrl = resource.url;
        }
        return api.runtime.sendMessage({type:verify ? "VERIFY_ALBUM_ITEM" : "SYNC_ALBUM_ITEM",root,
            files:verify ? r.candidates : undefined,
            item:{url:downloadUrl, album:title, albumId,id:r.id,filename:r.name}});
    }
    async function transfer(verify) {
        if (transferring || loading) return;
        if (activeTransfer) {
            status.textContent = "Attendi la fine dell’altra coda prima di avviare questa.";
            return;
        }
        const queue = rows.filter(row => destination(row) === (verify ? "verify" : "sync"));
        if (!queue.length) return;
        if (verify && !window.confirm(
            "Verificare " + queue.length + " foto? Le risorse remote saranno scaricate in memoria. " +
            "Verranno salvate solo le associazioni con SHA-256 identico. Nessun file verrà scritto."
        )) return;
        if (!verify && partial && !window.confirm(
            title + " · " + reason + "\nSincronizzare solo le " + queue.length +
            " foto disponibili? Il backup dell’album resterà parziale."
        )) return;
        activeTransfer = transferring = true;
        status.textContent = "";
        result.textContent = "Preparazione della coda…";
        sync.disabled = verifyButton.disabled = true;
        issues.replaceChildren();
        const batch = createTransferReport(queue.length, verify);
        try {
            const origins = api.runtime.getManifest().host_permissions.filter(o => o !== site + "/*");
            if (!await api.permissions.request({origins})) throw new Error("Permesso foto mancante.");
            for (const r of queue) {
                result.textContent = (verify ? "Verifica " : "Sincronizzazione ") +
                    (queue.length-batch.remaining+1) + "/" + queue.length + " · " + r.name;
                let answer;
                try {
                    answer = await transferItem(r, verify);
                } catch (error) {
                    answer = {ok:false, outcome:"fatal", text:error.message};
                }
                if (!batch.record(r,answer)) {
                    if (batch.stopped) break;
                    if (answer.outcome === "conflict") {
                        r.state = "Da verificare";
                        r.note = r.conflict = answer.text;
                    }
                    continue;
                }
                if (verify && !answer.match) {
                    r.checked = true;
                    continue;
                }
                const previous = r.state;
                recordMatch(r,verify ? answer.match : r.name);
                localElements.get(r.name)?.remove();
                stats[previous]--; stats.Presente++; counts[previous]--; counts.Presente++;
                elements.get(r.id).textContent = label(r);
                refreshStats(); refreshTotals();
            }
        } catch (error) {
            batch.stop(error.message);
        } finally {
            activeTransfer = transferring = false;
            result.textContent = (verify ? "Verifica SHA-256" : "Sincronizzazione") +
                (partial ? " · Inventario parziale · " : " · ") + batch.summary();
            for (const issue of batch.issues) line(issues,"p",issue.name + " · " + issue.reason);
            refreshComparison();
            refreshButton();
        }
    }
    sync.onclick = albumAbsent || !partial ? transferZIP : () => transfer(false);
    verifyButton.onclick = () => transfer(true);
    details.addEventListener("toggle", async () => {
        if (!details.open) return;
        if (!details.querySelector("ul")) {
            const list = document.createElement("ul");
            for (const row of rows) elements.set(row.id,line(list,"li",label(row)));
            for (const file of unmatched) localElements.set(file.name,
                line(list,"li","Locale senza associazione verificata · " + file.name));
            details.append(list);
        }
        if (loading || transferring || !pending.length || stopped) return;
        loading = true; refreshButton();
        try {
            for (const batch of Array.from({length:Math.ceil(pending.length/32)}, (_,i) => pending.slice(i*32,i*32+32))) {
                if (!details.open || stopped) break;
                status.textContent = "Lettura nomi originali · " + (total-pending.length) + "/" + total;
                const metadata = await lookup(batch.map(r => r.id),albumUrl,"names");
                const names = new Map(metadata.names || []);
                for (const row of batch) {
                    if (!names.has(row.id)) continue;
                    row.name = names.get(row.id);
                    row.originalName = true;
                    elements.get(row.id).textContent = label(row);
                    pending.splice(pending.indexOf(row),1);
                }
                if (metadata.error) throw new Error(metadata.error);
            }
            status.textContent = "Nomi originali · " + (total-pending.length) + "/" + total +
                (pending.length ? " · Richiudi e riapri per riprovare." : "");
        } catch (error) {
            status.textContent = "Nomi originali · " + (total-pending.length) + "/" + total +
                " · " + error.message + " Tieni aperta la scheda Google Foto e riapri l’album.";
        } finally {loading = false; refreshComparison(); refreshButton();}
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
        const history = receipts.get(group);
        if (!history.has(id)) history.set(id,[]);
        history.get(id).push({filename,digest});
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
            let albumAbsent = false;
            for (let offset=0;;offset+=256) {
                check();
                const page = await native({op:"list",...target,offset});
                if (offset === 0) albumAbsent = page.status === "missing";
                files.push(...(page.files || []));
                if (!page.more) break;
            }
            const group = receipts.get(JSON.stringify([entry.id,album.title])) || new Map();
            const result = await comparePreview(album.media,files,group,filename => {
                check();
                return native({op:"probe",...target,filename});
            });
            displayAlbum(album,result,entry.url,entry.id,root,new Map(album.media.map(m => [m.id,m.downloadUrl])),albumAbsent);
        } catch (error) {
            check();
            line(report,"p",entry.title + " · confronto incompleto · " + error.message);
        }
    }
    progress.textContent = "Anteprima terminata · " + checked + " di " + albums.length + " album individuati confrontati";
}
const previewScan = run().catch(error => {progress.textContent=error.message;}).finally(() => {stop.disabled=true;});
