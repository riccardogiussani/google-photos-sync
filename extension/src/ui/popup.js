const api = globalThis.browser ?? globalThis.chrome;

const output = document.getElementById("output");
const status = document.getElementById("status");

async function execute(type, extra = {}) {
    try {
        const [tab] = await api.tabs.query({
            active: true,
            currentWindow: true
        });

        if (!tab?.id) {
            throw new Error("No active tab");
        }

        const response = await api.tabs.sendMessage(
            tab.id,
            { type, ...extra }
        );

        if (!response?.success) {
            throw new Error(
                response?.error || "No connector response"
            );
        }

        status.textContent = "Connected";

        if (type === "SELECTED_PHOTO_URL") {
            try {
                await api.downloads.download({
                    url: response.data.url,
                    filename: response.data.filename,
                    saveAs: true,
                    conflictAction: "uniquify"
                });
            } catch {
                throw new Error("Download cancelled or unavailable. Check the browser Downloads panel.");
            }
            output.textContent = "One download requested. Check the saved file in Downloads.";
            return;
        }
        output.textContent = JSON.stringify(
            response.data,
            null,
            2
        );

    } catch (error) {
        status.textContent = "Error";
        output.textContent = error.message;
    }
}

const commands = {
    downloadPhoto: "SELECTED_PHOTO_URL",
    scanAlbums: "SCAN_ALBUMS",
    scanMedia: "SCAN_MEDIA",
    networkInventory: "NETWORK_INVENTORY",
    diagnostics: "DIAGNOSTICS",
    clearInventory: "CLEAR_INVENTORY"
};

for (const [id, command] of Object.entries(commands)) {
    document.getElementById(id)
        .addEventListener("click", () => execute(command));
}

document.getElementById("copyResult")
    .addEventListener("click", async () => {
        try {
            await navigator.clipboard.writeText(
                output.textContent
            );

            status.textContent = "Copied";
        } catch {
            status.textContent = "Clipboard unavailable";
        }
    });

execute("PING");
const progressLabel = document.getElementById("scanProgress");
async function refreshProgress() {
    try {
        const [tab] = await api.tabs.query({ active: true, currentWindow: true });
        if (!tab?.id) return;
        const response = await api.tabs.sendMessage(tab.id, { type: "SCAN_PROGRESS" });
        if (!response?.success) return;
        const p = response.data;
        progressLabel.textContent = `${p.state}: ${p.mediaCount} / ${p.expectedCount ?? "?"} media; ${p.pagesReceived} pages; terminal: ${p.terminalPageObserved ? "yes" : "no"}${p.reason ? " — " + p.reason : ""}`;
    } catch { progressLabel.textContent = "Scanner unavailable"; }
}
document.getElementById("startScan").addEventListener("click", async () => {
    const value = document.getElementById("expectedCount").value;
    await execute("START_SCAN", { expectedCount: value === "" ? null : Number(value) });
    await refreshProgress();
});
document.getElementById("stopScan").addEventListener("click", async () => {
    await execute("STOP_SCAN");
    await refreshProgress();
});
refreshProgress();
setInterval(refreshProgress, 1000);
const syncResult = document.getElementById("syncResult");
const preferences = document.getElementById("preferences");
const rootPath = document.getElementById("rootPath");
async function settingsRequest(op) {
    const reply = await api.runtime.sendNativeMessage("it.googlephotos.sync", {op, root:rootPath.value.trim()});
    if (!reply?.ok) throw new Error(reply?.error || "Host non disponibile");
    rootPath.value = reply.root;
}
document.getElementById("settings").onclick = async function () {
    preferences.hidden = !preferences.hidden;
    this.setAttribute("aria-expanded", String(!preferences.hidden));
    if (!preferences.hidden) {
        try {await settingsRequest("settings");}
        catch (error) {syncResult.textContent = "Host: " + error.message;}
    }
};
document.getElementById("saveRoot").onclick = async () => {
    try {await settingsRequest("configure"); syncResult.textContent = "Cartella salvata: " + rootPath.value;}
    catch (error) {syncResult.textContent = error.message;}
};
document.getElementById("sync").onclick = async function () {
    this.disabled = true;
    syncResult.textContent = "Sincronizzazione in corso…";
    try {
        const origins = api.runtime.getManifest().host_permissions.filter(origin =>
            origin !== "https://photos.google.com/*");
        const granted = await api.permissions.request({origins});
        if (!granted) throw new Error("Autorizza l’accesso agli host delle foto per sincronizzare.");
        syncResult.textContent = (await api.runtime.sendMessage({type:"SYNC_JPEG"})).text;
    }
    catch (error) {syncResult.textContent = error.message;}
    finally {this.disabled = false;}
};
api.storage.local.get("lastSync").then(data => {
    if (!syncResult.textContent) syncResult.textContent = data.lastSync || "";
});
api.storage.onChanged.addListener(changes => {
    if (changes.lastSync) syncResult.textContent = changes.lastSync.newValue;
});

document.getElementById("preview").onclick = async () => {
    try {
        const [tab] = await api.tabs.query({active:true,currentWindow:true});
        const page = await api.tabs.sendMessage(tab.id,{type:"PING"});
        const url = new URL(page.data.url);
        if (url.origin !== "https://photos.google.com") throw new Error();
        const account = url.pathname.match(/^\/u\/(\d+)(?:\/|$)/)?.[1] || "";
        const options = {url:api.runtime.getURL("ui/preview.html") + "?account=" + account + "&sourceTab=" + tab.id};
        if (tab.cookieStoreId && tab.cookieStoreId !== "firefox-default") options.cookieStoreId = tab.cookieStoreId;
        await api.tabs.create(options);
    } catch {syncResult.textContent="Apri Google Foto con l’account da confrontare.";}
};
