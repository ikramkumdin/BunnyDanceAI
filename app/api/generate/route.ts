import { NextRequest, NextResponse } from 'next/server';
import { templates } from '@/data/templates';
import { uploadImage } from '@/lib/storage';
import { getTemplatePrompt } from '@/data/template-prompts';
import { verifyAuthToken } from '@/lib/verify-auth';
import { getUserAdmin } from '@/lib/firestore-admin';
import { CREDIT_COSTS } from '@/lib/credits';
import { moderateAndDebit } from '@/lib/generation-guard';
import { reverseTransaction } from '@/lib/creem-credits';
import { recordGenerationDebit } from '@/lib/generation-ledger';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  // Hoisted out of the try block: if anything throws after a successful
  // debit (not just the "no taskId" path below), the outer catch still
  // needs to see this to reverse the charge — a debit must never survive
  // an unhandled exception in this route.
  let activeDebit: { accountId: string; transactionId: string } | null = null;

  try {
    // Verify authentication
    const authUid = await verifyAuthToken(request);
    if (!authUid) {
      return NextResponse.json(
        { error: 'Unauthorized: Please sign in to generate videos' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const { imageUrl, imageDataUrl, templateId, userId } = body;

    // Verify userId matches authenticated user
    if (userId !== authUid) {
      return NextResponse.json(
        { error: 'Unauthorized: User ID mismatch' },
        { status: 403 }
      );
    }

    // Verify user exists and has email (signed in user)
    const user = await getUserAdmin(authUid);
    if (!user || !user.email) {
      return NextResponse.json(
        { error: 'Unauthorized: Please sign in with email or Google to generate videos' },
        { status: 401 }
      );
    }

    console.log('🎬 Image-to-video started');
    const apiKey = process.env.GROK_API_KEY;
    if (!apiKey) return NextResponse.json({ error: 'API key not configured' }, { status: 500 });

    if ((!imageUrl && !imageDataUrl) || !templateId || !userId) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const template = templates.find((t) => t.id === templateId);
    if (!template) return NextResponse.json({ error: 'Template not found' }, { status: 404 });

    // 1. Prepare Prompt (Sanitized) — built before moderation since
    //    screening needs the final prompt text, not the reference image.
    const promptFromDb = getTemplatePrompt(template.id)?.prompt;
    const rawPrompt = (template.prompt || promptFromDb || 'A professional dance performance').trim();
    // Identity wrapper
    const wrapper = 'IMPORTANT: Use the person from the provided reference image as the main subject. The person in the video MUST be identical to the person in the reference image. ';
    const sanitizedPrompt = (wrapper + rawPrompt).replace(/\r?\n|\r/g, ' ').replace(/\s+/g, ' ').trim();

    // 2. Moderate → debit, in that order, before any provider call.
    //    Note: templates whose stock prompt text is still explicit (see
    //    the compliance PR's flagged follow-up) will legitimately get
    //    denied here — that's Creem's moderation working as intended,
    //    not a bug. Those templates need their prompts rewritten.
    const guard = await moderateAndDebit({
      userId: authUid,
      email: user.email,
      prompt: sanitizedPrompt,
      cost: CREDIT_COSTS.VIDEO,
      genKind: 'video',
    });
    if (!guard.ok) {
      return NextResponse.json(
        { error: guard.error, needsUpgrade: guard.needsUpgrade },
        { status: guard.status }
      );
    }
    activeDebit = { accountId: guard.accountId, transactionId: guard.transactionId };

    // 3. Resolve image to a public GCS URL — only after the debit holds,
    //    so a blocked/insufficient-credit request doesn't pay for an
    //    upload it will never use.
    let gcsUrl: string;
    if (imageDataUrl?.startsWith('data:image/')) {
      gcsUrl = await uploadImage(imageDataUrl, userId, 'images');
    } else {
      if (imageUrl && !imageUrl.includes('storage.googleapis.com')) {
        try {
          const resp = await fetch(imageUrl);
          const buf = Buffer.from(await resp.arrayBuffer());
          const base64 = `data:${resp.headers.get('content-type') || 'image/jpeg'};base64,${buf.toString('base64')}`;
          gcsUrl = await uploadImage(base64, userId, 'images');
        } catch (e) {
          gcsUrl = imageUrl;
        }
      } else {
        gcsUrl = imageUrl;
      }
    }

    // 4. Prepare fallbacks - simplified to match successful patterns
    const fallbacks = [
      {
        model: 'grok-imagine/image-to-video',
        input: {
          image_urls: [gcsUrl],
          prompt: sanitizedPrompt,
          nsfw_checker: true
        }
      },
      {
        model: 'grok-imagine/image-to-video',
        input: {
          image_urls: [gcsUrl],
          prompt: sanitizedPrompt,
          index: 0,
          nsfw_checker: true
        }
      }
    ];

    let taskId: string | undefined;
    let lastError: any = null;

    for (let i = 0; i < fallbacks.length; i++) {
      try {
        console.log(`🔄 [I2V Attempt ${i + 1}] Body keys:`, Object.keys(fallbacks[i]));
        const response = await fetch('https://api.kie.ai/api/v1/jobs/createTask', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(fallbacks[i]),
        });

        const text = await response.text();
        console.log(`📊 Response ${i + 1} (Status ${response.status}):`, text);

        let data;
        try {
          data = JSON.parse(text);
        } catch (e) {
          lastError = `Non-JSON: ${text.substring(0, 100)}`;
          continue;
        }

        if (response.ok && (data.code === 200 || !data.code)) {
          taskId = data.taskId || data.data?.taskId || data.recordId || data.data?.recordId || data.id;
          if (taskId) break;
        }
        lastError = data.msg || data.message || text;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    if (taskId) {
      // Already debited in step 2 (moderate → debit happened before the
      // provider call). Just record which transaction paid for this
      // task so a later async failure (detected via polling) can be
      // reversed by /api/refund-credit.
      await recordGenerationDebit(taskId, {
        userId: authUid,
        accountId: guard.accountId,
        transactionId: guard.transactionId,
        moderationId: guard.moderationId,
        amount: CREDIT_COSTS.VIDEO,
        reference: `gen:${guard.genId}`,
      });
      console.log(`💳 Debited ${CREDIT_COSTS.VIDEO} credits (txn ${guard.transactionId}) for task ${taskId}`);
      activeDebit = null; // settled — nothing left for the catch block to reverse

      return NextResponse.json({ success: true, taskId });
    }

    // Provider never returned a taskId — the debit already happened, so
    // reverse it before telling the client this failed.
    await reverseTransaction(guard.accountId, guard.transactionId);
    activeDebit = null;
    console.log(`↩️ Reversed debit ${guard.transactionId} after generation failed to start`);
    return NextResponse.json({ error: 'Generation failed', details: lastError }, { status: 500 });

  } catch (error) {
    console.error('❌ I2V crash:', error);
    if (activeDebit) {
      await reverseTransaction(activeDebit.accountId, activeDebit.transactionId).catch((e) =>
        console.error('❌ Failed to reverse debit after crash:', e)
      );
      console.log(`↩️ Reversed debit ${activeDebit.transactionId} after an unhandled error`);
    }
    return NextResponse.json({ error: 'Internal server error', details: String(error) }, { status: 500 });
  }
}
