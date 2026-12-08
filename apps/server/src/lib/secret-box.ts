import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Encryption at rest for stored secrets (media server tokens, WatchTower app token and
 * webhook secret, Plex webhook token, TMDB key, the old WatchTower password).
 *
 * Format: `enc.v1.<kid>.<iv>.<tag>.<ciphertext>` (AES-256-GCM, base64url parts).
 * The data key lives in `.tfs_data_key` next to the database (made once, mode 600), or comes
 * from TFS_ENCRYPTION_KEY. It is NOT derived from BETTER_AUTH_SECRET, so changing the sign-in
 * secret never makes stored secrets unreadable. Values written before this (plain text, or the
 * old AES-CBC WatchTower password) are still read, and the startup migration re-seals them.
 */

export const SEALED_PREFIX = "enc.v1.";
const KEY_FILE_NAME = ".tfs_data_key";

type DataKey = { kid: string; key: Buffer };
type Keyring = { primary: DataKey; all: DataKey[] };

const globalKeys = globalThis as unknown as { __tfsSecretKeyring?: Keyring | null };

function deriveKey(material: string): DataKey {
  const key = createHash("sha256").update(`tfs-data-key-v1\0${material}`).digest();
  const kid = createHash("sha256").update("kid\0").update(key).digest("hex").slice(0, 8);
  return { kid, key };
}

/** Where the data key file lives: TFS_DATA_KEY_FILE, else next to a file: DATABASE_URL, else /app/database. */
export function dataKeyFilePath(env: Record<string, string | undefined> = process.env): string {
  if (env.TFS_DATA_KEY_FILE) return env.TFS_DATA_KEY_FILE;
  const url = env.DATABASE_URL || "";
  if (url.startsWith("file:")) {
    const file = url.slice("file:".length).split("?")[0];
    if (path.isAbsolute(file)) return path.join(path.dirname(file), KEY_FILE_NAME);
  }
  return path.join("/app/database", KEY_FILE_NAME);
}

function readOrCreateKeyFile(file: string): string {
  try {
    const existing = fs.readFileSync(file, "utf8").trim();
    if (existing) return existing;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(file, randomBytes(32).toString("hex") + "\n", { mode: 0o600, flag: "wx" });
    console.log(`[secret-box] Created a new data key at ${file} (back up this file with the database)`);
  } catch (error) {
    // Another bundle in this process won the race: use its key.
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  return fs.readFileSync(file, "utf8").trim();
}

function loadKeyring(): Keyring {
  const file = dataKeyFilePath();
  const fromEnv = (process.env.TFS_ENCRYPTION_KEY || "").trim();
  if (fromEnv) {
    const primary = deriveKey(fromEnv);
    const all = [primary];
    // An existing key file still opens values sealed before the override was set.
    try {
      const old = fs.readFileSync(file, "utf8").trim();
      if (old) all.push(deriveKey(old));
    } catch {
      /* no key file: nothing older to open */
    }
    return { primary, all };
  }
  const primary = deriveKey(readOrCreateKeyFile(file));
  return { primary, all: [primary] };
}

function keyring(): Keyring {
  if (!globalKeys.__tfsSecretKeyring) globalKeys.__tfsSecretKeyring = loadKeyring();
  return globalKeys.__tfsSecretKeyring;
}

/** Tests only: forget the loaded keys so a new TFS_ENCRYPTION_KEY / key file is picked up. */
export function resetSecretKeysForTests(): void {
  globalKeys.__tfsSecretKeyring = null;
}

export function isSealedSecret(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(SEALED_PREFIX);
}

/** Seal a secret. Empty stays empty (means "not set"); an already sealed value is kept as is. */
export function sealSecret(plain: string): string {
  if (!plain || isSealedSecret(plain)) return plain;
  const { primary } = keyring();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", primary.key, iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return SEALED_PREFIX + [primary.kid, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

// The old WatchTower-password format (`<iv hex>:<ciphertext hex>`, AES-256-CBC). Read only, so
// installs upgraded from it keep working until the startup migration re-seals the row. This key is
// never used to write anything.
const LEGACY_CBC_KEY = "twentyfourseven-secret-key-12345";
const LEGACY_CBC_PATTERN = /^[0-9a-f]{32}:[0-9a-f]+$/i;

export function isLegacyCbc(value: string | null | undefined): boolean {
  return typeof value === "string" && LEGACY_CBC_PATTERN.test(value);
}

function openLegacyCbc(value: string): string | null {
  const [ivHex, body] = value.split(":");
  for (const material of [process.env.ENCRYPTION_KEY, LEGACY_CBC_KEY]) {
    if (!material || Buffer.byteLength(material) !== 32) continue;
    try {
      const decipher = createDecipheriv("aes-256-cbc", Buffer.from(material), Buffer.from(ivHex, "hex"));
      return decipher.update(body, "hex", "utf8") + decipher.final("utf8");
    } catch {
      /* try the next key */
    }
  }
  return null;
}

export type OpenOptions = { legacyCbc?: boolean };

/**
 * The plain secret. Values not sealed yet (plain text) are returned unchanged; null means
 * "sealed but cannot be opened" (wrong key, tampered, or a missing key file).
 */
export function openSecret(value: string, opts?: OpenOptions): string | null;
export function openSecret(value: string | null | undefined, opts?: OpenOptions): string | null;
export function openSecret(value: string | null | undefined, opts: OpenOptions = {}): string | null {
  if (value == null) return null;
  if (opts.legacyCbc && isLegacyCbc(value)) return openLegacyCbc(value);
  if (!isSealedSecret(value)) return value;
  const parts = value.slice(SEALED_PREFIX.length).split(".");
  if (parts.length !== 4) return null;
  const [kid, iv, tag, body] = parts;
  let ring: Keyring;
  try {
    ring = keyring();
  } catch {
    return null;
  }
  const key = ring.all.find((k) => k.kid === kid);
  if (!key) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key.key, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** True when a stored value should be (re)written: plain text, old CBC, or sealed with an older key. */
export function needsReseal(value: string | null | undefined, opts: OpenOptions = {}): boolean {
  if (!value) return false;
  if (!isSealedSecret(value)) return true;
  if (opts.legacyCbc && isLegacyCbc(value)) return true;
  const kid = value.slice(SEALED_PREFIX.length).split(".")[0];
  return kid !== keyring().primary.kid;
}
