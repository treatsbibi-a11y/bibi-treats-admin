'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faBars,
  faBell,
  faMagnifyingGlass,
  faMoon,
  faSun,
  faGear,
  faArrowUpRightFromSquare,
  faRightFromBracket,
  faChevronRight,
  faBagShopping,
  faSpinner,
  faCheckCircle,
  faPaperPlane,
} from '@fortawesome/free-solid-svg-icons';
import { getBreadcrumbs } from '@/lib/admin-nav';
import { getStorefrontUrl } from '@/lib/utils';
import { useTheme } from '@/components/theme/ThemeProvider';
import { DropdownMenu } from '@/components/ui/DropdownMenu';
import { showToast } from '@/components/ui/Toast';
import { OrderDetail, StoreSettingsData } from '@/types';

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function waitForActiveWorker(reg: ServiceWorkerRegistration, timeoutMs = 4000): Promise<ServiceWorkerRegistration> {
  if (reg.active) return reg;
  const worker = reg.installing || reg.waiting;
  if (!worker) return reg;

  await withTimeout(
    new Promise<void>((resolve) => {
      if (worker.state === 'activated') {
        resolve();
        return;
      }
      const onChange = () => {
        if (worker.state === 'activated' || reg.active) {
          worker.removeEventListener('statechange', onChange);
          resolve();
        }
      };
      worker.addEventListener('statechange', onChange);
    }),
    timeoutMs,
    'Service Worker ใช้เวลาเปิดนานเกินไป'
  );
  return reg;
}

interface AdminHeaderProps {
  onOpenMobileSidebar: () => void;
  onToggleDesktopSidebar: () => void;
  onOpenCommandPalette: () => void;
  pendingOrders?: OrderDetail[];
  storeSettings: StoreSettingsData | null;
  togglingStore?: boolean;
  onToggleStoreStatus: () => void;
}

export default function AdminHeader({
  onOpenMobileSidebar,
  onToggleDesktopSidebar,
  onOpenCommandPalette,
  pendingOrders = [],
  storeSettings,
  togglingStore = false,
  onToggleStoreStatus,
}: AdminHeaderProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { resolvedTheme, toggleTheme } = useTheme();
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [pushSupported, setPushSupported] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [testingPush, setTestingPush] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const supported =
      'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
    setPushSupported(supported);
    if (!supported) return;

    navigator.serviceWorker
      .register('/sw.js')
      .then(async (reg) => {
        const sub = await reg.pushManager.getSubscription();
        if (sub && Notification.permission === 'granted') {
          setPushEnabled(true);
        }
      })
      .catch(() => {});
  }, []);

  const handleToggleWebPush = async () => {
    if (!pushSupported || pushBusy) return;
    setPushBusy(true);
    try {
      if (pushEnabled) {
        const reg =
          (await navigator.serviceWorker.getRegistration('/')) ||
          (await navigator.serviceWorker.register('/sw.js'));
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          await withTimeout(
            fetch('/api/admin/push/subscribe', {
              method: 'DELETE',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ endpoint: sub.endpoint }),
            }),
            5000,
            'ยกเลิกการแจ้งเตือนล่าช้า'
          );
          await sub.unsubscribe();
        }
        setPushEnabled(false);
        showToast({ title: 'ปิดการแจ้งเตือนบนอุปกรณ์นี้แล้ว', variant: 'info' });
      } else {
        let permission: NotificationPermission = Notification.permission;
        if (permission === 'denied') {
          showToast({ title: 'การแจ้งเตือนถูกปิดไว้ กรุณาเปิดสิทธิ์ที่ไอคอนแม่กุญแจหรือใช้ Chrome', variant: 'error' });
          setPushBusy(false);
          return;
        }
        if (permission === 'default') {
          permission = await withTimeout(
            Notification.requestPermission(),
            6000,
            'เบราว์เซอร์นี้ไม่แสดงหน้าต่างขอสิทธิ์แจ้งเตือน กรุณาใช้ Google Chrome'
          );
        }
        if (permission !== 'granted') {
          showToast({ title: 'กรุณาอนุญาตการแจ้งเตือนในเบราว์เซอร์', variant: 'error' });
          setPushBusy(false);
          return;
        }

        const [reg, publicKey] = await Promise.all([
          (async () => {
            const existing =
              (await navigator.serviceWorker.getRegistration('/')) ||
              (await navigator.serviceWorker.register('/sw.js'));
            return waitForActiveWorker(existing, 4000);
          })(),
          (async () => {
            let key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '';
            if (!key) {
              const res = await withTimeout(
                fetch('/api/admin/push/subscribe'),
                5000,
                'ดึงคีย์แจ้งเตือนล่าช้า'
              );
              if (res.ok) {
                const data = await res.json();
                key = data.publicKey || '';
              }
            }
            return key;
          })(),
        ]);

        if (!publicKey) throw new Error('Missing VAPID public key');

        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          sub = await withTimeout(
            reg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(publicKey),
            }),
            8000,
            'การเชื่อมต่อ Push ใช้เวลานานเกินไป'
          );
        }

        const saveRes = await withTimeout(
          fetch('/api/admin/push/subscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ subscription: sub.toJSON() }),
          }),
          6000,
          'บันทึกข้อมูลแจ้งเตือนล่าช้า'
        );

        if (!saveRes.ok) throw new Error('Failed to save admin subscription');
        setPushEnabled(true);
        showToast({ title: 'เปิดแจ้งเตือนออเดอร์ใหม่บนอุปกรณ์นี้แล้ว', variant: 'success' });
      }
    } catch (err) {
      console.error('Admin web push toggle error:', err);
      showToast({ title: 'ไม่สามารถตั้งค่าการแจ้งเตือนได้', variant: 'error' });
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestWebPush = async () => {
    if (testingPush) return;
    setTestingPush(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      const res = await fetch('/api/admin/push/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub?.endpoint }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'ส่งทดสอบไม่สำเร็จ');
      }
      showToast({ title: 'ส่งการแจ้งเตือนทดสอบแล้ว', variant: 'success' });
    } catch (err: any) {
      showToast({ title: err?.message || 'ส่งทดสอบไม่สำเร็จ', variant: 'error' });
    } finally {
      setTestingPush(false);
    }
  };

  const breadcrumbs = getBreadcrumbs(pathname);
  const pendingCount = pendingOrders.length;

  const handleLogout = async () => {
    setProfileOpen(false);
    try {
      await fetch('/api/admin/logout', { method: 'POST' });
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      router.push('/login');
      router.refresh();
    }
  };

  return (
    <header className="sticky top-0 z-30 h-14 bg-surface border-b border-surface-border px-3 sm:px-5 flex items-center justify-between gap-2 no-print">
      {/* Left: Sidebar Toggle & Auto-linked Breadcrumbs */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileSidebar}
          className="lg:hidden p-2 min-h-[38px] min-w-[38px] flex items-center justify-center rounded text-ink-secondary hover:text-ink hover:bg-surface-secondary transition-colors"
          aria-label="เปิดเมนูนำทาง"
        >
          <FontAwesomeIcon icon={faBars} className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onToggleDesktopSidebar}
          className="hidden lg:inline-flex p-2 min-h-[36px] min-w-[36px] items-center justify-center rounded text-ink-secondary hover:text-ink hover:bg-surface-secondary transition-colors"
          aria-label="ย่อหรือขยายแถบเมนูด้านข้าง"
          title="ย่อ/ขยายเมนู"
        >
          <FontAwesomeIcon icon={faBars} className="w-4 h-4" />
        </button>

        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 min-w-0 text-[13px]">
          {breadcrumbs.map((seg, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <React.Fragment key={`${seg.label}-${idx}`}>
                {idx > 0 && (
                  <FontAwesomeIcon
                    icon={faChevronRight}
                    className="w-2.5 h-2.5 text-ink-muted shrink-0 hidden sm:inline"
                  />
                )}
                {isLast || !seg.href ? (
                  <span className="font-semibold text-ink truncate">{seg.label}</span>
                ) : (
                  <Link
                    href={seg.href}
                    className="text-ink-muted hover:text-ink transition-colors truncate hidden sm:inline"
                  >
                    {seg.label}
                  </Link>
                )}
              </React.Fragment>
            );
          })}
        </nav>
      </div>

      {/* Right: Command Palette, Store Toggle, Theme Toggle, Bell Menu, Profile Menu */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {/* Quick Search Trigger */}
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="inline-flex items-center gap-2 px-2.5 sm:px-3 h-8 sm:w-44 md:w-56 rounded-md border border-surface-border bg-surface-secondary/80 hover:bg-surface-secondary hover:border-ink-muted/60 text-ink-muted hover:text-ink text-xs transition-colors"
          title="ค้นหาด่วน"
          aria-label="ค้นหาด่วน"
        >
          <FontAwesomeIcon icon={faMagnifyingGlass} className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline truncate">ค้นหาด่วน...</span>
        </button>

        {/* Store Active Toggle */}
        <button
          type="button"
          onClick={onToggleStoreStatus}
          disabled={togglingStore || !storeSettings}
          className={`inline-flex items-center gap-1.5 px-2.5 h-8 rounded text-xs font-medium border transition-colors disabled:opacity-50 ${
            storeSettings?.isStoreOpen
              ? 'bg-semantic-green-lt border-semantic-green/25 text-semantic-green hover:opacity-90'
              : 'bg-surface-secondary border-surface-border text-ink-secondary hover:text-ink'
          }`}
          title="คลิกเพื่อสลับสถานะเปิด/ปิดรับออเดอร์"
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              storeSettings?.isStoreOpen ? 'bg-semantic-green' : 'bg-ink-muted'
            }`}
          />
          <span className="hidden sm:inline">
            {storeSettings?.isStoreOpen ? 'เปิดรับออเดอร์' : 'ปิดรับชั่วคราว'}
          </span>
          <span className="sm:hidden">
            {storeSettings?.isStoreOpen ? 'เปิด' : 'ปิด'}
          </span>
        </button>

        {/* Light / Dark Mode Toggle */}
        <button
          type="button"
          onClick={toggleTheme}
          className="p-2 h-8 w-8 inline-flex items-center justify-center rounded border border-transparent hover:border-surface-border hover:bg-surface-secondary text-ink-secondary hover:text-ink transition-colors"
          title={resolvedTheme === 'dark' ? 'สลับเป็นโหมดสว่าง' : 'สลับเป็นโหมดมืด'}
          aria-label={resolvedTheme === 'dark' ? 'สลับเป็นโหมดสว่าง' : 'สลับเป็นโหมดมืด'}
        >
          <FontAwesomeIcon
            icon={resolvedTheme === 'dark' ? faSun : faMoon}
            className="w-3.5 h-3.5"
          />
        </button>

        {/* Notifications Bell Dropdown */}
        <DropdownMenu
          isOpen={notifOpen}
          onOpenChange={setNotifOpen}
          widthClass="w-72 sm:w-80"
          trigger={
            <button
              type="button"
              onClick={() => setNotifOpen((o) => !o)}
              className="relative p-2 h-8 w-8 inline-flex items-center justify-center rounded border border-transparent hover:border-surface-border hover:bg-surface-secondary text-ink-secondary hover:text-ink transition-colors"
              aria-label="แจ้งเตือนออเดอร์รอดำเนินการ"
              aria-expanded={notifOpen}
            >
              <FontAwesomeIcon icon={faBell} className="w-3.5 h-3.5" />
              {pendingCount > 0 ? (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-semantic-red text-white text-[10px] font-mono-num font-semibold flex items-center justify-center">
                  {pendingCount > 99 ? '99+' : pendingCount}
                </span>
              ) : pushSupported && !pushEnabled ? (
                <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-amber-500" title="ยังไม่ได้เปิดแจ้งเตือนบนอุปกรณ์นี้" />
              ) : null}
            </button>
          }
        >
          {/* Web Push Device Control */}
          {pushSupported && (
            <div className="px-3 py-2.5 border-b border-surface-border-light bg-surface-secondary/70 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-ink flex items-center gap-1.5">
                    <FontAwesomeIcon
                      icon={pushEnabled ? faCheckCircle : faBell}
                      className={`w-3 h-3 ${pushEnabled ? 'text-primary-text' : 'text-amber-500'}`}
                    />
                    <span>แจ้งเตือนบนอุปกรณ์นี้</span>
                  </div>
                  <p className="text-[10px] text-ink-muted truncate mt-0.5">
                    {pushEnabled ? 'พร้อมรับแจ้งเตือนออเดอร์ใหม่ทันที' : 'เปิดเพื่อรับแจ้งเตือนเมื่อมีคำสั่งซื้อ'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleToggleWebPush}
                  disabled={pushBusy}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors shrink-0 ${
                    pushEnabled
                      ? 'bg-surface border border-surface-border text-ink-secondary hover:text-ink'
                      : 'bg-primary text-white hover:bg-primary-dk'
                  }`}
                >
                  {pushBusy ? (
                    <FontAwesomeIcon icon={faSpinner} className="w-3 h-3 animate-spin" />
                  ) : pushEnabled ? (
                    'ปิด'
                  ) : (
                    'เปิดใช้งาน'
                  )}
                </button>
              </div>
              {pushEnabled && (
                <button
                  type="button"
                  onClick={handleTestWebPush}
                  disabled={testingPush}
                  className="w-full py-1 px-2 rounded border border-surface-border bg-surface hover:bg-surface-secondary text-[11px] text-ink-secondary hover:text-ink flex items-center justify-center gap-1.5 transition-colors"
                >
                  <FontAwesomeIcon
                    icon={testingPush ? faSpinner : faPaperPlane}
                    className={`w-2.5 h-2.5 ${testingPush ? 'animate-spin' : ''}`}
                  />
                  <span>ทดสอบส่งแจ้งเตือน</span>
                </button>
              )}
            </div>
          )}

          <div className="px-3 py-2 border-b border-surface-border-light flex items-center justify-between">
            <span className="text-xs font-semibold text-ink">ออเดอร์รอยืนยัน</span>
            <span className="text-[11px] font-mono-num text-ink-muted">
              {pendingCount} รายการ
            </span>
          </div>

          <div className="max-h-64 overflow-y-auto divide-y divide-surface-border-light">
            {pendingOrders.length > 0 ? (
              pendingOrders.slice(0, 5).map((order) => (
                <Link
                  key={order.id}
                  href={`/orders?status=PENDING&search=${encodeURIComponent(order.orderNumber)}`}
                  onClick={() => setNotifOpen(false)}
                  className="px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-surface-secondary transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-ink font-mono-num truncate">
                      #{order.orderNumber}
                    </div>
                    <div className="text-[11px] text-ink-muted truncate">
                      {order.customer?.name || 'ลูกค้าทั่วไป'}
                    </div>
                  </div>
                  <span className="text-xs font-semibold font-mono-num text-primary-text shrink-0">
                    ฿{(order.total ?? 0).toLocaleString()}
                  </span>
                </Link>
              ))
            ) : (
              <div className="py-6 text-center text-xs text-ink-muted">
                ไม่มีออเดอร์รอยืนยันในขณะนี้
              </div>
            )}
          </div>

          <div className="p-1.5 border-t border-surface-border-light bg-surface-secondary">
            <Link
              href="/orders?status=PENDING"
              onClick={() => setNotifOpen(false)}
              className="w-full py-1.5 px-2.5 rounded text-xs font-medium text-primary-text hover:bg-primary-lt flex items-center justify-center gap-1.5 transition-colors"
            >
              <FontAwesomeIcon icon={faBagShopping} className="w-3 h-3" />
              <span>ดูรายการคำสั่งซื้อทั้งหมด</span>
            </Link>
          </div>
        </DropdownMenu>

        {/* Profile Dropdown */}
        <DropdownMenu
          isOpen={profileOpen}
          onOpenChange={setProfileOpen}
          widthClass="w-56"
          trigger={
            <button
              type="button"
              onClick={() => setProfileOpen((o) => !o)}
              className="flex items-center gap-2 pl-2 border-l border-surface-border py-1 pr-1 rounded-r hover:bg-surface-secondary transition-colors"
              aria-label="เมนูร้านค้าและบัญชีผู้ดูแล"
              aria-expanded={profileOpen}
            >
              {storeSettings?.logoUrl ? (
                <img
                  src={storeSettings.logoUrl}
                  alt={storeSettings.shopName}
                  className="w-7 h-7 rounded object-cover bg-white border border-surface-border shrink-0"
                />
              ) : (
                <div className="w-7 h-7 rounded bg-sidebar-bg text-white font-mono text-[11px] flex items-center justify-center font-semibold shrink-0">
                  BT
                </div>
              )}
              <span className="text-xs font-medium text-ink hidden md:inline max-w-[140px] truncate">
                {storeSettings?.shopName || 'ผู้ดูแลระบบ'}
              </span>
            </button>
          }
        >
          <div className="px-3 py-2 border-b border-surface-border-light">
            <div className="text-xs font-semibold text-ink truncate">
              {storeSettings?.shopName || "Bibi's Treats"}
            </div>
            <div className="text-[11px] text-ink-muted truncate">
              ผู้ดูแลระบบร้านค้า
            </div>
          </div>

          <div className="py-1">
            <Link
              href="/settings"
              onClick={() => setProfileOpen(false)}
              className="px-3 py-2 text-xs text-ink-secondary hover:text-ink hover:bg-surface-secondary flex items-center gap-2 transition-colors"
            >
              <FontAwesomeIcon icon={faGear} className="w-3.5 h-3.5 text-ink-muted" />
              <span>ตั้งค่าร้านค้า</span>
            </Link>
            <a
              href={getStorefrontUrl()}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setProfileOpen(false)}
              className="px-3 py-2 text-xs text-ink-secondary hover:text-ink hover:bg-surface-secondary flex items-center gap-2 transition-colors"
            >
              <FontAwesomeIcon
                icon={faArrowUpRightFromSquare}
                className="w-3.5 h-3.5 text-ink-muted"
              />
              <span>ดูหน้าร้านออนไลน์</span>
            </a>
          </div>

          <div className="py-1 border-t border-surface-border-light">
            <button
              type="button"
              onClick={handleLogout}
              className="w-full px-3 py-2 text-left text-xs text-semantic-red hover:bg-semantic-red-lt flex items-center gap-2 transition-colors"
            >
              <FontAwesomeIcon icon={faRightFromBracket} className="w-3.5 h-3.5" />
              <span>ออกจากระบบ</span>
            </button>
          </div>
        </DropdownMenu>
      </div>
    </header>
  );
}
