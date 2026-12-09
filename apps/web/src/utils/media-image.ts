/**
 * Plex artwork is stored as `http://<plex>/library/...?X-Plex-Token=...`.
 * Loading that straight into an <img> fails whenever the browser can't reach
 * the Plex address TwentyFourSeven uses (a Docker name, a LAN IP from outside,
 * plain http on an https page), and it hands the Plex token to every browser.
 * Route it through TwentyFourSeven's /images/plex proxy instead, which adds the
 * token on the server side. Other URLs are returned unchanged.
 *
 * `width` asks for a smaller copy: Plex's photo transcoder for Plex artwork,
 * `?w=` for local files (/images/local/...). Grids pass ~2x the tile width.
 */
const PLEX_ARTWORK_PATH = /^\/library\/(metadata|collections)\/\d+\/(thumb|art|composite)(\/\d+)?$/;

/** Plex artwork path -> its photo-transcoder path at `width` (unchanged when not artwork). */
function sizedPlexPath(pathWithQuery: string, width?: number): string {
  const pathname = pathWithQuery.split("?")[0];
  if (!width || !PLEX_ARTWORK_PATH.test(pathname)) return pathWithQuery;
  const w = Math.round(width);
  // Plex fits the image inside width x height keeping its aspect ratio; height 2x the width
  // never binds for posters or 16:9 thumbs, so the result is `width` wide.
  return `/photo/:/transcode?width=${w}&height=${w * 2}&upscale=0&url=${encodeURIComponent(pathname)}`;
}

function plexProxyLink(origin: string, pathWithQuery: string): string {
  return `/images/plex?origin=${encodeURIComponent(origin)}&path=${encodeURIComponent(pathWithQuery)}`;
}

export function mediaImageSrc(url?: string | null, width?: number): string | undefined {
  if (!url) return undefined;
  if (url.startsWith("/images/local/")) {
    if (!width) return url;
    return `${url}${url.includes("?") ? "&" : "?"}w=${Math.round(width)}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(url, "http://relative.invalid");
  } catch {
    return url;
  }
  // API responses already carry /images/plex links (tokens are scrubbed server-side).
  // Signed links (`sig`) are left alone: the signature covers the exact path.
  if (parsed.pathname === "/images/plex") {
    const origin = parsed.searchParams.get("origin");
    const path = parsed.searchParams.get("path");
    if (!width || !origin || !path || parsed.searchParams.has("sig")) return url;
    const sized = sizedPlexPath(path, width);
    if (sized === path) return url;
    const base = parsed.origin === "http://relative.invalid" ? "" : parsed.origin;
    return base + plexProxyLink(origin, sized);
  }
  if (parsed.origin === "http://relative.invalid") return url; // other relative paths
  if (!/^https?:$/.test(parsed.protocol) || !parsed.searchParams.has("X-Plex-Token")) {
    return url;
  }
  parsed.searchParams.delete("X-Plex-Token");
  return plexProxyLink(parsed.origin, sizedPlexPath(parsed.pathname + parsed.search, width));
}
