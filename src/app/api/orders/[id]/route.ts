export const runtime = 'edge';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getD1OrderDetail, CloudflareD1Binding } from '@/lib/d1';
import { resolveD1Binding } from '@/lib/d1-remote';
import { getRequestContext } from '@cloudflare/next-on-pages';
import { notifyOrderStatusUpdatedToLine } from '@/lib/line';
import { notifyCustomerOrderWebPush } from '@/lib/web-push';

const STATUS_PUSH_MESSAGES: Record<string, { title: string; body: string }> = {
  CONFIRMED: {
    title: 'ร้านยืนยันออเดอร์แล้ว',
    body: 'คำสั่งซื้อของคุณได้รับการยืนยันแล้ว สามารถชำระเงินหรือรอคิวอบได้เลยค่ะ',
  },
  PAID: {
    title: 'ตรวจสอบสลิปเรียบร้อยแล้ว',
    body: 'ได้รับยอดชำระเงินของคุณเรียบร้อยแล้ว กำลังส่งเข้าคิวเตรียมขนมค่ะ',
  },
  PREPARING: {
    title: 'กำลังอบและเตรียมขนม',
    body: 'เชฟกำลังอบและจัดเตรียมขนมของคุณอย่างพิถีพิถันค่ะ',
  },
  SHIPPING: {
    title: 'จัดส่งขนมแล้ว',
    body: 'ขนมของคุณถูกจัดส่งเรียบร้อยแล้ว รอรับความอร่อยได้เลยค่ะ',
  },
  COMPLETED: {
    title: 'คำสั่งซื้อเสร็จสมบูรณ์',
    body: 'ขอบคุณที่อุดหนุน Bibi\'s Treats นะคะ หวังว่าจะชอบขนมของเราค่ะ',
  },
  CANCELLED: {
    title: 'คำสั่งซื้อถูกยกเลิก',
    body: 'คำสั่งซื้อของคุณถูกยกเลิก หากมีข้อสงสัยติดต่อร้านได้ตลอดเวลาค่ะ',
  },
};

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: {
    id: string;
  };
}

const VALID_STATUSES = [
  'PENDING',
  'CONFIRMED',
  'SLIP_UPLOADED',
  'PREPARING',
  'SHIPPING',
  'COMPLETED',
  'CANCELLED',
] as const;

type ValidStatus = typeof VALID_STATUSES[number];

// GET /api/orders/[id] - order details
export async function GET(
  req: NextRequest,
  { params }: RouteContext
) {
  try {
    const { id } = params;

    // Check Cloudflare D1 binding on Edge Runtime or Localhost Remote Bridge
    const d1Binding = resolveD1Binding();

    if (d1Binding) {
      const order = await getD1OrderDetail(id, d1Binding);
      if (!order) {
        return NextResponse.json(
          { error: 'ไม่พบข้อมูลคำสั่งซื้อ' },
          { status: 404 }
        );
      }
      return NextResponse.json(order);
    }

    const order = await prisma.order.findFirst({
      where: {
        OR: [
          { id },
          { orderNumber: id },
        ],
      },
      include: {
        customer: true,
        items: {
          include: {
            product: {
              include: {
                images: {
                  orderBy: { displayOrder: 'asc' },
                },
              },
            },
          },
        },
      },
    });

    if (!order) {
      return NextResponse.json(
        { error: 'ไม่พบข้อมูลคำสั่งซื้อ' },
        { status: 404 }
      );
    }

    return NextResponse.json(order);
  } catch (error) {
    console.error('Error fetching order details:', error);
    return NextResponse.json(
      { error: 'เกิดข้อผิดพลาดในการดึงข้อมูลคำสั่งซื้อ' },
      { status: 500 }
    );
  }
}

// PATCH /api/orders/[id] - update order status with atomic restock on cancellation
export async function PATCH(
  req: NextRequest,
  { params }: RouteContext
) {
  return handleUpdateOrder(req, params.id);
}

// PUT /api/orders/[id] - alternative method
export async function PUT(
  req: NextRequest,
  { params }: RouteContext
) {
  return handleUpdateOrder(req, params.id);
}

async function handleUpdateOrder(req: NextRequest, id: string) {
  try {
    const body = await req.json();
    const newStatus = body.status as ValidStatus | undefined;
    const note = body.note;
    const slipUrl = body.slipUrl;
    const paymentMethod = body.paymentMethod;

    if (newStatus && !VALID_STATUSES.includes(newStatus)) {
      return NextResponse.json(
        { error: 'สถานะคำสั่งซื้อไม่ถูกต้อง' },
        { status: 400 }
      );
    }

    // Check Cloudflare D1 binding on Edge Runtime or Localhost Remote Bridge
    const d1Binding = resolveD1Binding();

    if (d1Binding) {
      // Find the target order
      const existingOrder = (await d1Binding
        .prepare(`
          SELECT id, orderNumber, customerId, status
          FROM [Order]
          WHERE id = ? OR orderNumber = ?
          LIMIT 1
        `)
        .bind(id, id)
        .first()) as any;

      if (!existingOrder) {
        return NextResponse.json(
          { error: 'ไม่พบคำสั่งซื้อที่ต้องการอัปเดต' },
          { status: 404 }
        );
      }

      const oldStatus = existingOrder.status;

      // 1. If transitioning to CANCELLED from an active status: RESTOCK
      if (newStatus === 'CANCELLED' && oldStatus !== 'CANCELLED') {
        const { results: items } = await d1Binding
          .prepare(`SELECT productId, quantity FROM OrderItem WHERE orderId = ?`)
          .bind(existingOrder.id)
          .all();

        for (const item of (items || [])) {
          if ((item as any).productId) {
            await d1Binding
              .prepare(`UPDATE Product SET stock = stock + ?, sold = sold - ? WHERE id = ?`)
              .bind((item as any).quantity, (item as any).quantity, (item as any).productId)
              .run();
          }
        }
      }

      // 2. If un-cancelling (from CANCELLED to an active status): VERIFY & RE-DEDUCT
      if (oldStatus === 'CANCELLED' && newStatus && newStatus !== 'CANCELLED') {
        const { results: items } = await d1Binding
          .prepare(`SELECT productId, productName, quantity FROM OrderItem WHERE orderId = ?`)
          .bind(existingOrder.id)
          .all();

        for (const item of (items || [])) {
          if ((item as any).productId) {
            const product = (await d1Binding
              .prepare(`SELECT stock, name FROM Product WHERE id = ? LIMIT 1`)
              .bind((item as any).productId)
              .first()) as any;
            if (!product || Number(product.stock) < (item as any).quantity) {
              throw new Error(
                `สินค้า "${(item as any).productName}" มีสต็อกไม่เพียงพอสำหรับการคืนสถานะออเดอร์`
              );
            }
          }
        }

        for (const item of (items || [])) {
          if ((item as any).productId) {
            await d1Binding
              .prepare(`UPDATE Product SET stock = stock - ?, sold = sold + ? WHERE id = ?`)
              .bind((item as any).quantity, (item as any).quantity, (item as any).productId)
              .run();
          }
        }
      }

      // 3. Update customer address if provided (allowed only while status is PENDING)
      if (body.address !== undefined) {
        if (existingOrder.status !== 'PENDING') {
          throw new Error('ไม่สามารถแก้ไขที่อยู่จัดส่งได้ เนื่องจากร้านค้ายืนยันออเดอร์แล้ว');
        }
        await d1Binding
          .prepare(`UPDATE Customer SET address = ? WHERE id = ?`)
          .bind(String(body.address).trim(), existingOrder.customerId)
          .run();
      }

      // 4. Update order record
      const updates: string[] = [];
      const updateParams: any[] = [];

      if (newStatus) {
        updates.push('status = ?');
        updateParams.push(newStatus);
      }
      if (note !== undefined) {
        if (existingOrder.status !== 'PENDING' && !newStatus) {
          throw new Error('ไม่สามารถแก้ไขหมายเหตุได้ เนื่องจากร้านค้ายืนยันออเดอร์แล้ว');
        }
        updates.push('note = ?');
        updateParams.push(note ? String(note).trim() : null);
      }
      if (slipUrl !== undefined) {
        updates.push('slipUrl = ?');
        updateParams.push(slipUrl ? String(slipUrl).trim() : null);
      }
      if (paymentMethod !== undefined && ['TRANSFER', 'COD'].includes(paymentMethod)) {
        updates.push('paymentMethod = ?');
        updateParams.push(paymentMethod);
      }

      if (updates.length > 0) {
        updates.push('updatedAt = ?');
        updateParams.push(new Date().toISOString());
        updateParams.push(existingOrder.id);

        await d1Binding
          .prepare(`UPDATE [Order] SET ${updates.join(', ')} WHERE id = ?`)
          .bind(...updateParams)
          .run();
      }

      const updated = await getD1OrderDetail(existingOrder.id, d1Binding);
      if (newStatus && newStatus !== existingOrder.status && updated) {
        let runtimeEnv: any = null;
        try {
          runtimeEnv = (getRequestContext() as any)?.env;
        } catch {
          runtimeEnv = process.env;
        }
        const statusMsg = STATUS_PUSH_MESSAGES[newStatus];
        await Promise.allSettled([
          notifyOrderStatusUpdatedToLine(updated, newStatus, runtimeEnv).catch((e) =>
            console.error('[LINE Notify Error]', e)
          ),
          statusMsg
            ? notifyCustomerOrderWebPush(
                d1Binding,
                updated.orderNumber,
                {
                  title: `${statusMsg.title} (#${updated.orderNumber})`,
                  body: statusMsg.body,
                  url: `/order-success/${encodeURIComponent(updated.orderNumber)}`,
                  tag: `order-status-${updated.orderNumber}`,
                },
                runtimeEnv
              )
            : Promise.resolve(),
        ]);
      }
      return NextResponse.json(updated);
    }

    // Node/Prisma Fallback
    const existingOrder = await prisma.order.findFirst({
      where: {
        OR: [
          { id },
          { orderNumber: id },
        ],
      },
      include: {
        items: true,
      },
    });

    if (!existingOrder) {
      return NextResponse.json(
        { error: 'ไม่พบคำสั่งซื้อที่ต้องการอัปเดต' },
        { status: 404 }
      );
    }

    const oldStatus = existingOrder.status;

    // Execute atomic transaction for status update and stock restock/adjust
    const updatedOrder = await prisma.$transaction(async (tx) => {
      // 1. If transitioning to CANCELLED from an active status: RESTOCK
      if (newStatus === 'CANCELLED' && oldStatus !== 'CANCELLED') {
        for (const item of existingOrder.items) {
          if (item.productId) {
            await tx.product.update({
              where: { id: item.productId },
              data: {
                stock: { increment: item.quantity },
                sold: { decrement: item.quantity },
              },
            });
          }
        }
      }

      // 2. If un-cancelling (from CANCELLED to an active status): VERIFY & RE-DEDUCT
      if (oldStatus === 'CANCELLED' && newStatus && newStatus !== 'CANCELLED') {
        // First verify sufficient stock
        for (const item of existingOrder.items) {
          if (item.productId) {
            const product = await tx.product.findUnique({
              where: { id: item.productId },
            });
            if (!product || product.stock < item.quantity) {
              throw new Error(
                `สินค้า "${item.productName}" มีสต็อกไม่เพียงพอสำหรับการคืนสถานะออเดอร์`
              );
            }
          }
        }

        // Deduct stock again
        for (const item of existingOrder.items) {
          if (item.productId) {
            await tx.product.update({
              where: { id: item.productId },
              data: {
                stock: { decrement: item.quantity },
                sold: { increment: item.quantity },
              },
            });
          }
        }
      }

      // 3. Update customer address if provided (allowed only while status is PENDING)
      if (body.address !== undefined) {
        if (existingOrder.status !== 'PENDING') {
          throw new Error('ไม่สามารถแก้ไขที่อยู่จัดส่งได้ เนื่องจากร้านค้ายืนยันออเดอร์แล้ว');
        }
        await tx.customer.update({
          where: { id: existingOrder.customerId },
          data: { address: String(body.address).trim() },
        });
      }

      // 4. Update order record
      const updateData: {
        status?: string;
        note?: string | null;
        slipUrl?: string | null;
        paymentMethod?: string;
      } = {};
      if (newStatus) updateData.status = newStatus;
      if (note !== undefined) {
        if (existingOrder.status !== 'PENDING' && !newStatus) {
          throw new Error('ไม่สามารถแก้ไขหมายเหตุได้ เนื่องจากร้านค้ายืนยันออเดอร์แล้ว');
        }
        updateData.note = note ? String(note).trim() : null;
      }
      if (slipUrl !== undefined) {
        updateData.slipUrl = slipUrl ? String(slipUrl).trim() : null;
      }
      if (paymentMethod !== undefined) {
        if (['TRANSFER', 'COD'].includes(paymentMethod)) {
          updateData.paymentMethod = paymentMethod;
        }
      }

      return await tx.order.update({
        where: { id: existingOrder.id },
        data: updateData,
        include: {
          customer: true,
          items: {
            include: {
              product: {
                include: {
                  images: {
                    orderBy: { displayOrder: 'asc' },
                  },
                },
              },
            },
          },
        },
      });
    });

    if (newStatus && newStatus !== existingOrder.status && updatedOrder) {
      let runtimeEnv: any = null;
      try {
        runtimeEnv = (getRequestContext() as any)?.env;
      } catch {
        runtimeEnv = process.env;
      }
      await notifyOrderStatusUpdatedToLine(updatedOrder as any, newStatus, runtimeEnv).catch((e) =>
        console.error('[LINE Notify Error]', e)
      );
    }

    return NextResponse.json(updatedOrder);
  } catch (error: unknown) {
    console.error('Error updating order:', error);
    const message = error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการอัปเดตคำสั่งซื้อ';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
