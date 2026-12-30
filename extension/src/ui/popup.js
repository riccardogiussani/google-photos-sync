"use strict";

const api = globalThis.browser ?? globalThis.chrome;
const settings = document.getElementById("settings");
const preferences = document.getElementById("preferences");
const rootPath = document.getElementById("rootPath");
const sync = document.getElementById("sync");
const status = document.getElementById("status");
const settingsStatus = document.getElementById("settingsStatus");
const albums = document.getElementById("albums");
const destination = document.getElementById("destination");
const review = document.getElementById("review");

function render(state = {}) {
    sync.disabled = Boolean(state.running);
    sync.textContent = state.running ? "Sincronizzazione in corso…" : "Sincronizza";
    destination.querySelector("button").disabled = Boolean(state.running);
    review.disabled = Boolean(state.running);
    status.textContent = state.status || "";
    albums.hidden = !state.albums?.length;
    albums.replaceChildren(...(state.albums || []).map(album => {
        const row = document.createElement("li");
        row.dataset.state = album.status;
        const title = document.createElement("span");
        title.className = "album-title";
        title.textContent = album.title;
        const progress = document.createElement("progress");
        progress.max = 1;
        if (typeof album.fraction === "number") progress.value = album.fraction;
        progress.setAttribute("aria-label", "Avanzamento di " + album.title);
        const phase = document.createElement("span");
        phase.className = "album-phase";
        const percent = album.status === "running" && typeof album.fraction === "number"
            ? " · " + Math.floor(album.fraction * 100) + "%" : "";
        phase.textContent = album.phase + percent;
        row.append(title, progress, phase);
        return row;
    }));
}

async function currentPhotosTab() {
    const [tab] = await api.tabs.query({active:true,currentWindow:true});
    if (!tab?.url || new URL(tab.url).origin !== "https://photos.google.com") {
        throw new Error("Apri Google Foto per scegliere l’account.");
    }
    return tab;
}

let updates = 0;
api.storage.onChanged.addListener((changes, area) => {
    if (area === "session" && changes.librarySync) {
        updates++;
        render(changes.librarySync.newValue);
    }
});
const initialUpdate = updates;
api.runtime.sendMessage({type:"LIBRARY_SYNC_STATUS"}).then(state => {
    if (updates === initialUpdate) render(state);
}).catch(error => {status.textContent = error.message;});

sync.onclick = async () => {
    sync.disabled = true;
    const before = updates;
    try {
        const tabPromise = currentPhotosTab();
        // Keep the permission request inside the click's user gesture.
        const permission = api.permissions.request({origins:[
            "https://*.googleusercontent.com/*", "https://takeout.google.com/*"
        ]});
        const [tab, allowed] = await Promise.all([tabPromise, permission]);
        if (!allowed) throw new Error("Permessi per lo scaricamento ZIP non concessi.");
        const reply = await api.runtime.sendMessage({type:"START_LIBRARY_SYNC",tabId:tab.id});
        if (!reply?.running) throw new Error("È già in corso un altro trasferimento.");
        if (updates === before) render({running:true,status:"Ricerca album…"});
    } catch (error) {
        status.textContent = error.message;
        sync.disabled = false;
    }
};

async function settingsRequest(op) {
    const reply = await api.runtime.sendNativeMessage("it.googlephotos.sync", {op,root:rootPath.value.trim()});
    if (!reply?.ok) throw new Error(reply?.error || "Host locale non disponibile.");
    rootPath.value = reply.root;
}

settings.onclick = async () => {
    preferences.hidden = !preferences.hidden;
    settings.setAttribute("aria-expanded", String(!preferences.hidden));
    if (preferences.hidden) return;
    settingsStatus.textContent = "";
    try { await settingsRequest("settings"); }
    catch (error) { settingsStatus.textContent = error.message; }
};

destination.onsubmit = async event => {
    event.preventDefault();
    try {
        await settingsRequest("configure");
        settingsStatus.textContent = "Cartella salvata.";
    } catch (error) { settingsStatus.textContent = error.message; }
};

review.onclick = async () => {
    try {
        const tab = await currentPhotosTab();
        const account = new URL(tab.url).pathname.match(/^\/u\/(\d+)(?:\/|$)/)?.[1] || "";
        const query = new URLSearchParams({account,sourceTab:tab.id});
        const options = {url:api.runtime.getURL("ui/preview.html") + "?" + query};
        if (tab.cookieStoreId && tab.cookieStoreId !== "firefox-default") options.cookieStoreId = tab.cookieStoreId;
        await api.tabs.create(options);
    } catch (error) { settingsStatus.textContent = error.message; }
};
