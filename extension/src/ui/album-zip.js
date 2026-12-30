"use strict";

function albumExportURL(value) {
    if (typeof value !== "string" || !URL.canParse(value)) return null;
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !/^doc-[a-z0-9-]+-photos-data-export\.googleusercontent\.com$/i.test(url.hostname) ||
        !url.pathname.startsWith("/download/")) return null;
    return url.href;
}

async function prepareAlbumZIP(tabId, albumHref, ids, guard) {
    async function request(mode, ids = []) {
        guard();
        const [reply] = await api.scripting.executeScript({target:{tabId}, world:"MAIN",
            func:lookupAlbumFilenames, args:[ids, albumHref, mode]});
        if (!reply?.result || reply.result.error) {
            throw new Error(uiDetail(reply?.result?.error) || ui("Nessuna risposta dal servizio di esportazione.", "No response from the export service."));
        }
        return reply.result;
    }

    const {job} = await request("zip-start", ids);
    const exportLimit = Date.now() + 120_000;
    let status;
    do {
        status = await request("zip-status", [job]);
        if (status.pending) await new Promise(resolve => setTimeout(resolve, 2000));
    } while (status.pending && Date.now() < exportLimit);
    if (status.pending) throw new Error(ui("Google Foto non ha preparato lo ZIP in tempo.", "Google Photos did not prepare the ZIP in time."));
    const url = albumExportURL(status.archive);
    if (!url || !Number.isSafeInteger(status.bytes) || status.bytes <= 0) {
        throw new Error(ui("Google Foto ha restituito un link o una dimensione ZIP non valida.", "Google Photos returned an invalid ZIP link or size."));
    }

    return {url, bytes:status.bytes};
}

function sendZIPRequest(port, message) {
    return new Promise((resolve, reject) => {
        function cleanup() {
            port.onMessage.removeListener(onMessage);
            port.onDisconnect.removeListener(onDisconnect);
        }
        function onMessage(reply) {
            cleanup();
            if (reply?.ok) resolve(reply);
            else reject(new Error(uiDetail(reply?.error) || ui("Risposta dell’host ZIP non valida.", "Invalid response from the ZIP host.")));
        }
        function onDisconnect() {
            cleanup();
            reject(new Error(api.runtime.lastError?.message || port.error?.message || ui("Connessione all’host ZIP interrotta.", "Connection to the ZIP host was interrupted.")));
        }
        port.onMessage.addListener(onMessage);
        port.onDisconnect.addListener(onDisconnect);
        try { port.postMessage(message); }
        catch (error) { cleanup(); reject(error); }
    });
}

async function downloadAlbumZIP(tabId, albumHref, target, progress, ids = [], guard = () => {}, signal) {
    const {url, bytes} = await prepareAlbumZIP(tabId, albumHref, ids, guard);
    guard();
    const blockSize = 512 * 1024;
    let port;
    let reader;
    let received = 0;
    let archive;
    try {
        port = api.runtime.connectNative("it.googlephotos.sync");
        const timeout = AbortSignal.timeout(30 * 60_000);
        const response = await fetch(url, {credentials:"include", signal:signal ? AbortSignal.any([signal,timeout]) : timeout});
        if (response.status !== 200 || !response.body) {
            await response.body?.cancel();
            throw new Error(ui("Scaricamento ZIP: HTTP ", "ZIP download: HTTP ") + response.status);
        }
        reader = response.body.getReader();
        ({archive} = await sendZIPRequest(port, {op:"beginAlbumZIP", ...target, archiveBytes:bytes}));
        await progress(ui("Scaricamento ZIP", "Downloading ZIP"), 0);
        let percent = 0;
        while (true) {
            guard();
            const {done, value} = await reader.read();
            if (done) break;
            for (let offset = 0; offset < value.length; offset += blockSize) {
                guard();
                const block = value.subarray(offset, offset + blockSize);
                let binary = "";
                for (let index = 0; index < block.length; index += 16384) {
                    binary += String.fromCharCode(...block.subarray(index, index + 16384));
                }
                await sendZIPRequest(port, {op:"appendAlbumZIP", chunkOffset:received, content:btoa(binary)});
                received += block.length;
            }
            const nextPercent = Math.floor(received * 100 / bytes);
            if (nextPercent !== percent) {
                percent = nextPercent;
                await progress(ui("Scaricamento ZIP", "Downloading ZIP"), Math.min(0.99, percent / 100));
            }
        }
        if (received !== bytes) throw new Error(ui("Archivio ZIP incompleto.", "Incomplete ZIP archive."));
        await progress(ui("Estrazione ZIP…", "Extracting ZIP…"), 0.99);
        guard();
        return await sendZIPRequest(port, {op:"finishAlbumZIP"});
    } catch (error) {
        if (archive) throw Object.assign(new Error(error.message + ui(" · Archivio temporaneo: ", " · Temporary archive: ") + archive), {archive});
        throw error;
    } finally {
        port?.disconnect();
        await reader?.cancel().catch(() => {});
    }
}

if (typeof module !== "undefined") module.exports = {albumExportURL};
