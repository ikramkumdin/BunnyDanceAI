/**
 * Creem Moderation API — POST /v1/moderation/prompt
 *
 * Docs: https://docs.creem.io/features/moderation
 *
 * Required by Creem for every gen-AI generation before it is billed or
 * run (https://docs.creem.io/merchant-of-record/account-reviews/gen-ai-requirements).
 * The debit step on the `generation` Customer Credits account requires
 * the `id` this returns — see lib/creem-credits.ts.
 *
 * Contract (confirmed against Creem's OpenAPI spec, 2026-12-23):
 *   Request:  { prompt: string, external_id?: string }
 *   Response: { id, object, prompt, external_id?, decision, usage: { units } }
 *   decision: "allow" | "deny" | "flag"
 *
 * Fail-closed: any non-200, timeout, network error, or an unrecognized
 * decision value is treated as a block. Never generate on an unknown
 * answer — a caller that gets `null` back from screenPrompt() must
 * refuse to proceed, not default to allow.
 */

import { creemApiBase, creemApiKey } from './creem';

export type ModerationDecision = 'allow' | 'deny' | 'flag';

export interface ModerationResult {
  id: string;
  decision: ModerationDecision;
}

const MODERATION_TIMEOUT_MS = 5000;

/**
 * Screen a generation prompt. Returns null if the call should be treated
 * as a block (error, timeout, disabled, or malformed response) — callers
 * MUST block generation whenever this returns null, exactly as they
 * would for an explicit `deny`.
 */
export async function screenPrompt(
  prompt: string,
  externalId?: string
): Promise<ModerationResult | null> {
  const apiKey = creemApiKey();
  if (!apiKey) {
    console.error('❌ screenPrompt: CREEM_API_KEY not set — blocking generation');
    return null;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), MODERATION_TIMEOUT_MS);

  try {
    const res = await fetch(`${creemApiBase()}/moderation/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify({
        prompt,
        ...(externalId ? { external_id: externalId } : {}),
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      console.error(`❌ screenPrompt: Creem returned ${res.status}: ${text}`);
      return null;
    }

    const data = await res.json();
    const decision = data?.decision;
    const id = data?.id;

    if (
      typeof id !== 'string' ||
      (decision !== 'allow' && decision !== 'deny' && decision !== 'flag')
    ) {
      console.error('❌ screenPrompt: malformed response, blocking', data);
      return null;
    }

    return { id, decision };
  } catch (err) {
    console.error('❌ screenPrompt: request failed/timed out, blocking', err);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/** True only for an explicit `allow`. `flag` is treated as a block, per Creem's guidance. */
export function isModerationAllowed(result: ModerationResult | null): result is ModerationResult & { decision: 'allow' } {
  return result?.decision === 'allow';
}
