export const runtime = 'edge';

import { NextRequest, NextResponse } from 'next/server';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { resolveD1Binding } from '@/lib/d1-remote';
import { PushSubscriptionRecord, sendPushToSubscriptions } from '@/lib/web-push';

export async function POST(req: NextRequest) {
  try {
    let d1Binding: any = resolveD1Binding();
    let runtimeEnv: any = null;
    try {
      runtimeEnv = (getRequestContext() as any)?.env;
      d1Binding = runtimeEnv?.DB || d1Binding;
    } catch {
      runtimeEnv = process.env;
    }

    if (!d1Binding) {
      return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
    }

    const body = await req.json().catch(() => ({}));
    const targetEndpoint = typeof body?.endpoint === 'string' ? body.endpoint : null;

    const query = targetEndpoint
      ? d1Binding
          .prepare("SELECT * FROM PushSubscription WHERE role = 'ADMIN' AND endpoint = ?")
          .bind(targetEndpoint)
      : d1Binding.prepare("SELECT * FROM PushSubscription WHERE role = 'ADMIN'");

    const { results } = (await query.all()) as { results?: PushSubscriptionRecord[] };

    if (!results || results.length === 0) {
      return NextResponse.json(
        { error: 'ไม่พบอุปกรณ์แอดมินที่เปิดแจ้งเตือนไว้ กรุณาเปิดแจ้งเตือนก่อนทดสอบ' },
        { status: 404 }
      );
    }

    const result = await sendPushToSubscriptions(
      d1Binding,
      results,
      {
        title: "ทดสอบแจ้งเตือน Bibi's Treats",
        body: 'ระบบ Web Push พร้อมใช้งาน เมื่อมีคำสั่งซื้อใหม่จะแจ้งเตือนมาที่อุปกรณ์นี้ทันที',
        url: '/orders',
        tag: 'bibi-admin-test',
      },
      runtimeEnv
    );

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    console.error('Admin push test error:', err);
    return NextResponse.json({ error: 'Failed to send test push' }, { status: 500 });
  }
}
