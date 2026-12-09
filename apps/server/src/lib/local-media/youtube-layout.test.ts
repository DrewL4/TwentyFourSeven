import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { detectYoutubeVideo, infoJsonFields, nfoAired, parseYoutubeVideoFolder } from "./youtube-layout";

const CH = "Adam Savage's Tested";
const VF = `${CH} - Adam Savage Builds a Rube Goldberg Machine! - BlXIeqYsa6I`;

describe("Youtarr layout detection", () => {
  test("video folder '<Channel> - <Title> - <id>'", () => {
    assert.deepEqual(parseYoutubeVideoFolder(VF), { prefix: `${CH} - Adam Savage Builds a Rube Goldberg Machine!`, id: "BlXIeqYsa6I" });
    assert.equal(parseYoutubeVideoFolder("Sintel (2010)"), null);
    assert.equal(parseYoutubeVideoFolder("Show - S01E02"), null);
  });

  test("mounted at /youtube: channel is the show, title stripped", () => {
    const yt = detectYoutubeVideo(`${CH}/${VF}/${VF}.mp4`, [`${VF}.mp4`, `${VF}.jpg`, `${VF}.info.json`], "youtube");
    assert.ok(yt);
    assert.equal(yt!.showDir, CH);
    assert.equal(yt!.channel, CH);
    assert.equal(yt!.title, "Adam Savage Builds a Rube Goldberg Machine!");
  });

  test("under /media/YouTube or /media holding channel folders", () => {
    assert.equal(detectYoutubeVideo(`YouTube/${CH}/${VF}/${VF}.mp4`, [], "media")?.showDir, `YouTube/${CH}`);
    assert.equal(detectYoutubeVideo(`${CH}/${VF}/${VF}.mp4`, [], "media")?.showDir, CH);
  });

  test("normal movies and TV are not YouTube", () => {
    assert.equal(detectYoutubeVideo("Sintel (2010)/Sintel (2010).mp4", [], "movies"), null);
    assert.equal(detectYoutubeVideo("The Show/Season 01/The Show - S01E01.mkv", [], "tv"), null);
    // "<x> - <11 chars>" folder, but no channel prefix, no YouTube folder, no .info.json
    assert.equal(detectYoutubeVideo("Docs/Holiday - homevideo12/clip.mp4", ["clip.mp4"], "media"), null);
  });
});

describe("upload dates", () => {
  test(".info.json upload_date and title", () => {
    const f = infoJsonFields(JSON.stringify({ upload_date: "20240315", title: "Hello" }));
    assert.deepEqual({ uploadDate: f.uploadDate, title: f.title }, { uploadDate: "20240315", title: "Hello" });
    assert.equal(infoJsonFields("not json").uploadDate, null);
  });
  test(".nfo aired / premiered", () => {
    assert.equal(nfoAired("<episodedetails><aired>2024-03-15</aired></episodedetails>"), "2024-03-15");
    assert.equal(nfoAired("<movie><premiered>2023-01-02</premiered></movie>"), "2023-01-02");
    assert.equal(nfoAired("<movie></movie>"), null);
  });
});
