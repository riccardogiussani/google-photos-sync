const api = globalThis.browser ?? globalThis.chrome;
const host = "it.googlephotos.sync";
let busy = false;

async function native(message) {
    const reply = await api.runtime.sendNativeMessage(host, message);
    if (!reply?.ok) throw new Error(reply?.error || "Host locale non disponibile");
    return reply;
}

async function selectedPhoto() {
    const [tab] = await api.tabs.query({active:true, currentWindow:true});
    const selection = await api.tabs.sendMessage(tab.id, {type:"SYNC_SELECTION"});
    if (!selection?.success) throw new Error(selection?.error || "Apri una foto dell’album.");
    return selection.data;
}

async function synchronize({url, album, albumId, id, filename}, previewRoot) {
    if (!/\.(?:jpe?g|hei[cf]|png|gif|webp|avif|tiff?)$/i.test(filename)) throw new Error("Formato foto non supportato.");
    const source = new URL(url);
    if (!["https://lh3.googleusercontent.com","https://photos.fife.usercontent.google.com"].includes(source.origin) ||
        source.username || source.password) throw new Error("Origine foto non supportata.");
    const {root} = await native({op:"settings"});
    if (previewRoot && root !== previewRoot) throw new Error("Pictures è cambiata. Riapri l’anteprima.");
    const key = "receipt:" + JSON.stringify([root, albumId, id, album, filename]);
    const target = {album, filename, root};
    const local = await native({op:"probe", ...target});
    if (local.status === "exists") {
        const receipt = (await api.storage.local.get(key))[key];
        if (receipt === local.digest) return "Già presente · 0 download · " + filename;
        throw new Error("Conflitto: esiste un file omonimo senza una corrispondenza verificata.");
    }
    let response;
    try {
        response = await fetch(url, {credentials:"include", redirect:"follow"});
    } catch {
        throw new Error("Firefox/Chromium non ha ricevuto la foto da " + source.hostname +
            ". Controlla in Rete la richiesta e gli eventuali reindirizzamenti.");
    }
    if (!response.ok) throw new Error("Download fallito: HTTP " + response.status);
    const limit = 24 * 1024 * 1024;
    if (Number(response.headers.get("content-length")) > limit) throw new Error("Foto oltre 24 MiB.");
    const blob = await response.blob();
    if (!blob.size || blob.size > limit) throw new Error("Dimensione foto non supportata.");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const digest = Array.from(hash, b => b.toString(16).padStart(2,"0")).join("");
    const parts = [];
    for (let i=0; i<bytes.length; i+=32768) parts.push(String.fromCharCode(...bytes.subarray(i,i+32768)));
    let saved;

    try {
        saved = await native({
            op:"save",
            ...target,
            content:btoa(parts.join("")),
            digest
        });
    } catch (error) {
        const head = bytes.subarray(0, 64);

        const hex = Array.from(
            head,
            b => b.toString(16).padStart(2, "0")
        ).join(" ");

        const ascii = Array.from(
            head,
            b => b >= 32 && b <= 126
                ? String.fromCharCode(b)
                : "."
        ).join("");

        const details = {
            filename,
            expectedFormat: filename.split(".").pop().toLowerCase(),
            contentType: response.headers.get("content-type"),
            contentLength: bytes.length,
            httpStatus: response.status,
            redirected: response.redirected,
            sourceHost: source.hostname,
            responseHost: new URL(response.url || url).hostname,
            first64BytesHex: hex,
            first64BytesAscii: ascii
        };

        console.error("[GooglePhotos Sync] Format diagnostic", details);

        throw new Error(
            error.message +
            " | MIME: " + details.contentType +
            " | Bytes: " + details.contentLength +
            " | HEX: " + hex +
            " | ASCII: " + ascii
        );
    }
    if (saved.digest !== digest) throw new Error("Conflitto durante il salvataggio.");
    await api.storage.local.set({[key]:digest});
    return (saved.status === "saved" ? "Salvato · " : "Già presente · ") + album + "/" + filename;
}

api.runtime.onMessage.addListener((message, sender, respond) => {
    const fromPopup = message.type === "SYNC_JPEG" && sender.url === api.runtime.getURL("ui/popup.html");
    const fromAlbum = message.type === "SYNC_ALBUM_ITEM" &&
        sender.url?.split("?")[0] === api.runtime.getURL("ui/preview.html");
    if (!fromPopup && !fromAlbum) return;
    if (busy) { respond({text:"Sincronizzazione in corso"}); return; }
    busy = true;
    (async () => {
        let text;
        let ok = false;
        try {
            text = fromPopup ? await synchronize(await selectedPhoto()) :
                await synchronize(message.item,message.root);
            ok = true;
        } catch (error) {text = "Errore: " + error.message;}
        try {await api.storage.local.set({lastSync:text});} finally {busy=false; respond({ok,text});}
    })();
    return true;
});
