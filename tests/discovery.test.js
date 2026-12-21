const test = require("node:test");
const assert = require("node:assert/strict");
const content = "../extension/src/content/";
for (const name of ["rpc-parser", "metadata-normalizer", "album-inventory", "bootstrap"])
    require(content + name);

test("bootstrap plus overlapping RPC responses yield 807 distinct media", () => {
    const row = i => [String(i), [null, 100, 100]];
    const page = (start, count, token, album = "A") => [
        null, Array.from({length: count}, (_, i) => row(start + i)), token, [album, "Spain"]
    ];
    const initial = page(0, 300, "next");
    const stats = {callbacks: 0, matchedRows: 0, matchedPages: 0, unsupportedLiterals: 0};
    const inspect = literal => GPSBootstrap.inspect(
        "AF_initDataCallback({key:'ds:1',data:" + literal + ",sideChannel:{}});",
        "A", stats, p => GPSAlbumInventory.ingestPage(p, "bootstrap"));
    inspect("invalid()");
    inspect(JSON.stringify([page(900, 2, "", "B"), initial]));
    inspect(JSON.stringify(initial));
    for (const payload of [page(299, 301, "again"), page(600, 207, "")]) {
        const body = JSON.stringify([["wrb.fr", "snAcKc", JSON.stringify(payload)]]);
        for (const rpc of GPSRpcParser.parse(body))
            GPSAlbumInventory.ingestPage(GPSMetadataNormalizer.normalizeAlbumPage(rpc.payload));
    }
    const [album] = GPSAlbumInventory.snapshot();
    assert.equal(album.mediaCount, 807);
    assert.equal(album.pagesReceived, 2);
    assert.equal(album.terminalPageObserved, true);
    assert.equal(album.bootstrapPages, 2);
    assert.equal(stats.unsupportedLiterals, 1);
    assert.equal(album.media.some(m => m.id === "900"), false);
});

test("scan sweep recovers a callback completed after DOMContentLoaded exactly once", () => {
    global.location = new URL("https://photos.google.com/u/0/share/A");
    global.MutationObserver = class { observe() {} disconnect() {} };
    const script = {textContent: "AF_initDataCallback("};
    let ready;
    const doc = {scripts: [script], addEventListener(name, fn) {ready = fn;}};
    const pages = [];
    const reader = GPSBootstrap.observe(doc, page => pages.push(page));
    ready();
    script.textContent = 'AF_initDataCallback({key:"ds:7",data:[null,[["M",[null,10,20]]],null,["A"]]});';
    reader.sweep();
    reader.sweep();
    assert.equal(pages.length, 1);
    assert.equal(pages[0].media[0].id, "M");
    assert.equal(reader.stats.matchedRows, 1);
});

test("photo links cannot overwrite the discovered album title", () => {
    global.location = new URL("https://photos.google.com/");
    const anchors = [["/u/0/album/A", "Spain"], ["/album/A/photo/P", "Portrait"]]
        .map(([path, innerText]) => ({href: new URL(path, location).href, innerText, getAttribute: () => null}));
    global.document = {querySelectorAll: () => anchors};
    global.window = {addEventListener() {}};
    let handle;
    global.chrome = {runtime: {onMessage: {addListener(fn) {handle = fn;}}}};
    require(content + "google-photos");
    handle({type:"SCAN_ALBUMS"}, {}, result => {
        assert.equal(result.data.length, 1);
        assert.equal(result.data[0].title, "Spain");
    });
});

test("selected photo resolves by ID and excludes video and unrelated hosts", () => {
    const n = GPSMetadataNormalizer;
    const source = "https://lh3.googleusercontent.com/pw/test=w320-h200";
    n.normalizeMedia(["photo", [source, 320, 200]]);
    assert.equal(n.getPhotoDownloadUrl("photo"), "https://lh3.googleusercontent.com/pw/test=s0-d-ip");
    n.normalizeMedia(["different", ["https://example.org/p"]]);
    assert.equal(n.getPhotoDownloadUrl("different"), undefined);
    n.normalizeMedia(["video", [source], {"76647426": [1000]}]);
    n.normalizeMedia(["video", [source]]);
    assert.equal(n.getPhotoDownloadUrl("video"), null);
    n.clearPhotoResources();
    assert.equal(n.getPhotoDownloadUrl("photo"), undefined);
});

test("album row resolves the observed Google Photos FIFE origin", () => {
    const n = GPSMetadataNormalizer;
    const origin = "https://photos.fife.usercontent.google.com";
    n.normalizeAlbumPage([null, [["fife-photo", [origin + "/pw/sample", 3366, 1613]]], "", ["album"]]);
    assert.equal(n.getPhotoDownloadUrl("fife-photo"), origin + "/pw/sample=s0-d-ip");
    n.normalizeMedia(["unrelated", [origin + ".example.org/pw/sample"]]);
    assert.equal(n.getPhotoDownloadUrl("unrelated"), undefined);
});

test("selected photo command supplies the displayed JPEG basename", () => {
    global.location = new URL("https://photos.google.com/u/0/album/A/photo/test-selected");
    global.document = {body: {innerText: "Dettagli\nCaffè-123.JPG\n5,4 MP\n3366 × 1613"}};
    GPSMetadataNormalizer.normalizeMedia(["test-selected", ["https://lh3.googleusercontent.com/pw/test"]]);
    let handle;
    global.chrome.runtime.onMessage.addListener = fn => {handle = fn;};
    delete require.cache[require.resolve(content + "google-photos")];
    require(content + "google-photos");
    function resolve() {
        let reply;
        handle({type:"SELECTED_PHOTO_URL"}, {}, value => {reply = value;});
        return reply;
    }
    assert.deepEqual(resolve().data, {
        url: "https://lh3.googleusercontent.com/pw/test=s0-d-ip", filename: "Caffè-123.JPG"
    });
    for (const text of ["", "../escape.jpg\n3366 × 1613", "one.jpg\n2 × 3\ntwo.jpg\n4 × 5"]) {
        global.document.body.innerText = text;
        assert.equal(resolve().success, false);
    }
});
