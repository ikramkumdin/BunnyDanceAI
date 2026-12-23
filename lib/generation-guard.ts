/**
 * Shared moderate → debit gate for every paid generation route.
 *
 * Per Creem's gen-AI requirements and the "safe metered AI generator"
 * guide, every generation must, in this exact order:
 *   1. Screen the prompt. Proceed only on `allow`. Block on `deny`,
 *      `flag`, or any error/timeout (screenPrompt already fails closed).
 *   2. Debit the user's `generation` Customer Credits account, passing
 *      the moderation result id. This is what actually enforces "no
 *      debit without an allowed moderation."
 *   3. (caller) Generate.
 *   4. (caller) On generation failure, reverse the debit.
 *
 * This file only covers steps 1–2 — generate/reverse stay in each route
 * because the provider call and its failure modes differ per route.
 */

import { randomUUID } from 'crypto';
import { screenPrompt, isModerationAllowed } from './creem-moderation';
import { ensureGenerationAccount, debitAccount } from './creem-credits';

export interface GenerationGuardOk {
  ok: true;
  genId: string;
  accountId: string;
  transactionId: string;
  moderationId: string;
}

export interface GenerationGuardBlocked {
  ok: false;
  status: number;
  error: string;
  needsUpgrade?: boolean;
}

export type GenerationGuardResult = GenerationGuardOk | GenerationGuardBlocked;

export async function moderateAndDebit(params: {
  userId: string;
  email: string | undefined | null;
  prompt: string;
  cost: number;
  genKind: 'image' | 'video';
}): Promise<GenerationGuardResult> {
  const { userId, email, prompt, cost, genKind } = params;
  const genId = `${genKind}_${randomUUID()}`;
  const externalId = `user_${userId}:gen_${genId}`;

  // 1. Moderate first. Fail closed on anything but an explicit allow.
  const moderation = await screenPrompt(prompt, externalId);
  if (!isModerationAllowed(moderation)) {
    const reason = moderation?.decision === 'deny'
      ? 'This request was blocked by content moderation.'
      : moderation?.decision === 'flag'
        ? 'This request was flagged for review and cannot be generated.'
        : 'Content moderation is temporarily unavailable. Please try again shortly.';
    console.warn(`🚫 moderateAndDebit: blocked (${moderation?.decision ?? 'moderation_unreachable'}) for ${externalId}`);
    return { ok: false, status: 403, error: reason };
  }

  // 2. Resolve (or lazily create) the user's generation wallet.
  const accountId = await ensureGenerationAccount(userId, email);
  if (!accountId) {
    console.error(`❌ moderateAndDebit: no Creem account for user ${userId}`);
    return { ok: false, status: 500, error: 'Unable to access your credit balance right now. Please try again shortly.' };
  }

  // 3. Debit, attaching the moderation result. This is the single call
  //    that both authorizes spend AND proves the prompt was screened —
  //    Creem rejects a debit on a `generation` account without a valid
  //    moderation_id, so there is no path to generate without passing
  //    through step 1.
  const idempotencyKey = `debit_${genId}`;
  const debit = await debitAccount(accountId, cost, `gen:${genId}`, idempotencyKey, moderation.id);

  if (!debit.ok) {
    if (debit.code === 'insufficient_balance') {
      return { ok: false, status: 403, error: 'Not enough credits for this generation. Please upgrade or buy a top-up.', needsUpgrade: true };
    }
    console.error(`❌ moderateAndDebit: debit failed for ${externalId}: ${debit.code} — ${debit.message}`);
    return { ok: false, status: 500, error: 'Unable to process this generation right now. Please try again shortly.' };
  }

  return {
    ok: true,
    genId,
    accountId,
    transactionId: debit.transaction.id,
    moderationId: moderation.id,
  };
}
