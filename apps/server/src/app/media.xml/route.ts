import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  getXmlTvCachePath,
  openXmlTvCacheStreamIfFresh,
  replaceBaseUrlPlaceholder,
  writeXmlTvCacheStreaming,
  XMLTV_BASE_URL_PLACEHOLDER,
  XMLTV_IMAGE_PASS_PLACEHOLDER,
  XMLTV_LINK_KEY_PLACEHOLDER,
  XMLTV_SCHEME_PLACEHOLDER,
  xmlTvCacheGeneration,
} from "@/lib/xmltv-static-cache";
import { getPublicBaseUrl } from "@/lib/public-base-url";
import { createPlayerImageLinker } from "@/lib/plex-image";
import { authorizePlayer, linkParamsFor } from "@/lib/player-access";
import { createBuildOnce } from "@/lib/xmltv-build-once";
import { channelIconsForGuide, isAbsoluteImageUrl } from "@/lib/xmltv-channel-icons";
import { schemeOf } from "@/lib/channel-icon-source";
import {
  createProgrammeBodies,
  escapeXml,
  lengthElement,
  placeholderProgrammeBody,
  sizedArtwork,
} from "@/lib/xmltv-programme";

/** Guides cached by an older build lack the per-client link placeholders; rebuild once per boot. */
let rebuiltSinceBoot = false;
import { createReadStream } from "fs";
import { Readable } from "stream";
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

/**
 * XMLTV Guide Generator - Timezone Best Practices Implementation
 * 
 * We emit all programme times in UTC with an explicit +0000 offset. While XMLTV
 * allows local wall time plus an offset, using UTC avoids DST edge cases and
 * ensures consistent interpretation across clients.
 * 
 * Format: yyyyMMddhhmmss +0000 (UTC time with UTC offset)
 * Example: "20240101120000 +0000" = 2024-01-01 12:00:00 UTC
 */

/**
 * Formats a Date object into XMLTV time format (UTC best practice).
 *
 * - We output UTC clock time with a +0000 offset to avoid DST ambiguity.
 * - Format: yyyyMMddhhmmss +0000
 *
 * @param date - The Date object to format
 * @returns XMLTV formatted UTC time string
 */
function formatXmltvTime(date: Date): string {
  const year = date.getUTCFullYear().toString();
  const month = (date.getUTCMonth() + 1).toString().padStart(2, '0');
  const day = date.getUTCDate().toString().padStart(2, '0');
  const hours = date.getUTCHours().toString().padStart(2, '0');
  const minutes = date.getUTCMinutes().toString().padStart(2, '0');
  const seconds = date.getUTCSeconds().toString().padStart(2, '0');
  const timezoneOffset = "+0000";
  return `${year}${month}${day}${hours}${minutes}${seconds} ${timezoneOffset}`;
}

const rebuildGuide = createBuildOnce(buildGuideFile, xmlTvCacheGeneration);

async function buildGuideFile(): Promise<void> {
  const startTime = performance.now();

  const settings = await prisma.settings.findUnique({ where: { id: "singleton" } });
  const guideDays = settings?.guideDays || 3;
  const globalCatchupEnabled = settings?.catchupEnabled ?? true;
  const settingsLoadTime = performance.now();

  const channels = await prisma.channel.findMany({ where: { stealth: false }, orderBy: { number: 'asc' } });

  // Helper to ensure absolute URLs
  const isAbsolute = isAbsoluteImageUrl;
  // Players load artwork without a session, so Plex artwork links are signed.
  const playerImage = createPlayerImageLinker(
    await prisma.mediaServer.findMany({ where: { type: 'PLEX' }, select: { url: true, token: true } }),
    { pass: XMLTV_IMAGE_PASS_PLACEHOLDER },
  );
  const toPlexProxy = (baseUrl: string, url: string): string => playerImage(url, baseUrl);

  // The cached guide is shared by all clients; the real address is filled in per request.
  const baseUrl = XMLTV_BASE_URL_PLACEHOLDER;

  const queryNow = new Date();
  const queryStartTime = new Date(queryNow.getTime() - 4 * 60 * 60 * 1000);
  const queryEndTime = new Date(queryNow.getTime() + guideDays * 24 * 60 * 60 * 1000);

  // Programmes reference the same movies, episodes and shows many times over a 3-day guide.
  // Read each of those once and share it, instead of a fresh copy (summary, cast, genres) per
  // programme, and only the columns the guide writes.
  const programRows = await prisma.program.findMany({
    where: { startTime: { gte: queryStartTime, lte: queryEndTime } },
    select: {
      id: true,
      channelId: true,
      startTime: true,
      duration: true,
      catchupAvailable: true,
      episodeId: true,
      movieId: true,
      channel: { select: { id: true, name: true } },
    },
    orderBy: [ { channel: { number: 'asc' } }, { startTime: 'asc' } ]
  });
  const episodeIds = [...new Set(programRows.flatMap((p) => (p.episodeId ? [p.episodeId] : [])))];
  const movieIds = [...new Set(programRows.flatMap((p) => (p.movieId ? [p.movieId] : [])))];
  const episodeRows = episodeIds.length
    ? await prisma.mediaEpisode.findMany({
        where: { id: { in: episodeIds } },
        select: {
          id: true, showId: true, title: true, summary: true, seasonNumber: true, episodeNumber: true,
          airDate: true, rating: true, directors: true, writers: true, thumb: true,
        },
      })
    : [];
  const showIds = [...new Set(episodeRows.map((e) => e.showId))];
  const shows = new Map(
    (showIds.length
      ? await prisma.mediaShow.findMany({
          where: { id: { in: showIds } },
          select: {
            id: true, title: true, poster: true, summary: true, genres: true, actors: true, countries: true,
            contentRating: true, rating: true, year: true,
          },
        })
      : []
    ).map((show) => [show.id, show]),
  );
  const episodes = new Map(
    episodeRows.flatMap((e) => {
      const show = shows.get(e.showId);
      return show ? [[e.id, { ...e, show }] as const] : [];
    }),
  );
  const movies = new Map(
    (movieIds.length
      ? await prisma.mediaMovie.findMany({
          where: { id: { in: movieIds } },
          select: {
            id: true, title: true, poster: true, summary: true, year: true, originallyAvailableAt: true, genres: true,
            actors: true, directors: true, writers: true, countries: true, contentRating: true, rating: true, imdbId: true,
          },
        })
      : []
    ).map((movie) => [movie.id, movie]),
  );
  const programs = programRows.map((p) => ({
    ...p,
    episode: (p.episodeId && episodes.get(p.episodeId)) || null,
    movie: (p.movieId && movies.get(p.movieId)) || null,
  }));
  const programsLoadTime = performance.now();

  const expectedProgramsPerChannel = Math.round(programs.length / channels.length);
  const programsPerDay = Math.round(programs.length / guideDays);

  // Log warning for large datasets that may cause slow XMLTV generation
  if (programs.length > 1000) {
  }

  // Check for channels without programming and log warnings
  const channelsWithPrograms = new Set(programs.map(p => p.channel.id));
  const channelsWithoutPrograms = channels.filter(c => !channelsWithPrograms.has(c.id));

  if (channelsWithoutPrograms.length > 0) {
    console.warn(`⚠️ XMLTV Warning: ${channelsWithoutPrograms.length} channels have no programming in the requested time range:`);
    channelsWithoutPrograms.forEach(channel => {
      console.warn(`   - Channel ${channel.number}: ${channel.name} (ID: ${channel.id})`);
    });
    console.warn('💡 This indicates these channels need program generation. Run the "Ensure All Channels Have Programming" API endpoint.');
  }

  // Channel icons: own icon, then collection artwork, then the first programme's poster.
  const channelIconMap = channelIconsForGuide(channels, programs, (url) => toPlexProxy(baseUrl, url), XMLTV_SCHEME_PLACEHOLDER);

  // Lines go to disk in batches as they are built, so the guide never sits in memory whole.
  await writeXmlTvCacheStreaming(async (write) => {
  const xmltvParts = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE tv SYSTEM "xmltv.dtd">',
    '<tv generator-info-name="TwentyFourSeven" generator-info-url="https://github.com/vexorian/TwentyFourSeven" source-info-name="TwentyFourSeven">'
  ];
  const flush = async () => {
    if (xmltvParts.length) await write(xmltvParts.splice(0).join("\n"));
  };

  // Build a map of channel catchup settings for use in programme elements
  const channelCatchupMap = new Map<string, { enabled: boolean; windowHours: number }>();

  for (const channel of channels) {
    const channelCatchup = globalCatchupEnabled && channel.catchupEnabled;
    channelCatchupMap.set(channel.id, {
      enabled: channelCatchup,
      windowHours: channel.catchupWindowHours,
    });

    // Use the exact channel name for XML id to align with M3U tvg-id
    const channelId = escapeXml(channel.name);

    // Include catchup attribute on channel element when enabled
    if (channelCatchup) {
      xmltvParts.push(`  <channel id="${channelId}" catchup="${escapeXml(String(channel.catchupWindowHours))}">`);
    } else {
      xmltvParts.push(`  <channel id="${channelId}">`);
    }
    // Emit a single display-name without attributes to avoid list/dict parsing in xmltodict
    xmltvParts.push(`    <display-name>${escapeXml(channel.name)}</display-name>`);
    // channelIconsForGuide already tried the channel's own icon.
    const iconUrl = channelIconMap.get(channel.id);
    if (iconUrl) {
      xmltvParts.push(`    <icon src="${escapeXml(iconUrl)}" />`);
    }

    if (channelCatchup) {
      xmltvParts.push(`    <url catchup="vod" catchup-days="${Math.ceil(channel.catchupWindowHours / 24)}">${escapeXml(baseUrl)}/api/video?channel=${channel.number}&amp;catchup=true&amp;utc={start}&amp;lutc={timestamp}&amp;k=${XMLTV_LINK_KEY_PLACEHOLDER}</url>`);
    }

    xmltvParts.push('  </channel>');
  }
  // Pre-build channel ID map to avoid repeated escaping
  const channelIdMap = new Map<string, string>();
  for (const channel of channels) {
    channelIdMap.set(channel.id, escapeXml(channel.name));
  }

  const xmlStartTime = performance.now();

  // Programme artwork at guide size; links that would get long fall back to the full-size image
  // (WatchTower Guide keeps icon links up to 500 characters, and the real address is longer than
  // the placeholder).
  const programmeArt = (stored: string): string | null => {
    if (!isAbsolute(stored)) return null;
    const full = toPlexProxy(baseUrl, stored);
    const sized = toPlexProxy(baseUrl, sizedArtwork(stored));
    return sized.length - baseUrl.length <= 400 ? sized : full;
  };
  const bodies = createProgrammeBodies(programmeArt);

  for (const program of programs) {
    const programStartTime = new Date(program.startTime);
    const programEndTime = new Date(programStartTime.getTime() + program.duration);
    // Use cached channel ID to avoid repeated escaping
    const channelId = channelIdMap.get(program.channelId) || escapeXml(program.channel.name);

    // Build programme attributes – add catchup-id when catchup is enabled
    const catchupInfo = channelCatchupMap.get(program.channelId);
    let programmeAttrs = `start="${formatXmltvTime(programStartTime)}" stop="${formatXmltvTime(programEndTime)}" channel="${channelId}"`;
    if (catchupInfo?.enabled && program.catchupAvailable) {
      programmeAttrs += ` catchup-id="${escapeXml(program.id)}"`;
    }
    // Everything but the times and <length> depends only on the episode/movie: built once per item.
    const body = program.episode
      ? bodies.episode(program.episode.id, program.episode)
      : program.movie
        ? bodies.movie(program.movie.id, program.movie)
        : placeholderProgrammeBody(program.channel.name);
    xmltvParts.push(`  <programme ${programmeAttrs}>\n${body.head}${lengthElement(program.duration)}${body.tail}  </programme>`);
    if (xmltvParts.length >= 2000) await flush();
  }
  xmltvParts.push('</tv>');
  await flush();
  });
}


export async function GET(request: NextRequest) {
  const access = await authorizePlayer(request, { scope: "guide", resource: "xmltv" });
  if (!access.ok) return access.response;
  try {
    const { searchParams } = new URL(request.url);
    const bypassCache = searchParams.get('bypass-cache') === 'true' || !rebuiltSinceBoot;
    const links = (await linkParamsFor(access.auth));
    const perClient: Record<string, string> = {
      [XMLTV_LINK_KEY_PLACEHOLDER]: links.k,
      [XMLTV_IMAGE_PASS_PLACEHOLDER]: links.imagePass,
    };
    // Links use the address this client actually used (scheme, host and port).
    const publicBaseUrl = escapeXml(getPublicBaseUrl(request.headers, request.url));
    perClient[XMLTV_SCHEME_PLACEHOLDER] = schemeOf(publicBaseUrl);

    if (!bypassCache) {
      const cachedStream = await openXmlTvCacheStreamIfFresh(CACHE_DURATION);
      if (cachedStream) {
        return new NextResponse(Readable.toWeb(replaceBaseUrlPlaceholder(cachedStream, publicBaseUrl, perClient)) as any, {
          headers: {
            "Content-Type": "application/xml; charset=utf-8",
            "Content-Disposition": 'attachment; filename="twentyfourseven.xml"',
            "Cache-Control": "private, max-age=300",
            "X-Cache": "HIT-DISK",
          },
        });
      }
    }

    await rebuildGuide(searchParams.get('bypass-cache') === 'true');
    rebuiltSinceBoot = true;

    const xmltvStream = createReadStream(getXmlTvCachePath(), {
      encoding: "utf8",
    });
    return new NextResponse(Readable.toWeb(replaceBaseUrlPlaceholder(xmltvStream, publicBaseUrl, perClient)) as any, {
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Content-Disposition': 'attachment; filename="twentyfourseven.xml"',
        'Cache-Control': 'private, max-age=300',
        'X-Cache': 'MISS',
      },
    });
  } catch (error) {
    console.error('Error generating XMLTV:', error);
    return NextResponse.json({ error: 'Failed to generate XMLTV guide' }, { status: 500 });
  }
}