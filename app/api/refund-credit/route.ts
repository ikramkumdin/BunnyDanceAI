import { NextRequest, NextResponse } from 'next/server';
import { verifyAuthToken } from '@/lib/verify-auth';
import { reverseTransaction } from '@/lib/creem-credits';
import { getGenerationDebit, markGenerationDebitRefunded } from '@/lib/generation-ledger';

/**
 * Refund credits when a generation fails. Called by the client when
 * polling (or a provider callback) detects an async failure that the
 * generation route itself couldn't see at request time.
 *
 * Creem is now the source of truth for balances (see lib/creem-credits.ts),
 * so this reverses the original debit transaction rather than crediting
 * an arbitrary amount back to a Firestore pool — that also means a
 * double-refund attempt is a no-op (the ledger record is marked
 * `refunded` on first success) instead of silently handing out free
 * credits on a retry.
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    const authUid = await verifyAuthToken(request);
    if (!authUid) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { taskId } = await request.json();
    if (!taskId) {
      return NextResponse.json({ error: 'taskId is required' }, { status: 400 });
    }

    const debit = await getGenerationDebit(taskId);
    if (!debit) {
      // Nothing recorded for this task — either it never debited (e.g.
      // blocked before the provider call), or it's not ours. Either way
      // there's nothing to reverse; don't error the client over it.
      console.warn(`⚠️ refund-credit: no ledger record for task ${taskId}`);
      return NextResponse.json({ success: true, message: 'No matching debit to refund', amount: 0 });
    }

    if (debit.userId !== authUid) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    if (debit.refunded) {
      return NextResponse.json({ success: true, message: 'Already refunded', amount: debit.amount });
    }

    const reversed = await reverseTransaction(debit.accountId, debit.transactionId);
    if (!reversed) {
      return NextResponse.json({ error: 'Failed to refund credit' }, { status: 500 });
    }

    await markGenerationDebitRefunded(taskId);

    console.log(`💳 Reversed ${debit.amount} credits (txn ${debit.transactionId}) for failed task ${taskId}`);
    return NextResponse.json({
      success: true,
      message: `Refunded ${debit.amount} credits`,
      amount: debit.amount,
    });
  } catch (error) {
    console.error('❌ Refund credit error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
