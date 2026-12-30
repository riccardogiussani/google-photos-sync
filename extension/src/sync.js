const api = globalThis.browser ?? globalThis.chrome;
if (typeof importScripts === "function") {
    importScripts("ui/ui-language.js", "content/album-index.js", "ui/preview-compare.js", "ui/preview-names.js",
        "ui/album-library.js", "ui/album-zip.js", "library-sync.js");
}
const host = "it.googlephotos.sync";
let busy = false;
let libraryRun;
let stopLibraryRun;

function startLibrarySync(tabId) {
    if (libraryRun || busy) return;
    const controller = new AbortController();
    const stopped = ui("Sincronizzazione fermata.", "Sync stopped.");
    const state = {running:true, status:ui("Ricerca album…", "Finding albums…"), albums:[]};
    let writes = Promise.resolve();
    const publish = () => {
        const snapshot = structuredClone(state);
        writes = writes.catch(() => {}).then(() => api.storage.session.set({librarySync:snapshot}));
        return writes;
    };
    stopLibraryRun = () => {
        if (controller.signal.aborted) return;
        state.stopping = true;
        state.status = ui("Arresto della sincronizzazione…", "Stopping sync…");
        controller.abort(new Error(stopped));
        void publish().catch(console.error);
    };
    libraryRun = (async () => {
        try {
            await publish();
            await syncLibrary(await api.tabs.get(tabId), state, publish, controller.signal);
        } catch (error) {
            state.status = controller.signal.aborted ? stopped : error.message;
        } finally {
            state.running = false;
            state.stopping = false;
            try { await publish(); }
            finally { libraryRun = stopLibraryRun = undefined; }
        }
    })();
    libraryRun.catch(console.error);
}

// Only explicitly classified item failures allow the next transfer.
function itemError(message, outcome = "failed") {
    return Object.assign(new Error(message), {outcome});
}

async function native(message) {
    const reply = await api.runtime.sendNativeMessage(host, message);
    // The existing Windows host reports these item errors as text.
    if (!reply?.ok && reply?.error?.startsWith("Il contenuto ricevuto non corrisponde al formato ")) {
        throw itemError(reply.error);
    }
    if (!reply?.ok && reply?.error === "Nome album o file non valido" && message.filename) {
        throw itemError(reply.error, "excluded");
    }
    if (!reply?.ok) throw new Error(reply?.error || "Host locale non disponibile");
    return reply;
}

async function selectedPhoto() {
    const [tab] = await api.tabs.query({active:true, currentWindow:true});
    const selection = await api.tabs.sendMessage(tab.id, {type:"SYNC_SELECTION"});
    if (!selection?.success) throw new Error(selection?.error || "Apri una foto dell’album.");
    return selection.data;
}

async function synchronize({url, album, albumId, id, filename}, previewRoot, verification) {
    if (!/\.(?:jpe?g|hei[cf]|png|gif|webp|avif|tiff?)$/i.test(filename)) throw itemError("Formato foto non supportato.", "excluded");
    let source;
    try { source = new URL(url); }
    catch { throw itemError("Indirizzo foto non valido."); }
    if (!["https://lh3.google.com","https://lh3.googleusercontent.com","https://photos.fife.usercontent.google.com"].includes(source.origin) ||
        source.username || source.password) throw itemError("Origine foto non supportata.", "excluded");
    const {root} = await native({op:"settings"});
    if (previewRoot && root !== previewRoot) throw new Error("Pictures è cambiata. Riapri l’anteprima.");
    const receiptKey = name => "receipt:" + JSON.stringify([root, albumId, id, album, name]);
    const key = receiptKey(filename);
    const target = {album, filename, root};
    if (verification && (!previewRoot || !Array.isArray(verification.files) || !verification.files.length)) {
        throw new Error("Nessuna foto locale da verificare.");
    }
    const local = verification ? null : await native({op:"probe", ...target});
    if (local?.status === "exists") {
        const receipt = (await api.storage.local.get(key))[key];
        if (receipt === local.digest) return {outcome:"existing", text:"Già presente · 0 download · " + filename};
        throw itemError("Conflitto: esiste un file omonimo senza una corrispondenza verificata.", "conflict");
    }
    let response;
    try {
        response = await fetch(url, {credentials:"include", redirect:"follow"});
    } catch {
        throw itemError("Firefox/Chromium non ha ricevuto la foto da " + source.hostname +
            ". Controlla in Rete la richiesta e gli eventuali reindirizzamenti.");
    }
    if (response.status === 401 || response.status === 429) throw new Error("Accesso o richieste limitate: HTTP " + response.status);
    if (!response.ok) throw itemError("Download fallito: HTTP " + response.status);
    const limit = 24 * 1024 * 1024;
    if (Number(response.headers.get("content-length")) > limit) throw itemError("Foto oltre 24 MiB.", "excluded");
    let blob;
    try { blob = await response.blob(); }
    catch { throw itemError("Trasferimento della foto interrotto."); }
    if (!blob.size) throw itemError("Risposta vuota.");
    if (blob.size > limit) throw itemError("Foto oltre 24 MiB.", "excluded");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (!/\.jpe?g$/i.test(filename) && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) {
        const format = filename.slice(filename.lastIndexOf(".")).toLowerCase();
        const responseHost = new URL(response.url || url).hostname;
        throw itemError("Google Foto ha restituito un JPEG al posto del formato " +
            format + ". File non salvato. Origine " + source.hostname + " · Risposta " + responseHost +
            " · " + bytes.length + " byte");
    }
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const digest = Array.from(hash, b => b.toString(16).padStart(2,"0")).join("");
    // Verification never falls through to save, even when no candidate matches.
    if (verification) {
        for (const file of verification.files) {
            if (file.size !== bytes.length && file.name.toLowerCase() !== filename.toLowerCase()) continue;
            const candidate = await native({op:"probe", ...target, filename:file.name});
            if (candidate.status !== "exists") throw new Error("Inventario locale cambiato. Riapri l’anteprima.");
            if (candidate.digest !== digest) continue;
            await api.storage.local.set({[receiptKey(file.name)]:digest});
            return {outcome:"matched", match:file.name, text:"SHA-256 verificato · " + file.name};
        }
        return {outcome:"unmatched", text:"Nessuna corrispondenza · " + filename};
    }
    const parts = [];
    for (let i=0; i<bytes.length; i+=32768) parts.push(String.fromCharCode(...bytes.subarray(i,i+32768)));
    const saved = await native({
        op:"save", ...target, content:btoa(parts.join("")), digest
    });
    if (saved.digest !== digest) throw itemError("Conflitto durante il salvataggio.", "conflict");
    if (saved.status !== "saved" && saved.status !== "exists") throw new Error("Risposta host non riconosciuta.");
    try {
        await api.storage.local.set({[key]:digest});
    } catch {
        throw new Error("File verificato sul disco, ricevuta non salvata. Riapri l’anteprima.");
    }
    const created = saved.status === "saved";
    return {outcome:created ? "saved" : "existing",
        text:(created ? "Salvato · " : "Già presente · ") + album + "/" + filename};
}

api.runtime.onMessage.addListener((message, sender, respond) => {
    const popup = sender.url === api.runtime.getURL("ui/popup.html");
    if (popup && message.type === "START_LIBRARY_SYNC") {
        startLibrarySync(message.tabId);
        respond({running:!!libraryRun});
        return;
    }
    if (popup && message.type === "STOP_LIBRARY_SYNC") {
        stopLibraryRun?.();
        respond({stopping:!!stopLibraryRun});
        return;
    }
    if (popup && message.type === "LIBRARY_SYNC_STATUS") {
        api.storage.session.get("librarySync").then(({librarySync}) => {
            if (librarySync?.running && !libraryRun) {
                librarySync.running = false;
                librarySync.stopping = false;
                librarySync.status = ui("Sincronizzazione interrotta. Premi Sincronizza per riprovare.",
                    "Sync interrupted. Select Sync to try again.");
                for (const album of librarySync.albums) {
                    if (album.status === "running") {
                        album.status = "error";
                        album.phase = ui("Interrotto", "Interrupted");
                        album.fraction ??= 0;
                    }
                }
            }
            respond(librarySync ?? {});
        }).catch(error => respond({status:error.message, albums:[]}));
        return true;
    }
    const fromPopup = message.type === "SYNC_JPEG" && sender.url === api.runtime.getURL("ui/popup.html");
    const fromAlbum = ["SYNC_ALBUM_ITEM","VERIFY_ALBUM_ITEM"].includes(message.type) &&
        sender.url?.split("?")[0] === api.runtime.getURL("ui/preview.html");
    if (!fromPopup && !fromAlbum) return;
    if (busy || libraryRun) { respond({ok:false, outcome:"fatal", text:"Sincronizzazione in corso"}); return; }
    busy = true;
    (async () => {
        let result;
        const verification = message.type === "VERIFY_ALBUM_ITEM" ? {files:message.files} : null;
        try {
            const success = fromPopup ? await synchronize(await selectedPhoto()) :
                await synchronize(message.item,message.root,verification);
            result = {ok:true, ...success};
        } catch (error) {
            result = {ok:false, outcome:error.outcome || "fatal", text:"Errore: " + error.message};
        }
        try {await api.storage.local.set({lastSync:result.text});}
        catch {console.warn("Impossibile aggiornare il riepilogo del popup.");}
        finally {busy=false; respond(result);}
    })();
    return true;
});
