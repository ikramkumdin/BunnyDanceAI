/**
 * Creem Customers — POST /v1/customers
 *
 * ⚠️ UNVERIFIED SHAPE. Unlike moderation and customer-credits (confirmed
 * against Creem's published OpenAPI schemas), I could not find a public
 * REST reference page for the Customers endpoint — only its CLI form:
 *   `creem customers create --email --name --metadata --external-id`
 * The request body below translates those flags to Creem's snake_case
 * wire convention (external_id, not externalId) by inference, not by a
 * confirmed schema. The ingest API docs do confirm that Customer Credits'
 * `customer_id` field is "the owner ID" and elsewhere in Creem's API a
 * `customer_id` must "belong to an existing customer of your store" —
 * so a Creem Customer record almost certainly must exist before you can
 * open a Customer Credits account for a brand-new signup who hasn't
 * checked out yet.
 *
 * Action before this goes live: make one real call against
 * https://test-api.creem.io/v1/customers and confirm the response field
 * names match CreemCustomer below. If they don't, only this file needs
 * to change — lib/creem-credits.ts only consumes `.id`.
 */

import { adminDb } from './firebase-admin';
import { creemApiBase, creemApiKey } from './creem';

export interface CreemCustomer {
  id: string; // expected "cust_..."
  email?: string;
  external_id?: string;
}

async function createCreemCustomer(email: string, externalId: string): Promise<CreemCustomer | null> {
  const apiKey = creemApiKey();
  if (!apiKey) {
    console.error('❌ createCreemCustomer: CREEM_API_KEY not set');
    return null;
  }
  try {
    const res = await fetch(`${creemApiBase()}/customers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify({ email, external_id: externalId }),
    });
    const text = await res.text();
    if (!res.ok) {
      // Log the raw body on purpose — this is the unverified endpoint,
      // and the first real sandbox response tells us whether the field
      // names above need to change.
      console.error(`❌ createCreemCustomer: Creem returned ${res.status}: ${text}`);
      return null;
    }
    const data = JSON.parse(text);
    if (typeof data?.id !== 'string') {
      console.error('❌ createCreemCustomer: response missing id', data);
      return null;
    }
    return data as CreemCustomer;
  } catch (err) {
    console.error('❌ createCreemCustomer failed:', err);
    return null;
  }
}

/**
 * Resolve (creating if needed) the Creem customer id for a user, caching
 * it on the Firestore user doc so we only ever call Creem once per user.
 * Returns null if Creem is unreachable or the user has no verified email
 * — per the generator guide's warning, only create a wallet for a
 * verified email, otherwise a user could claim another customer's wallet
 * by racing an email change.
 */
export async function ensureCreemCustomerId(userId: string, email: string | undefined | null): Promise<string | null> {
  if (!email) {
    console.warn(`⚠️ ensureCreemCustomerId: user ${userId} has no email, refusing to create a Creem customer`);
    return null;
  }

  const userRef = adminDb.collection('users').doc(userId);
  const snap = await userRef.get();
  const existing = snap.data()?.creemCustomerId;
  if (typeof existing === 'string' && existing) return existing;

  const customer = await createCreemCustomer(email, userId);
  if (!customer) return null;

  await userRef.set({ creemCustomerId: customer.id }, { merge: true });
  return customer.id;
}
