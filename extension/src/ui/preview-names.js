// Executed in the Google Photos tab. Keep session fields in that tab.
async function lookupAlbumFilenames(ids, albumHref, mode = "names") {
    const album = new URL(albumHref);
    const account = path => path.match(/^\/u\/(\d+)/)?.[1] || "0";
    if (location.origin !== "https://photos.google.com" || album.origin !== location.origin ||
        account(album.pathname) !== account(location.pathname) ||
        !/^(?:\/u\/\d+)?\/(?:album|share)\/[^/]+\/?$/.test(album.pathname)) {
        return {fatal:true,error:"Riapri l’anteprima dall’account Google Foto dell’album."};
    }
    const session = window.WIZ_global_data;
    if (!session?.SNlM0e || !session.eptZe) return {fatal:true,error:"Sessione Google Foto non disponibile."};
    const endpoint = new URL(session.eptZe.replace(/\/?$/, "/") + "data/batchexecute", location.origin);
    if (endpoint.origin !== location.origin) return {fatal:true,error:"Endpoint Google Foto non valido."};
    async function metadata(method, args) {
        endpoint.search = new URLSearchParams({rpcids:method,"source-path":album.pathname,
            "f.sid":session.FdrFJe,bl:session.cfb2h,rt:"c",pageId:"none"}).toString();
        const body = new URLSearchParams({at:session.SNlM0e,
            "f.req":JSON.stringify([[[method,JSON.stringify(args),null,"generic"]]])});
        const response = await fetch(endpoint,{method:"POST",body,credentials:"same-origin",
            redirect:"error", signal:AbortSignal.timeout(15000)});
        if (!response.ok) throw Object.assign(new Error("Metadati: HTTP " + response.status),
            {fatal:response.status === 401 || response.status === 429});
        for (const line of (await response.text()).split("\n")) {
            if (!line.trimStart().startsWith("[")) continue;
            const record = JSON.parse(line).find(r => r?.[0] === "wrb.fr" && r[1] === method);
            if (typeof record?.[2] === "string") return JSON.parse(record[2]);
        }
        return null;
    }
    const found = new Map();
    const valid = value => typeof value === "string" && value.trim() && !/[\x00-\x1f/\\]/.test(value);
    try {
        if (mode === "zip-start" || mode === "zip-status") {
            if (location.pathname !== album.pathname) return {error:"Pagina album cambiata."};
            const albumId = album.pathname.split("/").filter(Boolean).pop();
            if (mode === "zip-start") {
                // yCLA7 exports only the supplied media keys using the same polling RPC.
                const job = ids.length ? await metadata("yCLA7", [ids.map(id => [id])]) :
                    await metadata("P3pCwd", [[albumId], album.searchParams.get("key")]);
                return typeof job?.[0] === "string" && job[0] ? {job:job[0]} :
                    {error:"Google Foto non ha avviato l’esportazione ZIP."};
            }
            const result = await metadata("dnv2s", [[ids[0]]]);
            const job = result?.[0]?.[0]?.[0];
            if (job?.[0] !== ids[0]) return {error:"Risposta di esportazione non associata all’album."};
            if ([1, 2, 3].includes(job[1])) return {pending:true};
            if (job[1] !== 4 || !Array.isArray(job[2])) return {error:"Esportazione ZIP non riuscita."};
            if (job[2].length !== 1) return {error:"Google Foto ha restituito più archivi o nessun archivio."};
            return {archive:job[2][0]?.[1], bytes:job[2][0]?.[2]};
        }
        if (mode === "page") {
            if (location.pathname !== album.pathname || !ids[0]) return {error:"Pagina album cambiata."};
            const albumId = album.pathname.split("/").filter(Boolean).pop();
            // The existing network observer ingests this response in the album tab.
            const page = await metadata("snAcKc",[albumId,ids[0],null,album.searchParams.get("key")]);
            if (page?.[3]?.[0] !== albumId || !Array.isArray(page[1])) {
                return {error:"Pagina successiva senza conferma dell’album."};
            }
            return {received:true};
        }
        if (mode === "original") {
            const key = album.searchParams.get("key");
            const shared = key || album.pathname.includes("/share/");
            const albumId = shared ? album.pathname.split("/").filter(Boolean).pop() : null;
            const info = await metadata("VrseUb",[ids[0],null,key,null,albumId]);
            if (!Array.isArray(info)) return {error:"Metadati della foto assenti (VrseUb)."};
            // A sparse response encodes field 8 in the trailing object.
            const tail = info.at(-1);
            const sparse = info.length <= 8 && tail && typeof tail === "object" && !Array.isArray(tail);
            const original = sparse ? tail["8"] : info[7];
            return {original:typeof original === "string" ? original : null, standardAvailable:typeof info[1] === "string"};
        }
        const flags = Array(36).fill(null);
        flags[24] = []; flags[35] = [];
        const batch = await metadata("EWgK9e",[[[ids.map(id => [id])],[flags]]]);
        for (const row of batch?.[0]?.[1] || []) {
            if (ids.includes(row?.[0]) && valid(row?.[1]?.[3])) found.set(row[0],row[1][3]);
        }
        for (const id of ids) {
            if (found.has(id)) continue;
            const detail = await metadata("fDcn4b",[id,1,album.searchParams.get("key"),null,1]);
            if (valid(detail?.[0]?.[2])) found.set(id,detail[0][2]);
        }
        return {names:[...found]};
    } catch (error) {
        return {names:[...found],fatal:!!error.fatal,error:/^Metadati: HTTP \d+$/.test(error.message) ?
            error.message : "Richiesta metadati non riuscita."};
    }
}
function originalResource(metadata) {
    if (metadata.error) return metadata;
    if (!metadata.original) return {error:metadata.standardAvailable ?
        "Google Foto offre solo il download standard. Link originale assente." :
        "Link originale assente nei metadati della foto."};
    let url;
    try { url = new URL(metadata.original); }
    catch { return {error:"Link originale non valido."}; }
    if (url.protocol !== "https:" || url.username || url.password) return {error:"Link originale non sicuro."};
    if (!["https://lh3.google.com","https://lh3.googleusercontent.com","https://photos.fife.usercontent.google.com"].includes(url.origin)) {
        return {error:"Dominio originale non autorizzato: " + url.hostname};
    }
    return {url:url.href};
}
if (typeof module !== "undefined") module.exports = Object.assign(lookupAlbumFilenames,{originalResource});
