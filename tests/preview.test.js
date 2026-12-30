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

test("HEIC originals can be requested by ID without a preview URL", () => {
    assert.equal(compare.canResolvePhoto({name:"IMG_2563.HEIC"}),true);
    assert.equal(compare.canResolvePhoto({name:"IMG_2563.HEIC",type:"video"}),false);
    assert.equal(compare.canResolvePhoto({name:"photo.jpg"}),false);
    assert.equal(compare.canResolvePhoto({name:"photo.jpg"},"https://lh3.googleusercontent.com/p"),true);
});

test("sidecars, Windows files and videos do not block missing photos", async () => {
    const files = ["desktop.ini","Thumbs.db","info.json","a.xmp","clip.mov",".gps-42.tmp"];
    const result = await compare([{id:"a"}], files.map(name => ({name,size:30})), new Map());
    assert.deepEqual(result.unmatched, []);
    assert.equal(result.rows[0].state, "Mancante");
});

test("resolved names isolate same-name conflicts and possible renamed photos", async () => {
    const local = [{name:"OLD.JPG",size:111},{name:"existing.png",size:222}];
    const result = await compare([111,222,333,null].map((sizeBytes,id) => ({id,sizeBytes})), local, new Map());
    const names = ["renamed.jpg","EXISTING.PNG","new.jpg","unknown.jpg"];
    for (const row of result.rows) Object.assign(row,{originalName:true,name:names[row.id]});
    result.reconcile();
    const [renamed, existing, missing, unknown] = result.rows;
    assert.deepEqual(renamed.candidates,[local[0]]);
    assert.deepEqual(existing.candidates,[local[1]]);
    assert.equal(existing.state,"Da verificare");
    assert.equal(missing.state,"Mancante");
    assert.deepEqual(unknown.candidates,local);
    existing.checked = true;
    result.recordMatch(renamed,"OLD.JPG");
    result.reconcile();
    assert.equal(renamed.state,"Presente");
    assert.equal(existing.state,"Da verificare");
    assert.match(existing.note,/SHA-256 diverso/);
    assert.deepEqual(unknown.candidates,[local[1]]);
    unknown.checked = true;
    result.reconcile();
    assert.equal(unknown.state,"Mancante");
});

test("two remote IDs targeting one Windows filename both require review", async () => {
    const result = await compare([{id:"a"},{id:"b"}],[],new Map());
    for (const row of result.rows) Object.assign(row,{originalName:true,name:row.id === "a" ? "A.jpg" : "a.JPG"});
    result.reconcile();
    assert.deepEqual(result.rows.map(row => row.state),["Da verificare","Da verificare"]);
});

test("preview file hint ignores resource URLs and ambiguous filenames", () => {
    require("../extension/src/content/metadata-normalizer.js");
    const row = ["id",["https://example.org/a.jpg",100,200]];
    assert.equal(GPSMetadataNormalizer.normalizeMedia(row).filenameHint,null);
    assert.equal(GPSMetadataNormalizer.normalizeMedia([...row,["test.mov"]]).filenameHint,"test.mov");
    assert.equal(GPSMetadataNormalizer.normalizeMedia([...row,["test.mov","other.jpg"]]).filenameHint,null);
});
