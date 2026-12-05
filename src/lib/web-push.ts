// Edge-compatible Web Push (VAPID ES256 + RFC 8291 aes128gcm) using Web Crypto API
// Zero Node.js dependencies — runs natively on Cloudflare Pages Edge Runtime & Node.js

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type D1Database = any;

export interface PushSubscriptionRecord {
  id: string;
  role: 'ADMIN' | 'CUSTOMER';
  orderNumber: string | null;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
}

export interface WebPushPayload {
  title: string;
  body: string;
  icon?: string;
  badge?: string;
  url?: string;
  tag?: string;
}

function b64uToBytes(str: string): Uint8Array {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function bytesToB64u(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, arr) => sum + arr.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, toArrayBuffer(data));
  return new Uint8Array(sig);
}

async function hkdfExtract(salt: Uint8Array, ikm: Uint8Array): Promise<Uint8Array> {
  return hmacSha256(salt.length ? salt : new Uint8Array(32), ikm);
}

async function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const hashLen = 32;
  const blocks = Math.ceil(length / hashLen);
  let t: Uint8Array = new Uint8Array(0);
  const okm: Uint8Array[] = [];
  for (let i = 1; i <= blocks; i++) {
    t = await hmacSha256(prk, concatBytes(t, info, new Uint8Array([i])));
    okm.push(t);
  }
  return concatBytes(...okm).slice(0, length);
}

async function createVapidJwt(
  endpoint: string,
  subject: string,
  publicKeyB64u: string,
  privateKeyDB64u: string
): Promise<string> {
  const url = new URL(endpoint);
  const audience = `${url.protocol}//${url.host}`;
  const exp = Math.floor(Date.now() / 1000) + 12 * 60 * 60;

  const header = bytesToB64u(new TextEncoder().encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = bytesToB64u(
    new TextEncoder().encode(JSON.stringify({ aud: audience, exp, sub: subject }))
  );
  const unsignedToken = `${header}.${payload}`;

  const pubBytes = b64uToBytes(publicKeyB64u);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('Invalid VAPID public key format');
  }
  const x = bytesToB64u(pubBytes.slice(1, 33));
  const y = bytesToB64u(pubBytes.slice(33, 65));

  const jwk: JsonWebKey = {
    kty: 'EC',
    crv: 'P-256',
    x,
    y,
    d: privateKeyDB64u,
    ext: true,
  };

  const privateKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(unsignedToken)
  );

  return `${unsignedToken}.${bytesToB64u(new Uint8Array(signature))}`;
}

async function encryptWebPushPayload(
  payloadText: string,
  userPublicKeyB64u: string,
  userAuthB64u: string
): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const userPubBytes = b64uToBytes(userPublicKeyB64u);
  const userAuthBytes = b64uToBytes(userAuthB64u);

  const ephemeral = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );

  const userKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(userPubBytes),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedSecretBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: userKey },
    ephemeral.privateKey,
    256
  );
  const sharedSecret = new Uint8Array(sharedSecretBits);
  const asPubBytes = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));

  // RFC 8291 Key Derivation
  const prkKey = await hkdfExtract(userAuthBytes, sharedSecret);
  const keyInfo = concatBytes(
    encoder.encode('WebPush: info\0'),
    userPubBytes,
    asPubBytes
  );
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hkdfExtract(salt, ikm);
  const cek = await hkdfExpand(prk, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdfExpand(prk, encoder.encode('Content-Encoding: nonce\0'), 12);

  const aesKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(cek),
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );

  const plaintext = concatBytes(encoder.encode(payloadText), new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonce) },
      aesKey,
      toArrayBuffer(plaintext)
    )
  );

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  const idlen = new Uint8Array([asPubBytes.length]);

  return concatBytes(salt, rs, idlen, asPubBytes, ciphertext);
}

function getVapidConfig(runtimeEnv?: any) {
  const publicKey =
    runtimeEnv?.VAPID_PUBLIC_KEY ||
    runtimeEnv?.NEXT_PUBLIC_VAPID_PUBLIC_KEY ||
    process.env.VAPID_PUBLIC_KEY ||
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = runtimeEnv?.VAPID_PRIVATE_KEY || process.env.VAPID_PRIVATE_KEY;
  const subject =
    runtimeEnv?.VAPID_SUBJECT || process.env.VAPID_SUBJECT || 'mailto:admin@bibitreats.com';
  return { publicKey, privateKey, subject };
}

export async function sendWebPush(
  sub: Pick<PushSubscriptionRecord, 'endpoint' | 'p256dh' | 'auth'>,
  payload: WebPushPayload,
  runtimeEnv?: any
): Promise<{ ok: boolean; status: number; gone: boolean }> {
  const { publicKey, privateKey, subject } = getVapidConfig(runtimeEnv);
  if (!publicKey || !privateKey) {
    console.warn('[WebPush] Missing VAPID keys, skipping push.');
    return { ok: false, status: 0, gone: false };
  }

  try {
    const jwt = await createVapidJwt(sub.endpoint, subject, publicKey, privateKey);
    const body = await encryptWebPushPayload(JSON.stringify(payload), sub.p256dh, sub.auth);

    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `vapid t=${jwt}, k=${publicKey}`,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '86400',
        Urgency: 'high',
      },
      body: toArrayBuffer(body),
    });

    return {
      ok: res.ok,
      status: res.status,
      gone: res.status === 404 || res.status === 410,
    };
  } catch (err) {
    console.error('[WebPush] Send error:', err);
    return { ok: false, status: 500, gone: false };
  }
}

export async function ensurePushSubscriptionTable(d1: D1Database): Promise<void> {
  try {
    await d1
      .prepare(
        `CREATE TABLE IF NOT EXISTS PushSubscription (
          id TEXT PRIMARY KEY,
          role TEXT NOT NULL,
          orderNumber TEXT,
          endpoint TEXT NOT NULL,
          p256dh TEXT NOT NULL,
          auth TEXT NOT NULL,
          userAgent TEXT,
          createdAt TEXT NOT NULL DEFAULT (datetime('now')),
          updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
        )`
      )
      .run();
  } catch {
    // Table likely already exists
  }
}

export async function sendPushToSubscriptions(
  d1: D1Database | null | undefined,
  subs: PushSubscriptionRecord[],
  payload: WebPushPayload,
  runtimeEnv?: any
): Promise<{ sent: number; failed: number; removed: number }> {
  if (!subs || subs.length === 0) return { sent: 0, failed: 0, removed: 0 };

  let sent = 0;
  let failed = 0;
  const goneIds: string[] = [];

  await Promise.allSettled(
    subs.map(async (sub) => {
      const result = await sendWebPush(sub, payload, runtimeEnv);
      if (result.ok) {
        sent++;
      } else {
        failed++;
        if (result.gone) goneIds.push(sub.id);
      }
    })
  );

  if (d1 && goneIds.length > 0) {
    await Promise.allSettled(
      goneIds.map((id) => d1.prepare('DELETE FROM PushSubscription WHERE id = ?').bind(id).run())
    );
  }

  return { sent, failed, removed: goneIds.length };
}

export async function notifyCustomerOrderWebPush(
  d1: D1Database | null | undefined,
  orderNumber: string,
  payload: WebPushPayload,
  runtimeEnv?: any
) {
  if (!d1 || !orderNumber) return;
  try {
    const { results } = (await d1
      .prepare("SELECT * FROM PushSubscription WHERE role = 'CUSTOMER' AND orderNumber = ?")
      .bind(orderNumber)
      .all()) as { results?: PushSubscriptionRecord[] };
    if (results && results.length > 0) {
      await sendPushToSubscriptions(d1, results, payload, runtimeEnv);
    }
  } catch (err) {
    console.error('[WebPush] notifyCustomerOrderWebPush error:', err);
  }
}
