/**
 * Creem Customer Credits — the source of truth for generation balances.
 *
 * Docs: https://docs.creem.io/features/customer-credits/introduction
 *       https://docs.creem.io/guides/customer-credits-recipes
 *       https://docs.creem.io/guides/safe-metered-ai-image-video-generator
 *
 * Endpoint shapes below are confirmed against Creem's published OpenAPI
 * schemas (create-credits-account, credit-account, debit-account), as of
 * 2026-12-23. The one unverified dependency is lib/creem-customers.ts
 * (see its header comment).
 *
 * Wallet naming: the account MUST be named exactly "generation" — that
 * literal name is what makes Creem require a moderation_id on every
 * debit (the "moderated generation account"). A name with a
 * "generation:" prefix is a different, rejected case — don't confuse
 * the two.
 */

import { adminDb } from './firebase-admin';
import { creemApiBase, creemApiKey } from './creem';
import { ensureCreemCustomerId } from './creem-customers';
import { FREE_SIGNUP_CREDITS } from './credit-constants';

const GENERATION_ACCOUNT_NAME = 'generation';

export interface CreemAccount {
  id: string; // "cca_..."
  customer_id: string;
  name: string;
  unit_label: string;
  status: 'active' | 'frozen' | 'closed';
}

export interface CreemTransaction {
  id: string; // "cct_..."
  reference: string;
  idempotency_key: string;
  reversal_of: string | null;
  moderation_id: string | null;
}

export type DebitErrorCode =
  | 'insufficient_balance'
  | 'moderation_denied'
  | 'moderation_flagged'
  | 'moderation_result_expired'
  | 'moderation_result_already_used'
  | 'account_unavailable'
  | 'unknown';

export type DebitResult =
  | { ok: true; transaction: CreemTransaction }
  | { ok: false; code: DebitErrorCode; message: string };

function headers(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'x-api-key': creemApiKey(),
  };
}

async function createAccount(customerId: string, initialBalance: number): Promise<CreemAccount | null> {
  try {
    const res = await fetch(`${creemApiBase()}/customer-credits/accounts`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({
        name: GENERATION_ACCOUNT_NAME,
        customer_id: customerId,
        ...(initialBalance > 0 ? { initial_balance: String(initialBalance) } : {}),
      }),
    });
    const text = await res.text();
    if (!res.ok) {
      console.error(`❌ createAccount: Creem returned ${res.status}: ${text}`);
      return null;
    }
    return JSON.parse(text) as CreemAccount;
  } catch (err) {
    console.error('❌ createAccount failed:', err);
    return null;
  }
}

/**
 * Resolve (creating if needed) the user's `generation` Customer Credits
 * account id, caching it on the Firestore user doc.
 *
 * Call this both eagerly at signup (app/api/auth/signup/route.ts) AND
 * lazily from every generation route — whichever happens first wins,
 * so coverage doesn't depend on which sign-in path a user took (email
 * signup vs. Google/GitHub OAuth, which has no equivalent server hook
 * in this codebase). Because account creation is idempotent (cached on
 * the Firestore doc), calling it twice is a cache hit, not a double
 * grant — the free-signup balance below is only ever seeded once, at
 * whichever moment the wallet is actually created.
 */
export async function ensureGenerationAccount(userId: string, email: string | undefined | null): Promise<string | null> {
  const userRef = adminDb.collection('users').doc(userId);
  const snap = await userRef.get();
  const existing = snap.data()?.creemAccountId;
  if (typeof existing === 'string' && existing) return existing;

  const customerId = await ensureCreemCustomerId(userId, email);
  if (!customerId) return null;

  const account = await createAccount(customerId, FREE_SIGNUP_CREDITS);
  if (!account) return null;

  await userRef.set({ creemAccountId: account.id }, { merge: true });
  return account.id;
}

export async function creditAccount(
  accountId: string,
  amount: number,
  reference: string,
  idempotencyKey: string
): Promise<CreemTransaction | null> {
  try {
    const res = await fetch(`${creemApiBase()}/customer-credits/accounts/${accountId}/credit`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({
        amount: String(amount),
        reference,
        idempotency_key: idempotencyKey,
      }),
    });
    const text = await res.text();
    if (!res.ok) {
      console.error(`❌ creditAccount(${accountId}): Creem returned ${res.status}: ${text}`);
      return null;
    }
    return JSON.parse(text) as CreemTransaction;
  } catch (err) {
    console.error(`❌ creditAccount(${accountId}) failed:`, err);
    return null;
  }
}

/**
 * Debit the generation account. `moderationId` is required — Creem
 * rejects a debit on a `generation`-named account without one.
 */
export async function debitAccount(
  accountId: string,
  amount: number,
  reference: string,
  idempotencyKey: string,
  moderationId: string
): Promise<DebitResult> {
  try {
    const res = await fetch(`${creemApiBase()}/customer-credits/accounts/${accountId}/debit`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({
        amount: String(amount),
        reference,
        idempotency_key: idempotencyKey,
        moderation_id: moderationId,
      }),
    });
    const text = await res.text();
    if (!res.ok) {
      let code: DebitErrorCode = 'unknown';
      let message = text;
      try {
        const parsed = JSON.parse(text);
        const errCode = parsed?.error || parsed?.code;
        if (
          errCode === 'insufficient_balance' ||
          errCode === 'moderation_denied' ||
          errCode === 'moderation_flagged' ||
          errCode === 'moderation_result_expired' ||
          errCode === 'moderation_result_already_used'
        ) {
          code = errCode;
        } else if (res.status === 409) {
          code = 'account_unavailable';
        }
        message = parsed?.message || message;
      } catch {
        // Leave code as 'unknown', message as raw text.
      }
      console.error(`❌ debitAccount(${accountId}): Creem returned ${res.status} (${code}): ${text}`);
      return { ok: false, code, message };
    }
    return { ok: true, transaction: JSON.parse(text) as CreemTransaction };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`❌ debitAccount(${accountId}) failed:`, err);
    return { ok: false, code: 'unknown', message };
  }
}

/**
 * Reverse a debit so a user is never charged for a failed generation.
 * Per the docs, reversing is keyed by `transaction_id` only.
 */
export async function reverseTransaction(accountId: string, transactionId: string): Promise<boolean> {
  try {
    const res = await fetch(`${creemApiBase()}/customer-credits/accounts/${accountId}/reverse`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ transaction_id: transactionId }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      console.error(`❌ reverseTransaction(${accountId}, ${transactionId}): Creem returned ${res.status}: ${text}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error(`❌ reverseTransaction(${accountId}, ${transactionId}) failed:`, err);
    return false;
  }
}

/** Live balance, in credits. Returns null if the read fails — callers should NOT treat null as 0. */
export async function getBalance(accountId: string): Promise<number | null> {
  try {
    const res = await fetch(`${creemApiBase()}/customer-credits/accounts/${accountId}/balance`, {
      headers: headers(),
      cache: 'no-store',
    });
    if (!res.ok) {
      console.error(`❌ getBalance(${accountId}): Creem returned ${res.status}`);
      return null;
    }
    const data = await res.json();
    const n = Number(data?.balance);
    return Number.isFinite(n) ? n : null;
  } catch (err) {
    console.error(`❌ getBalance(${accountId}) failed:`, err);
    return null;
  }
}
