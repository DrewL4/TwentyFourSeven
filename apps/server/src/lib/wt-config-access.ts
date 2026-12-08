import { integrationTokenMatches } from "./integration-token";

/** Any of these rows means WatchTower was set up already (by hand or by a WatchTower push). */
export const WT_CONFIGURED_MARKERS = ["watchtower_configured_at", "watchtower_api_token", "watchtower_hub_managed"] as const;

type SetupDb = {
  user: { count(): Promise<number> };
  setting: { count(args: { where: { key: { in: string[] } } }): Promise<number> };
};

/**
 * First-time setup without signing in is allowed only on a brand-new install: no users yet
 * and WatchTower not set up. Everything else needs an admin.
 */
export async function allowsAnonymousSetup(db: SetupDb): Promise<boolean> {
  if ((await db.user.count()) > 0) return false;
  const markers = await db.setting.count({ where: { key: { in: [...WT_CONFIGURED_MARKERS] } } });
  return markers === 0;
}

export type HubPushCheck = { ok: true } | { ok: false; reason: string };

type HubPushInput = {
  /** Token in the Authorization header. */
  presented: string;
  /** The stored app token: null when no token row exists, "" when one exists but cannot be read. */
  storedToken: string | null;
  storedUrl: string | null | undefined;
  /** Users in TwentyFourSeven: trust on first use only while there are none. */
  userCount: number;
  /** Asks the STORED WatchTower whether a token is one of its app tokens (for token rotation). */
  validateWithStoredWatchTower: (url: string, token: string) => Promise<boolean>;
};

/**
 * Who may push WatchTower settings (apply-config):
 * - brand-new install (no token stored AND no users yet): the first push sets it up
 *   (trust on first use: WatchTower's Connect button on a fresh install);
 * - no token stored but users exist: only a token that the WatchTower address we already
 *   have (the one sign-in uses) confirms; with no stored address, an Admin connects in Settings;
 * - a token stored: the caller must present it (constant-time compare), or a token that the
 *   WatchTower we are already linked to confirms (WatchTower made new app tokens).
 * The address and token in the request body are never trusted to vouch for themselves.
 */
export async function checkHubPush(input: HubPushInput): Promise<HubPushCheck> {
  if (!input.presented) return { ok: false, reason: "Token authentication required" };
  if (input.storedToken === null && input.userCount === 0) return { ok: true };
  if (input.storedToken !== null && integrationTokenMatches(input.presented, input.storedToken)) return { ok: true };
  if (input.storedUrl) {
    try {
      if (await input.validateWithStoredWatchTower(input.storedUrl, input.presented)) return { ok: true };
    } catch {
      /* unreachable WatchTower: refuse */
    }
  }
  if (input.storedToken === null && !input.storedUrl) {
    return { ok: false, reason: "TwentyFourSeven already has users. An Admin must connect WatchTower in TwentyFourSeven Settings first." };
  }
  return { ok: false, reason: "Invalid hub token" };
}
