import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePlexFullMetadata, plexEpisodeExtraFields, plexExtraFields } from "./plex-metadata";

test("Plex sync keeps rating, tagline and release date", () => {
  assert.deepEqual(plexExtraFields({ rating: 7.44, audienceRating: 8.1, tagline: " Hi ", originallyAvailableAt: "2010-09-27" }), {
    rating: 8.1,
    tagline: "Hi",
    originallyAvailableAt: new Date("2010-09-27T00:00:00.000Z"),
  });
  assert.deepEqual(plexExtraFields({}), { rating: null, tagline: null, originallyAvailableAt: null });
  assert.equal(plexExtraFields({ rating: 7.44 }).rating, 7.4);
  assert.equal(plexExtraFields({ rating: 55 }).rating, null, "out-of-range values are dropped");
});

test("Plex episodes keep air date, rating, directors and writers", () => {
  assert.deepEqual(
    plexEpisodeExtraFields({ originallyAvailableAt: "1962-09-26", rating: 7, Director: [{ tag: "Richard Whorf" }], Writer: [{ tag: "Paul Henning" }] }),
    { airDate: new Date("1962-09-26T00:00:00.000Z"), rating: 7, directors: '["Richard Whorf"]', writers: '["Paul Henning"]' },
  );
  assert.deepEqual(plexEpisodeExtraFields({}), { airDate: null, rating: null, directors: null, writers: null });
});

test("full Plex record: whole cast with character names", () => {
  const full = parsePlexFullMetadata({
    MediaContainer: {
      Metadata: [
        {
          ratingKey: "1",
          key: "/library/metadata/1",
          title: "The Beverly Hillbillies",
          type: "show",
          studio: "CBS",
          contentRating: "TV-G",
          Genre: [{ tag: "Comedy" }, { tag: "Family" }, { tag: "Sitcom" }],
          Role: [{ tag: "Buddy Ebsen", role: "Jed Clampett" }, { tag: "Irene Ryan", role: "" }],
          Country: [{ tag: "USA" }],
          originallyAvailableAt: "1962-09-26",
        },
      ],
    },
  });
  assert.ok(full);
  assert.deepEqual(full.genres, ["Comedy", "Family", "Sitcom"]);
  assert.deepEqual(full.cast, [{ name: "Buddy Ebsen", role: "Jed Clampett" }, { name: "Irene Ryan", role: null }]);
  assert.equal(full.studio, "CBS");
  assert.equal(full.originallyAvailableAt?.toISOString(), "1962-09-26T00:00:00.000Z");
  assert.equal(parsePlexFullMetadata({}), null);
});
