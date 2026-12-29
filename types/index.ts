export type UserTier = 'free' | 'starter' | 'standard' | 'pro';
export type IntensityLevel = 'mild' | 'spicy' | 'extreme';
export type TemplateCategory = 'all' | 'for-you' | 'sway' | 'shimmy' | 'peach' | 'halloween' | 'playful' | 'fright-zone' | 'jk' | 'bunny-girl' | 'catgirl' | 'custom' | 'anime' | 'fantasy';

export interface Template {
  id: string;
  name: string;
  description: string;
  thumbnail: string;
  category: TemplateCategory;
  intensity: IntensityLevel;
  prompt: string;
  isPremium: boolean;
  isHidden: boolean; // For Hidden Vault
  price?: number; // For pay-per-video
  previewVideo?: string; // Optional preview video URL
}

export interface GeneratedVideo {
  id: string;
  videoUrl: string;
  thumbnail: string;
  templateId: string;
  templateName: string;
  createdAt: string;
  isWatermarked: boolean;
  tags?: string[];
  userId?: string; // User who generated the video
  taskId?: string; // Original provider task ID
  type: 'video'; // Asset type
}

export interface GeneratedImage {
  id: string;
  imageUrl: string;
  thumbnail?: string;
  prompt?: string;
  createdAt: string;
  tags?: string[];
  userId?: string; // User who generated the image
  type: 'image'; // Asset type
  source?: 'text-to-image' | 'image-to-video'; // How it was generated
}

export interface User {
  id: string;
  email?: string;
  tier: UserTier;
  // v6 unified credit model (2026-10-14):
  //   credits      — subscription or signup grant (resets each billing cycle)
  //   paygCredits  — one-time purchases, never expires
  credits: number;
  paygCredits?: number;
  // Legacy split pools — kept so pre-migration docs still read correctly.
  // The one-shot backfill script collapses these into `credits`.
  imageCredits?: number;
  videoCredits?: number;
  dailyVideoCount: number;
  lastVideoDate: string;
  isAgeVerified: boolean;
  createdAt: string;
  // Subscription fields
  subscriptionType?: 'monthly' | 'annual';
  planId?: 'starter' | 'standard' | 'pro'; // Which plan they're subscribed to
  subscriptionStartDate?: string;
  lastPaymentDate?: string;
  paypalEmail?: string;
  // Creem Customer Credits — the source of truth for generation balances.
  // See lib/creem-credits.ts. Both lazily created on first use.
  creemCustomerId?: string;
  creemAccountId?: string;
}

export interface VideoGenerationRequest {
  imageUrl: string;
  templateId: string;
  intensity?: IntensityLevel;
}

export interface VideoGenerationResponse {
  videoId: string;
  videoUrl: string;
  status: 'processing' | 'completed' | 'failed';
  estimatedTime?: number;
}

