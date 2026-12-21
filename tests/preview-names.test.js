const test = require("node:test");
const assert = require("node:assert/strict");
const lookup = require("../extension/src/ui/preview-names.js");

test("preview resolves 16 missing names by ID using metadata only", async () => {
    global.location = new URL("https://photos.google.com/u/0/albums");
    global.window = {WIZ_global_data:{SNlM0e:"test",eptZe:"/u/0/_/PhotosUi/",FdrFJe:"1",cfb2h:"test"}};
    const ids = Array.from({length:16},(_,i) => "id-" + i);
    const calls = [];
    global.fetch = async (endpoint, options) => {
        assert.equal(endpoint.origin,location.origin);
        assert.equal(endpoint.pathname,"/u/0/_/PhotosUi/data/batchexecute");
        assert.equal(options.method,"POST");
        const [method, encoded] = JSON.parse(options.body.get("f.req"))[0][0];
        calls.push(method);
        const args = JSON.parse(encoded);
        let payload;
        if (method === "EWgK9e") {
            assert.deepEqual(args[0][0][0],ids.map(id => [id]));
            const rows = ids.slice(1).reverse().map(id => [id,[null,null,null,id+".jpg"]]);
            rows.push(["foreign",[null,null,null,"wrong.jpg"]]);
            payload = [[null,rows]];
        } else {
            assert.equal(method,"fDcn4b");
            assert.deepEqual(args,[ids[0],1,"shared-key",null,1]);
            payload = [[null,null,ids[0]+".jpg"]];
        }
        return new Response(")]}'\n\n123\n"+JSON.stringify([["wrb.fr",method,JSON.stringify(payload)]]));
    };
    const album = "https://photos.google.com/u/0/share/album?key=shared-key";
    const result = await lookup(ids,album);
    assert.deepEqual(calls,["EWgK9e","fDcn4b"]);
    const names = new Map(result.names);
    assert.equal(names.size,16);
    for (const id of ids) assert.equal(names.get(id),id+".jpg");
    assert.ok((await lookup(ids,album.replace("/u/0","/u/1"))).error);
    assert.equal(calls.length,2);
});
