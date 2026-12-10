import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** Tailwind `md` (768px): the app's desktop breakpoint. */
export const DESKTOP_QUERY = "(min-width: 768px)";

/** Live media query; false during the static prerender and the first client paint. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const update = () => setMatches(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, [query]);
  return matches;
}

function buildUrl(searchParams: URLSearchParams, channelId: string | null) {
  const next = new URLSearchParams(searchParams.toString());
  next.delete("channel");
  if (channelId) next.set("channelId", channelId);
  else next.delete("channelId");
  const qs = next.toString();
  return qs ? `/channels?${qs}` : "/channels";
}

/**
 * Sync the selected channel id with `?channelId=` (also reads `?channel=`).
 *
 * - `updateChannelInUrl` replaces the entry (desktop rail, prev/next): Back never walks through
 *   every channel you clicked.
 * - `openChannel` pushes an entry (phone list → detail), so the browser Back button returns to
 *   the list instead of leaving the app.
 * - `closeChannel` (phone Back button) pops that entry when we pushed it, else replaces.
 */
export function useChannelSelectionUrl() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  // nginx serves this page for old /channels/<id> deep links; read the id from the path too.
  const pathId = pathname?.match(/^\/channels\/([^/?#]+)\/?$/)?.[1];
  const legacyPathId = pathId && pathId !== "redirect" ? decodeURIComponent(pathId) : null;
  const channelIdFromUrl = searchParams.get("channelId") ?? searchParams.get("channel") ?? legacyPathId;
  const pushedRef = useRef(false);

  // Normalise /channels/<id> to /channels?channelId=<id> once.
  useEffect(() => {
    if (legacyPathId && !searchParams.get("channelId")) router.replace(buildUrl(searchParams, legacyPathId), { scroll: false });
  }, [legacyPathId, router, searchParams]);

  const updateChannelInUrl = useCallback(
    (channelId: string) => {
      router.replace(buildUrl(searchParams, channelId), { scroll: false });
    },
    [router, searchParams],
  );

  const openChannel = useCallback(
    (channelId: string) => {
      pushedRef.current = true;
      router.push(buildUrl(searchParams, channelId), { scroll: false });
    },
    [router, searchParams],
  );

  const closeChannel = useCallback(() => {
    if (pushedRef.current && typeof window !== "undefined" && window.history.length > 1) {
      pushedRef.current = false;
      router.back();
      return;
    }
    router.replace(buildUrl(searchParams, null), { scroll: false });
  }, [router, searchParams]);

  // A browser Back that removed ?channelId means the pushed entry is gone.
  useEffect(() => {
    if (!channelIdFromUrl) pushedRef.current = false;
  }, [channelIdFromUrl]);

  return { channelIdFromUrl, updateChannelInUrl, openChannel, closeChannel };
}
