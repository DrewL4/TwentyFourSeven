type BootstrapDb = {
  settings: {
    findUnique(args: { where: { id: string }; select: { id: true } }): Promise<{ id: string } | null>;
    create(args: { data: { id: string; allowLanWithoutKey: boolean } }): Promise<unknown>;
  };
  user: { count(): Promise<number> };
  channel: { count(): Promise<number> };
};

/**
 * Make sure the settings row exists before anything else reads it.
 *
 * "Home network without a key" starts OFF on a brand-new install (no settings, users or
 * channels yet). An install that already has users or channels but somehow no settings row
 * keeps the old behavior (ON), so existing home-network players keep working. Installs that
 * already have a settings row are never changed here.
 */
export async function ensureSettingsRow(db: BootstrapDb): Promise<"exists" | "created-new" | "created-existing"> {
  if (await db.settings.findUnique({ where: { id: "singleton" }, select: { id: true } })) return "exists";
  const [users, channels] = await Promise.all([db.user.count(), db.channel.count()]);
  const existingInstall = users + channels > 0;
  await db.settings.create({ data: { id: "singleton", allowLanWithoutKey: existingInstall } });
  return existingInstall ? "created-existing" : "created-new";
}
