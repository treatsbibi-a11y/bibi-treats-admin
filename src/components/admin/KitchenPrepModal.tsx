'use client';

import React, { useState, useMemo } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faKitchenSet,
  faCalendarDays,
  faCopy,
  faPrint,
  faXmark,
  faCheck,
  faBox,
  faDownload,
  faRotate,
  faCheckDouble,
} from '@fortawesome/free-solid-svg-icons';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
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

  // Filter orders according to date and status
  const filteredOrders = useMemo(() => {
    return orders.filter((order) => {
      // Exclude cancelled and already completed orders for kitchen prep
      if (order.status === 'CANCELLED') return false;

      // Status check
      if (!includePending && order.status === 'PENDING') {
        return false;
      }

      // Date check
      if (dateScope === 'all_pending') {
        return ['PENDING', 'CONFIRMED', 'SLIP_UPLOADED', 'PREPARING'].includes(order.status);
      }

      const orderDate = new Date(order.createdAt);
      const targetDateStr = dateScope === 'today'
        ? new Date().toISOString().split('T')[0]
        : customDate;

      // Match local date YYYY-MM-DD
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

    // Sort by quantity descending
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

  // Handle Print Sheet
  const handlePrint = () => {
    window.print();
  };

  // Handle Export Image
  const handleExportImage = async () => {
    const element = document.getElementById('kitchen-printable-sheet');
    if (!element || isExporting) return;

    try {
      setIsExporting(true);
      const html2canvas = (await import('html2canvas')).default;

      const canvas = await (html2canvas as any)(element, {
        scale: 2.5,
        useCORS: true,
        allowTaint: true,
        backgroundColor: '#0c1017',
        logging: false,
      });

      const image = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.href = image;
      link.download = `kitchen-prep-${dateScope === 'today' ? 'today' : customDate}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showToast({ title: 'บันทึกรูปภาพใบเตรียมของสำเร็จ', variant: 'success' });
    } catch (err) {
      console.error('Export error', err);
      showToast({ title: 'ไม่สามารถบันทึกรูปภาพได้', variant: 'error' });
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      hideHeader={true}
      size="xl"
      bodyClassName="p-0 overflow-hidden"
      className="p-0 border border-stone-800 bg-[#0d121c] text-stone-100 shadow-2xl rounded-2xl max-w-4xl"
    >
      <div className="flex flex-col max-h-[85vh] bg-[#0d121c]">
        {/* Luxury Header Bar */}
        <div className="px-6 py-4 border-b border-stone-800/80 flex items-center justify-between bg-gradient-to-r from-[#121926] via-[#0f1622] to-[#0d121c]">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500/20 to-amber-600/5 border border-amber-500/30 flex items-center justify-center text-amber-400 shadow-sm">
              <FontAwesomeIcon icon={faKitchenSet} className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-medium text-base text-stone-100 tracking-tight">
                  ใบสรุปยอดอบ & เตรียมของประจำวัน
                </h3>
                <span className="text-[11px] font-mono uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400/90 border border-amber-500/20">
                  Kitchen Prep
                </span>
              </div>
              <p className="text-xs text-stone-400 font-light mt-0.5">
                Bibi&apos;s Treats · สรุปจำนวนชิ้นแต่ละเมนูเพื่อเข้าเตาอบและจัดแพ็กลงกล่อง
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-stone-800/60 flex items-center justify-center text-stone-400 hover:text-stone-200 transition-colors"
            aria-label="ปิดหน้าต่าง"
          >
            <FontAwesomeIcon icon={faXmark} className="w-4 h-4" />
          </button>
        </div>

        {/* Elegant Scope Controls */}
        <div className="px-6 py-3 border-b border-stone-800/60 bg-[#0a0e17]/80 flex flex-wrap items-center justify-between gap-3 text-xs">
          {/* Segmented Pills */}
          <div className="inline-flex p-1 bg-stone-900/90 rounded-lg border border-stone-800 gap-1">
            <button
              type="button"
              onClick={() => setDateScope('today')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all ${
                dateScope === 'today'
                  ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30 shadow-sm'
                  : 'text-stone-400 hover:text-stone-200 hover:bg-stone-800/40'
              }`}
            >
              วันนี้ (Today)
            </button>
            <button
              type="button"
              onClick={() => setDateScope('all_pending')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all ${
                dateScope === 'all_pending'
                  ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30 shadow-sm'
                  : 'text-stone-400 hover:text-stone-200 hover:bg-stone-800/40'
              }`}
            >
              ทั้งหมดที่รอเตรียมจัดส่ง
            </button>
            <button
              type="button"
              onClick={() => setDateScope('custom')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all ${
                dateScope === 'custom'
                  ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30 shadow-sm'
                  : 'text-stone-400 hover:text-stone-200 hover:bg-stone-800/40'
              }`}
            >
              เลือกวันที่
            </button>
          </div>

          {/* Custom Date Input */}
          {dateScope === 'custom' && (
            <div className="flex items-center gap-2">
              <span className="text-stone-400 text-xs">วันที่:</span>
              <input
                type="date"
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                className="bg-stone-900 border border-stone-800 rounded-lg px-2.5 py-1 text-stone-200 text-xs focus:outline-none focus:border-amber-500/50"
              />
            </div>
          )}

          {/* Include Pending Toggle */}
          <label className="flex items-center gap-2 cursor-pointer select-none text-stone-400 hover:text-stone-200 text-xs ml-auto">
            <input
              type="checkbox"
              checked={includePending}
              onChange={(e) => setIncludePending(e.target.checked)}
              className="rounded border-stone-700 bg-stone-900 text-amber-500 focus:ring-0 w-3.5 h-3.5 accent-amber-500 cursor-pointer"
            />
            <span>รวมออเดอร์รอชำระเงิน (Pending)</span>
          </label>
        </div>

        {/* Scrollable Sheet Content (Single clean scrollbar) */}
        <div
          className="flex-1 overflow-y-auto px-6 py-5 space-y-5"
          id="kitchen-printable-sheet"
        >
          {/* Summary KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-4 rounded-xl bg-gradient-to-br from-amber-500/[0.08] to-transparent border border-amber-500/20 flex flex-col justify-between">
              <span className="text-xs text-amber-300/80 font-medium tracking-wide">
                ขนมที่ต้องอบ / เตรียมรวม
              </span>
              <div className="text-3xl font-bold font-mono text-amber-300 mt-2 flex items-baseline gap-1.5">
                {totalPieces}
                <span className="text-xs font-normal text-stone-400">ชิ้น</span>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-stone-900/60 border border-stone-800/80 flex flex-col justify-between">
              <span className="text-xs text-stone-400 font-medium tracking-wide">
                จำนวนคำสั่งซื้อในรอบนี้
              </span>
              <div className="text-3xl font-bold font-mono text-stone-100 mt-2 flex items-baseline gap-1.5">
                {filteredOrders.length}
                <span className="text-xs font-normal text-stone-400">ออเดอร์</span>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-stone-900/60 border border-stone-800/80 flex flex-col justify-between">
              <span className="text-xs text-stone-400 font-medium tracking-wide">
                จำนวนเมนูที่ต้องทำ
              </span>
              <div className="text-3xl font-bold font-mono text-stone-100 mt-2 flex items-baseline gap-1.5">
                {aggregatedItems.length}
                <span className="text-xs font-normal text-stone-400">เมนู</span>
              </div>
            </div>
          </div>

          {/* Current Date & Status Bar */}
          <div className="flex items-center justify-between text-xs text-stone-400 px-1 pt-1 border-t border-stone-800/40">
            <div className="flex items-center gap-1.5">
              <FontAwesomeIcon icon={faCalendarDays} className="text-amber-400/80 w-3.5 h-3.5" />
              <span>สรุปสำหรับ: <strong className="text-stone-200 font-medium">{dateLabel}</strong></span>
            </div>
            <span className="font-light">
              สถานะ: <strong className="text-amber-400 font-medium">{includePending ? 'รวมทุกสถานะ' : 'เฉพาะที่ยืนยันแล้ว'}</strong>
            </span>
          </div>

          {/* Items Table */}
          {aggregatedItems.length === 0 ? (
            <div className="py-14 text-center rounded-xl border border-dashed border-stone-800 bg-stone-900/20">
              <FontAwesomeIcon icon={faBox} className="w-9 h-9 text-stone-600 mb-3" />
              <p className="text-sm text-stone-400">ยังไม่มีรายการออเดอร์ในรอบวันที่หรือสถานะที่เลือก</p>
            </div>
          ) : (
            <div className="border border-stone-800 rounded-xl overflow-hidden shadow-sm bg-stone-900/40">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-stone-900/90 border-b border-stone-800 text-stone-400 font-medium tracking-wide">
                    <th className="py-3 px-4 w-12 text-center font-mono">#</th>
                    <th className="py-3 px-4">ชื่อเมนูขนม</th>
                    <th className="py-3 px-4 text-center w-32">จำนวนที่ต้องอบ</th>
                    <th className="py-3 px-4 text-center w-28">จำนวนออเดอร์</th>
                    <th className="py-3 px-4">รายละเอียดคำสั่งซื้อที่สั่ง</th>
                    <th className="py-3 px-4 text-center w-16">เช็ก</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-800/60">
                  {aggregatedItems.map((item, idx) => {
                    const isDone = Boolean(checkedItems[item.productName]);
                    return (
                      <tr
                        key={item.productName}
                        onClick={() => toggleCheck(item.productName)}
                        className={`transition-colors cursor-pointer select-none ${
                          isDone
                            ? 'bg-emerald-950/20 opacity-60'
                            : 'hover:bg-stone-800/30'
                        }`}
                      >
                        <td className="py-3.5 px-4 text-center font-mono text-stone-500">
                          {idx + 1}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className={`font-medium text-sm text-stone-100 ${isDone ? 'line-through text-stone-400' : ''}`}>
                            {item.productName}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <span className="inline-flex items-center justify-center px-3 py-1 rounded-full text-sm font-bold font-mono bg-amber-500/15 text-amber-300 border border-amber-500/25 min-w-[3.25rem]">
                            {item.totalQuantity}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-center font-mono text-stone-300">
                          {item.orderCount} ออเดอร์
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap gap-1.5 max-w-md">
                            {item.orders.map((o) => (
                              <span
                                key={o.orderNumber}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-stone-800/80 border border-stone-700/60 text-[11px] text-stone-300"
                                title={`${o.customerName} (${o.status})`}
                              >
                                <span className="font-mono font-medium text-stone-200">#{o.orderNumber}</span>
                                <span className="text-amber-400 font-mono font-semibold">x{o.quantity}</span>
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleCheck(item.productName);
                            }}
                            className={`w-5 h-5 rounded-md border flex items-center justify-center transition-all mx-auto ${
                              isDone
                                ? 'bg-emerald-600 border-emerald-500 text-white'
                                : 'border-stone-700 hover:border-amber-400 bg-stone-900'
                            }`}
                          >
                            {isDone && <FontAwesomeIcon icon={faCheck} className="w-3 h-3" />}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Premium Luxury Footer */}
        <div className="px-6 py-4 border-t border-stone-800 bg-[#0a0e17] flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-stone-400 font-light flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 inline-block" />
            <span>คลิกที่แถวรายการเพื่อติ๊กเช็กขนมที่อบเสร็จแล้ว</span>
          </div>

          <div className="flex items-center gap-2.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExportImage}
              disabled={isExporting || aggregatedItems.length === 0}
              className="text-xs gap-1.5 border-stone-700 hover:bg-stone-800/60 text-stone-300 font-normal"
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
              className="text-xs gap-1.5 border-stone-700 hover:bg-stone-800/60 text-stone-300 font-normal"
            >
              <FontAwesomeIcon icon={faPrint} className="w-3.5 h-3.5" />
              <span>พิมพ์ใบเตรียมของ</span>
            </Button>

            <Button
              type="button"
              size="sm"
              onClick={handleCopyForLine}
              disabled={aggregatedItems.length === 0}
              className={`text-xs gap-1.5 font-medium transition-all ${
                copied
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm'
              }`}
            >
              <FontAwesomeIcon icon={copied ? faCheckDouble : faCopy} className="w-3.5 h-3.5" />
              <span>{copied ? 'คัดลอกสำเร็จแล้ว!' : 'คัดลอกส่ง LINE'}</span>
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
