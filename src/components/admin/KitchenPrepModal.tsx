'use client';

import React, { useState, useMemo, useRef } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faKitchenSet,
  faCalendarDays,
  faCopy,
  faPrint,
  faCheck,
  faBox,
  faDownload,
  faRotate,
  faCheckDouble,
  faUtensils,
  faReceipt,
} from '@fortawesome/free-solid-svg-icons';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { showToast } from '@/components/ui/Toast';
import { OrderDetail } from '@/types';

interface KitchenPrepModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: OrderDetail[];
}

type DateScope = 'today' | 'all_pending' | 'custom';

interface AggregatedItem {
  productName: string;
  productId?: string;
  totalQuantity: number;
  orderCount: number;
  orders: {
    orderNumber: string;
    customerName: string;
    quantity: number;
    status: string;
  }[];
}

export default function KitchenPrepModal({
  isOpen,
  onClose,
  orders,
}: KitchenPrepModalProps) {
  const [dateScope, setDateScope] = useState<DateScope>('today');
  const [customDate, setCustomDate] = useState(() => {
    const today = new Date();
    return today.toISOString().split('T')[0];
  });
  const [includePending, setIncludePending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});

  const exportCardRef = useRef<HTMLDivElement>(null);

  // Filter orders according to date and status
  const filteredOrders = useMemo(() => {
    return orders.filter((order) => {
      if (order.status === 'CANCELLED') return false;

      if (!includePending && order.status === 'PENDING') {
        return false;
      }

      if (dateScope === 'all_pending') {
        return ['PENDING', 'CONFIRMED', 'SLIP_UPLOADED', 'PREPARING'].includes(order.status);
      }

      const orderDate = new Date(order.createdAt);
      const targetDateStr = dateScope === 'today'
        ? new Date().toISOString().split('T')[0]
        : customDate;

      const year = orderDate.getFullYear();
      const month = String(orderDate.getMonth() + 1).padStart(2, '0');
      const day = String(orderDate.getDate()).padStart(2, '0');
      const orderDateStr = `${year}-${month}-${day}`;

      return orderDateStr === targetDateStr;
    });
  }, [orders, dateScope, customDate, includePending]);

  // Aggregate items across filtered orders
  const aggregatedItems: AggregatedItem[] = useMemo(() => {
    const map = new Map<string, AggregatedItem>();

    for (const order of filteredOrders) {
      if (!order.items || !Array.isArray(order.items)) continue;

      for (const item of order.items) {
        const name = (item.productName || (item.product as any)?.name || 'ขนมไม่ระบุชื่อ').trim();
        const qty = Number(item.quantity) || 1;

        if (!map.has(name)) {
          map.set(name, {
            productName: name,
            productId: item.productId || (item.product as any)?.id,
            totalQuantity: 0,
            orderCount: 0,
            orders: [],
          });
        }

        const entry = map.get(name)!;
        entry.totalQuantity += qty;
        entry.orderCount += 1;
        entry.orders.push({
          orderNumber: order.orderNumber,
          customerName: order.customer?.name || 'ลูกค้า',
          quantity: qty,
          status: order.status,
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => b.totalQuantity - a.totalQuantity);
  }, [filteredOrders]);

  const totalPieces = useMemo(() => {
    return aggregatedItems.reduce((sum, item) => sum + item.totalQuantity, 0);
  }, [aggregatedItems]);

  const dateLabel = useMemo(() => {
    if (dateScope === 'all_pending') return 'ออเดอร์ทั้งหมดที่รอเตรียมจัดส่ง';
    const dateObj = dateScope === 'today' ? new Date() : new Date(customDate);
    return dateObj.toLocaleDateString('th-TH', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }, [dateScope, customDate]);

  const toggleCheck = (name: string) => {
    setCheckedItems((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  // Handle Copy to LINE Text Format
  const handleCopyForLine = async () => {
    if (aggregatedItems.length === 0) {
      showToast({ title: 'ไม่มีรายการขนมที่ต้องเตรียม', variant: 'info' });
      return;
    }

    let text = `📋 *สรุปยอดอบขนม Bibi's Treats*\n`;
    text += `📅 รอบ: ${dateLabel}\n`;
    text += `🏷️ สถานะ: ${includePending ? 'รวมออเดอร์ทั้งหมด' : 'เฉพาะที่ชำระเงิน/ยืนยันแล้ว'}\n`;
    text += `────────────────────\n`;

    aggregatedItems.forEach((item, idx) => {
      text += `${idx + 1}. *${item.productName}*: *${item.totalQuantity} ชิ้น* (${item.orderCount} ออเดอร์)\n`;
      const orderList = item.orders.map((o) => `#${o.orderNumber} (x${o.quantity})`).join(', ');
      text += `   └ ${orderList}\n`;
    });

    text += `────────────────────\n`;
    text += `📦 *รวมขนมทั้งหมด:* *${totalPieces} ชิ้น*\n`;
    text += `🛍️ *จากจำนวนคำสั่งซื้อ:* *${filteredOrders.length} ออเดอร์*\n`;
    text += `✨ *Bibi's Treats - อบสดใหม่ด้วยความพิถีพิถัน* 💖`;

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      showToast({ title: 'คัดลอกสรุปยอดสำหรับส่ง LINE สำเร็จ', variant: 'success' });
      setTimeout(() => setCopied(false), 2500);
    } catch {
      showToast({ title: 'ไม่สามารถคัดลอกข้อความได้', variant: 'error' });
    }
  };

  // Handle Professional Print Sheet (Isolated A4 Print Engine)
  const handlePrint = () => {
    if (aggregatedItems.length === 0) {
      showToast({ title: 'ไม่มีรายการขนมที่ต้องพิมพ์', variant: 'info' });
      return;
    }

    const printFrame = document.createElement('iframe');
    printFrame.style.position = 'fixed';
    printFrame.style.right = '0';
    printFrame.style.bottom = '0';
    printFrame.style.width = '0';
    printFrame.style.height = '0';
    printFrame.style.border = '0';
    document.body.appendChild(printFrame);

    const doc = printFrame.contentWindow?.document;
    if (!doc) return;

    const printTimeStr = new Date().toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit',
    });

    const rowsHtml = aggregatedItems
      .map(
        (item, idx) => `
        <tr>
          <td style="text-align: center; color: #64748b; font-weight: 500;">${idx + 1}</td>
          <td style="font-weight: 600; color: #0f172a; font-size: 13.5px;">${item.productName}</td>
          <td style="text-align: center;">
            <span style="font-size: 16px; font-weight: 800; color: #0f172a;">${item.totalQuantity}</span>
            <span style="font-size: 11px; color: #64748b; margin-left: 2px;">ชิ้น</span>
          </td>
          <td style="text-align: center; color: #475569; font-size: 12.5px;">${item.orderCount} ออเดอร์</td>
          <td>
            <div style="display: flex; flex-wrap: wrap; gap: 4px;">
              ${item.orders
                .map(
                  (o) =>
                    `<span style="display: inline-block; padding: 2px 6px; font-size: 10.5px; font-family: monospace; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 4px; color: #334155;">#${o.orderNumber} <strong style="color: #0284c7;">x${o.quantity}</strong></span>`
                )
                .join('')}
            </div>
          </td>
          <td style="text-align: center;">
            <div style="width: 20px; height: 20px; border: 1.5px solid #64748b; border-radius: 4px; margin: 0 auto; background: #ffffff;"></div>
          </td>
        </tr>
      `
      )
      .join('');

    doc.open();
    doc.write(`
      <!DOCTYPE html>
      <html lang="th">
      <head>
        <meta charset="utf-8">
        <title>ใบสรุปยอดอบขนม - Bibi's Treats</title>
        <style>
          @page {
            size: A4 portrait;
            margin: 12mm 15mm;
          }
          * {
            box-sizing: border-box;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans Thai", "Helvetica Neue", sans-serif;
            color: #0f172a;
            background: #ffffff;
            margin: 0;
            padding: 0;
            font-size: 13px;
            line-height: 1.4;
          }
          .header {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            padding-bottom: 12px;
            border-bottom: 2px solid #0f172a;
            margin-bottom: 14px;
          }
          .brand-title {
            font-size: 22px;
            font-weight: 800;
            letter-spacing: -0.02em;
            color: #0f172a;
            margin: 0;
          }
          .brand-subtitle {
            font-size: 11px;
            text-transform: uppercase;
            letter-spacing: 0.15em;
            color: #64748b;
            margin-top: 2px;
            font-weight: 600;
          }
          .doc-title {
            font-size: 15px;
            font-weight: 700;
            color: #1e293b;
            margin-top: 6px;
          }
          .doc-meta {
            font-size: 12px;
            color: #475569;
            margin-top: 2px;
          }
          .header-right {
            text-align: right;
          }
          .print-badge {
            display: inline-block;
            background: #f1f5f9;
            border: 1px solid #cbd5e1;
            padding: 4px 10px;
            border-radius: 6px;
            font-size: 12px;
            font-weight: 700;
            color: #0f172a;
          }
          .print-time {
            font-size: 11px;
            color: #64748b;
            margin-top: 6px;
          }
          .kpi-grid {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 10px;
            margin-bottom: 16px;
          }
          .kpi-card {
            border: 1px solid #e2e8f0;
            background: #f8fafc;
            border-radius: 6px;
            padding: 10px 14px;
          }
          .kpi-label {
            font-size: 11px;
            color: #64748b;
            font-weight: 500;
          }
          .kpi-value {
            font-size: 20px;
            font-weight: 800;
            color: #0f172a;
            margin-top: 2px;
          }
          .table-container {
            width: 100%;
          }
          table {
            width: 100%;
            border-collapse: collapse;
          }
          th {
            background: #f1f5f9;
            color: #334155;
            font-weight: 700;
            font-size: 12px;
            text-align: left;
            padding: 8px 10px;
            border-top: 1px solid #cbd5e1;
            border-bottom: 1.5px solid #94a3b8;
          }
          td {
            padding: 9px 10px;
            border-bottom: 1px solid #e2e8f0;
            vertical-align: middle;
          }
          tr:nth-child(even) td {
            background-color: #fafbfd;
          }
          .footer {
            margin-top: 24px;
            padding-top: 14px;
            border-top: 1px dashed #cbd5e1;
            display: flex;
            justify-content: space-between;
            align-items: flex-end;
            font-size: 11px;
            color: #64748b;
          }
          .sign-area {
            font-size: 12px;
            color: #334155;
          }
        </style>
      </head>
      <body>
        <div class="header">
          <div>
            <div class="brand-subtitle">Artisanal Bakery · Kitchen Operations</div>
            <h1 class="brand-title">Bibi's Treats</h1>
            <div class="doc-title">ใบสรุปยอดอบขนมประจำวัน (Kitchen Bake Sheet)</div>
            <div class="doc-meta">รอบวันที่: <strong>${dateLabel}</strong> · สถานะ: ${includePending ? 'รวมออเดอร์ทั้งหมด' : 'เฉพาะที่ยืนยันแล้ว'}</div>
          </div>
          <div class="header-right">
            <div class="print-badge">ยอดอบรวม: ${totalPieces} ชิ้น</div>
            <div class="print-time">พิมพ์เมื่อ: ${new Date().toLocaleDateString('th-TH')} ${printTimeStr} น.</div>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-label">ขนมที่ต้องอบรวม</div>
            <div class="kpi-value">${totalPieces} <span style="font-size: 13px; font-weight: normal; color: #64748b;">ชิ้น</span></div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">จำนวนคำสั่งซื้อในรอบนี้</div>
            <div class="kpi-value">${filteredOrders.length} <span style="font-size: 13px; font-weight: normal; color: #64748b;">ออเดอร์</span></div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">จำนวนเมนูที่ต้องทำ</div>
            <div class="kpi-value">${aggregatedItems.length} <span style="font-size: 13px; font-weight: normal; color: #64748b;">เมนู</span></div>
          </div>
        </div>

        <div class="table-container">
          <table>
            <thead>
              <tr>
                <th style="width: 40px; text-align: center;">#</th>
                <th>ชื่อเมนูขนม</th>
                <th style="width: 110px; text-align: center;">จำนวนที่ต้องอบ</th>
                <th style="width: 100px; text-align: center;">จำนวนออเดอร์</th>
                <th>รายละเอียดคำสั่งซื้อ (Order Tags)</th>
                <th style="width: 65px; text-align: center;">เช็กอบ</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>

        <div class="footer">
          <div>
            <div>* หมายเหตุ: ตรวจสอบจำนวนชิ้นและสภาพขนมก่อนส่งมอบต่อแผนกแพ็กกล่องพัสดุ</div>
            <div style="margin-top: 3px;">Bibi's Treats Admin Operations System</div>
          </div>
          <div class="sign-area">
            ผู้จัดเตรียม: __________________________ เวลาที่อบเสร็จ: _______________
          </div>
        </div>
      </body>
      </html>
    `);
    doc.close();

    printFrame.contentWindow?.focus();
    setTimeout(() => {
      printFrame.contentWindow?.print();
      setTimeout(() => {
        if (document.body.contains(printFrame)) {
          document.body.removeChild(printFrame);
        }
      }, 1000);
    }, 250);
  };

  // Handle Professional Export Image (Captures the complete, unclipped high-res luxury sheet)
  const handleExportImage = async () => {
    const element = exportCardRef.current;
    if (!element || isExporting) return;

    try {
      setIsExporting(true);
      const html2canvas = (await import('html2canvas')).default;

      // Temporarily reveal the full export card for crisp rendering
      element.style.display = 'block';

      const canvas = await (html2canvas as any)(element, {
        scale: 2.5,
        useCORS: true,
        allowTaint: true,
        backgroundColor: '#FAF7F2',
        logging: false,
      });

      element.style.display = 'none';

      const image = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.href = image;
      link.download = `bibi-kitchen-prep-${dateScope === 'today' ? 'today' : customDate}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showToast({ title: 'บันทึกรูปภาพใบเตรียมของสำเร็จ', variant: 'success' });
    } catch (err) {
      console.error('Export error', err);
      showToast({ title: 'ไม่สามารถบันทึกรูปภาพได้', variant: 'error' });
    } finally {
      if (exportCardRef.current) {
        exportCardRef.current.style.display = 'none';
      }
      setIsExporting(false);
    }
  };

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        size="xl"
        className="max-w-4xl w-[calc(100%-1rem)] sm:w-full mx-auto shadow-2xl"
        title={
          <div className="flex items-center gap-2.5 sm:gap-3 text-left">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0">
              <FontAwesomeIcon icon={faKitchenSet} className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-sm sm:text-base text-ink tracking-tight">
                  ใบสรุปยอดอบ & เตรียมของประจำวัน
                </span>
                <Badge variant="purple" size="sm" className="hidden sm:inline-flex text-[11px]">
                  Kitchen Prep
                </Badge>
              </div>
              <p className="text-[11px] text-ink-muted font-normal truncate mt-0.5">
                Bibi&apos;s Treats · สรุปจำนวนชิ้นแต่ละเมนูเพื่อเข้าเตาอบและจัดแพ็กลงกล่อง
              </p>
            </div>
          </div>
        }
        footer={
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 w-full text-xs">
            <span className="text-ink-muted text-[11px] hidden sm:inline-block">
              คลิกที่แถวรายการเพื่อ <strong className="text-ink">ติ๊กเช็กขนม</strong> ที่อบเสร็จแล้ว
            </span>

            <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleExportImage}
                disabled={isExporting || aggregatedItems.length === 0}
                className="text-xs gap-1.5 flex-1 sm:flex-initial"
              >
                <FontAwesomeIcon
                  icon={isExporting ? faRotate : faDownload}
                  className={`w-3.5 h-3.5 ${isExporting ? 'animate-spin' : ''}`}
                />
                <span>บันทึกรูปภาพ</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handlePrint}
                disabled={aggregatedItems.length === 0}
                className="text-xs gap-1.5 flex-1 sm:flex-initial"
              >
                <FontAwesomeIcon icon={faPrint} className="w-3.5 h-3.5" />
                <span>พิมพ์ใบ</span>
              </Button>

              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleCopyForLine}
                disabled={aggregatedItems.length === 0}
                className="text-xs gap-1.5 flex-1 sm:flex-initial font-medium shadow-sm"
              >
                <FontAwesomeIcon icon={copied ? faCheckDouble : faCopy} className="w-3.5 h-3.5" />
                <span>{copied ? 'คัดลอกแล้ว!' : 'คัดลอกส่ง LINE'}</span>
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Controls Bar */}
          <div className="p-3 rounded-xl bg-surface-secondary/70 border border-surface-border flex flex-wrap items-center justify-between gap-2.5 text-xs">
            {/* Segmented Date Pills */}
            <div className="inline-flex p-1 bg-surface rounded-lg border border-surface-border gap-1 overflow-x-auto max-w-full">
              <button
                type="button"
                onClick={() => setDateScope('today')}
                className={`px-2.5 sm:px-3 py-1 rounded text-xs font-medium transition-all whitespace-nowrap ${
                  dateScope === 'today'
                    ? 'bg-primary text-black font-semibold shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                วันนี้ (Today)
              </button>
              <button
                type="button"
                onClick={() => setDateScope('all_pending')}
                className={`px-2.5 sm:px-3 py-1 rounded text-xs font-medium transition-all whitespace-nowrap ${
                  dateScope === 'all_pending'
                    ? 'bg-primary text-black font-semibold shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                ทั้งหมดที่รอเตรียม
              </button>
              <button
                type="button"
                onClick={() => setDateScope('custom')}
                className={`px-2.5 sm:px-3 py-1 rounded text-xs font-medium transition-all whitespace-nowrap ${
                  dateScope === 'custom'
                    ? 'bg-primary text-black font-semibold shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                เลือกวันที่
              </button>
            </div>

            {/* Custom Date Input */}
            {dateScope === 'custom' && (
              <div className="flex items-center gap-1.5">
                <span className="text-ink-muted text-xs">วันที่:</span>
                <input
                  type="date"
                  value={customDate}
                  onChange={(e) => setCustomDate(e.target.value)}
                  className="bg-surface border border-surface-border rounded-md px-2 py-1 text-ink text-xs focus:outline-none focus:border-primary"
                />
              </div>
            )}

            {/* Include Pending Toggle */}
            <label className="flex items-center gap-1.5 cursor-pointer select-none text-ink-secondary hover:text-ink text-xs ml-auto">
              <input
                type="checkbox"
                checked={includePending}
                onChange={(e) => setIncludePending(e.target.checked)}
                className="rounded border-surface-border text-primary focus:ring-0 w-3.5 h-3.5 accent-primary cursor-pointer"
              />
              <span className="text-[11px] sm:text-xs">รวมรอชำระเงิน (Pending)</span>
            </label>
          </div>

          {/* Summary KPI Strip (3 Cards) */}
          <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
            <div className="p-3 sm:p-3.5 rounded-xl bg-surface-secondary/50 border border-surface-border flex flex-col justify-between">
              <span className="text-[11px] sm:text-xs text-ink-muted font-medium truncate">
                ขนมที่ต้องอบ/เตรียม
              </span>
              <div className="text-xl sm:text-2xl font-bold font-mono-num text-primary mt-1 flex items-baseline gap-1">
                {totalPieces}
                <span className="text-[11px] font-normal text-ink-muted">ชิ้น</span>
              </div>
            </div>

            <div className="p-3 sm:p-3.5 rounded-xl bg-surface-secondary/50 border border-surface-border flex flex-col justify-between">
              <span className="text-[11px] sm:text-xs text-ink-muted font-medium truncate">
                จำนวนออเดอร์ในรอบนี้
              </span>
              <div className="text-xl sm:text-2xl font-bold font-mono-num text-ink mt-1 flex items-baseline gap-1">
                {filteredOrders.length}
                <span className="text-[11px] font-normal text-ink-muted">ออเดอร์</span>
              </div>
            </div>

            <div className="p-3 sm:p-3.5 rounded-xl bg-surface-secondary/50 border border-surface-border flex flex-col justify-between">
              <span className="text-[11px] sm:text-xs text-ink-muted font-medium truncate">
                จำนวนเมนูที่ต้องทำ
              </span>
              <div className="text-xl sm:text-2xl font-bold font-mono-num text-ink mt-1 flex items-baseline gap-1">
                {aggregatedItems.length}
                <span className="text-[11px] font-normal text-ink-muted">เมนู</span>
              </div>
            </div>
          </div>

          {/* Current Date & Status Bar */}
          <div className="flex items-center justify-between text-[11px] sm:text-xs text-ink-muted px-1">
            <div className="flex items-center gap-1.5 truncate">
              <FontAwesomeIcon icon={faCalendarDays} className="text-primary w-3 h-3 shrink-0" />
              <span className="truncate">รอบ: <strong className="text-ink font-medium">{dateLabel}</strong></span>
            </div>
            <span className="shrink-0 font-light">
              สถานะ: <strong className="text-primary font-medium">{includePending ? 'รวมทุกสถานะ' : 'ยืนยันแล้ว'}</strong>
            </span>
          </div>

          {/* Items Table */}
          {aggregatedItems.length === 0 ? (
            <div className="py-12 text-center rounded-xl border border-dashed border-surface-border bg-surface-secondary/20">
              <FontAwesomeIcon icon={faBox} className="w-8 h-8 text-ink-muted/50 mb-2.5" />
              <p className="text-xs text-ink-muted">ไม่มีรายการขนมที่ต้องเตรียมในรอบนี้</p>
            </div>
          ) : (
            <div className="border border-surface-border rounded-xl overflow-hidden shadow-xs bg-surface">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse min-w-[500px]">
                  <thead>
                    <tr className="bg-surface-secondary/80 border-b border-surface-border text-ink-muted font-medium">
                      <th className="py-2.5 px-3 w-10 text-center font-mono">#</th>
                      <th className="py-2.5 px-3">ชื่อเมนูขนม</th>
                      <th className="py-2.5 px-3 text-center w-28">ต้องอบรวม</th>
                      <th className="py-2.5 px-3 text-center w-24">ออเดอร์</th>
                      <th className="py-2.5 px-3">คำสั่งซื้อที่สั่ง</th>
                      <th className="py-2.5 px-3 text-center w-12">เช็ก</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-border/60">
                    {aggregatedItems.map((item, idx) => {
                      const isDone = Boolean(checkedItems[item.productName]);
                      return (
                        <tr
                          key={item.productName}
                          onClick={() => toggleCheck(item.productName)}
                          className={`transition-colors cursor-pointer select-none ${
                            isDone ? 'bg-surface-secondary/40 opacity-50' : 'hover:bg-surface-secondary/40'
                          }`}
                        >
                          <td className="py-3 px-3 text-center font-mono text-ink-muted">
                            {idx + 1}
                          </td>
                          <td className="py-3 px-3">
                            <div className={`font-medium text-ink ${isDone ? 'line-through text-ink-muted' : ''}`}>
                              {item.productName}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-center">
                            <span className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-full text-xs font-bold font-mono-num bg-primary/15 text-primary border border-primary/25 min-w-[2.75rem]">
                              {item.totalQuantity} ชิ้น
                            </span>
                          </td>
                          <td className="py-3 px-3 text-center font-mono-num text-ink-secondary">
                            {item.orderCount}
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex flex-wrap gap-1 max-w-sm">
                              {item.orders.map((o) => (
                                <span
                                  key={o.orderNumber}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-secondary border border-surface-border text-[10px] text-ink-secondary"
                                  title={`${o.customerName} (${o.status})`}
                                >
                                  <span className="font-mono-num text-ink font-medium">#{o.orderNumber}</span>
                                  <span className="text-primary font-mono-num font-semibold">x{o.quantity}</span>
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-center">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleCheck(item.productName);
                              }}
                              className={`w-4 h-4 rounded border flex items-center justify-center transition-all mx-auto ${
                                isDone
                                  ? 'bg-primary border-primary text-black'
                                  : 'border-surface-border hover:border-primary bg-surface'
                              }`}
                            >
                              {isDone && <FontAwesomeIcon icon={faCheck} className="w-2.5 h-2.5" />}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* =========================================================================
          OFF-SCREEN LUXURY ARTISANAL BAKERY SLIP (For High-Resolution Image Export)
          Captured by html2canvas: Always complete, unclipped, clean ivory luxury slip
          ========================================================================= */}
      <div
        ref={exportCardRef}
        style={{
          display: 'none',
          position: 'fixed',
          left: '-9999px',
          top: 0,
          width: '760px',
          backgroundColor: '#FAF7F2',
          color: '#1c1917',
          padding: '36px 40px',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          boxSizing: 'border-box',
        }}
      >
        {/* Luxury Slip Header */}
        <div style={{ borderBottom: '2px solid #e7e5e4', paddingBottom: '20px', marginBottom: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <h1 style={{ margin: 0, fontSize: '26px', fontWeight: '700', color: '#1c1917', letterSpacing: '-0.5px' }}>
                Bibi&apos;s Treats
              </h1>
              <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#78716c', letterSpacing: '0.5px' }}>
                Artisanal Bakery & Handcrafted Treats · ใบสรุปยอดเตรียมอบขนมประจำวัน
              </p>
            </div>
            <div style={{ textAlign: 'right' }}>
              <span style={{ display: 'inline-block', backgroundColor: '#1c1917', color: '#FAF7F2', padding: '6px 14px', borderRadius: '20px', fontSize: '12px', fontWeight: '600' }}>
                Kitchen Prep Sheet
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '16px', fontSize: '12px', color: '#57534e' }}>
            <div>
              📅 รอบการทำ: <strong>{dateLabel}</strong>
            </div>
            <div>
              สถานะ: <strong>{includePending ? 'รวมออเดอร์ทั้งหมด' : 'เฉพาะที่ยืนยันแล้ว'}</strong> · สร้างเมื่อ {new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.
            </div>
          </div>
        </div>

        {/* 3 Metric Summary Boxes */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '16px', marginBottom: '24px' }}>
          <div style={{ backgroundColor: '#ffffff', border: '1px solid #e7e5e4', borderRadius: '12px', padding: '16px', textAlign: 'center' }}>
            <div style={{ fontSize: '12px', color: '#78716c', fontWeight: '500' }}>ขนมที่ต้องอบรวม</div>
            <div style={{ fontSize: '28px', fontWeight: '800', color: '#1c1917', marginTop: '4px' }}>
              {totalPieces} <span style={{ fontSize: '14px', fontWeight: 'normal', color: '#78716c' }}>ชิ้น</span>
            </div>
          </div>

          <div style={{ backgroundColor: '#ffffff', border: '1px solid #e7e5e4', borderRadius: '12px', padding: '16px', textAlign: 'center' }}>
            <div style={{ fontSize: '12px', color: '#78716c', fontWeight: '500' }}>จำนวนคำสั่งซื้อ</div>
            <div style={{ fontSize: '28px', fontWeight: '800', color: '#1c1917', marginTop: '4px' }}>
              {filteredOrders.length} <span style={{ fontSize: '14px', fontWeight: 'normal', color: '#78716c' }}>ออเดอร์</span>
            </div>
          </div>

          <div style={{ backgroundColor: '#ffffff', border: '1px solid #e7e5e4', borderRadius: '12px', padding: '16px', textAlign: 'center' }}>
            <div style={{ fontSize: '12px', color: '#78716c', fontWeight: '500' }}>จำนวนเมนูที่ต้องทำ</div>
            <div style={{ fontSize: '28px', fontWeight: '800', color: '#1c1917', marginTop: '4px' }}>
              {aggregatedItems.length} <span style={{ fontSize: '14px', fontWeight: 'normal', color: '#78716c' }}>เมนู</span>
            </div>
          </div>
        </div>

        {/* Elegant Items Table */}
        <table style={{ width: '100%', borderCollapse: 'collapse', backgroundColor: '#ffffff', borderRadius: '12px', overflow: 'hidden', border: '1px solid #e7e5e4' }}>
          <thead>
            <tr style={{ backgroundColor: '#f5f5f4', borderBottom: '1px solid #e7e5e4', color: '#78716c', fontSize: '12px', textAlign: 'left' }}>
              <th style={{ padding: '12px 14px', width: '40px', textAlign: 'center' }}>#</th>
              <th style={{ padding: '12px 14px' }}>ชื่อเมนูขนม</th>
              <th style={{ padding: '12px 14px', width: '120px', textAlign: 'center' }}>จำนวนที่ต้องอบ</th>
              <th style={{ padding: '12px 14px', width: '90px', textAlign: 'center' }}>ออเดอร์</th>
              <th style={{ padding: '12px 14px' }}>เลขออเดอร์ที่สั่ง</th>
              <th style={{ padding: '12px 14px', width: '50px', textAlign: 'center' }}>เช็ก</th>
            </tr>
          </thead>
          <tbody>
            {aggregatedItems.map((item, idx) => (
              <tr key={item.productName} style={{ borderBottom: idx < aggregatedItems.length - 1 ? '1px solid #f5f5f4' : 'none', fontSize: '12.5px' }}>
                <td style={{ padding: '12px 14px', textAlign: 'center', color: '#a8a29e', fontFamily: 'monospace' }}>
                  {idx + 1}
                </td>
                <td style={{ padding: '12px 14px', fontWeight: '600', color: '#1c1917' }}>
                  {item.productName}
                </td>
                <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                  <span style={{ display: 'inline-block', backgroundColor: '#fef3c7', color: '#b45309', padding: '4px 12px', borderRadius: '16px', fontWeight: '700', fontSize: '13px' }}>
                    {item.totalQuantity} ชิ้น
                  </span>
                </td>
                <td style={{ padding: '12px 14px', textAlign: 'center', color: '#57534e' }}>
                  {item.orderCount}
                </td>
                <td style={{ padding: '12px 14px' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    {item.orders.map((o) => (
                      <span key={o.orderNumber} style={{ backgroundColor: '#f5f5f4', border: '1px solid #e7e5e4', borderRadius: '4px', padding: '2px 6px', fontSize: '11px', color: '#44403c', fontFamily: 'monospace' }}>
                        #{o.orderNumber} <strong>(x{o.quantity})</strong>
                      </span>
                    ))}
                  </div>
                </td>
                <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                  <div style={{ width: '16px', height: '16px', border: '1.5px solid #a8a29e', borderRadius: '4px', margin: '0 auto' }} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Luxury Slip Footer */}
        <div style={{ marginTop: '28px', paddingTop: '16px', borderTop: '1px solid #e7e5e4', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11.5px', color: '#78716c' }}>
          <div>
            ✨ อบสดใหม่จากเตาทุกวันด้วยความพิถีพิถัน · <strong>Bibi&apos;s Treats</strong>
          </div>
          <div>
            เอกสารสำหรับการจัดการภายในครัว (Kitchen Production Slip)
          </div>
        </div>
      </div>
    </>
  );
}
