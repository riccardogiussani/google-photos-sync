const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const {spawnSync} = require("node:child_process");

test("two sync clicks use the native host and fetch the JPEG once", {skip: !process.env.GPS_TEST_EXE}, async t => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "gps-sync-"));
    t.after(() => fs.rmSync(temp, {recursive:true, force:true}));
    const root = path.join(temp, "Pictures");
    fs.mkdirSync(root);
    const jpeg = process.env.GPS_TEST_JPEG ? fs.readFileSync(process.env.GPS_TEST_JPEG) : Buffer.from([255,216,255,217]);
    function native(name, message) {
        const payload = Buffer.from(JSON.stringify(message));
        const header = Buffer.alloc(4);
        header.writeUInt32LE(payload.length);
        const child = spawnSync(process.env.GPS_TEST_EXE, ["--stdio"], {
            input: Buffer.concat([header,payload]), env:{...process.env, LOCALAPPDATA:temp}, windowsHide:true
        });
        assert.equal(child.status, 0, child.stderr?.toString());
        assert.equal(child.stdout.readUInt32LE(), child.stdout.length-4);
        return JSON.parse(child.stdout.subarray(4));
    }
    assert.equal(native("", {op:"configure", root}).ok,true);
    assert.equal(native("", {op:"probe",album:"../outside",filename:"x.jpg"}).ok,false);
    const absent = native("",{op:"list",root,album:"Absent"});
    assert.equal(absent.status,"missing");
    assert.equal(fs.existsSync(path.join(root,"Absent")), false);
    assert.equal(native("",{op:"list",root,album:"../escape"}).ok,false);
    const selection = {album:"The Office",albumId:"album1",id:"photo1",filename:"photo.jpg",url:"https://photos.fife.usercontent.google.com/sample=s0-d-ip"};
    let responseBytes = jpeg;
    const server = require("node:http").createServer((req, res) => {
        if (req.url === "/start") {
            res.writeHead(302, {Location:"/jpeg"});
            res.end();
        } else {
            res.writeHead(200, {"Content-Type":"image/jpeg"});
            res.end(responseBytes);
        }
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    const store = {};
    let handler, fetches=0;
    const api = {
        runtime:{getURL: path => "moz-extension://test/" + path,sendNativeMessage:native,onMessage:{addListener: fn => {handler=fn;}}},
        tabs:{query: async () => [{id:1}],sendMessage:async () => ({success:true,data:selection})},
        storage:{local:{get:async () => store,set:async values => Object.assign(store,values)}}
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../extension/src/sync.js"),"utf8"), {
        browser:api, URL, crypto:crypto.webcrypto, btoa,
        fetch:async (url, options) => {
            assert.equal(url, selection.url);
            fetches++;
            return fetch("http://127.0.0.1:" + server.address().port + "/start", options);
        }
    });
    const click = () => new Promise(resolve => handler({type:"SYNC_JPEG"}, {url:api.runtime.getURL("ui/popup.html")}, resolve));
    assert.match((await click()).text,/^Salvato/);
    const file = path.join(root,"The Office","photo.jpg");
    assert.deepEqual(fs.readFileSync(file),jpeg);
    assert.deepEqual(native("",{op:"list",root,album:"The Office"}).files,[{name:"photo.jpg",size:jpeg.length}]);
    assert.match((await click()).text,/^Già presente/);
    assert.equal(fetches,1);
    const fromReport = item => new Promise(resolve => handler({type:"SYNC_ALBUM_ITEM",item,root:native("",{op:"settings"}).root},
        {url:api.runtime.getURL("ui/preview.html")+"?account=0"},resolve));
    const missing = {...selection,id:"photo2",filename:"other.jpg"};
    assert.equal((await fromReport(missing)).ok,true);
    assert.deepEqual(fs.readFileSync(path.join(root,"The Office","other.jpg")),jpeg);
    assert.equal((await fromReport(missing)).ok,true);
    assert.equal((await fromReport({...missing,id:"third"})).ok,false);
    assert.equal(fetches,2);
    fs.writeFileSync(file,"changed");
    assert.match((await click()).text,/Conflitto/);
    assert.equal(fetches,2);
    assert.equal(fs.readFileSync(file,"utf8"),"changed");
    const heic = {...selection,id:"heic1",filename:"IMG_2733.HEIC"};
    const heicPath = path.join(root,"The Office",heic.filename);
    const wrong = await fromReport(heic);
    assert.equal(wrong.ok,false);
    assert.match(wrong.text,/formato .heic/);
    assert.equal(fs.existsSync(heicPath),false);
    // Synthetic file-type box exercises the transport and signature checks.
    responseBytes = Buffer.from("00000018667479706d696631000000006d69663168656963","hex");
    assert.equal((await fromReport(heic)).ok,true);
    assert.deepEqual(fs.readFileSync(heicPath),responseBytes);
    const before = fetches;
    assert.equal((await fromReport(heic)).ok,true);
    assert.equal(fetches,before);

    // Year-based album organization.
    const dated = {
        ...selection,
        album: "2026 Natale",
        albumId: "dated-album",
        id: "dated-photo",
        filename: "dated.jpg"
    };

    const yearPath = path.join(root, "2026");
    const datedPath = path.join(yearPath, dated.album, dated.filename);

    assert.equal(native("", {
        op: "list",
        root,
        album: dated.album
    }).status, "missing");

    assert.equal(fs.existsSync(yearPath), false);

    responseBytes = jpeg;

    assert.equal((await fromReport(dated)).ok, true);
    assert.deepEqual(fs.readFileSync(datedPath), jpeg);

    assert.equal(
        fs.existsSync(path.join(root, dated.album)),
        false
    );

    assert.deepEqual(native("", {
        op: "list",
        root,
        album: dated.album
    }).files, [{name: dated.filename, size: jpeg.length}]);

    const beforeDated = fetches;
    assert.equal((await fromReport(dated)).ok, true);
    assert.equal(fetches, beforeDated);
});

