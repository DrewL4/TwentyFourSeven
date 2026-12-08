/** Fixed answer for HDHomeRun /lineup_status.json: no scan running, cable source. */
export function buildLineupStatus() {
  return {
    ScanInProgress: 0,
    ScanPossible: 1,
    Source: "Cable",
    SourceList: ["Cable"],
  };
}

/** What an untouched install has stored (the schema defaults); discover.json never used them before. */
const UNTOUCHED_NAME = "My TV Server";
export const HDHR_DEFAULTS = { friendlyName: "TwentyFourSeven", deviceId: "12345678", tunerCount: 6 } as const;

/**
 * Identity for /discover.json from Settings → HDHomeRun. Blank or invalid values fall back to
 * what discover.json always answered (TwentyFourSeven, 12345678, 6 tuners), so DVRs that
 * already know this tuner see the same device. DeviceID must be 8 hex digits.
 */
export function hdhrIdentity(s: { hdhrFriendlyName?: string | null; hdhrDeviceId?: string | null; hdhrTunerCount?: number | null } | null) {
  const name = (s?.hdhrFriendlyName || "").trim();
  const id = (s?.hdhrDeviceId || "").trim();
  const tuners = s?.hdhrTunerCount;
  return {
    friendlyName: name && name !== UNTOUCHED_NAME ? name.slice(0, 64) : HDHR_DEFAULTS.friendlyName,
    deviceId: /^[0-9a-f]{8}$/i.test(id) ? id.toUpperCase() : HDHR_DEFAULTS.deviceId,
    tunerCount: Number.isInteger(tuners) && (tuners as number) >= 1 && (tuners as number) <= 32 ? (tuners as number) : HDHR_DEFAULTS.tunerCount,
  };
}

type HdhrMigrateDb = {
  setting: {
    findUnique(args: { where: { key: string } }): Promise<unknown>;
    create(args: { data: { key: string; value: string } }): Promise<unknown>;
  };
  settings: {
    findUnique(args: { where: { id: string }; select: { hdhrFriendlyName: true; hdhrTunerCount: true } }): Promise<{ hdhrFriendlyName: string; hdhrTunerCount: number } | null>;
    update(args: { where: { id: string }; data: { hdhrFriendlyName?: string; hdhrTunerCount?: number } }): Promise<unknown>;
  };
};

export const HDHR_SETTINGS_MIGRATION_KEY = "hdhr_discover_settings_v1";

/**
 * Once per install: discover.json now uses the stored HDHomeRun settings, so values that were
 * only the untouched schema defaults (1 tuner, "My TV Server") become what discover.json has
 * always answered (6 tuners, "TwentyFourSeven"). Nothing changes for DVRs already set up.
 */
export async function migrateHdhrDefaults(db: HdhrMigrateDb): Promise<boolean> {
  if (await db.setting.findUnique({ where: { key: HDHR_SETTINGS_MIGRATION_KEY } })) return false;
  const row = await db.settings.findUnique({ where: { id: "singleton" }, select: { hdhrFriendlyName: true, hdhrTunerCount: true } });
  if (row) {
    const data: { hdhrFriendlyName?: string; hdhrTunerCount?: number } = {};
    if (row.hdhrTunerCount === 1) data.hdhrTunerCount = HDHR_DEFAULTS.tunerCount;
    if (row.hdhrFriendlyName === UNTOUCHED_NAME || !row.hdhrFriendlyName.trim()) data.hdhrFriendlyName = HDHR_DEFAULTS.friendlyName;
    if (Object.keys(data).length) await db.settings.update({ where: { id: "singleton" }, data });
  }
  await db.setting.create({ data: { key: HDHR_SETTINGS_MIGRATION_KEY, value: new Date().toISOString() } });
  return true;
}
