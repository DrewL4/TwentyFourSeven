import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/context';
import { allowsAnonymousSetup } from '@/lib/wt-config-access';
import { checkWatchTowerReachable } from '@/lib/watchtower-reach';
import { isAdminRequest } from '@/lib/admin-route-guard';

/**
 * GET /api/admin/watchtower/status
 * The login page asks this before anyone is signed in, so everyone gets the yes/no answers
 * (configured, connected, first-time setup allowed). The WatchTower address, error text and
 * webhook details are for Admins only.
 */
export async function GET(request: NextRequest) {
  try {
    const admin = await isAdminRequest(request);
    // Get WatchTower configuration
    const config = await db.setting.findMany({
      where: {
        key: {
          in: ['watchtower_url', 'watchtower_api_token', 'watchtower_configured_at']
        }
      }
    });

    const configMap = config.reduce((acc: Record<string, string>, setting: any) => {
      acc[setting.key] = setting.value;
      return acc;
    }, {});

    const isConfigured = !!(configMap.watchtower_url && configMap.watchtower_api_token);

    if (!isConfigured) {
      const allowInitialSetup = await allowsAnonymousSetup(db);

      return NextResponse.json({
        configured: false,
        connected: false,
        allowInitialSetup,
        message: 'WatchTower not configured',
      });
    }

    // Round trip to WatchTower with the integration token (same API path as login: /api/api/v1/...).
    const reach = await checkWatchTowerReachable(
      configMap.watchtower_url,
      configMap.watchtower_api_token,
    );

    // Check if webhooks are registered
    const webhookId = await db.setting.findUnique({
      where: { key: 'watchtower_webhook_id' }
    });
    const webhookRegisteredAt = await db.setting.findUnique({
      where: { key: 'watchtower_webhook_registered_at' }
    });

    if (!admin) {
      return NextResponse.json({ configured: true, connected: reach.ok });
    }

    return NextResponse.json({
      configured: true,
      connected: reach.ok,
      url: configMap.watchtower_url,
      configuredAt: configMap.watchtower_configured_at,
      connectionDetails: reach.ok ? { tokenValid: true, lastChecked: new Date().toISOString() } : null,
      webhookRegistered: !!webhookId,
      webhookRegisteredAt: webhookRegisteredAt?.value || null,
      ...(reach.ok ? {} : { error: reach.error }),
      message: reach.ok ? 'Connected to WatchTower' : 'Cannot connect to WatchTower'
    });

  } catch (error) {
    console.error('💥 Error checking WatchTower status:', error);
    return NextResponse.json(
      { error: 'Failed to check status' },
      { status: 500 }
    );
  }
} 