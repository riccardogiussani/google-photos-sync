// A receipt binds the remote media ID to a verified digest in the target album.
async function comparePreview(media, localFiles, receipts, probe) {
    const byName = new Map(localFiles.map(file => [file.name.toLowerCase(),file]));
    const claimed = new Set();
    const rows = [];
    for (const item of media) {
        const receipt = receipts.get(item.id);
        const row = {id:item.id, name:receipt?.filename || item.filenameHint || "", date:item.capturedAt, type:item.type, size:item.sizeBytes};
        const name = receipt && byName.get(receipt.filename.toLowerCase());
        if (name) {
            const file = await probe(name.name);
            if (file.status === "exists" && file.digest === receipt.digest) {
                row.state = "Presente";
                claimed.add(name.name);
            } else row.state = "Da verificare";
        }
        rows.push(row);
    }
    const unmatched = localFiles.filter(file => !claimed.has(file.name));
    for (const row of rows) {
        if (row.state) continue;
        const file = byName.get(row.name.toLowerCase());
        row.state = unmatched.length || file ? "Da verificare" : "Mancante";
        if (file) row.note = Number.isSafeInteger(row.size) && row.size === file.size
            ? "stesso nome e dimensione" : "omonimo locale";
    }
    return {rows, unmatched};
}
if (typeof module !== "undefined") module.exports = comparePreview;
