const photoPattern = /\.(?:jpe?g|hei[cf]|png|gif|webp|avif|tiff?)$/i;
const videoPattern = /\.(?:mp4|mov|m4v|avi|mkv|webm|mpg|mpeg|mts|m2ts|3gp|wmv)$/i;

// Non-JPEG originals are resolved by ID at transfer time, independently of thumbnails.
function canResolvePhoto(row, previewUrl) {
    return row.type !== "video" && photoPattern.test(row.name) &&
        (!/\.jpe?g$/i.test(row.name) || !!previewUrl);
}

// Only verified receipts establish identity. Size narrows the search for renamed files.
async function comparePreview(media, localFiles, receipts, probe) {
    const byName = new Map(localFiles.map(file => [file.name.toLowerCase(),file]));
    const claimed = new Set();
    function historyFor(id) {
        const stored = receipts.get(id);
        return Array.isArray(stored) ? stored : stored ? [stored] : [];
    }
    const localHashes = new Map();
    async function readHash(file) {
        if (!localHashes.has(file.name)) {
            const result = await probe(file.name);
            localHashes.set(file.name, result.status === "exists" ? result.digest : null);
        }
        return localHashes.get(file.name);
    }
    const rows = [];
    for (const item of media) {
        const history = historyFor(item.id);
        const row = {id:item.id, name:history[0]?.filename || item.filenameHint || "", date:item.capturedAt, type:item.type, size:item.sizeBytes};
        for (const receipt of history) {
            const file = byName.get(receipt.filename.toLowerCase());
            if (!file) continue;
            row.name = file.name;
            if (receipt.digest && await readHash(file) === receipt.digest) {
                row.state = "Presente";
                claimed.add(file.name);
                break;
            }
            row.state = "Da verificare";
        }
        if (row.state === "Da verificare") {
            row.conflict = "File della ricevuta modificato o non più disponibile";
            row.note = row.conflict;
        }
        rows.push(row);
    }
    const photos = localFiles.filter(file => !claimed.has(file.name) && photoPattern.test(file.name));
    const bySize = new Map();
    for (const file of photos) {
        if (!bySize.has(file.size)) bySize.set(file.size, []);
        bySize.get(file.size).push(file);
    }
    // A prior receipt can identify a renamed photo without requesting remote bytes.
    for (const row of rows) {
        if (row.state || !receipts.has(row.id) || !bySize.has(row.size)) continue;
        const history = historyFor(row.id);
        for (const file of bySize.get(row.size)) {
            if (claimed.has(file.name)) continue;
            const digest = await readHash(file);
            if (!digest || !history.some(receipt => receipt.digest === digest)) continue;
            recordMatch(row, file.name);
            row.note = "Foto rinominata · SHA-256 della ricevuta verificato";
            break;
        }
    }
    const unmatched = photos.filter(file => !claimed.has(file.name));
    const localVideos = localFiles.filter(file => videoPattern.test(file.name));

    function reconcile() {
        const available = unmatched.filter(file => !claimed.has(file.name));
        const names = new Map();
        for (const row of rows) {
            if (!row.originalName && row.state !== "Presente") continue;
            const key = row.name.toLowerCase();
            names.set(key, (names.get(key) ?? 0) + 1);
        }
        for (const row of rows) {
            if (row.state === "Presente" || row.conflict) continue;
            const key = row.name.toLowerCase();
            const file = byName.get(key);
            const knownSize = Number.isSafeInteger(row.size) && row.size > 0;
            const candidates = row.type === "video"
                ? localVideos.filter(file => !claimed.has(file.name) && (!knownSize || file.size === row.size))
                : knownSize ? (bySize.get(row.size) ?? []).filter(f => !claimed.has(f.name)) : available;
            row.candidates = [];
            row.note = "";
            if (row.originalName && names.get(key) > 1) {
                row.note = "Più elementi remoti con lo stesso nome";
            } else if (file) {
                if (claimed.has(file.name)) row.note = "Nome già associato a un altro elemento";
                else if (row.checked) row.note = "Omonimo locale con SHA-256 diverso";
                else {
                    row.note = knownSize && row.size === file.size ? "Stesso nome e dimensione" : "Omonimo locale";
                    row.candidates = [file];
                }
            } else if (!row.originalName && available.length) {
                row.note = "In attesa del nome originale";
            } else if (!row.checked && candidates.length) {
                row.note = knownSize ? "Possibile foto rinominata" : "Dimensione remota sconosciuta";
                row.candidates = candidates;
            }
            row.state = row.note ? "Da verificare" : "Mancante";
        }
    }
    function recordMatch(row, filename) {
        row.name = filename;
        row.state = "Presente";
        row.note = "SHA-256 verificato";
        row.candidates = [];
        claimed.add(filename);
        if (!byName.has(filename.toLowerCase())) byName.set(filename.toLowerCase(), {name:filename});
    }
    reconcile();
    return {rows, unmatched, reconcile, recordMatch};
}
if (typeof module !== "undefined") module.exports = Object.assign(comparePreview, {canResolvePhoto});
