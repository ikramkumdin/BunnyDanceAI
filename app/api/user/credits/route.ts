import { NextRequest, NextResponse } from 'next/server';
import { verifyAuthToken } from '@/lib/verify-auth';
import { getRemainingCredits } from '@/lib/credits';
import { getUserAdmin } from '@/lib/firestore-admin';
import { getBalance } from '@/lib/creem-credits';

export async function GET(request: NextRequest) {
  try {
    // Verify authentication
    const authUid = await verifyAuthToken(request);
    if (!authUid) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // Firestore mirror — used only as a fallback while a user's Creem
    // wallet is being provisioned or if Creem is briefly unreachable.
    const mirror = await getRemainingCredits(authUid);

    // Creem is the source of truth for the actual spendable balance
    // (see lib/creem-credits.ts). Don't lazily CREATE an account just to
    // check a balance for a user who has never generated anything —
    // only read if one already exists.
    const user = await getUserAdmin(authUid);
    let creemTotal: number | null = null;
    if (user?.creemAccountId) {
      creemTotal = await getBalance(user.creemAccountId);
    }

    const total = creemTotal ?? mirror.total;

    return NextResponse.json({
      success: true,
      // Authoritative when Creem is reachable; the mirror fields below
      // are display/legacy only and should not be used to gate spend.
      total,
      source: creemTotal !== null ? 'creem' : 'firestore_mirror',
      // v6 unified pool (Firestore mirror)
      credits: mirror.credits,
      paygCredits: mirror.paygCredits,
      // Legacy fields kept so older clients keep working during rollout
      imageCredits: mirror.imageCredits,
      videoCredits: mirror.videoCredits,
    });
  } catch (error) {
    console.error('Error fetching credits:', error);
    return NextResponse.json(
      { error: 'Failed to fetch credits' },
      { status: 500 }
    );
  }
}
