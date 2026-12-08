import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/context';
import { checkWatchTowerReachable } from '@/lib/watchtower-reach';
import { checkHubPush } from '@/lib/wt-config-access';

function extractToken(request: NextRequest): string | null {
  const auth = request.headers.get('Authorization') || '';
  if (auth.startsWith('Token ')) return auth.slice(6).trim();
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return null;
}

async function validateWithWatchTower(url: string, token: string): Promise<boolean> {
  const res = await fetch(`${url.replace(/\/$/, '')}/api/api/v1/auth/validate-api-token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return false;
  const body = await res.json().catch(() => ({}));
  return body?.valid === true;
}

// POST /api/admin/watchtower/apply-config — hub-pushed config from WatchTower
export async function POST(request: NextRequest) {
  const token = extractToken(request);
  if (!token) {
    return NextResponse.json({ error: 'Token authentication required' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const watchtowerBaseUrl = (body.watchtower_base_url || '').replace(/\/$/, '');
    const apiToken = body.api_token || '';
    const webhookSecret = body.webhook_secret || '';

    if (!watchtowerBaseUrl || !apiToken) {
      return NextResponse.json(
        { error: 'watchtower_base_url and api_token required' },
        { status: 400 },
      );
    }

    // Once linked, only the stored token (or one the stored WatchTower confirms) may change these settings.
    const stored = await db.setting.findMany({
      where: { key: { in: ['watchtower_api_token', 'watchtower_url'] } },
      select: { key: true, value: true },
    });
    const storedMap = new Map(stored.map((r: { key: string; value: string }) => [r.key, r.value]));
    const access = await checkHubPush({
      presented: token,
      storedToken: storedMap.has('watchtower_api_token') ? storedMap.get('watchtower_api_token') ?? '' : null,
      storedUrl: storedMap.get('watchtower_url'),
      userCount: await db.user.count(),
      validateWithStoredWatchTower: validateWithWatchTower,
    });
    if (!access.ok) {
      return NextResponse.json({ error: access.reason }, { status: 401 });
    }

    const upserts = [
      { key: 'watchtower_url', value: watchtowerBaseUrl },
      { key: 'watchtower_api_token', value: apiToken },
      { key: 'watchtower_hub_managed', value: body.hub_managed ? 'true' : 'false' },
      {
        key: 'watchtower_redis_stream_enabled',
        value: body.redis_stream_enabled ? 'true' : 'false',
      },
    ];

    if (webhookSecret) {
      upserts.push({ key: 'watchtower_webhook_secret', value: webhookSecret });
    }

    for (const row of upserts) {
      await db.setting.upsert({
        where: { key: row.key },
        update: { value: row.value },
        create: row,
      });
    }

    // Round trip: can TwentyFourSeven reach WatchTower at the address it was given?
    // WatchTower shows watchtower_error on its Connect card when this fails
    // (e.g. it pushed its browser address http://localhost, which here means this container).
    const reach = await checkWatchTowerReachable(watchtowerBaseUrl, apiToken);

    return NextResponse.json({
      success: true,
      message: 'WatchTower hub configuration applied',
      hub_managed: !!body.hub_managed,
      watchtower_url: watchtowerBaseUrl,
      watchtower_reachable: reach.ok,
      ...(reach.ok ? {} : { watchtower_error: reach.error }),
    });
  } catch (error) {
    console.error('apply-config error:', error);
    return NextResponse.json(
      { error: 'Failed to apply configuration' },
      { status: 500 },
    );
  }
}
