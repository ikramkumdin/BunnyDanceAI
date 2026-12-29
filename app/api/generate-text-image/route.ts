import { NextRequest, NextResponse } from 'next/server';
import { verifyAuthToken } from '@/lib/verify-auth';
import { getUserAdmin } from '@/lib/firestore-admin';
import { CREDIT_COSTS } from '@/lib/credits';
import { moderateAndDebit } from '@/lib/generation-guard';
import { reverseTransaction } from '@/lib/creem-credits';
import { recordGenerationDebit } from '@/lib/generation-ledger';

export async function POST(request: NextRequest) {
  // See app/api/generate/route.ts for why this is hoisted out of the try.
  let activeDebit: { accountId: string; transactionId: string } | null = null;

  try {
    // Verify authentication
    const authUid = await verifyAuthToken(request);
    if (!authUid) {
      return NextResponse.json(
        { error: 'Unauthorized: Please sign in to generate images' },
        { status: 401 }
      );
    }

    const { prompt, userId } = await request.json();

    if (!prompt) {
      return NextResponse.json(
        { error: 'Prompt is required' },
        { status: 400 }
      );
    }

    // Verify userId matches authenticated user
    if (userId && userId !== authUid) {
      return NextResponse.json(
        { error: 'Unauthorized: User ID mismatch' },
        { status: 403 }
      );
    }

    // Verify user exists and has email (signed in user)
    const user = await getUserAdmin(authUid);
    if (!user || !user.email) {
      return NextResponse.json(
        { error: 'Unauthorized: Please sign in with email or Google to generate images' },
        { status: 401 }
      );
    }

    // Moderate → debit. The old tier-based gate skipped the check for
    // paid tiers, which meant Pro users got images for free — that bug
    // is gone now that the debit itself is the only gate.
    const guard = await moderateAndDebit({
      userId: authUid,
      email: user.email,
      prompt,
      cost: CREDIT_COSTS.IMAGE,
      genKind: 'image',
    });
    if (!guard.ok) {
      return NextResponse.json(
        { error: guard.error, needsUpgrade: guard.needsUpgrade },
        { status: guard.status }
      );
    }
    activeDebit = { accountId: guard.accountId, transactionId: guard.transactionId };

    console.log('🎨 Text-to-image generation started');
    console.log('📝 Prompt:', prompt);
    console.log('👤 User ID:', userId);

    const kieApiKey = process.env.GROK_API_KEY;
    
    if (!kieApiKey) {
      return NextResponse.json(
        { error: 'GROK_API_KEY not configured' },
        { status: 500 }
      );
    }

    console.log('✅ Using Kie.ai API for image generation...');

    const vercelUrl = process.env.NEXT_PUBLIC_VERCEL_URL || process.env.NEXT_PUBLIC_SITE_URL;
    const baseUrl = vercelUrl ? `https://${vercelUrl}` : 'http://localhost:3000';
    const callbackUrl = `${baseUrl}/api/image-callback`;

    if (!vercelUrl) {
      console.warn('⚠️  NEXT_PUBLIC_VERCEL_URL or NEXT_PUBLIC_SITE_URL is not set. Using http://localhost:3000 for callbackUrl.');
    }

    console.log(`[Generate] Sending callbackUrl to Kie.ai: ${callbackUrl}`);

    const requestBody = {
      prompt: prompt,
      size: "2:3", // Portrait aspect ratio
      nVariants: 1,
      enableFallback: true,
      fallbackModel: "FLUX_MAX",
      isEnhance: false,
      uploadCn: false,
      callBackUrl: callbackUrl, // Kie.ai will POST result here when done!
    };

    console.log('🚀 Sending request to Kie.ai with callback...');

    const response = await fetch('https://api.kie.ai/api/v1/gpt4o-image/generate', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${kieApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
    });

    const data = await response.json();
    console.log('📊 Kie.ai response:', JSON.stringify(data, null, 2));

    if (response.ok) {
      const taskId = data.taskId || data.data?.taskId || data.id;
      if (taskId) {
        console.log('✅ Got taskId from Kie.ai:', taskId);
        console.log('⏰ Kie.ai will callback when ready (no polling needed!)');

        await recordGenerationDebit(taskId, {
          userId: authUid,
          accountId: guard.accountId,
          transactionId: guard.transactionId,
          moderationId: guard.moderationId,
          amount: CREDIT_COSTS.IMAGE,
          reference: `gen:${guard.genId}`,
        });
        console.log(`💳 Debited ${CREDIT_COSTS.IMAGE} credit (txn ${guard.transactionId}) for task ${taskId}`);
        activeDebit = null;

        return NextResponse.json({
          success: true,
          taskId: taskId,
          provider: 'kie',
          useCallback: true, // Tell frontend we're using callbacks
          message: 'Image generation started with callback'
        });
      }
    }

    await reverseTransaction(guard.accountId, guard.transactionId);
    activeDebit = null;
    console.log(`↩️ Reversed debit ${guard.transactionId} after generation failed to start`);
    return NextResponse.json(
      { error: 'Image generation failed', details: data },
      { status: response.status || 500 }
    );

  } catch (error) {
    console.error('❌ Text-to-image generation error:', error);
    if (activeDebit) {
      await reverseTransaction(activeDebit.accountId, activeDebit.transactionId).catch((e) =>
        console.error('❌ Failed to reverse debit after crash:', e)
      );
      console.log(`↩️ Reversed debit ${activeDebit.transactionId} after an unhandled error`);
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}

