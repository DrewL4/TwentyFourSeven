import assert from "node:assert/strict";
import { createCipheriv, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import {
  dataKeyFilePath,
  isSealedSecret,
  needsReseal,
  openSecret,
  resetSecretKeysForTests,
  sealSecret,
} from "./secret-box";

const dir = mkdtempSync(path.join(tmpdir(), "tfs-secretbox-"));
const keyFile = path.join(dir, ".tfs_data_key");
const saved = { file: process.env.TFS_DATA_KEY_FILE, env: process.env.TFS_ENCRYPTION_KEY };

function useKeyFile() {
  process.env.TFS_DATA_KEY_FILE = keyFile;
  delete process.env.TFS_ENCRYPTION_KEY;
  resetSecretKeysForTests();
}

function legacyCbc(plain: string, key = "twentyfourseven-secret-key-12345") {
  const iv = randomBytes(16);
  const c = createCipheriv("aes-256-cbc", Buffer.from(key), iv);
  return iv.toString("hex") + ":" + c.update(plain, "utf8", "hex") + c.final("hex");
}

beforeEach(() => {
  rmSync(keyFile, { force: true });
  useKeyFile();
});

after(() => {
  process.env.TFS_DATA_KEY_FILE = saved.file;
  if (saved.env === undefined) delete process.env.TFS_ENCRYPTION_KEY;
  else process.env.TFS_ENCRYPTION_KEY = saved.env;
  resetSecretKeysForTests();
  rmSync(dir, { recursive: true, force: true });
});

describe("secret-box", () => {
  it("seals to enc.v1.<kid>.<iv>.<tag>.<ct> and opens again, never in the clear", () => {
    const sealed = sealSecret("plex-token-123");
    assert.match(sealed, /^enc\.v1\.[0-9a-f]{8}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    assert.ok(!sealed.includes("plex-token-123"));
    assert.equal(openSecret(sealed), "plex-token-123");
    assert.notEqual(sealSecret("plex-token-123"), sealed, "random IV");
  });

  it("creates the key file once with mode 600 and reuses it", () => {
    const sealed = sealSecret("a");
    assert.equal(statSync(keyFile).mode & 0o777, 0o600);
    const first = readFileSync(keyFile, "utf8");
    resetSecretKeysForTests(); // a restart
    assert.equal(openSecret(sealed), "a");
    sealSecret("b");
    assert.equal(readFileSync(keyFile, "utf8"), first);
  });

  it("keeps empty values empty and does not seal twice", () => {
    assert.equal(sealSecret(""), "");
    const sealed = sealSecret("x");
    assert.equal(sealSecret(sealed), sealed);
    assert.equal(openSecret(""), "");
    assert.equal(openSecret(null), null);
  });

  it("reads values written before sealing existed (plain text)", () => {
    assert.equal(openSecret("legacy-plain-token"), "legacy-plain-token");
    assert.equal(needsReseal("legacy-plain-token"), true);
    assert.equal(needsReseal(""), false);
    assert.equal(needsReseal(sealSecret("x")), false);
  });

  it("opens the old AES-CBC WatchTower password only when asked", () => {
    const old = legacyCbc("wt-pass");
    assert.equal(openSecret(old, { legacyCbc: true }), "wt-pass");
    assert.equal(openSecret(old), old, "other columns treat it as plain text");
    assert.equal(needsReseal(old, { legacyCbc: true }), true);
    assert.equal(openSecret(legacyCbc("p", "0123456789abcdef0123456789abcdef"), { legacyCbc: true }), null);
  });

  it("returns null for tampered values and values sealed with another key", () => {
    const sealed = sealSecret("tok");
    const parts = sealed.split(".");
    parts[5] = Buffer.from("zzz").toString("base64url");
    assert.equal(openSecret(parts.join(".")), null);
    writeFileSync(keyFile, "another-key\n");
    resetSecretKeysForTests();
    assert.equal(openSecret(sealed), null);
    assert.equal(isSealedSecret(sealed), true);
  });

  it("TFS_ENCRYPTION_KEY becomes the key; values from the old key file still open and need re-sealing", () => {
    const fromFile = sealSecret("file-sealed");
    process.env.TFS_ENCRYPTION_KEY = "env-supplied-key-material-0123456789";
    resetSecretKeysForTests();
    assert.equal(openSecret(fromFile), "file-sealed");
    assert.equal(needsReseal(fromFile), true);
    const fromEnv = sealSecret("env-sealed");
    assert.equal(needsReseal(fromEnv), false);
    assert.notEqual(fromEnv.split(".")[2], fromFile.split(".")[2], "different key id");
  });

  it("puts the key file next to the database by default", () => {
    assert.equal(dataKeyFilePath({ DATABASE_URL: "file:/app/database/production.db" }), "/app/database/.tfs_data_key");
    assert.equal(dataKeyFilePath({ DATABASE_URL: "file:./dev.db" }), "/app/database/.tfs_data_key");
    assert.equal(dataKeyFilePath({ TFS_DATA_KEY_FILE: "/x/k" }), "/x/k");
  });
});
