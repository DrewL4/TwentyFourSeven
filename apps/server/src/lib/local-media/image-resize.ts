import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Small copies of local artwork for the Library grid and episode lists. A
 * Youtarr thumbnail or fanart.jpg can be several MB; a 320 px WebP is ~15 KB.
 * Copies are kept on disk (never in memory) keyed by file, size, time and
 * width, so each is made once. sharp ships with Next.js; without it the
 * original file is served.
 */

/** Widths the routes accept (anything else snaps to the next one up). */
export const IMAGE_WIDTHS = [160, 320, 480, 780, 1280] as const;

export function snapWidth(raw: string | null): number | null {
  const n = Number(raw);
  if (!raw || !Number.isFinite(n) || n <= 0) return null;
  return IMAGE_WIDTHS.find((w) => w >= n) ?? IMAGE_WIDTHS[IMAGE_WIDTHS.length - 1];
}

const CACHE_DIR = process.env.TFS_IMAGE_CACHE_DIR || path.join(tmpdir(), "tfs-image-cache");
/** Rough cap; the oldest copies are removed past it. */
const CACHE_MAX_BYTES = Math.max(50, Number(process.env.TFS_IMAGE_CACHE_MB) || 512) * 1024 * 1024;

type Sharp = (input: Buffer) => { rotate: () => any; resize: (o: object) => any };
let sharpLoad: Promise<Sharp | null> | null = null;
function loadSharp(): Promise<Sharp | null> {
  sharpLoad ??= import("sharp")
    .then((m) => ((m as { default?: Sharp }).default ?? (m as unknown as Sharp)))
    .catch(() => null);
  return sharpLoad;
}

let written = 0;
async function pruneCache(): Promise<void> {
  try {
    const names = await fs.readdir(CACHE_DIR);
    const files = await Promise.all(
      names.map(async (n) => {
        const st = await fs.stat(path.join(CACHE_DIR, n)).catch(() => null);
        return st ? { n, size: st.size, t: st.atimeMs || st.mtimeMs } : null;
      }),
    );
    const list = files.filter((f): f is { n: string; size: number; t: number } => !!f).sort((a, b) => a.t - b.t);
    let total = list.reduce((s, f) => s + f.size, 0);
    for (const f of list) {
      if (total <= CACHE_MAX_BYTES) break;
      await fs.unlink(path.join(CACHE_DIR, f.n)).catch(() => undefined);
      total -= f.size;
    }
  } catch {
    // cache dir missing: nothing to prune
  }
}

export type ImageOut = { body: Buffer; type: string; etag: string };

/** The image at `filePath`, resized to `width` when asked and sharp is present. */
export async function localImage(filePath: string, type: string, stat: { size: number; mtimeMs: number }, width: number | null): Promise<ImageOut> {
  const etag = `"${createHash("sha1").update(`${filePath}|${stat.size}|${Math.floor(stat.mtimeMs)}|${width ?? 0}`).digest("hex").slice(0, 20)}"`;
  if (!width || type === "image/gif") return { body: await fs.readFile(filePath), type, etag };
  const cached = path.join(CACHE_DIR, `${etag.slice(1, -1)}.webp`);
  try {
    return { body: await fs.readFile(cached), type: "image/webp", etag };
  } catch {
    // not made yet
  }
  const original = await fs.readFile(filePath);
  const sharp = await loadSharp();
  if (!sharp) return { body: original, type, etag };
  try {
    const out: Buffer = await sharp(original).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
    await fs.mkdir(CACHE_DIR, { recursive: true });
    await fs.writeFile(cached, out);
    written += out.length;
    if (written > 32 * 1024 * 1024) {
      written = 0;
      void pruneCache();
    }
    return { body: out, type: "image/webp", etag };
  } catch {
    return { body: original, type, etag };
  }
}
