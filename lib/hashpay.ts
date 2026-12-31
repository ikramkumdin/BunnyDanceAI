/**
 * HashPay USDT payment gateway client.
 *
 * Docs: WaifuDance x HashPay Payment Integration Guide (MJay, 2026-12-29)
 * Gateway: https://pay.herebuy.us — TRON/USDT only, 5-minute order expiry,
 * RSA-signed requests (RSASSA-PKCS1-v1_5 + SHA-256).
 *
 * The merchant private key must never reach the browser or be committed —
 * it lives in process.env.HASHPAY_PRIVATE_KEY only.
 */

import { createSign, createPrivateKey } from 'crypto';

const BASE_URL = process.env.HASHPAY_BASE_URL || 'https://pay.herebuy.us';
const MERCHANT_ID = process.env.HASHPAY_MERCHANT_ID || '';
const PRIVATE_KEY_PEM = process.env.HASHPAY_PRIVATE_KEY || '';

function sign(method: string, path: string, timestamp: string, body: string): string {
  // Canonical string per the gateway spec: METHOD \n path(+query) \n timestamp \n body
  // The 4th segment (body) must be present even when empty (GET requests).
  const canonical = [method, path, timestamp, body].join('\n');
  const signer = createSign('RSA-SHA256');
  signer.update(canonical);
  signer.end();
  return signer.sign(createPrivateKey(PRIVATE_KEY_PEM)).toString('base64');
}

async function call<T>(method: 'GET' | 'POST', path: string, payload?: unknown): Promise<T | null> {
  if (!MERCHANT_ID || !PRIVATE_KEY_PEM) {
    console.error('❌ HashPay: HASHPAY_MERCHANT_ID / HASHPAY_PRIVATE_KEY not configured');
    return null;
  }
  const body = payload === undefined ? '' : JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        'X-Merchant-Id': MERCHANT_ID,
        'X-Timestamp': timestamp,
        'X-Signature': sign(method, path, timestamp, body),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body || undefined,
    });
    const text = await res.text();
    if (!res.ok) {
      console.error(`❌ HashPay ${method} ${path}: ${res.status} ${text}`);
      return null;
    }
    return JSON.parse(text) as T;
  } catch (err) {
    console.error(`❌ HashPay ${method} ${path} failed:`, err);
    return null;
  }
}

export interface HashPayOrder {
  id: string;
  status: 'pending' | 'paid' | 'expired' | 'invalid';
  amount: number;
  currency: string;
  expiresAt?: number;
}

export interface CreateOrderResult {
  checkoutUrl: string;
  order: HashPayOrder;
  reused: boolean;
}

/**
 * Create (or, if merchantNo already exists, fetch) a HashPay checkout order.
 * merchantNo is the gateway-side idempotency key — retrying with the same
 * value is safe and never creates a duplicate order.
 */
export async function createHashPayOrder(input: {
  merchantNo: string;
  amount: number;
  currency?: string;
  description?: string;
  returnUrl?: string;
}): Promise<CreateOrderResult | null> {
  return call<CreateOrderResult>('POST', '/api/merchant/new', {
    merchantNo: input.merchantNo,
    amount: input.amount,
    currency: input.currency || 'USD',
    description: input.description,
    return_url: input.returnUrl,
  });
}

export interface HashPayOrderDetail {
  id: string;
  merchantId: string;
  merchantNo: string;
  amount: number;
  currency: string;
  status: HashPayOrder['status'];
  paidAt: number | null;
}

/** Server-side re-verification — use this before trusting a webhook callback. */
export async function queryHashPayOrder(orderId: string): Promise<HashPayOrderDetail | null> {
  return call<HashPayOrderDetail>('GET', `/api/order/${encodeURIComponent(orderId)}`);
}
