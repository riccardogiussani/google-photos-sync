"use strict";
const api = globalThis.browser ?? globalThis.chrome;
const progress = document.getElementById("progress");
const totals = document.getElementById("totals");
const report = document.getElementById("report");
const stop = document.getElementById("stop");
const account = new URLSearchParams(location.search).get("account") || "";
const prefix = /^\d+$/.test(account) ? "/u/" + account : "";
const site = "https://photos.google.com";
localizeDocument();
document.title = ui("Anteprima libreria", "Library preview") + " · GooglePhotos Sync";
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
        connection.textContent = ui("Attendi il caricamento di Google Foto, poi richiudi e riapri l’album o riavvia la coda.", "Wait for Google Photos to load, then reopen the album or restart the queue.");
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
        if (reply?.result?.error) throw new Error(uiDetail(reply.result.error));
        throw new Error(ui("Nessuna risposta dalla scheda Google Foto.", "No response from the Google Photos tab."));
    } catch (error) {
        reconnect.hidden = false;
        connection.textContent = ui("Controlla la scheda Google Foto e l’account prima di riprovare.", "Check the Google Photos tab and account before trying again.");
        throw new Error(/No tab with id|Invalid tab ID/i.test(error.message) ?
            ui("Scheda Google Foto chiusa. Usa «Riapri Google Foto» in alto.", "Google Photos tab closed. Use “Reopen Google Photos” above.") : error.message);
    }
}

function line(parent, tag, text) {
    const element = document.createElement(tag);
    element.textContent = text;
    parent.append(element);
    return element;
}
function check() {
    if (stopped) throw new Error(ui("Anteprima interrotta", "Preview stopped"));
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
    totals.textContent = checked + ui(" album confrontati · Presenti: ", " albums compared · Present: ") + counts.Presente +
        ui(" · Mancanti: ", " · Missing: ") + counts.Mancante + ui(" · Da verificare: ", " · Needs review: ") + counts["Da verificare"];
}
function displayAlbum(album, comparison, albumUrl, albumId, root, urls, albumAbsent) {
    const {rows, unmatched, reconcile, recordMatch} = comparison;
    const {title, state, expectedCount, reason, stopReason} = album;
    const partial = state !== "complete";
    const labels = {complete:ui("Completo", "Complete"), incomplete:ui("Incompleto", "Incomplete"), unverified:ui("Non verificabile", "Unverified"), inconsistent:ui("Incoerente", "Inconsistent")};
    const details = document.createElement("details");
    const stats = {Presente:0,Mancante:0,"Da verificare":0};
    for (const r of rows) {stats[r.state]++; counts[r.state]++;}
    line(details,"summary",title + " · " + rows.length + " / " + (expectedCount ?? "?") +
        " media · " + (labels[state] || ui("Errore", "Error")));
    if (partial) line(details,"p",[uiDetail(reason), uiDetail(stopReason),
        ui("Sincronizzazione ordinaria bloccata.", "Full sync is unavailable.")].filter(Boolean).join(" · "));
    if (album.pageError) line(details,"p",album.pageError);
    if (album.declaredCount != null) line(details,"p",ui("Elementi dichiarati dall’album: ", "Items declared by the album: ") + album.declaredCount);
    line(details,"p",ui("Pagine iniziali: ", "Initial pages: ") + (album.bootstrapPages ?? 0) +
        " · Pagine RPC: " + album.pagesReceived + ui(" · Pagina finale: ", " · Final page: ") + (album.terminalPageObserved ? ui("sì", "yes") : "no") +
        ui(" · ID ripetuti: ", " · Repeated IDs: ") + (album.repeatedIds ?? 0) + ui(" · Token ripetuti: ", " · Repeated tokens: ") + (album.repeatedTokens ?? 0) +
        ui(" · Righe scartate: ", " · Discarded rows: ") + album.rejectedRows + ui(" · Pagine non attribuite: ", " · Unassigned pages: ") +
        album.network.unidentifiedAlbumPages + ui(" · Frame non validi: ", " · Invalid frames: ") + album.network.invalidFrames +
        ui(" · Risposte RPC non valide: ", " · Invalid RPC responses: ") + album.network.invalidPayloads +
        ui(" · Errori di elaborazione: ", " · Processing errors: ") + album.network.errors);
    const videos = rows.filter(r => r.type === "video").length;
    line(details,"p",ui("Video identificati: ", "Videos found: ") + videos + ui(" · Altri media: ", " · Other media: ") + (rows.length - videos));
    const summary = line(details,"p","");
    function refreshStats() {
        summary.textContent = ui("Presenti: ", "Present: ") + stats.Presente + ui(" · Mancanti: ", " · Missing: ") + stats.Mancante + ui(" · Da verificare: ", " · Needs review: ") + stats["Da verificare"];
    }
    refreshStats();
    const pending = rows.filter(row => row.state !== "Presente" && !row.conflict && (!albumAbsent || row.type !== "video"));
    const total = pending.length;
    let loading = false;
    let imported = false;
    const elements = new Map();
    const localElements = new Map();
    const label = row => [uiDetail(row.state),row.name || row.id,row.date,uiDetail(row.note)].filter(Boolean).join(" · ");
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
        verifyButton.textContent = ui("Verifica foto locali con SHA-256 (", "Verify local photos with SHA-256 (") + checks + ")";
        verifyButton.disabled = !checks || loading || transferring;
        verifyButton.hidden = !checks;
        const n = groups.sync;
        if (albumAbsent) {
            sync.textContent = imported ? ui("Album estratto", "Album extracted") : ui("Sincronizza album (ZIP)", "Sync album (ZIP)");
            sync.disabled = imported || partial || !expectedCount || transferring;
        } else if (!partial) {
            const selectedCount = selectedZIP().length;
            sync.textContent = ui("Sincronizza mancanti (ZIP) · ", "Sync missing items (ZIP) · ") + selectedCount;
            sync.disabled = !selectedCount || loading || transferring;
            outside.textContent = ui("La selezione ZIP include solo i file identificati come mancanti.", "The ZIP includes only files identified as missing.");
            return;
        } else {
            sync.textContent = ui("Sincronizzazione parziale (", "Partial sync (") + n + ")";
            sync.disabled = !n || loading || transferring;
        }
        outside.textContent = ui("Fuori coda · Video: ", "Outside queue · Videos: ") + groups.video + ui(" · Nomi da risolvere: ", " · Unresolved names: ") + groups.pending +
            ui(" · Formato o risorsa non disponibile: ", " · Format or resource unavailable: ") + groups.unavailable + ui(" · Da controllare manualmente: ", " · Needs manual review: ") + groups.review;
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
            ]})) throw new Error(ui("Permessi per lo scaricamento ZIP non concessi.", "ZIP download permissions were not granted."));
            result.textContent = ui("Preparazione del download ZIP…", "Preparing ZIP download…");
            await previewScan;
            const target = {root, album:title};
            const current = await native({op:"list",...target});
            if (current.status !== (albumAbsent ? "missing" : "directory")) {
                throw new Error(ui("Cartella album cambiata. Riapri l’anteprima.", "The album folder changed. Reopen the preview."));
            }
            await openPage(albumUrl, async (url, tabId) => {
                if (accountPath(url).split("/").pop() !== albumId) throw new Error(ui("Collegamento album cambiato.", "The album link changed."));
                const batchSize = 500;
                const batches = albumAbsent ? [[]] :
                    Array.from({length:Math.ceil(selected.length/batchSize)}, (_, i) =>
                        selected.slice(i*batchSize, (i+1)*batchSize));
                for (const batch of batches) {
                    result.textContent = ui("Google Foto sta preparando lo ZIP…", "Google Photos is preparing the ZIP…");
                    const expected = albumAbsent ? expectedCount : batch.length;
                    const reply = await downloadAlbumZIP(tabId, url.href,
                        {...target, expected, names:batch.map(row => row.name)},
                        (text, fraction) => { result.textContent = text + " · " + Math.floor(fraction*100) + "%"; },
                        batch.map(row => row.id), check);
                    if (reply.imported !== expected) throw new Error(ui("Estrazione non confermata dall’host.", "The host did not confirm extraction."));
                    completed += reply.imported;
                    if (reply.archive) retained.push(reply.archive);
                    if (!albumAbsent) {
                        const receipts = {};
                        for (const row of batch) {
                            const digest = reply.digests?.[row.name];
                            if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error(ui("Verifica del file estratto non confermata.", "The extracted file could not be verified."));
                            receipts["receipt:" + JSON.stringify([root, albumId, row.id, title, row.name])] = digest;
                        }
                        for (const row of batch) recordMatch(row, row.name);
                        refreshComparison();
                        await api.storage.local.set(receipts);
                    }
                }
            });
            imported = albumAbsent;
            result.textContent = (albumAbsent ? ui("Album estratto", "Album extracted") : ui("Sincronizzazione ZIP completata", "ZIP sync complete")) +
                " · " + completed + ui(" file. ", " files. ") +
                (retained.length ? ui("ZIP conservati: ", "ZIP files kept: ") + retained.join(" · ") :
                    completed <= 500 || albumAbsent ? ui("ZIP rimosso.", "ZIP removed.") : ui("ZIP rimossi.", "ZIP files removed."));
        } catch (error) {
            result.textContent = (completed ? completed + ui(" file estratti. ", " files extracted. ") : "") + error.message;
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
                return {ok:false, outcome:"failed", text:uiDetail(resource.error) || ui("Originale non disponibile.", "Original unavailable.")};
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
            status.textContent = ui("Attendi la fine dell’altra coda prima di avviare questa.", "Wait for the other queue to finish before starting this one.");
            return;
        }
        const queue = rows.filter(row => destination(row) === (verify ? "verify" : "sync"));
        if (!queue.length) return;
        if (verify && !window.confirm(
            ui("Verificare ", "Verify ") + queue.length + ui(" foto? Le risorse remote saranno scaricate in memoria. ", " photos? Remote files will be downloaded into memory. ") +
            ui("Verranno salvate solo le associazioni con SHA-256 identico. Nessun file verrà scritto.", "Only matches with identical SHA-256 hashes will be recorded. No files will be written.")
        )) return;
        if (!verify && partial && !window.confirm(
            title + " · " + uiDetail(reason) + ui("\nSincronizzare solo le ", "\nSync only the ") + queue.length +
            ui(" foto disponibili? Il backup dell’album resterà parziale.", " available photos? The album backup will still be partial.")
        )) return;
        activeTransfer = transferring = true;
        status.textContent = "";
        result.textContent = ui("Preparazione della coda…", "Preparing queue…");
        sync.disabled = verifyButton.disabled = true;
        issues.replaceChildren();
        const batch = createTransferReport(queue.length, verify, ui);
        try {
            const origins = api.runtime.getManifest().host_permissions.filter(o => o !== site + "/*");
            if (!await api.permissions.request({origins})) throw new Error(ui("Permesso foto mancante.", "Photo permission missing."));
            for (const r of queue) {
                result.textContent = (verify ? ui("Verifica ", "Verifying ") : ui("Sincronizzazione ", "Syncing ")) +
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
            result.textContent = (verify ? ui("Verifica SHA-256", "SHA-256 verification") : ui("Sincronizzazione", "Sync")) +
                (partial ? ui(" · Inventario parziale · ", " · Partial inventory · ") : " · ") + batch.summary();
            for (const issue of batch.issues) line(issues,"p",issue.name + " · " + uiDetail(issue.reason));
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
                line(list,"li",ui("Locale senza associazione verificata · ", "Unverified local file · ") + file.name));
            details.append(list);
        }
        if (loading || transferring || !pending.length || stopped) return;
        loading = true; refreshButton();
        try {
            for (const batch of Array.from({length:Math.ceil(pending.length/32)}, (_,i) => pending.slice(i*32,i*32+32))) {
                if (!details.open || stopped) break;
                status.textContent = ui("Lettura nomi originali · ", "Reading original filenames · ") + (total-pending.length) + "/" + total;
                const metadata = await lookup(batch.map(r => r.id),albumUrl,"names");
                const names = new Map(metadata.names || []);
                for (const row of batch) {
                    if (!names.has(row.id)) continue;
                    row.name = names.get(row.id);
                    row.originalName = true;
                    elements.get(row.id).textContent = label(row);
                    pending.splice(pending.indexOf(row),1);
                }
                if (metadata.error) throw new Error(uiDetail(metadata.error));
            }
            status.textContent = ui("Nomi originali · ", "Original filenames · ") + (total-pending.length) + "/" + total +
                (pending.length ? ui(" · Richiudi e riapri per riprovare.", " · Close and reopen to try again.") : "");
        } catch (error) {
            status.textContent = ui("Nomi originali · ", "Original filenames · ") + (total-pending.length) + "/" + total +
                " · " + error.message + ui(" Tieni aperta la scheda Google Foto e riapri l’album.", " Keep the Google Photos tab open and reopen the album.");
        } finally {loading = false; refreshComparison(); refreshButton();}
    });
    report.append(details);
    checked++; refreshTotals();
}
async function run() {
    storeId = (await api.tabs.getCurrent())?.cookieStoreId;
    const {root} = await native({op:"settings"});
    const albums = await discover();
    line(report,"p",albums.length + ui(" album individuati negli elenchi web. La copertura dipende dagli album esposti da Google Foto.", " albums found in the web lists. Coverage depends on which albums Google Photos shows."));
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
            if (!album.title || album.title === "Untitled") throw new Error(ui("Titolo album sconosciuto", "Unknown album title"));
            const folded = album.title.toLowerCase();
            if (names.has(folded)) line(report,"p",ui("Cartella condivisa da due album omonimi · ", "Two albums share the same local folder · ") + album.title);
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
            line(report,"p",entry.title + ui(" · confronto incompleto · ", " · incomplete comparison · ") + error.message);
        }
    }
    progress.textContent = ui("Anteprima terminata · ", "Preview complete · ") + checked + ui(" di ", " of ") + albums.length + ui(" album individuati confrontati", " albums compared");
}
const previewScan = run().catch(error => {progress.textContent=error.message;}).finally(() => {stop.disabled=true;});
