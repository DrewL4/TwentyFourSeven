import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mediaImageSrc } from "./media-image";

describe("mediaImageSrc", () => {
  it("routes Plex artwork through the proxy and drops the token", () => {
    const out = mediaImageSrc("http://plex.lab.test:32400/library/metadata/1/thumb/179?X-Plex-Token=SECRET");
    assert.equal(
      out,
      "/images/plex?origin=http%3A%2F%2Fplex.lab.test%3A32400&path=%2Flibrary%2Fmetadata%2F1%2Fthumb%2F179",
    );
    assert.equal(out!.includes("SECRET"), false);
  });

  it("keeps other query parameters on the Plex path", () => {
    assert.equal(
      mediaImageSrc("https://1-2-3-4.abc.plex.direct:32400/photo/:/transcode?width=300&X-Plex-Token=t"),
      "/images/plex?origin=https%3A%2F%2F1-2-3-4.abc.plex.direct%3A32400&path=%2Fphoto%2F%3A%2Ftranscode%3Fwidth%3D300",
    );
  });

  it("leaves non-Plex, relative and empty values alone", () => {
    assert.equal(mediaImageSrc("https://image.tmdb.org/t/p/w500/x.jpg"), "https://image.tmdb.org/t/p/w500/x.jpg");
    assert.equal(mediaImageSrc("/images/plex?origin=a&path=b"), "/images/plex?origin=a&path=b");
    assert.equal(mediaImageSrc(null), undefined);
    assert.equal(mediaImageSrc(""), undefined);
  });
});

describe("mediaImageSrc with a width", () => {
  it("asks Plex's photo transcoder for a smaller copy, token still dropped", () => {
    const out = mediaImageSrc("http://plex.lab.test:32400/library/metadata/1/thumb/179?X-Plex-Token=SECRET", 320)!;
    assert.equal(out.includes("SECRET"), false);
    const path = new URLSearchParams(out.split("?")[1]).get("path")!;
    assert.equal(path.startsWith("/photo/:/transcode?"), true);
    const q = new URLSearchParams(path.split("?")[1]);
    assert.equal(q.get("width"), "320");
    assert.equal(q.get("url"), "/library/metadata/1/thumb/179");
  });

  it("adds ?w= to local artwork and leaves it alone without a width", () => {
    assert.equal(mediaImageSrc("/images/local/abc123def456/poster", 320), "/images/local/abc123def456/poster?w=320");
    assert.equal(mediaImageSrc("/images/local/abc123def456/poster"), "/images/local/abc123def456/poster");
  });

  it("does not transcode paths that are not Plex artwork", () => {
    const out = mediaImageSrc("http://plex.lab.test:32400/photo/:/transcode?width=300&X-Plex-Token=t", 160)!;
    assert.equal(new URLSearchParams(out.split("?")[1]).get("path"), "/photo/:/transcode?width=300");
  });

  it("sizes /images/plex links the API already returns, keeping the host", () => {
    const link = "http://tfs.lan:8247/images/plex?origin=http%3A%2F%2Fplex%3A32400&path=%2Flibrary%2Fmetadata%2F20%2Fthumb%2F179";
    const out = mediaImageSrc(link, 320)!;
    assert.equal(out.startsWith("http://tfs.lan:8247/images/plex?"), true);
    const q = new URLSearchParams(out.split("?")[1]);
    assert.equal(q.get("origin"), "http://plex:32400");
    assert.equal(q.get("path"), "/photo/:/transcode?width=320&height=640&upscale=0&url=%2Flibrary%2Fmetadata%2F20%2Fthumb%2F179");
    const rel = mediaImageSrc("/images/plex?origin=http%3A%2F%2Fplex%3A32400&path=%2Flibrary%2Fmetadata%2F20%2Fart", 1280)!;
    assert.equal(rel.startsWith("/images/plex?"), true);
    assert.equal(new URLSearchParams(rel.split("?")[1]).get("path")!.includes("width=1280"), true);
  });

  it("leaves signed /images/plex links and non-artwork paths unchanged", () => {
    const signed = "/images/plex?origin=http%3A%2F%2Fplex%3A32400&path=%2Flibrary%2Fmetadata%2F20%2Fthumb&sig=abc";
    assert.equal(mediaImageSrc(signed, 320), signed);
    assert.equal(mediaImageSrc("/images/plex?origin=a&path=b", 320), "/images/plex?origin=a&path=b");
  });
});
