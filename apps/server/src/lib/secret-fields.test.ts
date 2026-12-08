import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createCipheriv, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

// Secret columns are sealed at rest and read back as plain values; the startup migration seals
// old rows once and never twice.
const dir = mkdtempSync(path.join(tmpdir(), "tfs-secretfields-"));
process.env.DATABASE_URL = `file:${path.join(dir, "t.db")}`;
process.env.TFS_DATA_KEY_FILE = path.join(dir, ".tfs_data_key");
delete process.env.TFS_ENCRYPTION_KEY;

let prisma: typeof import("./prisma").prisma;
let raw: typeof import("./prisma").rawPrisma;
let resealStoredSecrets: typeof import("./secret-migration").resealStoredSecrets;
let runSecretMigration: typeof import("./secret-migration").runSecretMigration;

before(async () => {
  execFileSync("npx", ["prisma", "db", "push", "--schema", "./prisma/schema", "--skip-generate"], {
    cwd: path.resolve(__dirname, "../.."),
    env: process.env,
    stdio: "ignore",
  });
  ({ prisma, rawPrisma: raw } = await import("./prisma"));
  ({ resealStoredSecrets, runSecretMigration } = await import("./secret-migration"));
});

after(async () => {
  await prisma?.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await raw.mediaLibrary.deleteMany({});
  await raw.mediaServer.deleteMany({});
  await raw.plexSettings.deleteMany({});
  await raw.settings.deleteMany({});
  await raw.setting.deleteMany({});
  await raw.user.deleteMany({});
});

const SEALED = /^enc\.v1\./;

function legacyCbc(plain: string) {
  const iv = randomBytes(16);
  const c = createCipheriv("aes-256-cbc", Buffer.from("twentyfourseven-secret-key-12345"), iv);
  return iv.toString("hex") + ":" + c.update(plain, "utf8", "hex") + c.final("hex");
}

describe("secret fields at rest", () => {
  it("seals media server tokens on write and opens them on read, nested includes too", async () => {
    const s = await prisma.mediaServer.create({ data: { name: "p", url: "http://plex", token: "plex-tok" } });
    assert.equal(s.token, "plex-tok");
    assert.match((await raw.mediaServer.findUnique({ where: { id: s.id } }))!.token!, SEALED);
    await prisma.mediaLibrary.create({ data: { name: "Movies", key: "1", type: "MOVIE", serverId: s.id } });
    const lib = await prisma.mediaLibrary.findFirst({ include: { server: true } });
    assert.equal(lib!.server.token, "plex-tok");
    const only = await prisma.mediaServer.findFirst({ select: { token: true } });
    assert.equal(only!.token, "plex-tok");
    await prisma.mediaServer.update({ where: { id: s.id }, data: { token: "new-tok" } });
    assert.match((await raw.mediaServer.findFirst())!.token!, SEALED);
    assert.equal((await prisma.mediaServer.findFirst())!.token, "new-tok");
  });

  it("seals only the secret setting rows", async () => {
    await prisma.setting.upsert({ where: { key: "watchtower_api_token" }, create: { key: "watchtower_api_token", value: "app-tok" }, update: { value: "app-tok" } });
    await prisma.setting.create({ data: { key: "watchtower_url", value: "http://wt" } });
    await prisma.setting.upsert({ where: { key: "plex_webhook_token" }, create: { key: "plex_webhook_token", value: "hook" }, update: {} });
    await prisma.setting.upsert({ where: { key: "watchtower_webhook_secret" }, create: { key: "watchtower_webhook_secret", value: "s1" }, update: { value: "s1" } });
    await prisma.setting.upsert({ where: { key: "watchtower_webhook_secret" }, create: { key: "watchtower_webhook_secret", value: "s2" }, update: { value: "s2" } });
    const rows = new Map((await raw.setting.findMany()).map((r) => [r.key, r.value]));
    assert.match(rows.get("watchtower_api_token")!, SEALED);
    assert.match(rows.get("plex_webhook_token")!, SEALED);
    assert.match(rows.get("watchtower_webhook_secret")!, SEALED);
    assert.equal(rows.get("watchtower_url"), "http://wt");
    const read = await prisma.setting.findMany({ where: { key: { in: ["watchtower_api_token", "watchtower_webhook_secret"] } } });
    assert.deepEqual(new Map(read.map((r) => [r.key, r.value])), new Map([["watchtower_api_token", "app-tok"], ["watchtower_webhook_secret", "s2"]]));
    const one = await prisma.setting.findUnique({ where: { key: "plex_webhook_token" }, select: { value: true } });
    assert.equal(one!.value, "hook");
  });

  it("seals the TMDB key, the WatchTower password and the Plex settings token", async () => {
    await prisma.settings.create({ data: { id: "singleton", tmdbApiKey: "tmdb", watchTowerPassword: "pw" } });
    await prisma.plexSettings.create({ data: { id: "singleton", settingsId: "singleton", token: "pt" } });
    const r = (await raw.settings.findUnique({ where: { id: "singleton" } }))!;
    assert.match(r.tmdbApiKey, SEALED);
    assert.match(r.watchTowerPassword, SEALED);
    assert.match((await raw.plexSettings.findFirst())!.token, SEALED);
    const s = await prisma.settings.findUnique({ where: { id: "singleton" }, include: { plexSettings: true } });
    assert.equal(s!.tmdbApiKey, "tmdb");
    assert.equal(s!.watchTowerPassword, "pw");
    assert.equal(s!.plexSettings!.token, "pt");
    assert.equal((await prisma.settings.findFirst())!.watchTowerUrl, "", "other columns untouched");
  });
});

describe("startup migration", () => {
  async function seedLegacy() {
    await raw.mediaServer.create({ data: { id: "ms1", name: "p", url: "http://plex", token: "plain-plex" } });
    await raw.mediaServer.create({ data: { id: "ms2", name: "local", url: "", token: null } });
    await raw.settings.create({ data: { id: "singleton", tmdbApiKey: "plain-tmdb", watchTowerPassword: legacyCbc("old-wt-pass") } });
    await raw.plexSettings.create({ data: { id: "singleton", settingsId: "singleton", token: "" } });
    await raw.setting.createMany({
      data: [
        { key: "watchtower_api_token", value: "plain-app" },
        { key: "watchtower_webhook_secret", value: "plain-secret" },
        { key: "plex_webhook_token", value: "plain-hook" },
        { key: "watchtower_url", value: "http://wt" },
      ],
    });
  }

  it("reads plain and old AES-CBC values before the migration runs", async () => {
    await seedLegacy();
    assert.equal((await prisma.mediaServer.findUnique({ where: { id: "ms1" } }))!.token, "plain-plex");
    assert.equal((await prisma.settings.findFirst())!.watchTowerPassword, "old-wt-pass");
    assert.equal((await prisma.setting.findUnique({ where: { key: "watchtower_api_token" } }))!.value, "plain-app");
  });

  it("seals every old value once, and a second run changes nothing", async () => {
    await seedLegacy();
    const first = await resealStoredSecrets(raw);
    assert.deepEqual(first, { sealed: 6, failed: 0 });
    const snapshot = async () =>
      JSON.stringify([
        await raw.mediaServer.findMany({ orderBy: { id: "asc" }, select: { token: true } }),
        await raw.settings.findMany({ select: { tmdbApiKey: true, watchTowerPassword: true } }),
        await raw.plexSettings.findMany({ select: { token: true } }),
        await raw.setting.findMany({ orderBy: { key: "asc" }, select: { key: true, value: true } }),
      ]);
    const afterFirst = await snapshot();
    assert.deepEqual(await resealStoredSecrets(raw), { sealed: 0, failed: 0 });
    assert.equal(await snapshot(), afterFirst, "no double encryption");

    const ms = await raw.mediaServer.findUnique({ where: { id: "ms1" } });
    assert.match(ms!.token!, SEALED);
    assert.equal((await raw.mediaServer.findUnique({ where: { id: "ms2" } }))!.token, null);
    assert.equal((await raw.plexSettings.findFirst())!.token, "");
    const s = (await raw.settings.findFirst())!;
    assert.match(s.tmdbApiKey, SEALED);
    assert.match(s.watchTowerPassword, SEALED);
    assert.equal((await raw.setting.findUnique({ where: { key: "watchtower_url" } }))!.value, "http://wt");

    assert.equal((await prisma.mediaServer.findUnique({ where: { id: "ms1" } }))!.token, "plain-plex");
    assert.equal((await prisma.settings.findFirst())!.watchTowerPassword, "old-wt-pass");
    assert.equal((await prisma.settings.findFirst())!.tmdbApiKey, "plain-tmdb");
    for (const [key, value] of [["watchtower_api_token", "plain-app"], ["watchtower_webhook_secret", "plain-secret"], ["plex_webhook_token", "plain-hook"]]) {
      assert.match((await raw.setting.findUnique({ where: { key } }))!.value, SEALED);
      assert.equal((await prisma.setting.findUnique({ where: { key } }))!.value, value);
    }
  });

  it("leaves values it cannot open alone and counts them", async () => {
    await raw.setting.create({ data: { key: "watchtower_api_token", value: "enc.v1.deadbeef.AAAA.BBBB.CCCC" } });
    assert.deepEqual(await resealStoredSecrets(raw), { sealed: 0, failed: 1 }, "sealed with an unknown key: left alone");
    assert.equal((await raw.setting.findUnique({ where: { key: "watchtower_api_token" } }))!.value, "enc.v1.deadbeef.AAAA.BBBB.CCCC");
    await raw.settings.create({ data: { id: "singleton", watchTowerPassword: "00112233445566778899aabbccddeeff:00" } });
    assert.deepEqual(await resealStoredSecrets(raw), { sealed: 0, failed: 2 });
    assert.equal((await raw.settings.findFirst())!.watchTowerPassword, "00112233445566778899aabbccddeeff:00");
  });

  it("clears the old placeholder password on WatchTower-synced users", async () => {
    const now = new Date();
    await raw.user.create({ data: { id: "u1", name: "a", email: "a@x.test", emailVerified: true, createdAt: now, updatedAt: now, password: "watchtower_sso_123" } });
    await runSecretMigration(raw);
    assert.equal((await raw.user.findUnique({ where: { id: "u1" } }))!.password, null);
  });
});
