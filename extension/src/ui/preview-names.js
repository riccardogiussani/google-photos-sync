// Executed in the Google Photos tab. Keep session fields in that tab.
async function lookupAlbumFilenames(ids, albumHref, mode = "names") {
    const album = new URL(albumHref);
    const account = path => path.match(/^\/u\/(\d+)/)?.[1] || "0";
    if (location.origin !== "https://photos.google.com" || album.origin !== location.origin ||
        account(album.pathname) !== account(location.pathname) ||
        !/^(?:\/u\/\d+)?\/(?:album|share)\/[^/]+\/?$/.test(album.pathname)) {
        return {error:"Riapri l’anteprima dall’account Google Foto dell’album."};
    }
    const session = window.WIZ_global_data;
    if (!session?.SNlM0e || !session.eptZe) return {error:"Sessione Google Foto non disponibile."};
    const endpoint = new URL(session.eptZe.replace(/\/?$/, "/") + "data/batchexecute", location.origin);
    if (endpoint.origin !== location.origin) return {error:"Endpoint Google Foto non valido."};
    async function metadata(method, args) {
        endpoint.search = new URLSearchParams({rpcids:method,"source-path":album.pathname,
            "f.sid":session.FdrFJe,bl:session.cfb2h,rt:"c",pageId:"none"}).toString();
        const body = new URLSearchParams({at:session.SNlM0e,
            "f.req":JSON.stringify([[[method,JSON.stringify(args),null,"generic"]]])});
        const response = await fetch(endpoint,{method:"POST",body,credentials:"same-origin",
            redirect:"error", signal:AbortSignal.timeout(15000)});
        if (!response.ok) throw new Error("Metadati: HTTP " + response.status);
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
        if (mode === "original") {
            const albumId = album.pathname.split("/").filter(Boolean).pop();
            const info = await metadata("VrseUb",[ids[0],null,album.searchParams.get("key"),null,albumId]);
            const value = info?.[7];
            if (typeof value !== "string") return {};
            const url = new URL(value);
            return ["https://lh3.googleusercontent.com","https://photos.fife.usercontent.google.com"].includes(url.origin)
                && !url.username && !url.password ? {url:url.href} : {};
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
        return {names:[...found],error:/^Metadati: HTTP \d+$/.test(error.message) ?
            error.message : "Richiesta metadati non riuscita."};
    }
}
if (typeof module !== "undefined") module.exports = lookupAlbumFilenames;
