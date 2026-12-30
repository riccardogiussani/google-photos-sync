"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {albumExportURL} = require("../extension/src/ui/album-zip.js");

test("album ZIP links are restricted to the Google Photos export endpoint", () => {
    const url = "https://doc-5k-8c-photos-data-export.googleusercontent.com/download/job/archive";
    assert.equal(albumExportURL(url), url);
    assert.equal(albumExportURL(url.replace("/download/", "/other/")), null);
    assert.equal(albumExportURL(url.replace(".com/", ".com.example.org/")), null);
    assert.equal(albumExportURL(url.replace("https:", "http:")), null);
    assert.equal(albumExportURL("invalid"), null);
});
