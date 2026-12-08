import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ensureSettingsRow } from "./settings-bootstrap";

function fakeDb(o: { row?: boolean; users?: number; channels?: number }) {
  const created: any[] = [];
  return {
    created,
    db: {
      settings: {
        findUnique: async () => (o.row ? { id: "singleton" } : null),
        create: async (args: any) => void created.push(args.data),
      },
      user: { count: async () => o.users ?? 0 },
      channel: { count: async () => o.channels ?? 0 },
    },
  };
}

describe("home network without a key: starting value", () => {
  it("a brand-new install starts with it OFF", async () => {
    const f = fakeDb({});
    assert.equal(await ensureSettingsRow(f.db), "created-new");
    assert.deepEqual(f.created, [{ id: "singleton", allowLanWithoutKey: false }]);
  });
  it("an existing install without a settings row keeps it ON (players keep working)", async () => {
    for (const o of [{ users: 3 }, { channels: 2 }]) {
      const f = fakeDb(o);
      assert.equal(await ensureSettingsRow(f.db), "created-existing");
      assert.deepEqual(f.created, [{ id: "singleton", allowLanWithoutKey: true }]);
    }
  });
  it("an install with settings is never touched", async () => {
    const f = fakeDb({ row: true, users: 3 });
    assert.equal(await ensureSettingsRow(f.db), "exists");
    assert.deepEqual(f.created, []);
  });
});
