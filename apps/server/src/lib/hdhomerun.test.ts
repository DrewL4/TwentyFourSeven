import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { HDHR_SETTINGS_MIGRATION_KEY, hdhrIdentity, migrateHdhrDefaults } from "./hdhomerun";

describe("discover.json identity from Settings → HDHomeRun", () => {
  it("uses the stored name, device id and tuner count", () => {
    assert.deepEqual(hdhrIdentity({ hdhrFriendlyName: "Den TV", hdhrDeviceId: "1a2b3c4d", hdhrTunerCount: 3 }), {
      friendlyName: "Den TV",
      deviceId: "1A2B3C4D",
      tunerCount: 3,
    });
  });
  it("blank, untouched or invalid values answer what discover.json always did", () => {
    const old = { friendlyName: "TwentyFourSeven", deviceId: "12345678", tunerCount: 6 };
    assert.deepEqual(hdhrIdentity(null), old);
    assert.deepEqual(hdhrIdentity({ hdhrFriendlyName: "My TV Server", hdhrDeviceId: "", hdhrTunerCount: 0 }), old);
    assert.deepEqual(hdhrIdentity({ hdhrFriendlyName: "  ", hdhrDeviceId: "not-hex!", hdhrTunerCount: 99 }), old);
  });
});

describe("one-time HDHomeRun settings migration", () => {
  function fake(row: { hdhrFriendlyName: string; hdhrTunerCount: number } | null, marker = false) {
    const updates: any[] = [];
    const markers: string[] = marker ? [HDHR_SETTINGS_MIGRATION_KEY] : [];
    return {
      updates,
      markers,
      db: {
        setting: {
          findUnique: async (a: any) => (markers.includes(a.where.key) ? { key: a.where.key } : null),
          create: async (a: any) => void markers.push(a.data.key),
        },
        settings: {
          findUnique: async () => row,
          update: async (a: any) => void updates.push(a.data),
        },
      },
    };
  }
  it("untouched defaults become the old discover.json answer, so DVRs see no change", async () => {
    const f = fake({ hdhrFriendlyName: "My TV Server", hdhrTunerCount: 1 });
    assert.equal(await migrateHdhrDefaults(f.db), true);
    assert.deepEqual(f.updates, [{ hdhrTunerCount: 6, hdhrFriendlyName: "TwentyFourSeven" }]);
    assert.deepEqual(f.markers, [HDHR_SETTINGS_MIGRATION_KEY]);
  });
  it("values someone chose are kept", async () => {
    const f = fake({ hdhrFriendlyName: "Den TV", hdhrTunerCount: 4 });
    await migrateHdhrDefaults(f.db);
    assert.deepEqual(f.updates, []);
  });
  it("runs once", async () => {
    const f = fake({ hdhrFriendlyName: "My TV Server", hdhrTunerCount: 1 }, true);
    assert.equal(await migrateHdhrDefaults(f.db), false);
    assert.deepEqual(f.updates, []);
  });
});
