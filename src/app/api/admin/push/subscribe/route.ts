export const runtime = 'edge';

import { NextRequest, NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { resolveD1Binding } from '@/lib/d1-remote';
import { ensurePushSubscriptionTable } from '@/lib/web-push';

function getD1() {
  let d1Binding: any = resolveD1Binding();
  let runtimeEnv: any = null;
  try {
    runtimeEnv = (getRequestContext() as any)?.env;
    d1Binding = runtimeEnv?.DB || d1Binding;
  } catch {
    // Local Node/Dev fallback
  }
  return { d1Binding, runtimeEnv };
}

export async function GET() {
  const { d1Binding, runtimeEnv } = getD1();
  const publicKey =
    runtimeEnv?.NEXT_PUBLIC_VAPID_PUBLIC_KEY ||
    runtimeEnv?.VAPID_PUBLIC_KEY ||
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ||
    process.env.VAPID_PUBLIC_KEY ||
    '';

  let adminDevicesCount = 0;
  if (d1Binding) {
    try {
      await ensurePushSubscriptionTable(d1Binding);
      const row = (await d1Binding
        .prepare("SELECT COUNT(*) as count FROM PushSubscription WHERE role = 'ADMIN'")
        .first()) as { count: number } | null;
      adminDevicesCount = row?.count || 0;
    } catch {
      // Ignore
    }
  }

  return NextResponse.json({ publicKey, adminDevicesCount });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { subscription } = body || {};

    if (
      !subscription ||
      typeof subscription.endpoint !== 'string' ||
      !subscription.keys?.p256dh ||
      !subscription.keys?.auth
    ) {
      return NextResponse.json({ error: 'Invalid push subscription payload' }, { status: 400 });
    }

    const { d1Binding } = getD1();
    if (!d1Binding) {
      return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
    }

    await ensurePushSubscriptionTable(d1Binding);

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const userAgent = req.headers.get('user-agent')?.slice(0, 250) || null;

    await d1Binding
      .prepare(
        `INSERT INTO PushSubscription (id, role, orderNumber, endpoint, p256dh, auth, userAgent, createdAt, updatedAt)
         VALUES (?, 'ADMIN', NULL, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint, COALESCE(orderNumber, 'ADMIN')) DO UPDATE SET
           p256dh = excluded.p256dh,
           auth = excluded.auth,
           userAgent = excluded.userAgent,
           updatedAt = excluded.updatedAt`
      )
      .bind(
        id,
        subscription.endpoint,
        subscription.keys.p256dh,
        subscription.keys.auth,
        userAgent,
        now,
        now
      )
      .run();

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Admin push subscribe error:', err);
    return NextResponse.json({ error: 'Failed to subscribe admin device' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const body = await req.json();
    const { endpoint } = body || {};
    if (!endpoint) {
      return NextResponse.json({ error: 'Endpoint required' }, { status: 400 });
    }

    const { d1Binding } = getD1();
    if (!d1Binding) {
      return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
    }

    await d1Binding
      .prepare("DELETE FROM PushSubscription WHERE role = 'ADMIN' AND endpoint = ?")
      .bind(endpoint)
      .run();

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Admin push unsubscribe error:', err);
    return NextResponse.json({ error: 'Failed to unsubscribe admin device' }, { status: 500 });
  }
}
