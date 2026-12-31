import { NextRequest, NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase-admin';
import { addCredits } from '@/lib/credits';
import { paymentTiers, payAsYouGoPacks } from '@/lib/payment';
import { decryptHashPayNotify } from '@/lib/hashpay-notify';
import { queryHashPayOrder } from '@/lib/hashpay';

export const runtime = 'nodejs'; // needs node:crypto

/**
 * HashPay payment callback.
 *
 * Configured gateway-side (not per-order) as:
 *   https://www.waifudance.com/api/pay/hashpay/notify
 *
 * Retried up to 8 times with a growing interval if we don't return 2xx —
 * this handler must be idempotent (see the `credited` check below).
 */
export async function POST(request: NextRequest) {
  try {
    const merchantHeader = request.headers.get('x-hashpay-merchant');
    if (merchantHeader !== process.env.HASHPAY_MERCHANT_ID) {
      console.error('❌ HashPay notify: merchant header mismatch');
      return NextResponse.json({ error: 'bad merchant' }, { status: 400 });
    }

    const rawBody = await request.text();
    let payload;
    try {
      ({ payload } = decryptHashPayNotify(rawBody));
    } catch (err) {
      console.error('❌ HashPay notify: decrypt failed', err);
      return NextResponse.json({ error: 'decrypt failed' }, { status: 400 });
    }

    if (payload.status !== 'paid') {
      // Non-terminal state — ack without action. A non-2xx here would just
      // trigger the gateway's retry schedule for no reason.
      return NextResponse.json({ ok: true });
    }

    const orderRef = adminDb.collection('hashpayOrders').doc(payload.merchantNo);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists) {
      console.error(`❌ HashPay notify: no local order for merchantNo ${payload.merchantNo}`);
      return NextResponse.json({ error: 'unknown order' }, { status: 404 });
    }
    const order = orderSnap.data()!;

    if (order.credited) {
      return NextResponse.json({ ok: true });
    }

    // payload.amount is the order amount of record, not the on-chain
    // quantity (that's payload.payment.amount, which the gateway nudges by
    // +0.01-style increments) — compare against our own stored amount,
    // never the client-supplied purchase amount alone.
    if (Math.abs(payload.amount - order.amount) > 0.01 || payload.currency.toUpperCase() !== order.currency) {
      console.error(
        `❌ HashPay notify: amount/currency mismatch for ${payload.merchantNo} — ` +
          `expected ${order.amount} ${order.currency}, got ${payload.amount} ${payload.currency}`
      );
      return NextResponse.json({ error: 'amount mismatch' }, { status: 400 });
    }

    // Safety net recommended by HashPay's own docs — re-verify server-side
    // against the gateway rather than trusting the callback body alone.
    const verified = await queryHashPayOrder(payload.orderId);
    if (!verified || verified.status !== 'paid' || verified.merchantNo !== payload.merchantNo) {
      console.error(`❌ HashPay notify: server-side re-verify failed for ${payload.merchantNo}`, verified);
      return NextResponse.json({ error: 'verification failed' }, { status: 400 });
    }

    const plan = order.isPack
      ? payAsYouGoPacks.find((p) => p.id === order.planId)
      : paymentTiers.find((p) => p.id === order.planId);

    if (!plan) {
      console.error(`❌ HashPay notify: plan not found for ${payload.merchantNo}: ${order.planId}`);
      return NextResponse.json({ error: 'plan not found' }, { status: 500 });
    }

    await addCredits(order.userId, plan.credits, plan.type === 'pay-as-you-go' ? 'payg' : 'subscription');

    if (!order.isPack) {
      await adminDb.collection('users').doc(order.userId).update({
        tier: order.planId,
        subscriptionType: order.billingCycle,
        planId: order.planId,
        subscriptionStartDate: new Date().toISOString(),
        lastPaymentDate: new Date().toISOString(),
      });
    } else {
      await adminDb.collection('users').doc(order.userId).update({
        lastPaymentDate: new Date().toISOString(),
      });
    }

    await orderRef.update({
      status: 'paid',
      credited: true,
      paidAt: new Date().toISOString(),
      tx: payload.payment,
    });

    console.log(`💰 HashPay: granted ${plan.credits} credits to ${order.userId} (order ${payload.merchantNo})`);

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('❌ HashPay notify processing error:', error);
    return NextResponse.json({ error: 'processing failed' }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'HashPay notify endpoint is active' });
}
