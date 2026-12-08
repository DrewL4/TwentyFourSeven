import { Prisma } from "../../prisma/generated/client";
import { openSecret, sealSecret } from "./secret-box";

/** `setting` rows whose value is a secret. */
export const SECRET_SETTING_KEYS: ReadonlySet<string> = new Set([
  "watchtower_api_token",
  "watchtower_webhook_secret",
  "plex_webhook_token",
]);

/** Secret columns per model (Prisma model names). */
export const SECRET_COLUMNS = {
  mediaServer: ["token"],
  plexSettings: ["token"],
  settings: ["tmdbApiKey", "watchTowerPassword"],
} as const;

const WRITE_OPS = new Set(["create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert"]);

type Data = Record<string, unknown> | Record<string, unknown>[] | undefined;

function sealColumns(data: Data, columns: readonly string[]): void {
  if (!data) return;
  for (const row of Array.isArray(data) ? data : [data]) {
    for (const col of columns) {
      const v = row[col];
      if (typeof v === "string") row[col] = sealSecret(v);
      else if (v && typeof v === "object" && typeof (v as { set?: unknown }).set === "string") {
        (v as { set: string }).set = sealSecret((v as { set: string }).set);
      }
    }
  }
}

function sealSettingValue(key: unknown, data: Data): void {
  if (typeof key === "string" && SECRET_SETTING_KEYS.has(key)) sealColumns(data, ["value"]);
}

function sealWrite(model: string, operation: string, args: Record<string, any>): void {
  if (!WRITE_OPS.has(operation)) return;
  if (model === "Setting") {
    const whereKey = args.where?.key;
    if (operation === "upsert") {
      sealSettingValue(args.create?.key ?? whereKey, args.create);
      sealSettingValue(whereKey ?? args.create?.key, args.update);
    } else if (operation.startsWith("create")) {
      for (const row of Array.isArray(args.data) ? args.data : [args.data]) sealSettingValue(row?.key, row);
    } else {
      // update / updateMany: the key comes from the filter, or from the new data itself.
      const keys = typeof whereKey === "string" ? [whereKey] : Array.isArray(whereKey?.in) ? whereKey.in : [];
      if (keys.some((k: string) => SECRET_SETTING_KEYS.has(k)) || SECRET_SETTING_KEYS.has(args.data?.key)) {
        sealColumns(args.data, ["value"]);
      }
    }
    return;
  }
  const columns = (SECRET_COLUMNS as Record<string, readonly string[]>)[model.charAt(0).toLowerCase() + model.slice(1)];
  if (!columns) return;
  sealColumns(args.data, columns);
  sealColumns(args.create, columns);
  sealColumns(args.update, columns);
}

/**
 * Seals the secret columns on every write and opens them on every read (nested includes and
 * `select` too), so the rest of the app only ever sees plain values.
 */
export const secretFieldsExtension = Prisma.defineExtension({
  name: "tfs-secret-fields",
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        sealWrite(model, operation, args as Record<string, any>);
        return query(args);
      },
    },
  },
  result: {
    mediaServer: {
      token: { needs: { token: true }, compute: (r) => openSecret(r.token) },
    },
    plexSettings: {
      token: { needs: { token: true }, compute: (r) => openSecret(r.token) ?? "" },
    },
    settings: {
      tmdbApiKey: { needs: { tmdbApiKey: true }, compute: (r) => openSecret(r.tmdbApiKey) ?? "" },
      watchTowerPassword: {
        needs: { watchTowerPassword: true },
        compute: (r) => openSecret(r.watchTowerPassword, { legacyCbc: true }) ?? "",
      },
    },
    setting: {
      value: {
        needs: { key: true, value: true },
        compute: (r) => (SECRET_SETTING_KEYS.has(r.key) ? openSecret(r.value) ?? "" : r.value),
      },
    },
  },
});
