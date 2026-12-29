/**
 * Records which Creem Customer Credits transaction paid for which
 * generation task, so an async failure (detected later via polling or a
 * provider callback) can be reversed without re-deriving the debit.
 *
 * One doc per taskId in `generationDebits`. Written right after a
 * successful debit, read by /api/refund-credit when the client reports
 * the task failed.
 */

import { adminDb } from './firebase-admin';

export interface GenerationDebitRecord {
  userId: string;
  accountId: string;
  transactionId: string;
  moderationId: string;
  amount: number;
  reference: string;
  createdAt: string;
  refunded: boolean;
}

const COLLECTION = 'generationDebits';

export async function recordGenerationDebit(
  taskId: string,
  record: Omit<GenerationDebitRecord, 'refunded' | 'createdAt'>
): Promise<void> {
  await adminDb.collection(COLLECTION).doc(taskId).set({
    ...record,
    refunded: false,
    createdAt: new Date().toISOString(),
  });
}

export async function getGenerationDebit(taskId: string): Promise<GenerationDebitRecord | null> {
  const snap = await adminDb.collection(COLLECTION).doc(taskId).get();
  if (!snap.exists) return null;
  return snap.data() as GenerationDebitRecord;
}

export async function markGenerationDebitRefunded(taskId: string): Promise<void> {
  await adminDb.collection(COLLECTION).doc(taskId).set({ refunded: true }, { merge: true });
}
