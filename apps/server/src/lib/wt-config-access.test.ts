import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { allowsAnonymousSetup, checkHubPush } from "./wt-config-access";

function fakeDb(users: number, keys: string[]) {
  return {
    user: { count: async () => users },
    setting: { count: async ({ where }: { where: { key: { in: string[] } } }) => keys.filter((k) => where.key.in.includes(k)).length },
  };
}

describe("save-config: who may set up WatchTower without signing in", () => {
  it("only a brand-new install (no users, nothing set up)", async () => {
    assert.equal(await allowsAnonymousSetup(fakeDb(0, [])), true);
    assert.equal(await allowsAnonymousSetup(fakeDb(0, ["watchtower_url"])), true, "an address alone is not a setup");
  });
  it("not once any user exists", async () => {
    assert.equal(await allowsAnonymousSetup(fakeDb(1, [])), false);
  });
  it("not once WatchTower is set up, by hand or by a WatchTower push (the hole: no watchtower_configured_at)", async () => {
    for (const marker of ["watchtower_configured_at", "watchtower_api_token", "watchtower_hub_managed"]) {
      assert.equal(await allowsAnonymousSetup(fakeDb(0, [marker])), false, marker);
    }
    assert.equal(await allowsAnonymousSetup(fakeDb(5, ["watchtower_api_token", "watchtower_url"])), false);
  });
});

describe("apply-config: who may push WatchTower settings", () => {
  const never = async () => {
    throw new Error("must not ask WatchTower");
  };

  it("first push with nothing stored sets it up", async () => {
    assert.deepEqual(await checkHubPush({ userCount: 0, presented: "t1", storedToken: null, storedUrl: null, validateWithStoredWatchTower: never }), { ok: true });
  });

  it("needs a token in the header", async () => {
    assert.equal((await checkHubPush({ userCount: 0, presented: "", storedToken: null, storedUrl: null, validateWithStoredWatchTower: never })).ok, false);
  });

  it("accepts the stored token", async () => {
    assert.deepEqual(await checkHubPush({ userCount: 0, presented: "stored", storedToken: "stored", storedUrl: null, validateWithStoredWatchTower: never }), { ok: true });
  });

  it("refuses a made-up token even when the body carries the same one (the old bypass)", async () => {
    const asked: string[] = [];
    const res = await checkHubPush({
      userCount: 0,
      presented: "attacker",
      storedToken: "stored",
      storedUrl: "http://real-wt",
      validateWithStoredWatchTower: async (url) => {
        asked.push(url);
        return false;
      },
    });
    assert.deepEqual(res, { ok: false, reason: "Invalid hub token" });
    assert.deepEqual(asked, ["http://real-wt"], "only the stored WatchTower is asked, never the address in the request");
  });

  it("accepts a new token that the stored WatchTower confirms (WatchTower made new app tokens)", async () => {
    const res = await checkHubPush({ userCount: 0, presented: "rotated", storedToken: "stored", storedUrl: "http://real-wt", validateWithStoredWatchTower: async () => true });
    assert.deepEqual(res, { ok: true });
  });

  it("trust on first use only on a brand-new install: once users exist, a push with no stored token is refused", async () => {
    const res = await checkHubPush({ userCount: 2, presented: "t1", storedToken: null, storedUrl: null, validateWithStoredWatchTower: never });
    assert.equal(res.ok, false);
  });

  it("users but no token: only a token the already-stored WatchTower confirms", async () => {
    const asked: string[] = [];
    const ok = await checkHubPush({
      userCount: 2,
      presented: "t1",
      storedToken: null,
      storedUrl: "http://real-wt",
      validateWithStoredWatchTower: async (url) => {
        asked.push(url);
        return true;
      },
    });
    assert.deepEqual(ok, { ok: true });
    assert.deepEqual(asked, ["http://real-wt"]);
    const no = await checkHubPush({ userCount: 2, presented: "t1", storedToken: null, storedUrl: "http://real-wt", validateWithStoredWatchTower: async () => false });
    assert.equal(no.ok, false);
  });

  it("re-connecting a linked install still works with the stored token, whatever the user count", async () => {
    assert.deepEqual(await checkHubPush({ userCount: 9, presented: "stored", storedToken: "stored", storedUrl: "http://real-wt", validateWithStoredWatchTower: never }), { ok: true });
  });

  it("refuses when the stored WatchTower cannot be reached, or the stored token cannot be read", async () => {
    const down = async () => {
      throw new Error("ECONNREFUSED");
    };
    assert.equal((await checkHubPush({ userCount: 0, presented: "x", storedToken: "stored", storedUrl: "http://real-wt", validateWithStoredWatchTower: down })).ok, false);
    assert.equal((await checkHubPush({ userCount: 0, presented: "x", storedToken: "", storedUrl: null, validateWithStoredWatchTower: never })).ok, false);
  });
});
