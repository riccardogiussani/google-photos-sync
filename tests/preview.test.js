const test = require("node:test");
const assert = require("node:assert/strict");
const compare = require("../extension/src/ui/preview-compare.js");

test("preview distinguishes the verified Office JPEG from other album entries", async () => {
    const media = [{id:"synced"}, {id:"unknown"}];
    const receipts = new Map([["synced",{filename:"Office.jpg",digest:"verified"}]]);
    const probe = async name => {assert.equal(name,"Office.jpg");return {status:"exists",digest:"verified"};};
    const local = [{name:"Office.jpg",size:123}];
    const clean = await compare(media,local,receipts,probe);
    assert.deepEqual(clean.rows.map(r => r.state),["Presente","Mancante"]);
    const ambiguous = await compare(media,[...local,{name:"other.jpg",size:222}],receipts,probe);
    assert.equal(ambiguous.rows[1].state,"Da verificare");
    const changed = await compare(media,local,receipts,async () => ({status:"exists",digest:"changed"}));
    assert.deepEqual(changed.rows.map(r => r.state),["Da verificare","Da verificare"]);
    const empty = await compare(media,[],receipts,() => assert.fail());
    assert.deepEqual(empty.rows.map(r => r.state),["Mancante","Mancante"]);
});

test("preview file hint ignores resource URLs and ambiguous filenames", () => {
    require("../extension/src/content/metadata-normalizer.js");
    const row = ["id",["https://example.org/a.jpg",100,200]];
    assert.equal(GPSMetadataNormalizer.normalizeMedia(row).filenameHint,null);
    assert.equal(GPSMetadataNormalizer.normalizeMedia([...row,["test.mov"]]).filenameHint,"test.mov");
    assert.equal(GPSMetadataNormalizer.normalizeMedia([...row,["test.mov","other.jpg"]]).filenameHint,null);
});
