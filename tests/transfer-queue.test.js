const test = require("node:test");
const assert = require("node:assert/strict");
const createReport = require("../extension/src/ui/transfer-queue.js");

test("item failures leave the queue open and each attempt has exactly one outcome", () => {
    const report = createReport(6, false);
    for (const [index,outcome] of ["saved","failed","conflict","excluded","existing","saved"].entries()) {
        const ok = outcome === "saved" || outcome === "existing";
        assert.equal(report.record({name:index + ".jpg"}, {ok,outcome,text:outcome}), ok);
        assert.equal(report.stopped,false);
    }
    assert.deepEqual(report.counts,{saved:2,existing:1,matched:0,unmatched:0,conflict:1,excluded:1,failed:1});
    assert.deepEqual(report.issues.map(issue => issue.name),["1.jpg","2.jpg","3.jpg"]);
    assert.equal(report.remaining,0);
    assert.match(report.summary(),/Elaborate: 6\/6/);
});

test("an unexpected verification filename cannot mark an unrelated photo present", () => {
    const report = createReport(2,true);
    const row = {name:"a.jpg",candidates:[{name:"candidate.jpg"}]};
    assert.equal(report.record(row,{ok:true,outcome:"matched",match:"other.jpg"}),false);
    assert.equal(report.stopped,true);
    assert.equal(report.counts.matched,0);
    assert.equal(report.remaining,1);
});

test("fatal and invalid responses preserve successes and count untouched items", () => {
    for (const response of [undefined, {ok:false,outcome:"fatal",text:"Host offline"},
        {ok:true,outcome:"matched",match:"wrong.jpg"}, {ok:false,outcome:"unknown"}]) {
        const report = createReport(5,false);
        report.record({name:"first.jpg"},{ok:true,outcome:"saved"});
        assert.equal(report.record({name:"second.jpg"},response),false);
        assert.equal(report.stopped,true);
        assert.equal(report.remaining,3);
        assert.equal(report.counts.saved,1);
        assert.equal(report.counts.failed,1);
        assert.throws(() => report.record({name:"third.jpg"},{ok:true,outcome:"saved"}));
    }
});

test("permission failure before dispatch leaves all items unprocessed", () => {
    const report = createReport(4,true);
    report.stop("Permesso mancante");
    assert.equal(report.remaining,4);
    assert.match(report.summary(),/Coda interrotta.*Elaborate: 0\/4.*Permesso mancante/);
});

test("verification distinguishes mismatched namesakes from unrelated candidates", () => {
    const report = createReport(3,true);
    const row = {name:"A.jpg",candidates:[{name:"a.JPG"}]};
    report.record(row,{ok:true,outcome:"unmatched"});
    report.record({...row,name:"b.jpg"},{ok:true,outcome:"unmatched"});
    report.record({...row,name:"c.jpg"},{ok:true,outcome:"matched",match:"a.JPG"});
    assert.equal(report.counts.conflict,1);
    assert.equal(report.counts.unmatched,1);
    assert.equal(report.counts.matched,1);
    assert.equal(report.counts.saved,0);
    assert.equal(report.remaining,0);
});
