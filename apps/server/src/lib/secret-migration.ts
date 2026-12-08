import { needsReseal, openSecret, sealSecret, type OpenOptions } from "./secret-box";
import { SECRET_SETTING_KEYS } from "./secret-fields";

export type ResealCounts = { sealed: number; failed: number };

/** The parts of the raw (not extended) Prisma client the migration uses. */
type RawDb = {
  mediaServer: {
    findMany(args: { select: { id: true; token: true } }): Promise<{ id: string; token: string | null }[]>;
    update(args: { where: { id: string }; data: { token: string } }): Promise<unknown>;
  };
  plexSettings: {
    findMany(args: { select: { id: true; token: true } }): Promise<{ id: string; token: string }[]>;
    update(args: { where: { id: string }; data: { token: string } }): Promise<unknown>;
  };
  settings: {
    findMany(args: { select: { id: true; tmdbApiKey: true; watchTowerPassword: true } }): Promise<
      { id: string; tmdbApiKey: string; watchTowerPassword: string }[]
    >;
    update(args: { where: { id: string }; data: Record<string, string> }): Promise<unknown>;
  };
  setting: {
    findMany(args: { where: { key: { in: string[] } }; select: { key: true; value: true } }): Promise<{ key: string; value: string }[]>;
    update(args: { where: { key: string }; data: { value: string } }): Promise<unknown>;
  };
  user: {
    updateMany(args: { where: { password: { startsWith: string } }; data: { password: null } }): Promise<{ count: number }>;
  };
};

/** The new stored value, or null when nothing needs writing (or the old value cannot be opened). */
function reseal(value: string | null | undefined, counts: ResealCounts, opts: OpenOptions = {}): string | null {
  if (!needsReseal(value, opts)) return null;
  const plain = openSecret(value, opts);
  if (plain == null) {
    counts.failed++;
    return null;
  }
  counts.sealed++;
  return sealSecret(plain);
}

/**
 * Seal every stored secret that is still plain text, old AES-CBC, or sealed with an older key.
 * Safe to run on every start: sealed values are left alone, so nothing is encrypted twice.
 * Values that cannot be opened are left as they are and counted as failed.
 */
export async function resealStoredSecrets(db: RawDb): Promise<ResealCounts> {
  const counts: ResealCounts = { sealed: 0, failed: 0 };

  for (const row of await db.mediaServer.findMany({ select: { id: true, token: true } })) {
    const next = reseal(row.token, counts);
    if (next) await db.mediaServer.update({ where: { id: row.id }, data: { token: next } });
  }
  for (const row of await db.plexSettings.findMany({ select: { id: true, token: true } })) {
    const next = reseal(row.token, counts);
    if (next) await db.plexSettings.update({ where: { id: row.id }, data: { token: next } });
  }
  for (const row of await db.settings.findMany({ select: { id: true, tmdbApiKey: true, watchTowerPassword: true } })) {
    const data: Record<string, string> = {};
    const tmdb = reseal(row.tmdbApiKey, counts);
    if (tmdb) data.tmdbApiKey = tmdb;
    const wtPassword = reseal(row.watchTowerPassword, counts, { legacyCbc: true });
    if (wtPassword) data.watchTowerPassword = wtPassword;
    if (Object.keys(data).length) await db.settings.update({ where: { id: row.id }, data });
  }
  const rows = await db.setting.findMany({ where: { key: { in: [...SECRET_SETTING_KEYS] } }, select: { key: true, value: true } });
  for (const row of rows) {
    const next = reseal(row.value, counts);
    if (next) await db.setting.update({ where: { key: row.key }, data: { value: next } });
  }
  return counts;
}

/** Startup hook: logs counts only, never values. A failure here never stops the app. */
export async function runSecretMigration(db: RawDb): Promise<void> {
  try {
    const { sealed, failed } = await resealStoredSecrets(db);
    // Old WatchTower syncs put a fake "password" on the user row; sign-in never used it.
    await db.user.updateMany({ where: { password: { startsWith: "watchtower_sso_" } }, data: { password: null } });
    if (sealed || failed) {
      console.log(`[secret-box] Stored secrets: ${sealed} sealed now${failed ? `, ${failed} could not be opened (left as they were)` : ""}`);
    }
  } catch (error) {
    console.error("[secret-box] Could not seal stored secrets:", error instanceof Error ? error.message : "error");
  }
}
