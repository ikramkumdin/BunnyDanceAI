import { NextRequest, NextResponse } from 'next/server';
import { verifyAuthToken } from '@/lib/verify-auth';
import { adminDb } from '@/lib/firebase-admin';
import { paymentTiers, payAsYouGoPacks } from '@/lib/payment';
import { createHashPayOrder } from '@/lib/hashpay';

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.waifudance.com';

export async function POST(request: NextRequest) {
  try {
    const authUid = await verifyAuthToken(request);
    if (!authUid) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { planId, billingCycle } = await request.json();
    if (!planId || typeof planId !== 'string') {
      return NextResponse.json({ error: 'planId is required' }, { status: 400 });
    }

    const isPack = planId.startsWith('pack-');
    const plan = isPack
      ? payAsYouGoPacks.find((p) => p.id === planId)
      : paymentTiers.find((p) => p.id === planId);

    if (!plan) {
      return NextResponse.json({ error: `Unknown plan: ${planId}` }, { status: 400 });
    }

    const cycle = billingCycle === 'annual' ? 'annual' : 'monthly';
    const amount = isPack
      ? plan.price
      : cycle === 'annual' && plan.annualPrice
        ? plan.annualPrice
        : plan.price;

    // One merchantNo per attempt — the gateway's own idempotency (retrying
    // the same merchantNo returns the existing order) covers client retries
    // of this same call, not repeat purchases.
    const merchantNo = `wf_${authUid.slice(0, 8)}_${Date.now()}`;

    // Persist the pending order BEFORE calling the gateway, so the notify
    // handler has something to look up even if this response never reaches
    // the client (network drop, tab closed mid-redirect, etc).
    const orderRef = adminDb.collection('hashpayOrders').doc(merchantNo);
    await orderRef.set({
      userId: authUid,
      planId,
      billingCycle: cycle,
      isPack,
      amount,
      currency: 'USD',
      status: 'pending',
      credited: false,
      createdAt: new Date().toISOString(),
    });

    const result = await createHashPayOrder({
      merchantNo,
      amount,
      currency: 'USD',
      description: `WaifuDance — ${plan.name}${isPack ? '' : ` (${cycle})`}`,
      returnUrl: `${BASE_URL}/pricing?paid=1&order=${merchantNo}`,
    });

    if (!result) {
      await orderRef.update({ status: 'create_failed' });
      return NextResponse.json({ error: 'Failed to create HashPay order' }, { status: 502 });
    }

    await orderRef.update({
      hashpayOrderId: result.order.id,
      checkoutUrl: result.checkoutUrl,
    });

    return NextResponse.json({
      checkoutUrl: result.checkoutUrl,
      merchantNo,
    });
  } catch (error) {
    console.error('❌ HashPay create-order error:', error);
    return NextResponse.json({ error: 'Failed to create order' }, { status: 500 });
  }
}
