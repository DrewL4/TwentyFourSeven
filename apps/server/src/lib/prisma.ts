import { PrismaClient } from "../../prisma/generated/client";
import { secretFieldsExtension } from "./secret-fields";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  rawPrisma: PrismaClient | undefined;
  sqlitePragmasInitialized?: boolean;
};

// One client (one query engine, one connection pool) per process. Next bundles this module into
// several server bundles (routes, instrumentation), so a module-level `new PrismaClient()` ran once per
// bundle; keep the instance on globalThis in every environment so all copies share it.
// `rawPrisma` sees stored values as written (sealed secrets); only the secret migration uses it.
export const rawPrisma = (globalForPrisma.rawPrisma ??= new PrismaClient());
// Everyone else gets secret columns opened on read and sealed on write (lib/secret-fields.ts).
// The extension only overrides existing fields, so the client keeps the PrismaClient type.
export const prisma = (globalForPrisma.prisma ??= rawPrisma.$extends(secretFieldsExtension) as unknown as PrismaClient);

/** Enable WAL for concurrent reads during XMLTV / UI access */
export async function initSqlitePragmas(): Promise<void> {
  if (globalForPrisma.sqlitePragmasInitialized) {
    return;
  }
  const url = process.env.DATABASE_URL ?? "";
  if (!url.startsWith("file:")) {
    globalForPrisma.sqlitePragmasInitialized = true;
    return;
  }
  // Many PRAGMAs return a row on SQLite; use $queryRawUnsafe (not $executeRawUnsafe).
  const pragma = (sql: string) => prisma.$queryRawUnsafe(sql);
  await pragma("PRAGMA journal_mode=WAL;");
  await pragma("PRAGMA synchronous=NORMAL;");
  await pragma("PRAGMA cache_size=-64000;");
  await pragma("PRAGMA mmap_size=268435456;");
  await pragma("PRAGMA temp_store=MEMORY;");
  globalForPrisma.sqlitePragmasInitialized = true;
} 