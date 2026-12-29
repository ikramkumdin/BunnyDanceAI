/**
 * Creem.io Integration Utilities
 *
 * Docs: https://docs.creem.io/api-reference/introduction
 *
 * Test mode  → base URL: https://test-api.creem.io/v1
 * Production → base URL: https://api.creem.io/v1
 */

import * as crypto from 'crypto';

const CREEM_API_KEY = process.env.CREEM_API_KEY || '';
const CREEM_PRODUCT_ID = process.env.CREEM_PRODUCT_ID || ''; // Fallback default

// Per-plan Creem product IDs (set in .env.local / Vercel)
// Subscriptions: monthly and annual are separate products in Creem
const PLAN_PRODUCT_MAP: Record<string, string | undefined> = {
  // Monthly subscriptions
  'starter_monthly':    process.env.CREEM_PRODUCT_STARTER_MONTHLY,
  'standard_monthly':   process.env.CREEM_PRODUCT_STANDARD_MONTHLY,
  'pro_monthly':        process.env.CREEM_PRODUCT_PRO_MONTHLY,
  // Annual subscriptions
  'starter_annual':     process.env.CREEM_PRODUCT_STARTER_ANNUAL,
  'standard_annual':    process.env.CREEM_PRODUCT_STANDARD_ANNUAL,
  'pro_annual':         process.env.CREEM_PRODUCT_PRO_ANNUAL,
  // Pay-as-you-go packs
  'pack-taste':         process.env.CREEM_PRODUCT_PACK_TASTE,
  'pack-casual':        process.env.CREEM_PRODUCT_PACK_CASUAL,
  'pack-regular':       process.env.CREEM_PRODUCT_PACK_REGULAR,
  'pack-power':         process.env.CREEM_PRODUCT_PACK_POWER,
};

function getProductId(planId: string, billingCycle: string): string {
  // For subscriptions, key is planId_billingCycle (e.g. "starter_monthly")
  // For PAYG, key is just the planId (e.g. "pack-taste")
  const key = planId.startsWith('pack-') ? planId : `${planId}_${billingCycle}`;
  const productId = PLAN_PRODUCT_MAP[key];
  if (productId) return productId;
  // Fallback to the single CREEM_PRODUCT_ID env var
  console.warn(`⚠️ No Creem product ID for plan "${key}", falling back to CREEM_PRODUCT_ID`);
  return CREEM_PRODUCT_ID;
}

const CREEM_MODE = process.env.CREEM_MODE || (process.env.NODE_ENV === 'production' ? 'production' : 'sandbox');
const IS_SANDBOX = CREEM_MODE === 'sandbox';

// Correct base URLs per Creem docs
const CREEM_API_BASE = IS_SANDBOX
  ? 'https://test-api.creem.io/v1'
  : 'https://api.creem.io/v1';

/**
 * Shared accessors so lib/creem-moderation.ts, lib/creem-credits.ts, and
 * lib/creem-customers.ts don't each re-derive the sandbox/production base
 * URL and API key from env vars.
 */
export function creemApiBase(): string {
  return CREEM_API_BASE;
}

export function creemApiKey(): string {
  return CREEM_API_KEY;
}

/**
 * Create a Creem checkout session via the API and return the checkout URL.
 *
 * POST {base}/checkouts
 * Headers: x-api-key, Content-Type: application/json
 * Body: { product_id, success_url, metadata }
 * Response: { checkout_url, id, ... }
 */
export async function generateCreemCheckoutUrl(
  userId: string,
  planId: string = 'standard',
  billingCycle: string = 'monthly',
  successUrlBase?: string
): Promise<string> {
  if (planId.startsWith('pack-')) {
    billingCycle = 'one-time';
  }

  const productId = getProductId(planId, billingCycle);
  if (!productId) {
    throw new Error(`No Creem product ID configured for plan "${planId}" (${billingCycle}). Set the appropriate CREEM_PRODUCT_* env var.`);
  }
  if (!CREEM_API_KEY) {
    throw new Error('CREEM_API_KEY is not set in environment variables');
  }

  const baseUrl = successUrlBase || process.env.NEXT_PUBLIC_BASE_URL || 'https://www.waifudance.com';

  const body = {
    product_id: productId,
    // Creem auto-appends checkout_id, order_id, customer_id, product_id, signature
    // to this URL on redirect — do not pre-add a {CHECKOUT_ID} placeholder here, it
    // is not substituted and would produce a duplicate param.
    success_url: `${baseUrl}/payment/success?plan_id=${planId}&billing_cycle=${billingCycle}`,
    metadata: {
      user_id: userId,
      plan_id: planId,
      billing_cycle: billingCycle,
    },
  };

  console.log('🔄 Creating Creem checkout session:', {
    apiBase: CREEM_API_BASE,
    productId,
    planId,
    billingCycle,
    mode: IS_SANDBOX ? 'test' : 'production',
  });

  const response = await fetch(`${CREEM_API_BASE}/checkouts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': CREEM_API_KEY,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error(`❌ Creem API error (${response.status}):`, errorText);
    throw new Error(`Creem API returned ${response.status}: ${errorText}`);
  }

  const data = await response.json();

  if (!data.checkout_url) {
    console.error('❌ Creem API response missing checkout_url:', data);
    throw new Error('Creem API did not return a checkout_url');
  }

  console.log('✅ Creem checkout session created:', {
    checkoutId: data.id,
    mode: data.mode,
  });

  return data.checkout_url;
}

/**
 * Get current Creem mode
 */
export function getCreemMode(): 'sandbox' | 'production' {
  return IS_SANDBOX ? 'sandbox' : 'production';
}

/**
 * Minimal shape of a Creem checkout as returned by GET /v1/checkouts/{id}.
 * We only read the fields the server needs to verify a redirect — Creem's
 * response has many more.
 */
export interface CreemCheckout {
  id: string;
  status?: string;        // "paid" | "pending" | ... (varies by Creem docs)
  mode?: string;          // "test" | "live"
  product?: { id?: string } | null;
  product_id?: string;
  order?: { id?: string; amount?: number; status?: string } | null;
  customer?: { id?: string; email?: string } | null;
  metadata?: Record<string, unknown> | null;
}

/**
 * Fetch a checkout from Creem by id. Used by /api/creem/manual-grant to
 * verify server-side that the checkoutId sent from the client corresponds
 * to a real, paid checkout before granting credits — without this, a
 * signed-in user could call manual-grant with any string and get credits.
 *
 * Returns null if Creem's API returns a non-2xx response (incl. 404).
 */
export async function fetchCreemCheckout(id: string): Promise<CreemCheckout | null> {
  if (!CREEM_API_KEY) {
    console.warn('⚠️ fetchCreemCheckout: CREEM_API_KEY not set, cannot verify');
    return null;
  }
  try {
    // Creem's documented retrieve endpoint is GET /v1/checkouts?checkout_id=<id>
    // — the id goes in the query string, NOT as a path segment. Hitting
    // /v1/checkouts/<id> returns 404, which is what we were doing before.
    const url = `${CREEM_API_BASE}/checkouts?checkout_id=${encodeURIComponent(id)}`;
    const res = await fetch(url, {
      headers: { 'x-api-key': CREEM_API_KEY },
      // Don't let Vercel cache the verification response.
      cache: 'no-store',
    });
    if (!res.ok) {
      console.warn(`⚠️ fetchCreemCheckout(${id}): HTTP ${res.status}`);
      return null;
    }
    const body = (await res.json()) as unknown;
    // Response may be a single object or a list wrapper { data: [...] }.
    // Creem's docs on this exact shape are thin, so handle both defensively.
    if (body && typeof body === 'object') {
      const listed = (body as { data?: unknown[] }).data;
      if (Array.isArray(listed)) {
        return (listed[0] as CreemCheckout) ?? null;
      }
      return body as CreemCheckout;
    }
    return null;
  } catch (err) {
    console.error('fetchCreemCheckout error:', err);
    return null;
  }
}

/**
 * Resolve the expected Creem product_id for a (planId, billingCycle) pair.
 * Exported so manual-grant can match the Creem checkout against the plan
 * the client claims it bought.
 */
export function expectedProductId(planId: string, billingCycle: string): string {
  return getProductId(planId, billingCycle);
}

/**
 * Verify Creem webhook signature using HMAC SHA-256.
 *
 * Creem sends the signature in the `creem-signature` header.
 * The secret is your webhook signing secret from Creem Dashboard → Developers → Webhook.
 */
export function verifyCreemWebhook(payload: string, signature: string): boolean {
  const secret = process.env.CREEM_WEBHOOK_SECRET;
  if (!secret) {
    console.warn('⚠️ CREEM_WEBHOOK_SECRET not set — skipping signature verification');
    return true; // Allow in dev / sandbox when secret is not configured
  }
  const computed = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('hex');
  return computed === signature;
}
