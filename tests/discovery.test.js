const test = require("node:test");
const assert = require("node:assert/strict");
const content = "../extension/src/content/";
for (const name of ["rpc-parser", "metadata-normalizer", "album-index", "album-inventory", "bootstrap"])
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
    assert.equal(GPSAlbumInventory.assess({...album, expectedCount:807}).state, "complete");
    assert.equal(album.pagesReceived, 2);
    assert.equal(album.terminalPageObserved, true);
    assert.equal(album.bootstrapPages, 2);
    assert.equal(album.repeatedIds, 301);
    assert.equal(album.repeatedTokens, 1);
    assert.equal("continuations" in album, false);
    assert.equal(stats.unsupportedLiterals, 1);
    assert.equal(album.media.some(m => m.id === "900"), false);
});

test("a terminal page cannot hide a missing middle page or a late extra item", () => {
    const inventory = GPSAlbumInventory;
    const ingest = (ids, token) => inventory.ingestPage(GPSMetadataNormalizer.normalizeAlbumPage(
        [null, ids.map(id => [id, [null, 100, 100]]), token, ["gap", "Gap"]]
    ));
    const verdict = () => inventory.assess({...inventory.summary("gap"), expectedCount:3});
    ingest(["first"], "more");
    ingest(["last"], "");
    ingest(["last"], "");
    assert.equal(verdict().state, "incomplete");
    assert.equal(inventory.summary("gap").mediaCount, 2);
    ingest(["middle"], "next");
    assert.equal(verdict().state, "complete");
    ingest(["extra"], "");
    assert.equal(verdict().state, "inconsistent");
});

test("empty albums and unknown counts require independent terminal evidence", () => {
    const inventory = GPSAlbumInventory;
    const empty = {...inventory.summary("empty"), expectedCount:0};
    assert.equal(inventory.assess(empty).state, "incomplete");
    inventory.ingestPage(GPSMetadataNormalizer.normalizeAlbumPage([null, [], "", ["empty"]]));
    const summary = inventory.summary("empty");
    assert.equal(inventory.assess({...summary, expectedCount:0}).state, "complete");
    assert.equal(inventory.assess({...summary, expectedCount:null}).state, "unverified");
});

test("rejected rows prevent a matching count from certifying an album", () => {
    GPSAlbumInventory.ingestPage(GPSMetadataNormalizer.normalizeAlbumPage(
        [null, [["valid", []], [" "], null], "", ["malformed"]]
    ));
    const summary = GPSAlbumInventory.summary("malformed");
    assert.equal(summary.rejectedRows, 2);
    assert.equal(summary.mediaCount, 1);
    assert.equal(GPSAlbumInventory.assess({...summary, expectedCount:1}).state, "inconsistent");
});

test("malformed RPC data is counted separately and later valid responses survive", () => {
    const diagnostics = {invalidFrames:0, invalidPayloads:0};
    const frame = JSON.stringify([["wrb.fr","snAcKc","invalid"], ["wrb.fr","VrseUb",null],
        ["wrb.fr","other",null], ["wrb.fr","snAcKc","[]"]]);
    assert.deepEqual(GPSRpcParser.parse("[broken\n" + frame, diagnostics), [{method:"snAcKc", payload:[]}]);
    assert.deepEqual(diagnostics, {invalidFrames:1, invalidPayloads:2});
});

test("album menu labels do not become directory names", () => {
    assert.equal(GPSAlbumIndex.readLabels("More options\nRoma\n17 items").title, "Roma");
    assert.equal(GPSAlbumIndex.readLabels("Altre opzioni").title, "Untitled");
    assert.equal(GPSAlbumIndex.readLabels("More options for travel").title, "More options for travel");
});

test("a 300-item initial page exposes its continuation once and tracks declared totals", () => {
    const inventory = GPSAlbumInventory;
    const id = "paged";
    const album = [id,"Spain"];
    album[21] = 301;
    const rows = Array.from({length:300}, (_,i) => [String(i),[null,10,10]]);
    const initial = GPSMetadataNormalizer.normalizeAlbumPage([null,rows,"next",album]);
    inventory.ingestPage(initial,"bootstrap");
    assert.equal(inventory.summary(id).declaredCount,301);
    assert.equal(inventory.takeContinuation(id),"next");
    inventory.ingestPage(initial);
    assert.equal(inventory.takeContinuation(id),null);
    inventory.ingestPage(GPSMetadataNormalizer.normalizeAlbumPage([null,[["300",[null,10,10]]],"",album]));
    assert.equal(inventory.summary(id).mediaCount,301);
    assert.equal(inventory.takeContinuation(id),null);
    assert.equal(JSON.stringify(inventory.summary(id)).includes("next"),false);
    album[21] = 302;
    inventory.ingestPage(GPSMetadataNormalizer.normalizeAlbumPage([null,[],"",album]));
    assert.equal(inventory.summary(id).countChanged,true);
});

test("album labels preserve titles and read localized counts conservatively", () => {
    const {readLabels} = GPSAlbumIndex;
    for (const label of ["1.250 elementi", "1,250 items", "1\u202f250 foto e video", "1250 photos and videos"]) {
        assert.deepEqual(readLabels("Roma, 2025", "Roma, 2025, " + label),
            {title:"Roma, 2025", expectedCount:1250, countConflict:false});
    }
    assert.equal(readLabels("Album\n1 elemento").expectedCount, 1);
    assert.equal(readLabels("Album, No items").expectedCount, 0);
    assert.equal(readLabels("Album\nNessun elemento").expectedCount, 0);
    for (const label of ["1,2 items","12.34 elementi","1.234,567 items","12 photos","2025"]) {
        assert.equal(readLabels("Album\n" + label).expectedCount, null);
    }
});

test("conflicting counts survive subsequent observations and prevent ordinary sync", () => {
    const {readLabels, merge} = GPSAlbumIndex;
    const first = readLabels("Spain\n30 items");
    const richer = merge(first, readLabels("Spain"));
    assert.equal(richer.expectedCount, 30);
    const conflict = merge(merge(richer, readLabels("Spain\n31 elementi")), first);
    assert.equal(conflict.expectedCount, null);
    assert.equal(GPSAlbumInventory.assess({...conflict, mediaCount:30, terminalPageObserved:true}).state, "inconsistent");
});

test("index stability requires a ready bottom and resets on late arrivals", () => {
    const page = {position:400, height:800, viewport:400, ready:true, atBottom:true, loading:false};
    function sample(changes, count, cycles) {
        let observation;
        for (let i=0; i<cycles; i++) observation = GPSAlbumIndex.observe(observation, {...page,...changes}, count);
        return observation;
    }
    assert.equal(sample({}, 2, 9).state, "stable");
    assert.equal(sample({loading:true}, 2, 9).state, "running");
    assert.equal(sample({loading:true}, 2, 25).state, "loading");
    assert.equal(sample({ready:false}, 2, 25).state, "loading");
    assert.equal(sample({atBottom:false}, 2, 25).state, "stalled");
    assert.equal(sample({}, 0, 25).state, "empty");
    const before = sample({}, 2, 8);
    assert.equal(GPSAlbumIndex.observe(before, page, 3).stable, 0);
    assert.equal(GPSAlbumIndex.observe(before, {...page,height:950}, 2).stable, 0);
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
